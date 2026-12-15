import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp as createEngine } from "../../../vendor/orgops/apps/api/src/app";
import { createOrgOpsClient } from "@nest/orgops-client";
import { createApp } from "./app";
import { firstLookRequest, ONBOARDING_APPS } from "@nest/schemas";
import type { PersonalAgentConfig } from "./onboarding";

describe("first look requests through the untouched engine", () => {
  let dir: string,
    engine: ReturnType<typeof createEngine>,
    product: ReturnType<typeof createApp>,
    headers: Record<string, string>,
    settings: PersonalAgentConfig;
  let lose = "";
  const call = (path: string, body?: unknown, h = headers) =>
    product.app.request(path, {
      headers: h,
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const gmail = ONBOARDING_APPS.find((a) => a.id === "gmail")!;
  const trello = ONBOARDING_APPS.find((a) => a.id === "trello")!;
  const agentInput = { name: "Robin-Agent", character: "pom", color: "violet", brief: "" };
  const channels = async () =>
    (await (await call("/api/channels")).json()) as { id: string; name: string; metadata?: Record<string, string> }[];
  const messages = async (channelId: string) =>
    (await (await call(`/api/events?channelId=${channelId}&type=message.created&limit=50`)).json()) as {
      id: string;
      source: string;
      payload: { text: string };
    }[];
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "nest-looks-"));
    lose = "";
    engine = createEngine({
      projectRoot: dir,
      dataDir: dir,
      dbPath: join(dir, "engine.sqlite"),
      adminUser: "owner",
      adminPass: "password",
      runnerToken: "runner",
    });
    const client = createOrgOpsClient("http://engine", async (url, init) => {
      const r = await engine.app.fetch(new Request(url, init));
      if (lose && new URL(String(url)).pathname === lose && init?.method === "POST") {
        lose = "";
        throw Error("Lost committed response");
      }
      return r;
    });
    settings = { modelId: "test-model", runnerId: "test-runner", workspaceRoot: join(dir, "personal") };
    product = createApp({ orgops: client, dbPath: join(dir, "product.sqlite"), personalAgent: settings, onboardingApps: ["gmail", "trello"] });
    const login = await call("/api/auth/login", { username: "owner", password: "password" }, { "content-type": "application/json" });
    headers = { "content-type": "application/json", cookie: login.headers.getSetCookie()[0].split(";")[0] };
    await call("/api/models", { id: "test-model", provider: "openrouter", modelName: "test-only", enabled: true });
    await call("/api/runners/register", { existingRunnerId: "test-runner", displayName: "Test runner" }, { "content-type": "application/json", "x-nest-runner-token": "runner" });
  });
  afterEach(() => {
    product.store.close();
    engine.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers 409 before the agent exists and 404 for an app the instance does not offer", async () => {
    expect((await call("/api/onboarding/looks", { app: "gmail" })).status).toBe(409);
    await call("/api/onboarding/agent", agentInput);
    expect((await call("/api/onboarding/looks", { app: "notion-unknown" })).status).toBe(404);
    expect((await call("/api/onboarding/looks", {})).status).toBe(400);
  });

  it("creates the working chat once and subscribes the agent", async () => {
    await call("/api/onboarding/agent", agentInput);
    const first = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const second = await (await call("/api/onboarding/looks", { app: "trello" })).json();
    expect(second.channelId).toBe(first.channelId);
    const working = (await channels()).filter((c) => c.metadata?.nestFirstLook);
    expect(working).toHaveLength(1);
    expect(working[0]).toMatchObject({ id: first.channelId, name: "First look" });
    const engineChannel = (await (await call("/api/channels?includeArchived=1")).json() as any[]).find((c) => c.id === first.channelId);
    expect(engineChannel.visibility).toBe("PRIVATE");
    expect(engineChannel.participants).toContainEqual(expect.objectContaining({ subscriberType: "AGENT", subscriberId: "Robin-Agent" }));
  });

  it("posts one request per app as the member", async () => {
    await call("/api/onboarding/agent", agentInput);
    const first = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const again = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    expect(again).toEqual(first);
    const sent = await messages(first.channelId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id: first.requestId, source: "human:owner", payload: { text: firstLookRequest(gmail) } });
    await call("/api/onboarding/looks", { app: "trello" });
    expect((await messages(first.channelId)).map((m) => m.payload.text).sort()).toEqual([firstLookRequest(gmail), firstLookRequest(trello)].sort());
    expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_onboarding_looks").get()).toEqual({ n: 2 });
  });

  it("recovers the working chat by its marker when the create response is lost", async () => {
    await call("/api/onboarding/agent", agentInput);
    lose = "/api/channels";
    const res = await call("/api/onboarding/looks", { app: "gmail" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(1);
  });

  it("returns the same request when the post response is lost, without a second message", async () => {
    await call("/api/onboarding/agent", agentInput);
    lose = "/api/events";
    expect((await call("/api/onboarding/looks", { app: "gmail" })).status).toBe(502);
    const retry = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    expect(await messages(retry.channelId)).toHaveLength(1);
    expect((await messages(retry.channelId))[0].id).toBe(retry.requestId);
  });

  it("creates one working chat when looks for different apps arrive together", async () => {
    await call("/api/onboarding/agent", agentInput);
    const [a, b] = await Promise.all([
      call("/api/onboarding/looks", { app: "gmail" }),
      call("/api/onboarding/looks", { app: "trello" }),
    ]);
    const [x, y] = [await a.json(), await b.json()];
    expect(y.channelId).toBe(x.channelId);
    expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(1);
    expect(await messages(x.channelId)).toHaveLength(2);
  });

  it("does not mark the working chat as the agent's main chat", async () => {
    const before = await (await call("/api/onboarding/agent", agentInput)).json();
    await call("/api/onboarding/looks", { app: "gmail" });
    const summary = await (await call("/api/onboarding/summary")).json();
    expect(summary.setup.channelId).toBe(before.channelId);
    const main = (await channels()).filter((c) => c.metadata?.nestPersonalAgent);
    expect(main.map((c) => c.id)).toEqual([before.channelId]);
  });
});
