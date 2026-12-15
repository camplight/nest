import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp as createEngine } from "../../../vendor/orgops/apps/api/src/app";
import { createOrgOpsClient } from "@nest/orgops-client";
import { createApp } from "./app";
import { areaFor, cardCentre, firstLookRequest, ONBOARDING_APPS } from "@nest/schemas";
import type { PersonalAgentConfig } from "./onboarding";
import type { ConnectionProvider } from "./integrations/provider";

describe("first look requests through the untouched engine", () => {
  let dir: string,
    engine: ReturnType<typeof createEngine>,
    product: ReturnType<typeof createApp>,
    headers: Record<string, string>,
    settings: PersonalAgentConfig,
    makeProduct: (options?: { canvasEnabled?: boolean; connectionEngineToken?: string; connections?: ConnectionProvider }) => ReturnType<typeof createApp>;
  let lose = "";
  /** Chat names the engine refuses as taken (409), without creating anything. */
  let refuse: (name: string) => boolean = () => false;
  /** Channel list reads (`GET /api/channels`) the product made. */
  let listed = 0;
  /** Every engine request the product made, as `METHOD path`. */
  let enginePaths: string[] = [];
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
    enginePaths = [];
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
      enginePaths.push(`${method} ${path}`);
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

  const lookRows = () =>
    product.store.db.prepare("SELECT app,request_id,channel_id FROM product_onboarding_looks ORDER BY app").all() as {
      app: string;
      request_id: string;
      channel_id: string | null;
    }[];
  const engineChannel = async (id: string) =>
    ((await (await call("/api/channels?includeArchived=1")).json()) as any[]).find((c) => c.id === id);

  it("gives each app its own working chat and subscribes the agent", async () => {
    const setup = await (await call("/api/onboarding/agent", agentInput)).json();
    const first = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const second = await (await call("/api/onboarding/looks", { app: "trello" })).json();
    expect(second.channelId).not.toBe(first.channelId);
    const working = (await channels()).filter((c) => c.metadata?.nestFirstLook);
    expect(working).toHaveLength(2);
    for (const [look, app, name] of [[first, "gmail", "Gmail"], [second, "trello", "Trello"]] as const) {
      const chat = await engineChannel(look.channelId);
      expect(chat).toMatchObject({ name: `First look at ${name} with Robin-Agent`, visibility: "PRIVATE", metadata: { nestFirstLook: setup.id, app } });
      expect(chat.participants).toContainEqual(expect.objectContaining({ subscriberType: "AGENT", subscriberId: "Robin-Agent" }));
    }
    expect(lookRows()).toEqual([
      { app: "gmail", request_id: first.requestId, channel_id: first.channelId },
      { app: "trello", request_id: second.requestId, channel_id: second.channelId },
    ]);
    // The single shared working chat of before is no longer used.
    expect(product.store.db.prepare("SELECT look_channel_id FROM product_onboarding").all()).toEqual([{ look_channel_id: null }]);
  });

  it("posts one request per app as the member, each in its app's own chat", async () => {
    await call("/api/onboarding/agent", agentInput);
    const first = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    const again = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
    expect(again).toEqual(first);
    const sent = await messages(first.channelId);
    expect(sent).toHaveLength(1);
    // No connection for Gmail: the plain request, without a way in.
    expect(sent[0]).toMatchObject({ id: first.requestId, source: "human:owner", payload: { text: firstLookRequest(gmail) } });
    expect(sent[0].payload.text).not.toContain("nest-connections");
    const other = await (await call("/api/onboarding/looks", { app: "trello" })).json();
    expect((await messages(first.channelId)).map((m) => m.payload.text)).toEqual([firstLookRequest(gmail)]);
    expect((await messages(other.channelId)).map((m) => m.payload.text)).toEqual([firstLookRequest(trello)]);
    expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_onboarding_looks").get()).toEqual({ n: 2 });
  });

  describe("the way in", () => {
    const connect = (owner: string, toolkit: string, id: string, revoked = false, createdAt = 1) =>
      product.store.db
        .prepare("INSERT INTO product_connections VALUES(?,?,?,?,?,?,?,?)")
        .run(id, owner, "composio", `account-${id}`, `subject-${owner}`, toolkit, revoked ? 5 : null, createdAt);
    const grant = (agentId: string, owner: string, connectionId: string, tools: string[]) =>
      product.store.db.prepare("INSERT INTO product_connection_grants VALUES(?,?,?,?)").run(agentId, owner, connectionId, JSON.stringify(tools));
    const ownerId = async () => ((await (await call("/api/humans")).json()) as { id: string; username: string }[]).find((h) => h.username === "owner")!.id;

    it("names the member's live connection for the app and the tools granted on it", async () => {
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const owner = await ownerId();
      const tools = ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER", "TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD"];
      // An older revoked Trello connection, a live one, and Gmail's: only the live Trello one is named.
      connect(owner, "trello", "conn-old", true, 1);
      grant(setup.agentId, owner, "conn-old", ["TRELLO_OLD_TOOL"]);
      connect(owner, "trello", "conn-trello", false, 2);
      grant(setup.agentId, owner, "conn-trello", tools);
      connect(owner, "gmail", "conn-gmail", false, 3);
      grant(setup.agentId, owner, "conn-gmail", ["GMAIL_FETCH_EMAILS"]);
      const look = await (await call("/api/onboarding/looks", { app: "trello" })).json();
      const [request] = await messages(look.channelId);
      expect(request.payload.text).toBe(firstLookRequest(trello, { connectionId: "conn-trello", tools }));
      expect(request.payload.text).toContain("node SKILL_DIR/scripts/connections.mjs execute conn-trello TOOL < args.json");
      for (const tool of tools) expect(request.payload.text).toContain(tool);
      expect(request.payload.text).not.toContain("TRELLO_OLD_TOOL");
      expect(request.payload.text).not.toContain("GMAIL_FETCH_EMAILS");
    });

    /** A provider whose catalogue tags Gmail's fetch read-only; `tools` can be replaced per test. */
    const withProvider = (tools: () => Promise<unknown>) => {
      product.store.close();
      const provider = {
        apps: async () => ({ items: [], nextCursor: null }),
        tools: async () => tools(),
      };
      product = makeProduct({ connections: provider as unknown as ConnectionProvider });
    };
    const gmailTools = (tags: Record<string, string[]>) => async () => ({
      items: Object.entries(tags).map(([slug, t]) => ({ slug, name: slug, description: "", toolkit: "gmail", inputParameters: {}, tags: t })),
      nextCursor: null,
    });
    const granted = ["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"];

    it("lists only the granted tools the provider tags read-only", async () => {
      withProvider(gmailTools({ GMAIL_FETCH_EMAILS: ["readOnlyHint"], GMAIL_SEND_EMAIL: [], GMAIL_LIST_THREADS: ["readOnlyHint"] }));
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const owner = await ownerId();
      connect(owner, "gmail", "conn-gmail");
      grant(setup.agentId, owner, "conn-gmail", granted);
      const look = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
      const [request] = await messages(look.channelId);
      expect(request.payload.text).toBe(firstLookRequest(gmail, { connectionId: "conn-gmail", tools: ["GMAIL_FETCH_EMAILS"], readOnly: true }));
      expect(request.payload.text).not.toContain("GMAIL_SEND_EMAIL");
      // Not granted, so not listed even though it is read-only.
      expect(request.payload.text).not.toContain("GMAIL_LIST_THREADS");
    });

    it("lists every granted tool when none is known read-only or the lookup fails", async () => {
      withProvider(gmailTools({ GMAIL_FETCH_EMAILS: [], GMAIL_SEND_EMAIL: [] }));
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const owner = await ownerId();
      connect(owner, "gmail", "conn-gmail");
      grant(setup.agentId, owner, "conn-gmail", granted);
      connect(owner, "trello", "conn-trello");
      grant(setup.agentId, owner, "conn-trello", ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER"]);
      const gmailLook = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
      expect((await messages(gmailLook.channelId))[0].payload.text).toBe(firstLookRequest(gmail, { connectionId: "conn-gmail", tools: granted }));
      // The provider fails for Trello: the request still goes out, listing the grant and asking for read actions.
      withProvider(() => Promise.reject(Error("provider down")));
      const trelloLook = await (await call("/api/onboarding/looks", { app: "trello" })).json();
      const text = (await messages(trelloLook.channelId))[0].payload.text;
      expect(text).toBe(firstLookRequest(trello, { connectionId: "conn-trello", tools: ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER"] }));
      expect(text).toContain("Pick read actions only.");
    });

    it("does not wait on a slow provider beyond a second", async () => {
      withProvider(() => new Promise(() => undefined));
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const owner = await ownerId();
      connect(owner, "gmail", "conn-gmail");
      grant(setup.agentId, owner, "conn-gmail", granted);
      const started = Date.now();
      const res = await call("/api/onboarding/looks", { app: "gmail" });
      expect(res.status).toBe(200);
      expect(Date.now() - started).toBeLessThan(2500);
      const look = await res.json();
      expect((await messages(look.channelId))[0].payload.text).toBe(firstLookRequest(gmail, { connectionId: "conn-gmail", tools: granted }));
    });

    it("falls back to the plain request without a live connection or a grant", async () => {
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const owner = await ownerId();
      connect(owner, "trello", "conn-revoked", true);
      grant(setup.agentId, owner, "conn-revoked", ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER"]);
      // Connected but granted to no agent.
      connect(owner, "gmail", "conn-gmail");
      const trelloLook = await (await call("/api/onboarding/looks", { app: "trello" })).json();
      const gmailLook = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
      expect((await messages(trelloLook.channelId))[0].payload.text).toBe(firstLookRequest(trello));
      expect((await messages(gmailLook.channelId))[0].payload.text).toBe(firstLookRequest(gmail));
    });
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
    expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(1);
  });

  it("creates one working chat per app when looks for the same app arrive together", async () => {
    await call("/api/onboarding/agent", agentInput);
    const answers = await Promise.all([
      call("/api/onboarding/looks", { app: "gmail" }),
      call("/api/onboarding/looks", { app: "gmail" }),
      call("/api/onboarding/looks", { app: "trello" }),
    ]);
    const [x, y, z] = await Promise.all(answers.map((a) => a.json()));
    expect(y).toEqual(x);
    expect(z.channelId).not.toBe(x.channelId);
    expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(2);
    expect(await messages(x.channelId)).toHaveLength(1);
    expect(await messages(z.channelId)).toHaveLength(1);
  });

  it("runs each app's request independently: one still posting does not hold another", async () => {
    await call("/api/onboarding/agent", agentInput);
    const post = holdNext((url, method) => url.pathname === "/api/events" && method === "POST");
    const trelloLook = call("/api/onboarding/looks", { app: "trello" });
    await post.at;
    const gmailLook = await call("/api/onboarding/looks", { app: "gmail" });
    expect(gmailLook.status).toBe(200);
    const gmailChat = (await gmailLook.json()).channelId;
    expect(await messages(gmailChat)).toHaveLength(1);
    post.release();
    const trelloChat = (await (await trelloLook).json()).channelId;
    expect(trelloChat).not.toBe(gmailChat);
    expect(await messages(trelloChat)).toHaveLength(1);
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
    expect(all.find((c) => c.id === theirChat)?.name).toBe("First look at Gmail with Robin-Helper");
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
    /** Creates the agent and asks for a look at each app; answers the main chat, each app's working chat and request id. */
    const lookAt = async (...apps: string[]) => {
      const setup = await (await call("/api/onboarding/agent", agentInput)).json();
      const requests: Record<string, string> = {};
      const chats: Record<string, string> = {};
      for (const app of apps) {
        const look = await (await call("/api/onboarding/looks", { app })).json();
        requests[app] = look.requestId;
        chats[app] = look.channelId;
      }
      return { setup, chats, requests };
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
    /** The stored working chat of an app's look (null once deleted). */
    const lookChannel = (app: string) =>
      (product.store.db.prepare("SELECT channel_id FROM product_onboarding_looks WHERE app=?").get(app) as { channel_id: string | null } | undefined)
        ?.channel_id;
    /** Moves an app's request (or every request) back in time. */
    const age = (ms: number, app?: string) =>
      product.store.db.prepare(`UPDATE product_onboarding_looks SET created_at=created_at-?${app ? " WHERE app=?" : ""}`).run(...(app ? [ms, app] : [ms]));

    it("answers 409 before the agent exists", async () => {
      expect((await call("/api/onboarding/canvas", {})).status).toBe(409);
    });

    it("builds a private canvas with the main chat first, then one chat per finding", async () => {
      const { setup, chats } = await lookAt("trello", "miro");
      await agentSays(chats.trello, finding("trello", trelloChat));
      await agentSays(chats.miro, `Here it is:\n${finding("miro", null)}`);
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
      // Both looks are done, so both working chats are gone.
      expect(await exists(chats.trello)).toBe(false);
      expect(await exists(chats.miro)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
      expect(lookChannel("miro")).toBeNull();
    });

    it("reads each app's finding from its own chat only", async () => {
      const { chats } = await lookAt("trello", "miro");
      // Trello's object posted in Miro's chat is not Trello's finding.
      await agentSays(chats.miro, finding("trello", trelloChat));
      const built = await build();
      expect(built.chatIds).toEqual([]);
      expect(await exists(chats.trello)).toBe(true);
      expect(await exists(chats.miro)).toBe(true);
    });

    it("homes each placed chat in the area", async () => {
      const { setup, chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
      const built = await build();
      const [area] = product.store.canvases.areas(built.canvasId!);
      for (const chat of [setup.channelId, ...built.chatIds])
        expect(product.store.canvasContext.home(chat)).toEqual({ canvasId: built.canvasId, areaId: area.id });
    });

    it("names a finding chat <title> (<first name>) when its title is taken", async () => {
      const { chats } = await lookAt("trello");
      expect((await call("/api/channels", { name: trelloChat.title, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(chats.trello, finding("trello", trelloChat));
      listed = 0;
      const built = await build();
      // The marker is looked up once before the creates and once after, not once per name tried.
      expect(listed).toBe(2);
      expect(built.chatIds).toHaveLength(1);
      expect((await allChannels()).find((c) => c.id === built.chatIds[0])?.name).toBe(`${trelloChat.title} (Owner)`);
      expect(await messages(built.chatIds[0])).toEqual([expect.objectContaining({ source: "agent:Robin-Agent", payload: { text: trelloChat.opener } })]);
      expect(await exists(chats.trello)).toBe(false);
    });

    it("falls back to a short random suffix, never a count of other members' chats", async () => {
      const { chats } = await lookAt("trello");
      for (const name of [trelloChat.title, `${trelloChat.title} (Owner)`])
        expect((await call("/api/channels", { name, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(chats.trello, finding("trello", trelloChat));
      const built = await build();
      const name = (await allChannels()).find((c) => c.id === built.chatIds[0])?.name;
      expect(name).toMatch(/^Launch card is overdue \([0-9a-z]{4}\)$/);
    });

    it("keeps a suffixed name within the 60-character title cap", async () => {
      const long = { ...trelloChat, title: `${"Quarterly roadmap review ".repeat(3)}due`.slice(0, 60) };
      const { chats } = await lookAt("trello");
      expect((await call("/api/channels", { name: long.title, visibility: "PRIVATE" })).status).toBeLessThan(300);
      await agentSays(chats.trello, finding("trello", long));
      const built = await build();
      const name = (await allChannels()).find((c) => c.id === built.chatIds[0])!.name;
      expect(name.length).toBeLessThanOrEqual(60);
      expect(name.endsWith(" (Owner)")).toBe(true);
      expect(long.title.startsWith(name.slice(0, -" (Owner)".length))).toBe(true);
    });

    it("gives two apps with the same chat title distinct chats", async () => {
      const { chats } = await lookAt("trello", "miro");
      await agentSays(chats.trello, finding("trello", trelloChat));
      await agentSays(chats.miro, finding("miro", { ...trelloChat, opener: "The launch board on Miro has open stickies." }));
      const built = await build();
      expect(built.chatIds).toHaveLength(2);
      const names = built.chatIds.map((id) => allChannels().then((all) => all.find((c) => c.id === id)?.name));
      expect(await Promise.all(names)).toEqual([trelloChat.title, `${trelloChat.title} (Owner)`]);
    });

    it("keeps an app's working chat while its finding chat cannot be made, until ten minutes have passed", async () => {
      const { chats } = await lookAt("trello", "miro");
      refuse = (name) => name.startsWith(trelloChat.title);
      await agentSays(chats.trello, finding("trello", trelloChat));
      await agentSays(chats.miro, finding("miro", null));
      expect((await build()).chatIds).toEqual([]);
      expect(await exists(chats.trello)).toBe(true);
      // Miro's look is done on its own.
      expect(await exists(chats.miro)).toBe(false);
      age(600001, "trello");
      await build();
      expect(await exists(chats.trello)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
    });

    it("posts each opener once as the agent", async () => {
      const { chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
      const { chatIds } = await build();
      await build();
      const sent = await messages(chatIds[0]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ source: "agent:Robin-Agent", payload: { text: trelloChat.opener } });
    });

    it("building the canvas twice returns the same canvas and chats", async () => {
      const { chats } = await lookAt("trello", "gmail");
      await agentSays(chats.trello, finding("trello", trelloChat));
      const [first, second] = await Promise.all([build(), build()]);
      const third = await build();
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_canvases").get()).toEqual({ n: 1 });
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding)).toHaveLength(1);
      expect(product.store.canvases.cards(first.canvasId!)).toHaveLength(2);
    });

    it("recovers a finding chat whose create response was lost", async () => {
      const { chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
      lose = "/api/channels";
      const built = await build();
      expect(lose).toBe("");
      expect(built.chatIds).toHaveLength(1);
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding).map((c) => c.id)).toEqual(built.chatIds);
    });

    it("deletes each app's working chat once that app is done, while another app is still looking", async () => {
      const { setup, chats } = await lookAt("gmail", "trello");
      await agentSays(chats.gmail, finding("gmail", null));
      await call("/api/onboarding/step", { step: "done" });
      const early = await build();
      expect(early.chatIds).toEqual([]);
      expect(cardOrder(early.canvasId!)).toEqual([setup.channelId]);
      // Gmail answered: its chat is gone. Trello is still looking: its chat stays.
      expect(await exists(chats.gmail)).toBe(false);
      expect(lookChannel("gmail")).toBeNull();
      expect(await exists(chats.trello)).toBe(true);
      expect(lookChannel("trello")).toBe(chats.trello);
      // A late finding joins the canvas on the next visit, and its chat goes then.
      await agentSays(chats.trello, finding("trello", trelloChat));
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      const chat = (product.store.db.prepare("SELECT chat_channel_id FROM product_onboarding_looks WHERE app='trello'").get() as { chat_channel_id: string | null }).chat_channel_id;
      expect(chat).toBeTruthy();
      expect(cardOrder(early.canvasId!)).toEqual([setup.channelId, chat]);
      expect(await messages(chat!)).toHaveLength(1);
      expect(await exists(chats.trello)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
      expect(await build()).toEqual({ ...early, chatIds: [chat] });
    });

    it("catches up on a visit only while some look still has a working chat", async () => {
      const { chats, requests } = await lookAt("gmail", "trello");
      await agentSays(chats.gmail, finding("gmail", null));
      await call("/api/onboarding/step", { step: "done" });
      enginePaths = [];
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      // Trello's working chat is read; Gmail's is not read twice once it is done.
      expect(enginePaths.some((p) => p === "GET /api/events")).toBe(true);
      expect(lookChannel("gmail")).toBeNull();
      await turnEnded(chats.trello, requests.trello);
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      expect(lookChannel("trello")).toBeNull();
      // No look row has a working chat any more: a visit makes no engine call for the looks.
      enginePaths = [];
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      expect(enginePaths).toEqual(["GET /api/auth/me"]);
    });

    it("deletes an app's working chat after its turn ended without a finding", async () => {
      const { chats, requests } = await lookAt("trello");
      await turnEnded(chats.trello, requests.trello);
      const built = await build();
      expect(built.chatIds).toEqual([]);
      expect(await exists(chats.trello)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
    });

    it("keeps an app's working chat while its look is still running, until its own give-up", async () => {
      const { chats } = await lookAt("trello", "gmail");
      await build();
      expect(await exists(chats.trello)).toBe(true);
      expect(await exists(chats.gmail)).toBe(true);
      // Ten minutes after Trello's own request, Trello's look has given up; Gmail's newer one has not.
      age(600001, "trello");
      await build();
      expect(await exists(chats.trello)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
      expect(await exists(chats.gmail)).toBe(true);
      expect(lookChannel("gmail")).toBe(chats.gmail);
    });

    it("keeps an app's working chat while its look request is still on its way", async () => {
      await call("/api/onboarding/agent", agentInput);
      const post = holdNext((url, method) => url.pathname === "/api/events" && method === "POST");
      const look = call("/api/onboarding/looks", { app: "trello" });
      await post.at;
      const working = lookChannel("trello")!;
      expect(working).toBeTruthy();
      // Even long past give-up, a request still posting keeps its chat.
      age(600001, "trello");
      // Connect an app, then Skip at once: the finish must not take the chat the request is about to land in.
      await call("/api/onboarding/step", { step: "done" });
      await build();
      expect(await exists(working)).toBe(true);
      expect(lookChannel("trello")).toBe(working);
      post.release();
      expect((await look).status).toBe(200);
      await build();
      expect(await exists(working)).toBe(true);
    });

    it("keeps a working chat whose request never went out until ten minutes have passed", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel("trello")!;
      expect(working).toBeTruthy();
      expect(lookRows()).toEqual([{ app: "trello", request_id: "", channel_id: working }]);
      await build();
      expect(await exists(working)).toBe(true);
      age(600001);
      await build();
      expect(await exists(working)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
    });

    it("asks again in the same working chat after a request that never went out", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel("trello")!;
      const retry = await (await call("/api/onboarding/looks", { app: "trello" })).json();
      expect(retry.channelId).toBe(working);
      expect((await messages(working)).map((m) => m.id)).toEqual([retry.requestId]);
      expect((await channels()).filter((c) => c.metadata?.nestFirstLook)).toHaveLength(1);
    });

    it("gives a retried request that never went out its own ten minutes, in a new chat when the old one was cleaned up", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      const first = lookChannel("trello")!;
      age(600001);
      failing = null;
      await build();
      expect(await exists(first)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const second = lookChannel("trello")!;
      expect(second).toBeTruthy();
      expect(second).not.toBe(first);
      await build();
      expect(await exists(second)).toBe(true);
    });

    it("keeps the row of a request that went out while its never-posted chat was being deleted", async () => {
      await call("/api/onboarding/agent", agentInput);
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel("trello")!;
      age(600001);
      const removal = holdNext((url, method) => url.pathname === `/api/channels/${working}` && method === "DELETE");
      const building = build();
      await removal.at;
      // The retry posts into the chat while its delete is on the way.
      const retry = await (await call("/api/onboarding/looks", { app: "trello" })).json();
      expect(retry.channelId).toBe(working);
      removal.release();
      await building;
      // The row is not marked done: it keeps its chat id and request, so a later build reads (and in time clears) it.
      expect(lookRows()).toEqual([{ app: "trello", request_id: retry.requestId, channel_id: working }]);
    });

    it("clears a given-up working chat that is already gone", async () => {
      const { chats } = await lookAt("trello");
      expect((await product.app.request(`/api/channels/${chats.trello}`, { method: "DELETE", headers })).status).toBeLessThan(300);
      age(600001);
      await build();
      expect(lookChannel("trello")).toBeNull();
    });

    it("keeps an app's working chat when its request lands while the build runs", async () => {
      await call("/api/onboarding/agent", agentInput);
      // Trello's first request never went out, long ago; Gmail's look is still running.
      failing = (url, method) => url.pathname === "/api/events" && method === "POST";
      expect((await call("/api/onboarding/looks", { app: "trello" })).status).toBe(502);
      failing = null;
      const working = lookChannel("trello")!;
      age(600001, "trello");
      const gmailLook = await (await call("/api/onboarding/looks", { app: "gmail" })).json();
      const read = holdNext((url, method) => url.pathname === "/api/events" && method === "GET");
      const building = build();
      await read.at;
      // Trello is asked again while the build reads Gmail's chat.
      const retry = await call("/api/onboarding/looks", { app: "trello" });
      expect(retry.status).toBe(200);
      read.release();
      await building;
      expect(await exists(working)).toBe(true);
      expect(lookChannel("trello")).toBe(working);
      expect(await exists(gmailLook.channelId)).toBe(true);
    });

    it("keeps findings it could not read until twice the give-up time", async () => {
      const { chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
      const reads: Match = (url, method) => url.pathname === "/api/events" && method === "GET";
      age(600001);
      failing = reads;
      await build();
      failing = null;
      expect(await exists(chats.trello)).toBe(true);
      expect(lookChannel("trello")).toBe(chats.trello);
      age(600000);
      failing = reads;
      await build();
      failing = null;
      expect(await exists(chats.trello)).toBe(false);
      expect(lookChannel("trello")).toBeNull();
    });

    it("without the canvas, still creates the finding chats and answers canvasId null", async () => {
      product.store.close();
      product = makeProduct({ canvasEnabled: false });
      const { chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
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
      const { setup, chats } = await lookAt("trello");
      await agentSays(chats.trello, finding("trello", trelloChat));
      const built = await build();
      expect(built.chatIds).toEqual([]);
      expect((await allChannels()).filter((c) => c.metadata?.nestFirstLookFinding)).toHaveLength(0);
      expect(cardOrder(built.canvasId!)).toEqual([setup.channelId]);
    });

    it("summary never fails when the catch-up throws", async () => {
      const { chats } = await lookAt("trello");
      await call("/api/onboarding/step", { step: "done" });
      product.store.db.exec("ALTER TABLE product_onboarding_looks RENAME TO product_onboarding_looks_gone");
      const res = await call("/api/onboarding/summary");
      expect(res.status).toBe(200);
      expect((await res.json()).setup.name).toBe("Robin-Agent");
      expect(await exists(chats.trello)).toBe(true);
    });
  });
});
