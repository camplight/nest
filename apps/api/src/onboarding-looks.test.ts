import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp as createEngine } from "../../../vendor/orgops/apps/api/src/app";
import { createOrgOpsClient } from "@nest/orgops-client";
import { createApp } from "./app";
import { areaFor, cardCentre, firstLookRequest, ONBOARDING_APPS } from "@nest/schemas";
import type { PersonalAgentConfig } from "./onboarding";

describe("first look requests through the untouched engine", () => {
  let dir: string,
    engine: ReturnType<typeof createEngine>,
    product: ReturnType<typeof createApp>,
    headers: Record<string, string>,
    settings: PersonalAgentConfig,
    makeProduct: (options?: { canvasEnabled?: boolean; connectionEngineToken?: string }) => ReturnType<typeof createApp>;
  let lose = "";
  /** Chat names the engine refuses as taken (409), without creating anything. */
  let refuse: (name: string) => boolean = () => false;
  /** Channel list reads (`GET /api/channels`) the product made. */
  let listed = 0;
  type Match = (url: URL, method: string) => boolean;
  /** Engine requests that answer 500 while set. */
  let failing: Match | null = null;
  /** The next engine request that matches waits at the gate (see holdNext). */
  let held: { when: Match; reached: () => void; gate: Promise<void> } | null = null;
  /** Holds the next matching engine request: `at` resolves once it arrives, `release` lets it through. */
  const holdNext = (when: Match) => {
    let reached!: () => void, release!: () => void;
    const at = new Promise<void>((resolve) => (reached = resolve));
    held = { when, reached, gate: new Promise<void>((resolve) => (release = resolve)) };
    return { at, release };
  };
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
    refuse = () => false;
    listed = 0;
    failing = null;
    held = null;
    engine = createEngine({
      projectRoot: dir,
      dataDir: dir,
      dbPath: join(dir, "engine.sqlite"),
      adminUser: "owner",
      adminPass: "password",
      runnerToken: "runner",
    });
    const client = createOrgOpsClient("http://engine", async (url, init) => {
      const target = new URL(String(url));
      const path = target.pathname;
      const method = init?.method ?? "GET";
      if (failing?.(target, method)) return Response.json({ error: "Test engine failure" }, { status: 500 });
      if (held?.when(target, method)) {
        const hold = held;
        held = null;
        hold.reached();
        await hold.gate;
      }
      if (path === "/api/channels" && method === "GET") listed++;
      const name = path === "/api/channels" && init?.method === "POST" && typeof init.body === "string" ? JSON.parse(init.body).name : undefined;
      if (typeof name === "string" && refuse(name))
        return Response.json({ error: "Channel name already exists" }, { status: 409 });
      const r = await engine.app.fetch(new Request(url, init));
      if (lose && new URL(String(url)).pathname === lose && init?.method === "POST") {
        lose = "";
        throw Error("Lost committed response");
      }
      return r;
    });
    settings = { modelId: "test-model", runnerId: "test-runner", workspaceRoot: join(dir, "personal") };
    makeProduct = (options = {}) =>
      createApp({ orgops: client, dbPath: join(dir, "product.sqlite"), personalAgent: settings, onboardingApps: ["gmail", "trello", "miro"], canvasEnabled: true, connectionEngineToken: "runner", ...options });
    product = makeProduct();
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

  it("answers 409 once onboarding has finished: looks never run after it", async () => {
    await call("/api/onboarding/agent", agentInput);
    await call("/api/onboarding/step", { step: "done" });
    expect((await call("/api/onboarding/looks", { app: "gmail" })).status).toBe(409);
    expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(0);
    expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_onboarding_looks").get()).toEqual({ n: 0 });
  });

  it("creates the working chat once and subscribes the agent", async () => {
    await call("/api/onboarding/agent", agentInput);
    const first = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const second = await (await call("/api/onboarding/looks", { app: "trello" })).json();
    expect(second.channelId).toBe(first.channelId);
    const working = (await channels()).filter((c) => c.metadata?.nestFirstLook);
    expect(working).toHaveLength(1);
    expect(working[0]).toMatchObject({ id: first.channelId, name: "First look with Robin-Agent" });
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

  it("gives a second member their own working chat while the first member's still exists", async () => {
    await call("/api/onboarding/agent", agentInput);
    const mine = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const owner = engine.db.prepare("SELECT * FROM humans WHERE username='owner'").get() as { password_hash: string; created_at: number };
    engine.db
      .prepare("INSERT INTO humans (id,username,password_hash,must_change_password,created_at,updated_at) VALUES (?,?,?,0,?,?)")
      .run("robin-id", "robin", owner.password_hash, owner.created_at + 1, owner.created_at + 1);
    const login = await call("/api/auth/login", { username: "robin", password: "password" }, { "content-type": "application/json" });
    const robin = { "content-type": "application/json", cookie: login.headers.getSetCookie()[0].split(";")[0] };
    const agent = await call("/api/onboarding/agent", { ...agentInput, name: "Robin-Helper" }, robin);
    expect(agent.status, await agent.clone().text()).toBe(200);
    const theirs = await call("/api/onboarding/looks", { app: "gmail" }, robin);
    expect(theirs.status, await theirs.clone().text()).toBe(200);
    const theirChat = (await theirs.json()).channelId;
    expect(theirChat).not.toBe(mine.channelId);
    const all = (await (await call("/api/channels?includeArchived=1", undefined, robin)).json()) as { id: string; name: string }[];
    expect(all.find((c) => c.id === theirChat)?.name).toBe("First look with Robin-Helper");
  });

  it("does not mark the working chat as the agent's main chat", async () => {
    const before = await (await call("/api/onboarding/agent", agentInput)).json();
    await call("/api/onboarding/looks", { app: "gmail" });
    const summary = await (await call("/api/onboarding/summary")).json();
    expect(summary.setup.channelId).toBe(before.channelId);
    const main = (await channels()).filter((c) => c.metadata?.nestPersonalAgent);
    expect(main.map((c) => c.id)).toEqual([before.channelId]);
  });
  describe("the starter canvas", () => {
    const engineCall = (path: string, body: unknown) =>
      engine.app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-orgops-runner-token": "runner" },
        body: JSON.stringify(body),
      });
    const agentSays = async (channelId: string, text: string) => {
      const res = await engineCall("/api/events", { type: "message.created", source: "agent:Robin-Agent", channelId, payload: { text } });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
    };
    const turnEnded = async (channelId: string, requestId: string) => {
      const res = await engineCall("/api/events", { type: "agent.turn.completed", source: "agent:Robin-Agent", channelId, payload: { triggerEventId: requestId } });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
    };
    const trelloChat = { title: "Launch card is overdue", opener: "The Launch card on Roadmap was due Friday. Want me to draft an update?" };
    const finding = (app: string, chat: { title: string; opener: string } | null) =>
      JSON.stringify({ app, headline: chat ? "One card is overdue" : "Nothing urgent", detail: "Checked your boards.", chat });
    /** Creates the agent and asks for a look at each app; answers the main chat, the working chat and the request ids. */
    const lookAt = async (...apps: string[]) => {
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const requests: Record<string, string> = {};
      let working = "";
      for (const app of apps) {
        const look = await (await call("/api/onboarding/looks", { app })).json();
        requests[app] = look.requestId;
        working = look.channelId;
      }
      return { setup, working, requests };
    };
    const build = async () => {
      const res = await call("/api/onboarding/canvas", {});
      expect(res.status, await res.clone().text()).toBe(200);
      return (await res.json()) as { canvasId: string | null; mainChannelId: string; chatIds: string[] };
    };
    const allChannels = async () =>
      (await (await call("/api/channels?includeArchived=1")).json()) as {
        id: string;
        name: string;
        visibility: string;
        metadata?: Record<string, string>;
        participants?: { subscriberType: string; subscriberId: string }[];
      }[];
    const exists = async (channelId: string) => (await allChannels()).some((c) => c.id === channelId);
    const ownerId = async () => ((await (await call("/api/humans")).json()) as { id: string; username: string }[]).find((h) => h.username === "owner")!.id;
    /** The canvas's card chat ids, top-left first (cards placed together share a placement time). */
    const cardOrder = (canvasId: string) =>
      product.store.canvases.cards(canvasId).sort((a, b) => a.y - b.y || a.x - b.x).map((c) => c.channelId);
    const lookChannel = () =>
      (product.store.db.prepare("SELECT look_channel_id FROM product_onboarding").get() as { look_channel_id: string | null }).look_channel_id;

    it("answers 409 before the agent exists", async () => {
      expect((await call("/api/onboarding/canvas", {})).status).toBe(409);
    });

    it("builds a private canvas with the main chat first, then one chat per finding", async () => {
      const { setup, working } = await lookAt("trello", "miro");
      await agentSays(working, finding("trello", trelloChat));
      await agentSays(working, `Here it is:\n${finding("miro", null)}`);
      const built = await build();
      expect(built.mainChannelId).toBe(setup.channelId);
      expect(built.chatIds).toHaveLength(1);
      const chat = (await allChannels()).find((c) => c.id === built.chatIds[0])!;
      expect(chat).toMatchObject({ name: trelloChat.title, visibility: "PRIVATE", metadata: { nestFirstLookFinding: `${setup.id}:trello` } });
      expect(chat.participants).toContainEqual(expect.objectContaining({ subscriberType: "AGENT", subscriberId: "Robin-Agent" }));
      const owner = await ownerId();
      const canvas = product.store.canvases.get(built.canvasId!, owner)!;
      expect(canvas).toMatchObject({ ownerId: owner, name: "Owner's canvas", visibility: "private", role: "owner" });
      const areas = product.store.canvases.areas(canvas.id);
      expect(areas.map((a) => a.title)).toEqual(["Me & Robin-Agent"]);
      expect(cardOrder(canvas.id)).toEqual([setup.channelId, built.chatIds[0]]);
      for (const card of product.store.canvases.cards(canvas.id)) expect(areaFor(cardCentre(card), areas)?.id).toBe(areas[0].id);
    });

    it("homes each placed chat in the area", async () => {
      const { setup, working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      const built = await build();
      const [area] = product.store.canvases.areas(built.canvasId!);
      for (const chat of [setup.channelId, ...built.chatIds])
        expect(product.store.canvasContext.home(chat)).toEqual({ canvasId: built.canvasId, areaId: area.id });
    });

    it("names a finding chat <title> (<first name>) when its title is taken", async () => {
      const { working } = await lookAt("trello");
      expect((await call("/api/channels", { name: trelloChat.title, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(working, finding("trello", trelloChat));
      listed = 0;
      const built = await build();
      // The marker is looked up once before the creates and once after, not once per name tried.
      expect(listed).toBe(2);
      expect(built.chatIds).toHaveLength(1);
      expect((await allChannels()).find((c) => c.id === built.chatIds[0])?.name).toBe(`${trelloChat.title} (Owner)`);
      expect(await messages(built.chatIds[0])).toEqual([expect.objectContaining({ source: "agent:Robin-Agent", payload: { text: trelloChat.opener } })]);
      expect(await exists(working)).toBe(false);
    });

    it("falls back to a short random suffix, never a count of other members' chats", async () => {
      const { working } = await lookAt("trello");
      for (const name of [trelloChat.title, `${trelloChat.title} (Owner)`])
        expect((await call("/api/channels", { name, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(working, finding("trello", trelloChat));
      const built = await build();
      const name = (await allChannels()).find((c) => c.id === built.chatIds[0])?.name;
      expect(name).toMatch(/^Launch card is overdue \([0-9a-z]{4}\)$/);
    });

    it("keeps a suffixed name within the 60-character title cap", async () => {
      const long = { ...trelloChat, title: `${"Quarterly roadmap review ".repeat(3)}due`.slice(0, 60) };
      const { working } = await lookAt("trello");
      expect((await call("/api/channels", { name: long.title, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(working, finding("trello", long));
      const built = await build();
      const name = (await allChannels()).find((c) => c.id === built.chatIds[0])!.name;
      expect(name.length).toBeLessThanOrEqual(60);
      expect(name.endsWith(" (Owner)")).toBe(true);
      expect(long.title.startsWith(name.slice(0, -" (Owner)".length))).toBe(true);
    });

    it("gives two apps with the same chat title distinct chats", async () => {
      const { working } = await lookAt("trello", "miro");
      await agentSays(working, finding("trello", trelloChat));
      await agentSays(working, finding("miro", { ...trelloChat, opener: "The launch board on Miro has open stickies." }));
      const built = await build();
      expect(built.chatIds).toHaveLength(2);
      const names = built.chatIds.map((id) => allChannels().then((all) => all.find((c) => c.id === id)?.name));
      expect(await Promise.all(names)).toEqual([trelloChat.title, `${trelloChat.title} (Owner)`]);
    });

    it("keeps the working chat while a finding chat cannot be made, until ten minutes have passed", async () => {
      const { working } = await lookAt("trello");
      refuse = (name) => name.startsWith(trelloChat.title);
      await agentSays(working, finding("trello", trelloChat));
      expect((await build()).chatIds).toEqual([]);
      expect(await exists(working)).toBe(true);
      product.store.db.prepare("UPDATE product_onboarding_looks SET created_at=created_at-600001").run();
      await build();
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
    });

    it("posts each opener once as the agent", async () => {
      const { working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      const { chatIds } = await build();
      await build();
      const sent = await messages(chatIds[0]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ source: "agent:Robin-Agent", payload: { text: trelloChat.opener } });
    });

    it("building the canvas twice returns the same canvas and chats", async () => {
      const { working } = await lookAt("trello", "gmail");
      await agentSays(working, finding("trello", trelloChat));
      const [first, second] = await Promise.all([build(), build()]);
      const third = await build();
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_canvases").get()).toEqual({ n: 1 });
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding)).toHaveLength(1);
      expect(product.store.canvases.cards(first.canvasId!)).toHaveLength(2);
    });

    it("recovers a finding chat whose create response was lost", async () => {
      const { working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      lose = "/api/channels";
      const built = await build();
      expect(lose).toBe("");
      expect(built.chatIds).toHaveLength(1);
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding).map((c) => c.id)).toEqual(built.chatIds);
    });

    it("a late finding joins the canvas on the next visit", async () => {
      const { setup, working } = await lookAt("gmail", "trello");
      await agentSays(working, finding("gmail", null));
      await call("/api/onboarding/step", { step: "done" });
      const early = await build();
      expect(early.chatIds).toEqual([]);
      expect(cardOrder(early.canvasId!)).toEqual([setup.channelId]);
      expect(await exists(working)).toBe(true);
      await agentSays(working, finding("trello", trelloChat));
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      const chat = (product.store.db.prepare("SELECT chat_channel_id FROM product_onboarding_looks WHERE app='trello'").get() as { chat_channel_id: string | null }).chat_channel_id;
      expect(chat).toBeTruthy();
      expect(cardOrder(early.canvasId!)).toEqual([setup.channelId, chat]);
      expect(await messages(chat!)).toHaveLength(1);
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
      expect(await build()).toEqual({ ...early, chatIds: [chat] });
    });

    it("deletes the working chat after the turn ended without a finding", async () => {
      const { working, requests } = await lookAt("trello");
      await turnEnded(working, requests.trello);
      const built = await build();
      expect(built.chatIds).toEqual([]);
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
    });

    it("keeps the working chat while a look is still running", async () => {
      const { working } = await lookAt("trello");
      await build();
      expect(await exists(working)).toBe(true);
      expect(lookChannel()).toBe(working);
      // Ten minutes after the newest request, the look has given up.
      product.store.db.prepare("UPDATE product_onboarding_looks SET created_at=created_at-600001").run();
      await build();
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
    });

    it("keeps the working chat while a look request is still on its way", async () => {
      await call("/api/onboarding/agent", agentInput);
      const post = holdNext((url, method) => url.pathname === "/api/events" && method === "POST");
      const look = call("/api/onboarding/looks", { app: "trello" });
      await post.at;
      const working = lookChannel()!;
      expect(working).toBeTruthy();
      // Connect an app, then Skip at once: the finish must not take the chat the request is about to land in.
      await call("/api/onboarding/step", { step: "done" });
      await build();
      expect(await exists(working)).toBe(true);
      expect(lookChannel()).toBe(working);
      post.release();
      expect((await look).status).toBe(200);
      await build();
      expect(await exists(working)).toBe(true);
    });

    it("keeps a working chat without any request until the chat is ten minutes old", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel()!;
      expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_onboarding_looks").get()).toEqual({ n: 0 });
      await build();
      expect(await exists(working)).toBe(true);
      engine.db.prepare("UPDATE channels SET created_at=created_at-600001 WHERE id=?").run(working);
      await build();
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
    });

    it("clears a working chat without any request once the chat is gone", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel()!;
      expect((await product.app.request(`/api/channels/${working}`, { method: "DELETE", headers })).status).toBeLessThan(300);
      await build();
      expect(lookChannel()).toBeNull();
    });

    it("keeps the working chat when a look lands while the build runs", async () => {
      const { working } = await lookAt("gmail");
      await agentSays(working, finding("gmail", null));
      const read = holdNext((url, method) => url.pathname === "/api/events" && method === "GET" && url.searchParams.get("type") === "message.created");
      const building = build();
      await read.at;
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(200);
      read.release();
      await building;
      expect(await exists(working)).toBe(true);
      expect(lookChannel()).toBe(working);
    });

    it("keeps findings it could not read until twice the give-up time", async () => {
      const { working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      const reads: Match = (url, method) => url.pathname === "/api/events" && method === "GET";
      product.store.db.prepare("UPDATE product_onboarding_looks SET created_at=created_at-600001").run();
      failing = reads;
      await build();
      failing = null;
      expect(await exists(working)).toBe(true);
      expect(lookChannel()).toBe(working);
      product.store.db.prepare("UPDATE product_onboarding_looks SET created_at=created_at-600000").run();
      failing = reads;
      await build();
      failing = null;
      expect(await exists(working)).toBe(false);
      expect(lookChannel()).toBeNull();
    });

    it("without the canvas, still creates the finding chats and answers canvasId null", async () => {
      product.store.close();
      product = makeProduct({ canvasEnabled: false });
      const { working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      const built = await build();
      expect(built.canvasId).toBeNull();
      expect(built.chatIds).toHaveLength(1);
      expect(await messages(built.chatIds[0])).toHaveLength(1);
      expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_canvases").get()).toEqual({ n: 0 });
      expect(product.store.db.prepare("SELECT canvas_id FROM product_onboarding").get()).toEqual({ canvas_id: null });
    });

    it("without a service token, creates no finding chats", async () => {
      product.store.close();
      product = makeProduct({ connectionEngineToken: "" });
      const { setup, working } = await lookAt("trello");
      await agentSays(working, finding("trello", trelloChat));
      const built = await build();
      expect(built.chatIds).toEqual([]);
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding)).toHaveLength(0);
      expect(cardOrder(built.canvasId!)).toEqual([setup.channelId]);
    });

    it("summary never fails when the catch-up throws", async () => {
      const { working } = await lookAt("trello");
      await call("/api/onboarding/step", { step: "done" });
      product.store.db.exec("ALTER TABLE product_onboarding_looks RENAME TO product_onboarding_looks_gone");
      const res = await call("/api/onboarding/summary");
      expect(res.status).toBe(200);
      expect((await res.json()).setup.name).toBe("Robin-Agent");
      expect(await exists(working)).toBe(true);
    });
  });
});
