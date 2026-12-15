// First-day onboarding in a real browser: a real engine, the Nest gateway, the user UI, and a
// test-only Composio transport. No provider, Google or model call leaves this process.
import { chromium, type Browser, type Locator, type Page } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { AgentCharacterSchema, ONBOARDING_APPS, areaFor, cardCentre, toolsForAbilities, type CanvasBoard } from "../../packages/schemas/src/index";
import { createEngine } from "./engine";
import { createComposioProvider } from "../../apps/api/src/integrations/composio";
import { createOrgOpsClient } from "../../packages/orgops-client/src/index";
import { createApp } from "../../apps/api/src/app";

const PORT = 5331;
const BASE = `http://127.0.0.1:${PORT}`;
const PROVIDER = "https://connect.composio.dev";
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
/** Step 3's read interval (FIRST_LOOK_POLL_MS in the user UI's first-look-state, which can't load outside Vite). */
const FIRST_LOOK_POLL_MS = 3000;

const dir = mkdtempSync(join(tmpdir(), "nest-first-day-browser-"));
const screenshots = mkdtempSync(join(tmpdir(), "nest-first-day-screenshots-"));
/** Set to record the desktop new-member run as a video in the screenshots folder (for a PR). */
const recordVideo = process.env.NEST_FIRST_DAY_VIDEO === "1";
const CUSTOM_HEX = "#ff4fa3";

/**
 * An in-page frame recorder (plain JS, so no transpiled helpers leak into the page). While
 * `window.__rec.on` it logs every animation frame: the step frames, the shared portrait, the wires,
 * the running animations and the sheet. `sessionStorage["nest-rec"]` keeps it on across the provider
 * sign-in's page loads.
 */
const RECORDER = `(() => {
  const rec = window.__rec = { on: sessionStorage.getItem("nest-rec") === "1", frames: [] };
  const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const opacityOf = el => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  // Up to and including the step: leaves out the window's own opening fade, which fades everything together.
  const stepOpacityOf = el => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { o *= Number(getComputedStyle(n).opacity); if (n.dataset.firstDayStep) break; } return o; };
  const named = el => !el ? "" : typeof el.className === "string" ? el.className : el.className && el.className.baseVal || el.tagName;
  const tick = t => {
    if (rec.on) {
      const root = document.querySelector(".first-day");
      const backdrop = document.querySelector(".first-day-sheet-backdrop");
      const sheet = document.querySelector(".first-day-sheet");
      rec.frames.push({
        t,
        steps: [...document.querySelectorAll("[data-first-day-step]")].map(el => ({ step: el.dataset.firstDayStep, opacity: Number(getComputedStyle(el).opacity), transform: getComputedStyle(el).transform })),
        portraits: [...document.querySelectorAll("[data-layout-id]")].map(el => ({ step: el.closest("[data-first-day-step]")?.dataset.firstDayStep ?? null, ...box(el), parent: box(el.parentElement), opacity: opacityOf(el), stepOpacity: stepOpacityOf(el), visibility: getComputedStyle(el).visibility, onTop: (() => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return Boolean(hit && el.contains(hit)); })() })),
        wires: [...document.querySelectorAll("path[data-app]")].map(p => ({ app: p.dataset.app, d: Boolean(p.getAttribute("d")), live: p.dataset.live === "true", drawing: p.classList.contains("is-drawing") })),
        bubbles: [...document.querySelectorAll(".first-day-bubble-text")].map(el => ({ ...box(el), opacity: opacityOf(el) })),
        animations: document.getAnimations().map(a => ({
          kind: a.constructor.name, name: a.animationName || a.transitionProperty || "", target: named(a.effect && a.effect.target),
          duration: a.effect ? a.effect.getComputedTiming().duration : null, delay: a.effect ? a.effect.getTiming().delay : 0,
          props: [...new Set((a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : []).flatMap(k => Object.keys(k).filter(key => !["offset", "computedOffset", "easing", "composite"].includes(key))))],
          playState: a.playState })),
        scrollTop: root ? root.scrollTop : null,
        backdrop: backdrop ? box(backdrop) : null,
        sheet: sheet ? box(sheet) : null,
        viewport: { w: innerWidth, h: innerHeight },
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // WCAG contrast of an element's colour property against the first opaque background behind it (see contrastOf).
  window.__contrast = (element, property, behind) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = css => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "rgba(0, 0, 0, 0)";
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const d = context.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const layers = [];
    for (let node = behind === "parent" ? element.parentElement : element; node; node = node.parentElement) {
      const layer = rgba(getComputedStyle(node).backgroundColor);
      if (layer[3] > 0) layers.push(layer);
      if (layer[3] >= 1) break;
    }
    const background = layers.reduceRight((under, top) => over(top, under), [255, 255, 255, 1]);
    const foreground = over(rgba(getComputedStyle(element).getPropertyValue(property)), background);
    const luminance = c => {
      const [r, g, b] = c.slice(0, 3).map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    const hex = c => "#" + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
    return { ratio: (light + 0.05) / (dark + 0.05), foreground: hex(foreground), background: hex(background) };
  };
  // True when no finite animation or transition is running; the endless wire pulses never finish, so they don't count.
  window.__still = () => document.getAnimations().every(a => a.playState !== "running" || !(a.effect && Number.isFinite(a.effect.getComputedTiming().endTime)));
})();`;
type Box = { x: number; y: number; w: number; h: number };
type Frame = {
  t: number;
  steps: { step: string; opacity: number; transform: string }[];
  /** `parent` is the portrait's wrapper, which Motion never moves: a portrait off its wrapper's box is mid-flight. */
  portraits: (Box & { step: string | null; parent: Box; opacity: number; stepOpacity: number; visibility: string; onTop: boolean })[];
  wires: { app: string; d: boolean; live: boolean; drawing: boolean }[];
  bubbles: (Box & { opacity: number })[];
  animations: { kind: string; name: string; target: string; duration: number | string | null; delay: number; props: string[]; playState: string }[];
  scrollTop: number | null;
  backdrop: Box | null;
  sheet: Box | null;
  viewport: { w: number; h: number };
};
/** What the browser checks measured (traces, timings), saved as measured.json beside the screenshots for review. */
const measured: Record<string, unknown> = {};

// ---- Test-only Composio transport: auth configs for the nine catalogue toolkits and one fallback-only toolkit, accounts per member.
const toolkitNames: Record<string, string> = {
  gmail: "Gmail", googledrive: "Google Drive", googlecalendar: "Google Calendar", googlesheets: "Google Sheets",
  slack: "Slack", trello: "Trello", miro: "Miro", fathom: "Fathom", loomio: "Loomio", notion: "Notion",
};
/** Notion has no catalogue entry, so its card is the read-only fallback: only the `readOnlyHint` tool is granted. */
const NOTION_TOOLS = { NOTION_SEARCH: ["readOnlyHint"], NOTION_CREATE_PAGE: ["createHint"] } as Record<string, string[]>;
const authConfigs = Object.fromEntries(Object.keys(toolkitNames).map(slug => [slug, `test-config-${slug}`]));
const toolkitOf = new Map<string, string>([
  ...ONBOARDING_APPS.flatMap(app => app.abilities.flatMap(ability => ability.tools.map(tool => [tool, app.id] as const))),
  ...Object.keys(NOTION_TOOLS).map(tool => [tool, "notion"] as const),
]);
type Account = { id: string; user_id: string; toolkit: string; status: string };
const accounts: Account[] = [];
const links = new Map<string, { user_id: string; toolkit: string }>();
const linked: string[] = [];
/** What the next hosted sign-in does: "failed" once, then back to "success". */
let nextOutcome: "success" | "failed" = "success";
const accountView = (a: Account) => ({ id: a.id, user_id: a.user_id, toolkit: { slug: a.toolkit }, status: a.status });
const toolView = (slug: string) => ({ slug, name: slug, description: "Test-only action.", toolkit: { slug: toolkitOf.get(slug) }, tags: NOTION_TOOLS[slug] ?? [], input_parameters: { type: "object" } });
const composio = {
  apiKey: "test-only-key",
  instanceId: "test",
  callbackUrl: "https://nest.example/onboarding",
  authConfigs,
  fetch: (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v3.1", "");
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path === "/connected_accounts/link") {
      const toolkit = Object.entries(authConfigs).find(([, id]) => id === body.auth_config_id)?.[0];
      assert(toolkit, "Link uses a configured auth config");
      const id = String(links.size + 1);
      links.set(id, { user_id: body.user_id, toolkit });
      linked.push(toolkit);
      return Response.json({ redirect_url: `${PROVIDER}/link/${id}` });
    }
    if (path === "/connected_accounts") {
      const users = (url.searchParams.get("user_ids") ?? "").split(",");
      return Response.json({ items: accounts.filter(a => users.includes(a.user_id)).map(accountView), next_cursor: null });
    }
    const revoke = path.match(/^\/connected_accounts\/([^/]+)\/revoke$/);
    if (revoke) {
      const a = accounts.find(candidate => candidate.id === revoke[1]);
      if (a) a.status = "REVOKED";
      return Response.json({ ok: true });
    }
    const one = path.match(/^\/connected_accounts\/([^/]+)$/);
    if (one) {
      const a = accounts.find(candidate => candidate.id === one[1]);
      return a ? Response.json(accountView(a)) : Response.json({ error: { slug: "NotFound" } }, { status: 404 });
    }
    const kit = path.match(/^\/toolkits\/([^/]+)$/);
    if (kit && toolkitNames[kit[1]]) return Response.json({ slug: kit[1], name: toolkitNames[kit[1]], meta: { description: "Test-only app." } });
    if (path === "/toolkits") return Response.json({ items: Object.entries(toolkitNames).map(([slug, name]) => ({ slug, name, description: "Test-only app." })), next_cursor: null });
    if (path === "/tools") {
      const toolkit = url.searchParams.get("toolkit_slug");
      const items = [...toolkitOf].filter(([, owner]) => owner === toolkit).map(([slug]) => toolView(slug));
      return Response.json({ items, next_cursor: null, total_items: items.length });
    }
    const tool = path.match(/^\/tools\/([^/]+)$/);
    if (tool && toolkitOf.has(tool[1])) return Response.json(toolView(tool[1]));
    throw Error("Unexpected test transport call: " + path);
  }) as typeof fetch,
};

// ---- Real engine and Nest gateway.
const previousRoot = process.env.ORGOPS_PROJECT_ROOT;
process.env.ORGOPS_PROJECT_ROOT = dir;
process.env.ORGOPS_MASTER_KEY = Buffer.alloc(32, 171).toString("base64");
const engine = createEngine({
  dbPath: join(dir, "engine.sqlite"), dataDir: dir, adminUser: "owner", adminPass: "test-password", runnerToken: "test-runner",
});
if (previousRoot === undefined) delete process.env.ORGOPS_PROJECT_ROOT;
else process.env.ORGOPS_PROJECT_ROOT = previousRoot;
const orgops = createOrgOpsClient("http://engine", (async (url, init) => engine.app.fetch(new Request(url, init))) as typeof fetch);
const productConfig = {
  connections: createComposioProvider(composio),
  connectionEngineToken: "test-runner",
  personalAgent: { modelId: "test-model", runnerId: "test-runner", workspaceRoot: join(dir, "personal") },
  onboardingApps: [...ONBOARDING_APPS.map(app => app.id), "notion"],
  orgops,
};
/** The default config: flows (the canvas flag) off, so the first look has no routines panel. */
const product = createApp({ ...productConfig, dbPath: join(dir, "product.sqlite") });
/**
 * The same instance with flows on, for the routines: one store, plus what creating a schedule needs (the Switchyard
 * service agent, created by the SYSTEM-role NestSystem agent, in its own workspace root).
 */
const withFlows = createApp({
  ...productConfig, store: product.store, canvasEnabled: true,
  switchyardName: "Switchyard", switchyardCreator: "NestSystem", switchyardWorkspaceRoot: join(dir, "switchyard"),
});
type ProductApp = typeof product;

const json = { "content-type": "application/json" };
const post = (path: string, body: unknown, headers: Record<string, string>) =>
  product.app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
const getJson = async (path: string, headers: Record<string, string>, on: ProductApp = product) => {
  const response = await on.app.request(path, { headers });
  assert(response.ok, `${path} answers ${response.status}`);
  return response.json() as Promise<any>;
};
async function signIn(username: string, password: string) {
  const login = await post("/api/auth/login", { username, password }, json);
  assert(login.ok, `${username} signs in`);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  return { cookie, ...json };
}

type EventLike = { id: string; type: string; source: string; payload?: { text?: string; inReplyTo?: string } };
const runnerHeaders = { "x-nest-runner-token": "test-runner", ...json };
const eventsPath = (channelId: string) => `/api/events?channelId=${encodeURIComponent(channelId)}&type=message.created&order=desc&limit=50`;

type ChannelLike = { id: string; name: string; ownerHumanId?: string; visibility?: string; metadata?: { nestFirstLook?: string; app?: string; nestFirstLookFinding?: string } };
/** The member's personal agent row: its id marks the working chats, and its main chat goes first on the canvas. */
const setupOf = (agentName: string) =>
  product.store.db.prepare("SELECT id, channel_id FROM product_personal_agents WHERE name=?").get(agentName) as { id: string; channel_id: string };
const channelsOf = async (headers: Record<string, string>) => await getJson("/api/channels?includeArchived=1", headers) as ChannelLike[];
/** The member's hidden working chats, one per app asked about ("First look at <app> with <agent>"), read through the engine API. */
async function workingChatsOf(agentName: string, headers: Record<string, string>) {
  const { id } = setupOf(agentName);
  return (await channelsOf(headers)).filter(channel => channel.metadata?.nestFirstLook === id);
}
/** The member's hidden working chat for one app, or null once it is gone. */
async function workingChatOf(agentName: string, app: string, headers: Record<string, string>) {
  const found = (await workingChatsOf(agentName, headers)).filter(channel => channel.metadata?.app === app);
  assert(found.length <= 1, `One ${app} working chat for ${agentName} (${found.map(channel => channel.name).join(", ")})`);
  return found[0] ?? null;
}
/** The chat opened for an app's finding, marked `<setup id>:<app>`, or null. */
async function findingChatOf(agentName: string, app: string, headers: Record<string, string>) {
  const marker = `${setupOf(agentName).id}:${app}`;
  return (await channelsOf(headers)).find(channel => channel.metadata?.nestFirstLookFinding === marker) ?? null;
}
/** A chat's messages, oldest first. */
async function messagesIn(channelId: string, headers: Record<string, string>) {
  return (await getJson(eventsPath(channelId), headers) as EventLike[]).filter(event => event.type === "message.created").reverse() as (EventLike & { payload: { text: string } })[];
}
/** The look requests in a working chat, by app: the member's messages that open with "First look at <App> (app id: <id>)". */
async function lookRequestsIn(channelId: string, headers: Record<string, string>) {
  const requests: Record<string, (EventLike & { payload: { text: string } })[]> = {};
  for (const event of await messagesIn(channelId, headers)) {
    const app = event.source.startsWith("human:") ? (event.payload?.text ?? "").match(/^First look at .+ \(app id: ([a-z]+)\)/)?.[1] : undefined;
    if (app) (requests[app] ??= []).push(event);
  }
  return requests;
}
/**
 * Waits for the look request for `app` in that app's own working chat and checks it is the chat's only request. The
 * request names the way in: the member's connection for the app and the tools granted on it.
 */
async function lookRequested(agentName: string, app: string, headers: Record<string, string>) {
  const found = await until(async () => {
    const chat = await workingChatOf(agentName, app, headers);
    const requests = chat ? await lookRequestsIn(chat.id, headers) : {};
    return chat && requests[app] ? { chat, requests } : null;
  }, `${agentName}'s look at ${app} is requested in its working chat`);
  const name = ONBOARDING_APPS.find(candidate => candidate.id === app)?.name ?? toolkitNames[app];
  assert.equal(found.chat.name, `First look at ${name} with ${agentName}`, "The working chat is named for the app and the agent");
  assert.equal(found.chat.visibility, "PRIVATE", "The working chat is private");
  assert.deepEqual(Object.keys(found.requests), [app], `Only ${app} is asked in its working chat`);
  assert.equal(found.requests[app].length, 1, `One request for ${app}`);
  const text = found.requests[app][0].payload.text;
  assert(text.startsWith(`First look at ${name} (app id: ${app}).`), `The request names ${name}`);
  const connection = (await getJson("/api/integrations/connections", headers)).items.find((item: { toolkit: string }) => item.toolkit === app);
  const granted = (await grantsOf(agentName, headers)).find(grant => grant.connectionId === connection?.id);
  if (granted?.tools.length) {
    assert(text.includes(`node SKILL_DIR/scripts/connections.mjs execute ${granted.connectionId} TOOL < args.json`), `The ${name} request names its connection`);
    for (const tool of granted.tools) assert(text.includes(tool), `The ${name} request lists ${tool}`);
  }
  return { chatId: found.chat.id, requestId: found.requests[app][0].id };
}
/** The starter canvas as the member's board, with the cards that sit in the `Me & <agent>` area. */
async function starterBoard(canvasId: string, agentName: string, headers: Record<string, string>) {
  const board = await getJson(`/api/canvases/${canvasId}/board`, headers, withFlows) as CanvasBoard;
  const area = board.areas.find(candidate => candidate.title === `Me & ${agentName}`);
  const inArea = area ? board.cards.filter(card => areaFor(cardCentre(card), board.areas)?.id === area.id) : [];
  // Row by row, left to right: the order the cards were laid out in.
  inArea.sort((a, b) => a.y - b.y || a.x - b.x);
  return { board, area, inArea: inArea.map(card => card.channelId) };
}

/** Polls `check` until it returns something other than null (or false), for up to `timeout` ms. */
async function until<T>(check: () => Promise<T | null | false>, label: string, timeout = 10000): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value !== null && value !== false) return value;
    assert(Date.now() < deadline, `${label} (within ${timeout} ms)`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** The agent's answers, as each look request asks for them: one JSON object per app. */
const TRELLO_LOOK = {
  app: "trello", headline: "Three cards are due this week", detail: "Launch checklist, pricing page copy and the Q1 review.",
  chat: { title: "Cards due this week", opener: "Three of your Trello cards are due this week: the launch checklist, the pricing page copy and the Q1 review. Shall we plan them?" },
};
const GMAIL_LOOK = { app: "gmail", headline: "Nothing urgent", detail: "No email needs you in the next few days.", chat: null };
const MIRO_LOOK = {
  app: "miro", headline: "A board is waiting on your comments", detail: "The launch retro board from ops@example.com has two open questions for you.",
  chat: { title: "Launch retro questions", opener: "The launch retro board has two open questions for you. Shall we go through them?" },
};
/** The trello answer as an agent sometimes sends it: prose, then the JSON inside a raw event envelope. */
const TRELLO_ENVELOPED = `Quick glance done. ${JSON.stringify({ turnStatus: "WORK_FULLY_COMPLETE", type: "message.created", payload: { text: JSON.stringify(TRELLO_LOOK) } })}`;
const FILLER = "Hey 👋 I'm up and running. Let me check what I can see.";

const uiRequire = createRequire(join(process.cwd(), "apps/user-ui/package.json"));
const viteCli = join(dirname(uiRequire.resolve("vite/package.json")), "bin/vite.js");
const server = spawn(process.execPath, [viteCli, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  cwd: join(process.cwd(), "apps/user-ui"), stdio: "pipe",
});
server.stderr.on("data", chunk => process.stderr.write(chunk));
let heartbeat: ReturnType<typeof setInterval> | undefined;

try {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Vite timeout")), 20000);
    server.stdout.on("data", chunk => { if (chunk.toString().includes(String(PORT))) { clearTimeout(timeout); resolve(); } });
    server.on("error", reject);
  });

  const owner = await signIn("owner", "test-password");
  assert((await post("/api/models", { id: "test-model", provider: "openrouter", modelName: "test-only", enabled: true }, owner)).ok);
  const runner = { "x-nest-runner-token": "test-runner", ...json };
  assert((await post("/api/runners/register", { existingRunnerId: "test-runner", displayName: "Test runner" }, runner)).ok);
  // The engine counts a runner as online for 15 s after its last heartbeat; keep it online like a live runner.
  const beat = () => post("/api/runners/test-runner/heartbeat", {}, runner);
  assert((await beat()).ok, "Runner heartbeat reaches the engine");
  heartbeat = setInterval(() => void beat(), 4000);
  // Nest's SYSTEM-role management agent: the engine takes Switchyard's owner and visibility only from one.
  const system = await post("/api/agents", {
    name: "NestSystem", agentRole: "SYSTEM", modelId: "test-model", workspacePath: join(dir, "NestSystem"), desiredState: "STOPPED",
  }, owner);
  assert.equal(system.status, 201, await system.clone().text());

  async function invite(username: string) {
    assert.equal((await post("/api/humans/invite", { username, tempPassword: "test-password" }, owner)).status, 201);
    engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username=?").run(username);
    return signIn(username, "test-password");
  }
  const setLaunch = (at: number) => product.store.db
    .prepare("UPDATE product_settings SET value_json=? WHERE key='onboarding.launchedAt'").run(String(at));

  /**
   * A member from before launch: an existing personal agent with the old, colourless `moss` look,
   * and Trello connected with two of its four abilities.
   */
  async function existingMember(username: string, agentName: string) {
    const headers = await invite(username);
    const created = await post("/api/onboarding/agent", { name: agentName, character: "moss", color: "lime", brief: "" }, headers);
    assert.equal(created.status, 200);
    assert((await post("/api/onboarding/complete", {}, headers)).ok);
    product.store.db.prepare("UPDATE product_personal_agents SET color=NULL WHERE name=?").run(agentName);
    const restyled = await product.app.request(`/api/agents/${agentName}`, { method: "PATCH", headers, body: JSON.stringify({ icon: "moss" }) });
    assert(restyled.ok, "Old agents carry a colourless icon");
    const me = await getJson("/api/auth/me", headers);
    accounts.push({ id: `account-${agentName}-trello`, user_id: `nest:test:${me.id ?? me.human.id}`, toolkit: "trello", status: "ACTIVE" });
    const connection = (await getJson("/api/integrations/connections", headers)).items.find((item: any) => item.toolkit === "trello");
    const trello = ONBOARDING_APPS.find(app => app.id === "trello")!;
    const saved = await product.app.request(`/api/integrations/agents/${agentName}/grants/${connection.id}`, {
      method: "PUT", headers, body: JSON.stringify({ tools: toolsForAbilities(trello, ["boards", "mine"]) }),
    });
    assert(saved.ok);
    return headers;
  }

  // Members who existed before launch are offered Finish setup; members invited after it get the takeover.
  const before = { desktop: await existingMember("alex@example.com", "Alex-Agent"), mobile: await existingMember("sam@example.com", "Sam-Agent") };
  setLaunch(Date.now() + 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  const after = { desktop: await invite("robin@example.com"), mobile: await invite("kai@example.com") };
  const reduced = { desktop: await invite("lee@example.com"), mobile: await invite("ari@example.com") };
  const waiting = { desktop: await invite("jo@example.com"), mobile: await invite("max@example.com") };
  const unplugged = await invite("noa@example.com");
  const late = await invite("rowan@example.com");

  const browser = await chromium.launch();
  try {
    await newMember(browser, "desktop", after.desktop, "Robin-Agent");
    await newMember(browser, "mobile", after.mobile, "Kai-Agent");
    await lateFinding(browser, late, "Rowan-Agent");
    await memberFromBefore(browser, "desktop", before.desktop, "Alex-Agent");
    await memberFromBefore(browser, "mobile", before.mobile, "Sam-Agent");
    await reducedMotionMember(browser, "desktop", reduced.desktop, "Lee-Agent");
    await reducedMotionMember(browser, "mobile", reduced.mobile, "Ari-Agent");
    await sheetOnArrival(browser, "desktop", waiting.desktop);
    await sheetOnArrival(browser, "mobile", waiting.mobile);
    await nothingPluggedIn(browser, "desktop", unplugged, "Noa-Agent");
  } finally {
    await browser.close();
  }
  console.log(`Real engine; test-only Composio transport; no provider, Google or model call. Screenshots and measured.json: ${screenshots}`);
  console.log("first-day browser checks passed");
} finally {
  writeFileSync(join(screenshots, "measured.json"), JSON.stringify(measured, null, 2));
  if (heartbeat) clearInterval(heartbeat);
  server.kill("SIGTERM");
  product.store.close();
  engine.db.close();
  rmSync(dir, { recursive: true, force: true });
}

type Size = "desktop" | "mobile";

async function openPage(browser: Browser, size: Size, headers: Record<string, string>, options: { reducedMotion?: boolean; video?: boolean; app?: ProductApp } = {}) {
  const served = options.app ?? product;
  const viewport = size === "desktop" ? DESKTOP : MOBILE;
  const context = await browser.newContext({
    viewport,
    ...(options.reducedMotion ? { reducedMotion: "reduce" as const } : {}),
    ...(options.video ? { recordVideo: { dir: screenshots, size: viewport } } : {}),
  });
  await context.addInitScript(RECORDER);
  await context.addCookies([{ name: "nest_session", value: headers.cookie.slice("nest_session=".length), url: BASE, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    const response = await served.app.request(url.pathname + url.search, {
      method: request.method(),
      headers: request.headers(),
      ...(request.postDataBuffer() ? { body: new Uint8Array(request.postDataBuffer()!) } : {}),
    });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  });
  // Composio's hosted sign-in page: approve (or cancel) at once and come back to the callback path.
  await page.route(`${PROVIDER}/**`, async route => {
    const link = links.get(new URL(route.request().url()).pathname.split("/").pop()!);
    assert(link, "The browser opens the link Nest created");
    const back = new URL("/onboarding", BASE);
    if (nextOutcome === "success") {
      const account = { id: `account-${accounts.length + 1}`, user_id: link.user_id, toolkit: link.toolkit, status: "ACTIVE" };
      accounts.push(account);
      back.searchParams.set("status", "success");
      back.searchParams.set("connected_account_id", account.id);
    } else back.searchParams.set("status", "failed");
    nextOutcome = "success";
    await route.fulfill({ status: 302, headers: { location: back.toString() } });
  });
  await page.routeWebSocket("**/ws", socket => socket.close());
  return { page, errors, close: () => context.close() };
}

/** No copy promises approvals that nothing enforces. */
async function noApprovalPromise(page: Page) {
  assert.doesNotMatch(await page.locator("body").innerText(), /ask(s)? you first/i);
}

async function capture(page: Page, size: Size, name: string) {
  await noApprovalPromise(page);
  if (size === "mobile") assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scroll at 390 px`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator("img").evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode().catch(() => undefined))));
  await page.screenshot({ path: join(screenshots, `${name}-${size}.png`), animations: "disabled" });
}

/** A screenshot with animations left running (or as paused), for mid-motion captures. */
async function captureNow(page: Page, size: Size, name: string) {
  await page.screenshot({ path: join(screenshots, `${name}-${size}.png`) });
}

/** Resolves after `count` animation frames. */
function nextFrames(page: Page, count = 2) {
  return page.evaluate(`new Promise(done => { let left = ${count}; const tick = () => (--left <= 0 ? done() : requestAnimationFrame(tick)); requestAnimationFrame(tick); })`);
}

/** Resolves once every running CSS transition (for example brand.css's 160 ms button colours after a theme flip) has finished. */
function transitionsDone(page: Page) {
  return page.evaluate(() => Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => undefined))));
}

/** Sets the theme toggle's `data-theme` (the dark theme is that, not the system setting) and waits out the colour transitions. */
async function setTheme(page: Page, theme: string | undefined) {
  const previous = await page.evaluate(next => {
    const root = document.documentElement, was = root.dataset.theme;
    if (next) root.dataset.theme = next; else delete root.dataset.theme;
    return was;
  }, theme);
  await nextFrames(page);
  await transitionsDone(page);
  return previous;
}

/**
 * The WCAG contrast ratio of an element's `property` colour against the first opaque background behind it,
 * starting at the element itself, or at its parent for an outline (drawn outside the box). Colours go through a
 * 1 px canvas, so any CSS colour syntax (color-mix results included) reads as sRGB. The page side is the recorder's plain-JS `__contrast`, so no transpiled helper leaks into the page.
 */
function contrastOf(locator: Locator, property: "color" | "outline-color" | "border-top-color", behind: "self" | "parent") {
  return locator.evaluate((element, args) => (window as any).__contrast(element, args.property, args.behind) as { ratio: number; foreground: string; background: string },
    { property, behind });
}

/** Asserts a contrast ratio of at least 3 (WCAG non-text and large-text minimum), and records it. */
async function assertContrast(locator: Locator, property: "color" | "outline-color" | "border-top-color", behind: "self" | "parent", label: string) {
  const contrast = await contrastOf(locator, property, behind);
  measured[`contrast: ${label}`] = contrast;
  assert(contrast.ratio >= 3, `${label}: contrast ${contrast.ratio.toFixed(2)} (${contrast.foreground} on ${contrast.background}) is at least 3`);
}

/** Starts the frame recorder; `acrossLoads` keeps it on through a provider sign-in's page loads. */
async function startRecording(page: Page, acrossLoads = false) {
  await page.evaluate(across => {
    const rec = (window as any).__rec;
    rec.frames = [];
    rec.on = true;
    if (across) sessionStorage.setItem("nest-rec", "1");
  }, acrossLoads);
}

async function stopRecording(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const rec = (window as any).__rec;
    rec.on = false;
    sessionStorage.removeItem("nest-rec");
    const frames = rec.frames;
    rec.frames = [];
    return frames;
  });
}

/** Each wire's start, curve end and end against its card's right-centre, the agent column and the portrait's ring, in the wires' coordinates. */
function wireGeometry(page: Page) {
  return page.evaluate(() => {
    const container = document.querySelector(".first-day-connect-body")!.getBoundingClientRect();
    const avatar = document.querySelector(".first-day-avatar")!.getBoundingClientRect();
    const column = document.querySelector(".first-day-agent")!.getBoundingClientRect();
    return [...document.querySelectorAll<SVGPathElement>(".first-day-wires path[data-app]")].map(path => {
      const card = document.querySelector(`.first-day-app[data-app="${path.dataset.app}"] > button`)!.getBoundingClientRect();
      const numbers = (path.getAttribute("d") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
      return {
        app: path.dataset.app!, d: path.getAttribute("d") ?? "", live: path.dataset.live === "true",
        start: { x: numbers[0], y: numbers[1] }, bend: { x: numbers[6], y: numbers[7] },
        end: { x: numbers[numbers.length - 2], y: numbers[numbers.length - 1] },
        card: { x: card.right - container.left, y: card.top + card.height / 2 - container.top },
        avatar: { x: avatar.left + avatar.width / 2 - container.left, y: avatar.top + avatar.height / 2 - container.top, r: avatar.width / 2 },
        columnLeft: column.left - container.left,
      };
    });
  });
}

/** Desktop: one wire per app card, each starting at its card's right edge, bending before the agent column and ending on the portrait's ring (within 4 px). */
async function assertWiresAttached(page: Page, label: string) {
  // Entrances (the cards cascading in, the layer rising) move the cards; the wires follow once they end.
  await page.waitForFunction(() => (window as any).__still(), undefined, { polling: "raf" });
  await nextFrames(page, 3);
  const wires = await wireGeometry(page);
  assert.equal(wires.length, await page.locator(".first-day-app").count(), `${label}: one wire per app card`);
  for (const wire of wires) {
    assert(wire.d, `${label}: the ${wire.app} wire has a shape`);
    const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) <= 4 && Math.abs(a.y - b.y) <= 4;
    assert(near(wire.start, wire.card), `${label}: the ${wire.app} wire starts at its card (${JSON.stringify(wire.start)} vs ${JSON.stringify(wire.card)})`);
    const fromCentre = Math.hypot(wire.end.x - wire.avatar.x, wire.end.y - wire.avatar.y);
    assert(Math.abs(fromCentre - wire.avatar.r) <= 4 && wire.end.x < wire.avatar.x,
      `${label}: the ${wire.app} wire ends on the left of the agent's ring (${JSON.stringify(wire.end)} vs ${JSON.stringify(wire.avatar)})`);
    assert(wire.bend.x <= wire.columnLeft + 1, `${label}: the ${wire.app} wire bends before the agent column (${wire.bend.x} vs ${wire.columnLeft})`);
  }
  return wires;
}

/** Pauses each wire pulse part-way along its wire, so a screenshot shows them mid-trip. */
async function pausePulses(page: Page) {
  const paused = await page.evaluate(() => {
    const pulses = document.getAnimations().filter(a => (a as CSSAnimation).animationName === "first-day-wire-pulse");
    pulses.forEach((animation, index) => {
      animation.pause();
      // The pulse runs 2.6 s and is on the wire for its first 70 %; spread the dashes along their wires.
      animation.currentTime = 2600 * (0.18 + 0.11 * index) + Number(animation.effect!.getTiming().delay ?? 0);
    });
    return pulses.length;
  });
  await nextFrames(page);
  return paused;
}

async function resumePulses(page: Page) {
  await page.evaluate(() => document.getAnimations().forEach(a => { if ((a as CSSAnimation).animationName === "first-day-wire-pulse") a.play(); }));
}

/** Records the hand-over from step 1 to step 2 and checks the portrait travels as one, from the preview to the agent spot. */
async function continueToConnect(page: Page, size: Size, label: string, click: () => Promise<void>, heading: string) {
  const preview = await page.locator(".first-day-preview [data-layout-id]").boundingBox();
  assert(preview, `${label}: the preview portrait is on screen before Continue`);
  await startRecording(page);
  await click();
  await page.getByRole("heading", { name: heading, exact: true }).waitFor();
  // The hand-over lasts 350 ms, and step 1 is removed when it ends: record until only step 2 is left, nothing finite
  // is running and the portrait sits on its wrapper, then a few frames more to catch a second flight.
  await page.waitForFunction(() => {
    const portrait = document.querySelector(".first-day-agent [data-layout-id]");
    if (!portrait?.parentElement || document.querySelectorAll("[data-first-day-step]").length !== 1 || !(window as any).__still()) return false;
    const at = portrait.getBoundingClientRect(), home = portrait.parentElement.getBoundingClientRect();
    return Math.abs(at.x - home.x) <= 1 && Math.abs(at.y - home.y) <= 1;
  });
  await nextFrames(page, 10);
  const frames = await stopRecording(page);
  // Focus moves to the new step's heading, never the leaving one.
  await page.waitForFunction(() => document.activeElement?.id === "first-day-connect-title", undefined, { timeout: 2000 });
  const handOver = frames.filter(frame => frame.portraits.some(portrait => portrait.step === "connect"));
  assert(handOver.length > 3, `${label}: frames recorded during the hand-over`);
  for (const frame of handOver) {
    const shown = frame.portraits.filter(portrait => portrait.visibility !== "hidden" && portrait.opacity > 0.05);
    assert(shown.length <= 1, `${label}: never two portraits at once (${JSON.stringify(frame.portraits)})`);
  }
  const traveller = handOver.map(frame => ({ t: frame.t, scrollTop: frame.scrollTop, ...frame.portraits.find(portrait => portrait.step === "connect")! }));
  const first = traveller[0], last = traveller.at(-1)!;
  const [startSize, endSize] = size === "desktop" ? [176, 136] : [128, 96];
  const lowest = Math.min(...traveller.map(frame => frame.opacity));
  measured[`${label} hand-over`] = {
    preview: { x: preview.x, y: preview.y, w: preview.width },
    frames: traveller.length,
    start: { x: first.x, y: first.y, w: first.w, opacity: first.opacity, scrollTop: first.scrollTop },
    end: { x: last.x, y: last.y, w: last.w, opacity: last.opacity, scrollTop: last.scrollTop },
    lowestOpacity: lowest,
    trace: traveller.slice(0, 40).map(frame => `${Math.round(frame.t - first.t)}ms ${Math.round(frame.x)},${Math.round(frame.y)} w${Math.round(frame.w)} o${frame.opacity.toFixed(2)} s${frame.scrollTop}`),
  };
  assert(Math.abs(last.w - endSize) <= 1, `${label}: the portrait lands at ${endSize} px (${last.w})`);
  // Nothing covers the portrait on its way (its centre is the topmost element), for example the app cards it crosses.
  const covered = traveller.filter(frame => frame.opacity > 0.05 && !frame.onTop);
  assert.equal(covered.length, 0, `${label}: the portrait flies over the page (${covered.map(frame => `${Math.round(frame.t - first.t)} ms at ${Math.round(frame.x)},${Math.round(frame.y)}`).join("; ")})`);
  // Once landed on its wrapper, the portrait stays there: no second flight when step 1 is removed.
  const landed = traveller.findIndex(frame => Math.abs(frame.x - frame.parent.x) <= 1 && Math.abs(frame.y - frame.parent.y) <= 1);
  assert(landed >= 0, `${label}: the portrait lands`);
  for (const frame of traveller.slice(landed))
    assert(Math.abs(frame.x - frame.parent.x) <= 1 && Math.abs(frame.y - frame.parent.y) <= 1,
      `${label}: the portrait stays where it landed (${Math.round(frame.t - first.t)} ms: ${Math.round(frame.x)},${Math.round(frame.y)} vs ${Math.round(frame.parent.x)},${Math.round(frame.parent.y)})`);
  if (!(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches))) {
    assert(Math.abs(first.w - startSize) <= 12, `${label}: the portrait starts at the preview's ${startSize} px (${first.w})`);
    assert(Math.abs(first.x - preview.x) <= 12 && Math.abs(first.y - preview.y) <= 12,
      `${label}: the portrait starts where the preview was (${first.x},${first.y} vs ${preview.x},${preview.y})`);
  } else {
    // Reduced motion: the portrait jumps; wherever it can be seen, it is already at its new spot.
    for (const frame of traveller.filter(frame => frame.opacity > 0.05))
      assert(Math.abs(frame.x - last.x) <= 1 && Math.abs(frame.y - last.y) <= 1 && Math.abs(frame.w - last.w) <= 1,
        `${label}: the portrait jumps (${JSON.stringify(frame)} vs ${JSON.stringify(last)})`);
  }
  return frames;
}

/**
 * The connect step's portrait is simply there from its first frame: fully shown and never off its wrapper
 * (Motion moves only the portrait, so a fly-in shows as the two apart). Layout shifts, such as a web font
 * arriving and rewrapping the heading, move both together.
 */
async function assertPortraitSteady(page: Page, label: string, open: () => Promise<void>) {
  await startRecording(page);
  await open();
  await page.locator(".first-day-agent [data-layout-id]").waitFor();
  await page.waitForTimeout(500);
  const frames = (await stopRecording(page)).filter(frame => frame.portraits.some(portrait => portrait.step === "connect"));
  assert(frames.length > 3, `${label}: frames recorded`);
  for (const frame of frames) {
    const rect = frame.portraits.find(portrait => portrait.step === "connect")!;
    assert(Math.abs(rect.x - rect.parent.x) <= 1 && Math.abs(rect.y - rect.parent.y) <= 1 && Math.abs(rect.w - rect.parent.w) <= 1,
      `${label}: the portrait doesn't fly in (${JSON.stringify(rect)})`);
    assert(rect.stepOpacity > 0.99 && rect.visibility !== "hidden", `${label}: the portrait shows at once with its step (${rect.stepOpacity})`);
  }
}

/**
 * Under reduced motion (spec: "instant or opacity-only"): every animation that ran is a plain fade, so
 * nothing moves, scales, draws or pulses, and no CSS animation or transition ran.
 */
function assertNoMotion(frames: Frame[], label: string) {
  const seen = new Map<string, Frame["animations"][number]>();
  for (const frame of frames) for (const animation of frame.animations) seen.set(JSON.stringify([animation.kind, animation.name, animation.target, animation.props, animation.duration]), animation);
  const moving = [...seen.values()].filter(animation => animation.kind !== "Animation" || !animation.props.every(prop => prop === "opacity"));
  measured[`${label} animations`] = [...seen.values()].map(animation => `${animation.target}: ${animation.props.join("+")} ${animation.duration} ms`);
  assert.deepEqual(moving, [], `${label}: only fades under reduced motion`);
}

/** The backdrop is one decorative layer whose agent glow has settled on `hex` (the crossfade removed the old glow). */
async function assertBackdropGlow(page: Page, hex: string, label: string) {
  assert.equal(await page.locator(".first-day-backdrop").count(), 1, `${label}: one backdrop`);
  await page.waitForFunction(glow => {
    const glows = [...document.querySelectorAll(".first-day-glow.is-agent")];
    return glows.length > 0 && glows[glows.length - 1].getAttribute("data-glow") === glow;
  }, hex.toLowerCase());
  assert.equal(await page.locator(".first-day-backdrop").getAttribute("aria-hidden"), "true", `${label}: the backdrop is decorative`);
}

async function runningCssAnimations(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll("*")].filter(el => {
    const style = getComputedStyle(el);
    return style.animationName !== "none" && style.animationPlayState.split(",").some(state => state.trim() === "running");
  }).map(el => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className?.toString() ?? "")}: ${getComputedStyle(el).animationName}`));
}

/** Waits until only `step` is on screen, nothing finite runs and its portrait sits on its wrapper (its flight from the last step is over). */
async function portraitLanded(page: Page, step: string) {
  await page.waitForFunction(current => {
    const portrait = document.querySelector(`[data-first-day-step="${current}"] [data-layout-id]`);
    if (!portrait?.parentElement || document.querySelectorAll("[data-first-day-step]").length !== 1 || !(window as any).__still()) return false;
    const at = portrait.getBoundingClientRect(), home = portrait.parentElement.getBoundingClientRect();
    return Math.abs(at.x - home.x) <= 1 && Math.abs(at.y - home.y) <= 1;
  }, step, { polling: "raf" });
}

function appCard(page: Page, app: string) { return page.locator(`.first-day-app[data-app="${app}"]`); }
function appStatus(page: Page, app: string) { return appCard(page, app).locator(".first-day-app-status"); }
function layer(page: Page) { return page.getByRole("dialog", { name: "Set up your agent", exact: true }); }
function sheet(page: Page) { return page.locator(".first-day-sheet"); }

async function openAccountMenu(page: Page) {
  // The account menu lives in the sidebar; on phones that is the drawer behind Menu.
  const menuButton = page.getByRole("button", { name: "Menu", exact: true }).first();
  if (!(await page.locator("aside.sidebar.sidebar-mobile-open").count()) && await menuButton.isVisible()) {
    await menuButton.click();
    await page.locator("aside.sidebar.sidebar-mobile-open").waitFor();
  }
  await page.locator(".sidebar-account-trigger").click();
  return page.getByRole("menu", { name: "Account menu", exact: true });
}

async function grantsOf(agentName: string, headers: Record<string, string>) {
  return getJson(`/api/integrations/agents/${agentName}/grants`, headers) as Promise<{ connectionId: string; tools: string[] }[]>;
}

/** A member invited after launch: takeover, personalise, connect, a cancelled sign-in, resume and skip. */
async function newMember(browser: Browser, size: Size, headers: Record<string, string>, agentName: string) {
  const video = recordVideo && size === "desktop";
  const { page, errors, close } = await openPage(browser, size, headers, { video, app: withFlows });
  const started = Date.now();
  const marks: Record<string, number> = {};
  // 1. Sign-in lands on the takeover, without the workspace sidebar.
  await page.goto(`${BASE}/`);
  // The first sign-in opens on a greeting that waits for "Let's begin"; nothing moves on by itself.
  const greeting = page.getByRole("heading", { name: size === "desktop" ? "Hello, Robin." : "Hello, Kai.", exact: true });
  const step1 = page.getByRole("heading", { name: /^Your agent is ready/ });
  const begin = page.getByRole("button", { name: "Let's begin →", exact: true });
  await greeting.waitFor();
  assert(await greeting.evaluate(heading => document.activeElement === heading), `${size}: the greeting's heading has focus`);
  assert.equal(await page.getByRole("button", { name: "Sign out", exact: true }).count(), 1, `${size}: Sign out stays reachable during the greeting`);
  await page.waitForFunction(() => (window as any).__still(), undefined, { polling: "raf" });
  if (size === "desktop") await capture(page, size, "0-welcome");
  // Well past the old 2.6 s hand-over, and a click beside the button: still the greeting.
  await page.waitForTimeout(3000);
  await page.locator(".first-day-welcome h1").click();
  await nextFrames(page, 3);
  assert.equal(await page.locator('[data-first-day-step="personalise"]').count(), 0, `${size}: the greeting waits for Let's begin`);
  const pressedAt = Date.now();
  await begin.click();
  // The agent hatches in the greeting's frame before step 1 takes over; a second press meanwhile does nothing.
  await page.locator('[data-first-day-step="welcome"] .first-day-hatch [data-layout-id]').waitFor({ timeout: 1000 });
  assert.equal(await page.locator('[data-first-day-step="personalise"]').count(), 0, `${size}: the hatch comes before step 1`);
  await begin.click({ force: true, timeout: 500 }).catch(() => undefined);
  if (size === "desktop") { await page.waitForTimeout(250); await capture(page, size, "0-hatch"); }
  await step1.waitFor({ timeout: 2500 });
  measured[`${size} welcome`] = { stepOneAfterBeginMs: Date.now() - pressedAt };
  await step1.waitFor();
  assert.equal(await page.locator("aside.sidebar").count(), 0, "The takeover hides the sidebar");
  assert.equal(await page.getByRole("navigation", { name: "Main navigation" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Sign out", exact: true }).count(), 1, "The takeover's way out");
  assert.equal(await page.getByLabel("Agent name", { exact: true }).inputValue(), agentName, "The suggested name comes from the email");
  // Each mascot shows in its own default colour.
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".first-day-mascots img")].every(image => image.complete));
  const mascots = await page.locator(".first-day-mascots img").evaluateAll(images => images.map(image => image.getAttribute("src")));
  assert.equal(mascots.length, AgentCharacterSchema.options.length);
  assert.equal(new Set(mascots).size, mascots.length, `Every mascot shows a different colour (${mascots.join(", ")})`);
  await capture(page, size, "1-personalise");

  // 2. Pom in violet, then a custom colour, keeping the suggested name.
  const pom = AgentCharacterSchema.options.indexOf("pom") + 1;
  await page.getByRole("button", { name: `Mascot ${pom}`, exact: true }).click();
  await page.getByRole("button", { name: "Violet", exact: true }).click();
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll<HTMLImageElement>(".first-day-preview img")];
    return images.length === 1 && images[0].getAttribute("src")!.endsWith("pom-violet.png");
  });
  // The native picker commits through a short debounce; leaving the input commits at once.
  const custom = page.getByLabel("Custom colour", { exact: true });
  await custom.fill(CUSTOM_HEX);
  await custom.blur();
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll<HTMLImageElement>(".first-day-preview img")];
    return images.length === 1 && images[0].src.startsWith("data:image/png");
  });
  assert.equal(await page.locator(".first-day-custom-swatch").getAttribute("data-pressed"), "true", "The custom swatch shows as chosen");
  assert.equal(await page.locator(".first-day-swatches button[aria-pressed=true]").count(), 0, "No preset swatch stays chosen");
  if (size === "mobile") {
    // Six presets and the custom swatch share one row on a phone.
    // Centres, once the entrance and the chosen swatch's scale-up have settled (scaling moves a top edge, not a
    // centre), with the pointer off the swatches so none is lifted by hover.
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => (window as any).__still(), undefined, { polling: "raf" });
    const rows = await page.locator(".first-day-swatches > *").evaluateAll(swatches => swatches.map(swatch => {
      const box = swatch.getBoundingClientRect();
      return Math.round(box.top + box.height / 2);
    }));
    assert.equal(rows.length, 7, "Six preset swatches and the custom one");
    assert.equal(new Set(rows).size, 1, `All seven swatches share one row at 390 px (centres ${rows.join(", ")})`);
  }
  await assertBackdropGlow(page, CUSTOM_HEX, `${size} step 1`);
  await capture(page, size, "1-custom-colour");
  if (size === "desktop") {
    // Dark theme: the chosen mascot, the chosen custom swatch and its keyboard focus ring stay visible.
    const theme = await setTheme(page, "dark");
    await assertContrast(page.locator('.first-day-mascots button[aria-pressed="true"]'), "outline-color", "parent", "Dark: the chosen mascot's outline");
    await assertContrast(page.locator(".first-day-custom-swatch"), "outline-color", "parent", "Dark: the chosen custom swatch's outline");
    await capture(page, size, "1-custom-colour-dark");
    // Keyboard focus on the custom swatch, reached with Tab from the preset before it.
    await page.locator(".first-day-swatches button").last().focus();
    await page.keyboard.press("Tab");
    assert(await page.locator(".first-day-custom-swatch").evaluate(swatch => swatch.matches(":has(:focus-visible)")), "Tab reaches the custom swatch");
    await page.locator(".first-day-custom-swatch").evaluate(swatch => swatch.removeAttribute("data-pressed"));
    await assertContrast(page.locator(".first-day-custom-swatch"), "outline-color", "parent", "Dark: the custom swatch's focus ring");
    await page.locator(".first-day-custom-swatch").evaluate(swatch => swatch.setAttribute("data-pressed", "true"));
    await page.locator(".first-day-swatches button").last().focus();
    await setTheme(page, theme);
  }
  const proceed = page.getByRole("button", { name: `Continue with ${agentName} →`, exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  // On a phone the member scrolls step 1 down to Continue; the portrait still starts from where the preview is.
  if (size === "mobile") {
    await proceed.scrollIntoViewIfNeeded();
    assert(await page.locator(".first-day").evaluate(root => root.scrollTop > 0), "Step 1 scrolls on a phone");
  }
  marks.continue = Date.now() - started;
  await continueToConnect(page, size, `${size} new member`, () => proceed.click(), `Plug ${agentName} into your world`);
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".first-day-agent img")?.src.startsWith("data:image/png"));
  assert.equal((await getJson(`/api/agents/${agentName}`, headers)).icon, `pom:${CUSTOM_HEX}`);
  await assertBackdropGlow(page, CUSTOM_HEX, `${size} step 2`);
  await page.locator(".first-day-app-status").filter({ hasText: "Connect" }).first().waitFor();
  if (size === "desktop") {
    const wires = await assertWiresAttached(page, "Loaded states");
    assert(wires.every(wire => !wire.live), "No wire is live before an app connects");
  } else assert.equal(await page.locator(".first-day-wires").count(), 0, "No wires on a phone");
  if (size === "desktop") {
    // Ten cards plus the header fit the window without a page scroll.
    const fit = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".first-day-app")];
      const last = cards[cards.length - 1].getBoundingClientRect();
      return { cards: cards.length, lastBottom: last.bottom, viewport: innerHeight, scrollTop: document.querySelector(".first-day")!.scrollTop };
    });
    measured["desktop connect list fit"] = fit;
    assert.equal(fit.cards, 10, "One card per configured toolkit");
    assert.equal(fit.viewport, DESKTOP.height, "The fit is measured in the 900 px desktop window");
    assert.equal(fit.scrollTop, 0);
    assert(fit.lastBottom <= fit.viewport, `The last card's bottom (${fit.lastBottom}) is within the ${fit.viewport} px window before any scroll`);
  }
  await capture(page, size, "2-connect");

  // A sheet opened and closed leaves the wires as they were.
  const shapes = size === "desktop" ? await wireGeometry(page) : [];
  await appCard(page, "miro").getByRole("button").click();
  await sheet(page).getByRole("heading", { name: `What ${agentName} gets in Miro`, exact: true }).waitFor();
  if (size === "mobile") {
    // Phones: the sheet sits on the bottom edge once it has slid up, over a backdrop that fills the screen.
    await page.waitForFunction(() => Math.abs(document.querySelector(".first-day-sheet")!.getBoundingClientRect().bottom - innerHeight) <= 1 && (window as any).__still());
    await nextFrames(page);
    const placed = await page.evaluate(() => ({
      sheet: document.querySelector(".first-day-sheet")!.getBoundingClientRect().toJSON(),
      backdrop: document.querySelector(".first-day-sheet-backdrop")!.getBoundingClientRect().toJSON(),
      scrollTop: document.querySelector(".first-day")!.scrollTop,
    }));
    assert(Math.abs(placed.sheet.bottom - MOBILE.height) <= 1, `The phone sheet is anchored to the bottom (${placed.sheet.bottom})`);
    assert.deepEqual([placed.backdrop.x, placed.backdrop.y, placed.backdrop.width, placed.backdrop.height], [0, 0, MOBILE.width, MOBILE.height]);
    measured["mobile sheet"] = placed;
  }
  const scrolled = await page.locator(".first-day").evaluate(root => root.scrollTop);
  await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
  await sheet(page).waitFor({ state: "detached" });
  if (size === "desktop") assert.deepEqual((await assertWiresAttached(page, "After a sheet closes")).map(wire => wire.app), shapes.map(wire => wire.app));
  assert.equal(await page.locator(".first-day").evaluate(root => root.scrollTop), scrolled, "Opening a sheet doesn't scroll the page behind");

  // 3. Trello without "Move or archive cards": one sign-in, then exactly three abilities' tools.
  await appCard(page, "trello").getByRole("button").click();
  await sheet(page).getByRole("heading", { name: `What ${agentName} gets in Trello`, exact: true }).waitFor();
  await sheet(page).getByRole("checkbox", { name: "Move or archive cards" }).uncheck();
  await capture(page, size, "3-trello-sheet");
  // Record from the provider's return: the new wire draws in, and no other wire blinks out.
  await startRecording(page, true);
  marks.trelloSignIn = Date.now() - started;
  await sheet(page).getByRole("button", { name: "Continue to Trello", exact: true }).click();
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  marks.trelloLive = Date.now() - started;
  if (size === "desktop") {
    await page.locator('path[data-pulse="trello"]').waitFor({ state: "attached", timeout: 3000 });
    const connectFrames = await stopRecording(page);
    const settled = connectFrames.findIndex(frame => frame.wires.length > 0 && frame.wires.every(wire => wire.d));
    assert(settled >= 0, "The wires get their shapes after the return");
    const blinks = connectFrames.slice(settled).filter(frame => frame.wires.some(wire => !wire.d));
    assert.equal(blinks.length, 0, "No wire loses its shape while Trello connects");
    assert(connectFrames.some(frame => frame.wires.some(wire => wire.app === "trello" && wire.drawing)), "The Trello wire draws in");
    const draw = connectFrames.find(frame => frame.animations.some(animation => animation.name === "first-day-wire-draw"));
    const wiggle = connectFrames.find(frame => frame.animations.some(animation => animation.target.includes("first-day-wiggle")));
    measured["desktop connect"] = {
      drawIn: draw?.animations.find(animation => animation.name === "first-day-wire-draw"),
      wiggle: wiggle?.animations.find(animation => animation.target.includes("first-day-wiggle")),
      wiggleStartsAfterDrawMs: draw && wiggle ? Math.round(wiggle.t - draw.t) : null,
      // The speech bubble's crossfade: both lines stacked at one spot while one fades out and the other in.
      bubbleCrossfade: connectFrames.filter(frame => frame.bubbles.length > 1).slice(0, 1)
        .map(frame => frame.bubbles.map(bubble => `${Math.round(bubble.x)},${Math.round(bubble.y)} ${Math.round(bubble.w)}x${Math.round(bubble.h)} o${bubble.opacity.toFixed(2)}`)),
    };
    assert.equal(await page.locator('path[data-app="trello"][data-live="true"]').count(), 1, "The Trello wire is live");
    assert(await page.locator('path[data-pulse="trello"]').getAttribute("d"), "The Trello pulse has a shape");
    await assertWiresAttached(page, "After Trello connects");
  } else await stopRecording(page);
  assert(!new URL(page.url()).searchParams.has("status"), "The provider's return parameters are cleared");
  const trello = ONBOARDING_APPS.find(app => app.id === "trello")!;
  const afterTrello = await grantsOf(agentName, headers);
  assert.equal(afterTrello.length, 1);
  assert.deepEqual([...afterTrello[0].tools].sort(), toolsForAbilities(trello, ["boards", "mine", "create"]).sort());
  assert.equal((await getJson(`/api/integrations/agents/${agentName}/skill`, headers)).enabled, true, "Saving abilities turns app access on");
  await page.locator(".first-day-bubble").filter({ hasText: trello.connectedLine }).waitFor();
  // Live, so the agent's first look at Trello starts at once: a request in the hidden working chat, as the member.
  const lookRequests: Record<string, string> = {};
  const workingChats: Record<string, string> = {};
  const trelloLook = await lookRequested(agentName, "trello", headers);
  lookRequests.trello = trelloLook.requestId;
  workingChats.trello = trelloLook.chatId;

  // 4. Gmail, Drive and Notion: three cards, each live after its own single sign-in.
  const counter = (live: number) => page.getByRole("status").filter({ hasText: `${live} of 10 apps plugged in` });
  await counter(1).waitFor();
  const before = linked.length;
  for (const [index, [app, name]] of [["gmail", "Gmail"], ["googledrive", "Google Drive"], ["notion", "Notion"]].entries()) {
    await appCard(page, app).getByRole("button").click();
    await sheet(page).getByRole("button", { name: `Continue to ${name}`, exact: true }).click();
    await appStatus(page, app).filter({ hasText: "● live" }).waitFor({ timeout: 30000 });
    assert.equal(linked.length, before + index + 1, `${name} takes exactly one sign-in`);
    await counter(2 + index).waitFor();
    const look = await lookRequested(agentName, app, headers);
    assert(!Object.values(workingChats).includes(look.chatId), `${name}'s look is asked in its own working chat`);
    lookRequests[app] = look.requestId;
    workingChats[app] = look.chatId;
  }
  assert.deepEqual(linked.slice(before), ["gmail", "googledrive", "notion"], "Each card signs in once, in its own window");
  const grants = await grantsOf(agentName, headers);
  assert.equal(grants.length, 4);
  const notionConnection = (await getJson("/api/integrations/connections", headers)).items.find((item: any) => item.toolkit === "notion");
  assert.deepEqual(grants.find(grant => grant.connectionId === notionConnection.id)?.tools, ["NOTION_SEARCH"], "The fallback card grants only the read-only tool");
  await capture(page, size, "4-connected");
  if (size === "desktop") {
    // Mid-pulse, in the light and the dark theme.
    await page.waitForFunction(() => document.querySelectorAll("path[data-pulse]").length === 4
      && document.getAnimations().filter(a => (a as CSSAnimation).animationName === "first-day-wire-pulse").length === 4, undefined, { timeout: 5000 });
    assert.equal(await pausePulses(page), 4, "Trello, Gmail, Drive and Notion pulse");
    await captureNow(page, size, "4-mid-pulse-light");
    const theme = await setTheme(page, "dark");
    // The live card's status and border read on the dark surface.
    await assertContrast(appStatus(page, "trello"), "color", "self", "Dark: the live status text");
    await assertContrast(appCard(page, "trello").getByRole("button"), "border-top-color", "parent", "Dark: the live card's border");
    await captureNow(page, size, "4-mid-pulse-dark");
    await setTheme(page, theme);
    await resumePulses(page);

    // Wires follow the window: narrower desktop, then a short window scrolled (the agent column is sticky), then a phone width.
    await page.setViewportSize({ width: 1100, height: 900 });
    await assertWiresAttached(page, "At 1100 px");
    await page.setViewportSize({ width: 1100, height: 560 });
    await page.locator(".first-day").evaluate(root => root.scrollBy(0, 240));
    assert(await page.locator(".first-day").evaluate(root => root.scrollTop > 0), "The short window scrolls");
    await assertWiresAttached(page, "Scrolled");
    await page.setViewportSize({ width: 700, height: 900 });
    await nextFrames(page, 3);
    assert.equal(await page.locator(".first-day-wires").count(), 0, "No wires at 700 px");
    await page.setViewportSize(DESKTOP);
    await page.locator(".first-day-wires").waitFor({ state: "attached" });
    await assertWiresAttached(page, "Back at 1440 px");
  }

  // 5. A cancelled sign-in leaves the card unconnected with a reason.
  nextOutcome = "failed";
  await appCard(page, "slack").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Continue to Slack", exact: true }).click();
  await appCard(page, "slack").getByRole("alert").filter({ hasText: "Sign-in was cancelled. Try again." }).waitFor();
  assert.equal(await appStatus(page, "slack").innerText(), "Connect");
  // The notice under the Slack card moves the cards below it; their wires follow.
  if (size === "desktop") await assertWiresAttached(page, "With a notice under a card");
  await capture(page, size, "5-cancelled");

  // 6. A reload mid-flow resumes at the connect step.
  await page.reload();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "gmail").filter({ hasText: "● live" }).waitFor();
  assert.equal(await page.locator("aside.sidebar").count(), 0);

  // 7. See what <name> found: the first look, still inside the flow, with a placeholder per live app.
  const channelId = setupOf(agentName).channel_id;
  const lookHeading = page.getByRole("heading", { name: `${agentName} already had a look around`, exact: true });
  await page.getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
  await lookHeading.waitFor();
  assert.equal((await getJson("/api/onboarding", headers)).flow.step, "first-look", "The first look is saved as the step");
  assert.equal(await page.locator(".first-day").count(), 1, "The first look is still the first-day flow");
  assert.equal(await page.getByRole("textbox", { name: "Message", exact: true }).count(), 0, "The first look is not a chat");
  assert.equal(new URL(page.url()).searchParams.get("channel"), null, "The first look opens no chat");
  const findings = page.getByRole("list", { name: `What ${agentName} found`, exact: true });
  for (const name of ["Gmail", "Google Drive", "Trello", "Notion"]) await findings.getByText(`Looking through ${name}…`, { exact: true }).waitFor();
  assert.equal(await findings.locator(".first-day-finding").count(), 4, "One placeholder per live app (Slack's sign-in was cancelled)");

  // Step 3 asks nothing new: each live app was asked once, as it connected, and Slack never. A reload asks nothing again.
  const asked = async () => {
    const all: Record<string, string[]> = {};
    for (const chat of await workingChatsOf(agentName, headers))
      for (const [app, events] of Object.entries(await lookRequestsIn(chat.id, headers))) (all[app] ??= []).push(...events.map(event => event.id));
    return all;
  };
  const askedOnce = Object.fromEntries(Object.entries(lookRequests).map(([app, id]) => [app, [id]]));
  assert.deepEqual(await asked(), askedOnce, "One request per live app, none for Slack");
  let eventReads = 0;
  const countReads = (response: { url(): string; request(): { method(): string } }) => {
    if (response.url().includes("/api/events?") && response.request().method() === "GET") eventReads++;
  };
  page.on("response", countReads);
  await page.reload();
  await lookHeading.waitFor();
  await findings.getByText("Looking through Trello…", { exact: true }).waitFor();
  // The resumed look asks for its looks, then reads each app's working chat: by the second read any new request would be posted.
  await until(async () => eventReads >= 2 || null, "The resumed first look reads the working chats");
  page.off("response", countReads);
  assert.equal((await getJson("/api/onboarding", headers)).flow.step, "first-look", "A reload resumes the first look");
  assert.deepEqual(await asked(), askedOnce, "A reload reuses the requests");

  // The agent answers in each app's own working chat, as the runner posts it: a filler message first, which is no finding.
  const say = async (app: string, type: string, payload: Record<string, unknown>) => {
    const response = await post("/api/events", { source: `agent:${agentName}`, channelId: workingChats[app], type, payload }, runnerHeaders);
    assert.equal(response.status, 201, await response.clone().text());
  };
  await say("trello", "message.created", { text: FILLER });
  await page.waitForTimeout(FIRST_LOOK_POLL_MS * 2 + 500);
  assert.equal(await findings.locator(".is-placeholder").count(), 4, "A filler reply keeps every placeholder");
  // Then Trello's object inside a raw event envelope, Gmail's with nothing urgent, and the end of each request's turn.
  // Drive and Notion end without an object.
  await say("trello", "message.created", { text: TRELLO_ENVELOPED });
  await say("gmail", "message.created", { text: JSON.stringify(GMAIL_LOOK) });
  for (const [app, requestId] of Object.entries(lookRequests))
    await say(app, "agent.turn.completed", { triggerEventId: requestId, eventCount: 1, turnStatus: "WORK_FULLY_COMPLETE" });
  const card = (app: string) => findings.locator(`.first-day-finding[data-app="${app}"]:not(.is-placeholder)`);
  const replyWithin = FIRST_LOOK_POLL_MS * 2 + 1000;
  await card("trello").getByText(TRELLO_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
  await card("trello").getByText(TRELLO_LOOK.detail, { exact: true }).waitFor();
  await card("gmail").getByText(GMAIL_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
  await card("googledrive").getByText("Nothing to report from Google Drive", { exact: true }).waitFor({ timeout: replyWithin });
  await card("notion").getByText("Nothing to report from Notion", { exact: true }).waitFor({ timeout: replyWithin });
  assert.equal(await findings.locator(".is-placeholder").count(), 0, "Every look is done: no placeholder is left");
  assert.equal(await findings.locator(".first-day-finding").count(), 4, "One card per live app");
  // Text only: no filler, no JSON, no envelope, and no chat opener on the cards or anywhere on the page.
  const shown = await page.locator("body").innerText();
  for (const hidden of [FILLER, "Quick glance done", "turnStatus", '"app"', "{", TRELLO_LOOK.chat.opener])
    assert(!shown.includes(hidden), `Step 3 doesn't show ${JSON.stringify(hidden)}`);
  // Flows are on: the routines panel sits beside the cards.
  const routines = page.locator(".first-day-routines");
  await routines.getByRole("heading", { name: `Teach ${agentName} a habit`, exact: true }).waitFor();
  await routines.getByRole("switch", { name: "Friday wrap-up", exact: true }).and(page.locator(":enabled")).waitFor();
  await portraitLanded(page, "first-look");
  await assertBackdropGlow(page, CUSTOM_HEX, `${size} step 3`);
  await capture(page, size, "5-first-look");
  if (size === "desktop") {
    const theme = await setTheme(page, "dark");
    await capture(page, size, "5-first-look-dark");
    await setTheme(page, theme);

    // Routines are schedules in the agent's chat, marked by their prompt's first line; the switch reads them back.
    const friday = routines.getByRole("switch", { name: "Friday wrap-up", exact: true });
    const fridaySchedules = async () => ((await getJson("/api/flows/schedules", headers, withFlows)).schedules as { channelId: string; prompt: string }[])
      .filter(schedule => schedule.channelId === channelId && schedule.prompt.startsWith("Routine · Friday wrap-up"));
    assert.equal(await friday.getAttribute("aria-checked"), "false");
    assert.equal((await fridaySchedules()).length, 0);
    await friday.click();
    await routines.locator('[role="switch"][aria-label="Friday wrap-up"][aria-checked="true"]:enabled').waitFor();
    assert.equal(await routines.getByRole("alert").count(), 0, "Switching a routine on raises no error");
    // A switch that is on, in both themes (the off ones sit beside it).
    await capture(page, size, "5-first-look-routine-on");
    const onTheme = await setTheme(page, "dark");
    await capture(page, size, "5-first-look-routine-on-dark");
    await setTheme(page, onTheme);
    assert.equal((await fridaySchedules()).length, 1, "Friday wrap-up is a schedule in the agent's chat");
    await page.reload();
    await lookHeading.waitFor();
    await routines.locator('[role="switch"][aria-label="Friday wrap-up"][aria-checked="true"]:enabled').waitFor();
    await friday.click();
    await routines.locator('[role="switch"][aria-label="Friday wrap-up"][aria-checked="false"]:enabled').waitFor();
    assert.equal((await fridaySchedules()).length, 0, "Switching it off removes the schedule");
    // Gmail is live, so Slack is the only app the morning briefing (Gmail and Slack) still needs.
    const morning = routines.locator(".first-day-routine").filter({ hasText: "Morning briefing in Slack" });
    assert.equal((await morning.locator(".first-day-routine-needs").innerText()).trim(), "needs Slack");
    assert(await morning.getByRole("switch").isDisabled(), "A routine that needs an app can't be switched on");
    await card("gmail").getByText(GMAIL_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
    await card("trello").getByText(TRELLO_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
    assert.equal(await findings.locator(".first-day-finding-actions").count(), 0, "Cards have no action buttons");

    // Back, then See what <name> found again with the same apps: the requests and their answers are reused.
    await page.getByRole("button", { name: "Back to your apps", exact: true }).click();
    await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
    await appStatus(page, "gmail").filter({ hasText: "● live" }).waitFor();
    await page.getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
    await lookHeading.waitFor();
    await card("gmail").getByText(GMAIL_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
    await card("trello").getByText(TRELLO_LOOK.headline, { exact: true }).waitFor({ timeout: replyWithin });
    assert.deepEqual(await asked(), askedOnce, "Coming back with the same apps reuses the requests");
  }

  // 8. Start chatting finishes onboarding on the member's starter canvas: the agent's main chat beside the board, and
  // one chat per finding that needs the member, opened by the agent.
  await page.getByRole("button", { name: `Start chatting with ${agentName} →`, exact: true }).click();
  await page.waitForURL(url => { const query = new URL(url).searchParams; return query.get("view") === "canvas" && Boolean(query.get("canvas")); }, { timeout: 10000 });
  const opened = new URL(page.url()).searchParams;
  const canvasId = opened.get("canvas")!;
  assert.equal(opened.get("chat"), channelId, "The agent's main chat opens beside the board");
  assert.equal(opened.get("mode"), "split");
  assert.equal((await getJson("/api/onboarding", headers)).flow.step, "done", "Start chatting finishes onboarding");
  const canvasName = `${size === "desktop" ? "Robin" : "Kai"}'s canvas`;
  const trelloChat = await findingChatOf(agentName, "trello", headers);
  assert(trelloChat, "Trello's finding has its own chat");
  // Engine chat names are unique, so the second member's chat of the same title carries their first name.
  assert.equal(trelloChat.name, size === "desktop" ? TRELLO_LOOK.chat.title : `${TRELLO_LOOK.chat.title} (Kai)`, "The finding chat is named for the finding");
  assert.equal(trelloChat.visibility, "PRIVATE", "The finding chat is private");
  assert.equal(await findingChatOf(agentName, "gmail", headers), null, "Nothing urgent in Gmail, so no chat for it");
  const [opener] = await messagesIn(trelloChat.id, headers);
  assert.equal(opener?.source, `agent:${agentName}`, "The finding chat opens with the agent");
  assert.equal(opener.payload.text, TRELLO_LOOK.chat.opener, "with its opener");
  const starter = await starterBoard(canvasId, agentName, headers);
  assert.equal(starter.board.canvas.name, canvasName, "The starter canvas is named for the member");
  assert(starter.area, `The canvas has the area Me & ${agentName}`);
  assert.deepEqual(starter.inArea, [channelId, trelloChat.id], "The area holds the main chat, then the Trello chat");
  assert.equal(starter.board.cards.length, 2, "Nothing else is on the canvas");
  assert.deepEqual(await workingChatsOf(agentName, headers), [], "Every look is done, so every working chat is gone");
  await page.locator(".canvas-name").getByText(canvasName, { exact: true }).waitFor();
  const area = page.locator(`[aria-label="Area Me & ${agentName}"]`);
  await area.waitFor();
  for (const id of [channelId, trelloChat.id]) await page.locator(`.canvas-card[data-channel-id="${id}"]`).waitFor();
  assert.equal(await page.locator(".canvas-card").count(), 2, "Two cards on the board");
  await capture(page, size, "6-starter-canvas");

  // Finishing again (a second click) or a reload adds nothing.
  const finishedAgain = await withFlows.app.request("/api/onboarding/canvas", { method: "POST", headers, body: "{}" });
  assert(finishedAgain.ok, `Finishing again answers ${finishedAgain.status}`);
  assert.deepEqual(await finishedAgain.json(), { canvasId, mainChannelId: channelId, chatIds: [trelloChat.id] }, "Finishing again returns the same canvas");
  await page.reload();
  await page.locator(".canvas-name").getByText(canvasName, { exact: true }).waitFor();
  for (const id of [channelId, trelloChat.id]) await page.locator(`.canvas-card[data-channel-id="${id}"]`).waitFor();
  assert.equal(await page.locator(".canvas-card").count(), 2, "Still two cards after a reload");
  assert.deepEqual((await starterBoard(canvasId, agentName, headers)).inArea, [channelId, trelloChat.id], "The area is unchanged");
  assert.equal((await getJson("/api/canvases", headers, withFlows) as { name: string }[]).filter(canvas => canvas.name === canvasName).length, 1, "One starter canvas");
  const { id: setupId } = setupOf(agentName);
  assert.equal((await channelsOf(headers)).filter(channel => channel.metadata?.nestFirstLookFinding?.startsWith(`${setupId}:`)).length, 1, "One finding chat");

  // 9. The workspace takes over from then on: the canvas stays open with the main chat's composer beside it.
  await page.reload();
  await page.locator("aside.sidebar").waitFor({ state: "attached" });
  await page.locator('textarea[aria-label="Message"][placeholder^="Message to"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get("chat"), channelId, "A reload keeps the main chat open on the canvas");
  assert.equal(await page.locator(".first-day").count(), 0, "A finished member is not taken over again");
  assert.equal(await page.locator(".setup-card").count(), 0, "No setup card once onboarding is finished");
  const menu = await openAccountMenu(page);
  assert.equal(await menu.getByRole("menuitem", { name: "Finish setup", exact: true }).count(), 0);
  // Opening straight at step 2: the portrait is simply there, with no fly-in.
  await assertPortraitSteady(page, `${size} Connect your apps`, () => menu.getByRole("menuitem", { name: "Connect your apps", exact: true }).click());
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await capture(page, size, "7-connect-your-apps");
  // A re-entry's Skip for now just closes the layer and stays on the canvas.
  const chatUrl = page.url();
  await layer(page).getByRole("button", { name: "Skip for now", exact: true }).click();
  await layer(page).waitFor({ state: "detached" });
  assert.equal(page.url(), chatUrl);
  // Reopened, the portrait doesn't fly in from where the closed layer left it.
  const again = await openAccountMenu(page);
  await assertPortraitSteady(page, `${size} Connect your apps again`, () => again.getByRole("menuitem", { name: "Connect your apps", exact: true }).click());
  await layer(page).getByRole("button", { name: "Close setup", exact: true }).click();
  await layer(page).waitFor({ state: "detached" });
  await noApprovalPromise(page);
  assert.deepEqual(errors, []);
  await close();
  if (video) measured["desktop video"] = { path: await page.video()?.path(), marksMsFromPageOpen: marks };
}

/**
 * A finding that arrives after the member finished: Start chatting while Miro's look still runs lands on a canvas
 * with only the main chat. Once the agent answers in Miro's own working chat, the next visit opens the Miro chat on the
 * canvas and deletes that working chat.
 */
async function lateFinding(browser: Browser, headers: Record<string, string>, agentName: string) {
  const { page, errors, close } = await openPage(browser, "desktop", headers, { app: withFlows });
  await page.goto(`${BASE}/`);
  await page.getByRole("button", { name: "Let's begin →", exact: true }).click();
  await page.getByRole("heading", { name: /^Your agent is ready/ }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  await page.getByRole("button", { name: `Continue with ${agentName} →`, exact: true }).click();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appCard(page, "miro").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Continue to Miro", exact: true }).click();
  await appStatus(page, "miro").filter({ hasText: "● live" }).waitFor();
  const { chatId: workingId, requestId } = await lookRequested(agentName, "miro", headers);
  assert.deepEqual((await workingChatsOf(agentName, headers)).map(chat => chat.id), [workingId], "Miro alone has a working chat");
  await page.getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
  await page.getByText("Looking through Miro…", { exact: true }).waitFor();

  // Start chatting before Miro's answer: the canvas has only the main chat, and the working chat stays for the answer.
  const channelId = setupOf(agentName).channel_id;
  await page.getByRole("button", { name: `Start chatting with ${agentName} →`, exact: true }).click();
  await page.waitForURL(url => { const query = new URL(url).searchParams; return query.get("view") === "canvas" && Boolean(query.get("canvas")); }, { timeout: 10000 });
  const canvasId = new URL(page.url()).searchParams.get("canvas")!;
  await page.locator(`.canvas-card[data-channel-id="${channelId}"]`).waitFor();
  const before = await starterBoard(canvasId, agentName, headers);
  assert.equal(before.board.canvas.name, "Rowan's canvas");
  assert.deepEqual(before.inArea, [channelId], "Before Miro answers, the area holds the main chat alone");
  assert.equal((await workingChatOf(agentName, "miro", headers))?.id, workingId, "Miro's working chat waits for its answer");

  // The agent answers, and its turn ends. The next visit (a reload) catches the finding up.
  for (const [type, payload] of [
    ["message.created", { text: JSON.stringify(MIRO_LOOK) }],
    ["agent.turn.completed", { triggerEventId: requestId, eventCount: 1, turnStatus: "WORK_FULLY_COMPLETE" }],
  ] as const) {
    const response = await post("/api/events", { source: `agent:${agentName}`, channelId: workingId, type, payload }, runnerHeaders);
    assert.equal(response.status, 201, await response.clone().text());
  }
  await page.reload();
  const miroChat = await until(() => findingChatOf(agentName, "miro", headers), "The late Miro finding gets its chat");
  assert.equal(miroChat.name, MIRO_LOOK.chat.title);
  const [opener] = await messagesIn(miroChat.id, headers);
  assert.equal(opener?.source, `agent:${agentName}`, "The late chat opens with the agent");
  assert.equal(opener.payload.text, MIRO_LOOK.chat.opener);
  await until(async () => (await starterBoard(canvasId, agentName, headers)).inArea.length === 2 || null, "The Miro chat joins the canvas");
  assert.deepEqual((await starterBoard(canvasId, agentName, headers)).inArea, [channelId, miroChat.id], "The Miro chat joins the area after the main chat");
  assert.equal(await workingChatOf(agentName, "miro", headers), null, "Miro's look is done, so its working chat is gone");
  await page.locator(`.canvas-card[data-channel-id="${miroChat.id}"]`).waitFor();
  assert.equal(await page.locator(".canvas-card").count(), 2);
  await capture(page, "desktop", "6-starter-canvas-late");
  assert.deepEqual(errors, []);
  await close();
}

/** A member with nothing connected: the first look shows the empty-state card and asks for no look. */
async function nothingPluggedIn(browser: Browser, size: Size, headers: Record<string, string>, agentName: string) {
  const { page, errors, close } = await openPage(browser, size, headers);
  await page.goto(`${BASE}/`);
  await page.getByRole("button", { name: "Let's begin →", exact: true }).click();
  await page.getByRole("heading", { name: /^Your agent is ready/ }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  await page.getByRole("button", { name: `Continue with ${agentName} →`, exact: true }).click();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await page.locator(".first-day-app-status").filter({ hasText: "Connect" }).first().waitFor();
  await page.getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
  await page.getByRole("heading", { name: `${agentName} already had a look around`, exact: true }).waitFor();
  const empty = page.locator(".first-day-finding.is-empty");
  await empty.getByText("Nothing plugged in yet, so nothing to look at", { exact: true }).waitFor();
  await empty.getByText("I can still help you write, plan and think. But I'm much more useful once I can see your inbox, cards and meetings.", { exact: true }).waitFor();
  await empty.getByRole("button", { name: "Help me plan my first week", exact: true }).waitFor();
  assert.equal(await page.locator(".first-day-finding").count(), 1, "Only the empty-state card");
  const channelId = setupOf(agentName).channel_id;
  await portraitLanded(page, "first-look");
  await capture(page, size, "5-first-look-empty");
  assert.deepEqual(await workingChatsOf(agentName, headers), [], "Nothing to look at, so no working chat");
  // Plug something in goes back to step 2; there the takeover's Skip for now finishes and opens the chat.
  await empty.getByRole("button", { name: "Plug something in", exact: true }).click();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  await page.waitForURL(url => new URL(url).searchParams.get("channel") === channelId);
  await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
  assert.equal((await getJson("/api/onboarding", headers)).flow.step, "done");
  assert.deepEqual(await workingChatsOf(agentName, headers), [], "Still no working chat");
  assert.deepEqual(errors, []);
  await close();
}

/** A member from before launch with an agent and Trello: never taken over; the setup card, appearance mode and focus. */
async function memberFromBefore(browser: Browser, size: Size, headers: Record<string, string>, agentName: string) {
  const { page, errors, close } = await openPage(browser, size, headers);
  await page.goto(`${BASE}/`);
  const card = page.locator("aside.sidebar .setup-card");
  await card.waitFor({ state: "attached" });
  assert.equal(await page.locator(".first-day").count(), 0, "Members from before launch are never taken over");
  assert.equal((await card.locator("p").textContent())?.trim(), `Finish setting up ${agentName}`);
  assert.equal(await page.locator(".sidebar-tour").count(), 0, "One call to action at a time: the setup card takes the tour card's place");
  if (size === "mobile") {
    // On phones the card lives in the navigation drawer.
    const onScreen = async () => {
      const box = await card.boundingBox();
      return Boolean(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= MOBILE.width && box.y + box.height <= MOBILE.height);
    };
    assert(!(await card.isVisible()) || !(await onScreen()), "The card is behind the Menu button");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await card.waitFor({ state: "visible" });
    await page.waitForFunction(() => { const box = document.querySelector("aside.sidebar .setup-card")!.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; });
    assert(await onScreen(), "The card shows inside the open drawer");
    assert.equal(await page.locator("aside.sidebar.sidebar-mobile-open .setup-card").count(), 1);
  }
  await capture(page, size, "8-setup-card");

  // Step 1 in appearance mode: the name is fixed and only the look changes.
  await card.getByRole("button", { name: "Finish setup", exact: true }).click();
  // The layer opens with motion: it fades in and its content rises into place.
  await page.waitForFunction(() => document.querySelector(".first-day.is-layer .first-day-content")?.getAnimations()
    .some(a => (a as CSSAnimation).animationName === "first-day-rise"), undefined, { polling: "raf", timeout: 2000 });
  await layer(page).getByRole("heading", { name: `Make ${agentName} yours`, exact: true }).waitFor();
  assert.equal(await page.locator(".first-day-welcome").count(), 0, "Finish setup never opens on the greeting");
  assert.equal(await layer(page).getByLabel("Agent name", { exact: true }).count(), 0, "The name is read-only");
  assert.equal((await layer(page).locator(".first-day-name strong").innerText()).trim(), agentName);
  await layer(page).getByRole("button", { name: "Sky blue", exact: true }).click();
  await capture(page, size, "8-appearance");
  await layer(page).getByRole("button", { name: "Continue →", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  // While step 1 fades out, Tab already moves only through step 2.
  for (let press = 0; press < 3; press++) {
    await page.keyboard.press("Tab");
    assert(await page.evaluate(() => {
      const active = document.activeElement;
      return Boolean(active?.closest('[role="dialog"][aria-label="Set up your agent"]')) && !active?.closest('[data-first-day-step="personalise"]');
    }), "Tab skips the leaving step");
  }
  await page.waitForFunction(() => document.querySelectorAll("[data-first-day-step]").length === 1);
  assert.equal((await getJson(`/api/agents/${agentName}`, headers)).icon, "moss:sky");

  // Step 2 opens with what is already connected flowing in: the cards cascade, Trello's wire draws into the
  // agent with its chips popping as it lands, and then it pulses.
  if (size === "desktop") {
    await page.waitForFunction(() => document.querySelector('.first-day-wires path[data-app="trello"].is-drawing'), undefined, { polling: "raf", timeout: 3000 });
    assert(await page.locator(".first-day-chips li.is-entering").count() > 0, "Trello's chips pop in as its wire lands");
    await page.locator('.first-day-wires path[data-pulse="trello"]').waitFor({ state: "attached", timeout: 3000 });
  }
  // Step 2: the existing Trello connection is live with its two abilities ticked.
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await page.getByRole("status").filter({ hasText: "1 of 10 apps plugged in" }).waitFor();
  // Back returns to the look, name still fixed; Continue saves the new look and comes back.
  await layer(page).getByRole("button", { name: `Back to ${agentName}'s look`, exact: true }).click();
  await layer(page).getByRole("heading", { name: `Make ${agentName} yours`, exact: true }).waitFor();
  assert.equal(await layer(page).getByLabel("Agent name", { exact: true }).count(), 0, "Back keeps the name read-only");
  await layer(page).getByRole("button", { name: "Warm coral", exact: true }).click();
  await layer(page).getByRole("button", { name: "Continue →", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll("[data-first-day-step]").length === 1);
  assert.equal((await getJson(`/api/agents/${agentName}`, headers)).icon, "moss:coral");
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await appCard(page, "trello").getByRole("button").click();
  const ticks = Object.fromEntries(await Promise.all(["Read your boards", "Find cards assigned to you", "Create cards", "Move or archive cards"]
    .map(async label => [label, await sheet(page).getByRole("checkbox", { name: label }).isChecked()] as const)));
  assert.deepEqual(ticks, { "Read your boards": true, "Find cards assigned to you": true, "Create cards": false, "Move or archive cards": false });
  await sheet(page).getByRole("button", { name: "Disconnect", exact: true }).waitFor();
  await capture(page, size, "8-trello-live-sheet");
  // Escape closes the open sheet, not the layer under it.
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await layer(page).count(), 1);

  // Closing keeps progress and changes nothing: the card is still there after a reload. The layer fades out,
  // inert meanwhile, so the page behind takes focus and clicks at once.
  await layer(page).getByRole("button", { name: "Close setup", exact: true }).click();
  await layer(page).waitFor({ state: "detached" });
  await page.reload();
  await card.waitFor({ state: "attached" });
  // At 390 px the card waits, hidden, in the closed drawer.
  assert.equal((await card.locator(".setup-card-action").textContent())?.trim(), "Finish setup");

  // From the account menu: focus moves into the layer, Tab stays there, Escape closes and returns focus.
  const menu = await openAccountMenu(page);
  await menu.getByRole("menuitem", { name: "Finish setup", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  const focusInLayer = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"][aria-label="Set up your agent"]')));
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="dialog"][aria-label="Set up your agent"]')));
  const stops = await layer(page).locator('a[href], button:not([disabled]), input:not([disabled])').count();
  for (let press = 0; press < stops + 2; press++) {
    await page.keyboard.press(press % 3 === 2 ? "Shift+Tab" : "Tab");
    assert(await focusInLayer(), "Tab stays inside the setup layer");
  }
  // Right after a sheet closes, the page behind takes clicks.
  // Measure once the cards have stopped cascading in and Tab has stopped scrolling the list.
  await page.waitForFunction(() => (window as any).__still());
  const trelloCard = (await appCard(page, "trello").getByRole("button").boundingBox())!;
  await appCard(page, "trello").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
  // A raw click, straight away: it lands on the card only if the leaving sheet lets clicks through.
  await page.mouse.click(trelloCard.x + trelloCard.width / 2, trelloCard.y + trelloCard.height / 2);
  await sheet(page).getByRole("heading", { name: `What ${agentName} gets in Trello`, exact: true }).waitFor();
  await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
  await sheet(page).waitFor({ state: "detached" });
  // Once Escape has closed a sheet, the next Escape closes the layer at once, even while the sheet fades.
  await appCard(page, "trello").getByRole("button").click();
  await sheet(page).getByRole("checkbox").first().waitFor();
  await page.waitForFunction(() => Boolean(document.activeElement?.closest(".first-day-sheet")));
  // While a sheet is open, Tab stays inside it.
  for (let press = 0; press < 8; press++) {
    await page.keyboard.press(press % 3 === 2 ? "Shift+Tab" : "Tab");
    assert(await page.evaluate(() => Boolean(document.activeElement?.closest(".first-day-sheet"))), "Tab stays inside the open sheet");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await layer(page).waitFor({ state: "detached", timeout: 2000 });
  // Focus returns to the account button; on phones the drawer has closed, so it returns to the Menu button instead.
  await page.waitForFunction(mobile => Boolean(document.activeElement?.classList.contains(mobile ? "sidebar-mobile-toggle" : "sidebar-account-trigger")), size === "mobile");

  // A sign-in from the layer: the provider's return reopens the layer at step 2 with the app live.
  // On phones the drawer the account menu was opened from is still open behind the closed layer.
  if (size === "mobile" && !(await page.locator("aside.sidebar.sidebar-mobile-open").count())) await page.getByRole("button", { name: "Menu", exact: true }).click();
  await card.getByRole("button", { name: "Finish setup", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "miro").filter({ hasText: "Connect" }).waitFor();
  const linkedBefore = linked.length;
  await appCard(page, "miro").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Continue to Miro", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "miro").filter({ hasText: "● live" }).waitFor();
  assert.deepEqual(linked.slice(linkedBefore), ["miro"], "One Miro sign-in");
  assert(!new URL(page.url()).searchParams.has("status"), "The provider's return parameters are cleared");
  assert.equal(await page.locator(".first-day").count(), 1, "The return reopens the layer, not the takeover");
  await page.getByRole("status").filter({ hasText: "2 of 10 apps plugged in" }).waitFor();
  const miro = ONBOARDING_APPS.find(app => app.id === "miro")!;
  const miroGrant = (await grantsOf(agentName, headers)).find(grant => grant.tools.some(tool => miro.abilities.some(ability => ability.tools.includes(tool))));
  assert(miroGrant, "Miro abilities are saved as the agent's grants");
  assert.deepEqual([...miroGrant.tools].sort(), toolsForAbilities(miro, miro.abilities.map(ability => ability.id)).sort());
  await capture(page, size, "8-layer-provider-return");

  // With flows off (the default config), the first look has no routines panel. Back returns to step 2.
  const availability = page.waitForResponse(response => new URL(response.url()).pathname === "/api/flows/availability");
  await layer(page).getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
  await layer(page).getByRole("heading", { name: `${agentName} already had a look around`, exact: true }).waitFor();
  // Flows off: the flows routes answer 404, so the panel stays away.
  assert.equal((await availability).status(), 404, "Flows are off");
  await layer(page).getByText("Looking through Trello…", { exact: true }).waitFor();
  await nextFrames(page, 3);
  assert.equal(await layer(page).getByText(`Teach ${agentName} a habit`).count(), 0, "No routines panel without flows");
  await layer(page).getByRole("button", { name: "Back to your apps", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "miro").filter({ hasText: "● live" }).waitFor();

  // Skip for now finishes: the card goes and the account menu offers Connect your apps.
  await capture(page, size, "8-finish-setup-layer");
  await layer(page).getByRole("button", { name: "Skip for now", exact: true }).click();
  const setup = product.store.db.prepare("SELECT channel_id FROM product_personal_agents WHERE name=?").get(agentName) as { channel_id: string };
  await page.waitForURL(url => new URL(url).searchParams.get("channel") === setup.channel_id);
  await card.waitFor({ state: "detached" });
  const after = await openAccountMenu(page);
  await after.getByRole("menuitem", { name: "Connect your apps", exact: true }).waitFor();
  assert.equal(await after.getByRole("menuitem", { name: "Finish setup", exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("aside.sidebar").waitFor({ state: "attached" });
  await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
  assert.equal(await page.locator(".setup-card").count(), 0);
  await noApprovalPromise(page);
  assert.deepEqual(errors, []);
  await close();
}

/** `prefers-reduced-motion: reduce` through step 1, step 2, an app sheet and a connect: nothing moves. */
async function reducedMotionMember(browser: Browser, size: Size, headers: Record<string, string>, agentName: string) {
  const { page, errors, close } = await openPage(browser, size, headers, { reducedMotion: true });
  const label = `${size} reduced motion`;
  await page.goto(`${BASE}/`);
  // The greeting under reduced motion: only fades, no CSS animation (recorded from just after the page loads).
  await startRecording(page);
  await page.getByRole("heading", { name: `Hello, ${size === "desktop" ? "Lee" : "Ari"}.`, exact: true }).waitFor();
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation on the greeting`);
  assert.equal(await page.locator(".first-day-glow").first().evaluate(glow => getComputedStyle(glow).filter), "none", `${label}: the glow is a gradient, not a blur filter`);
  // Keyboard: Tab from the focused heading reaches Let's begin, and Enter moves on.
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Let's begin →", `${label}: Tab reaches Let's begin`);
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: /^Your agent is ready/ }).waitFor();
  assertNoMotion(await stopRecording(page), `${label} welcome`);
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation on step 1`);
  await startRecording(page);
  await page.getByRole("button", { name: "Mascot 2", exact: true }).click();
  await page.getByRole("button", { name: "Warm coral", exact: true }).click();
  const custom = page.getByLabel("Custom colour", { exact: true });
  await custom.fill("#3a7bd5");
  await custom.blur();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".first-day-preview img")?.src.startsWith("data:image/png"));
  const frames = await stopRecording(page);
  const proceed = page.getByRole("button", { name: `Continue with ${agentName} →`, exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  frames.push(...await continueToConnect(page, size, label, () => proceed.click(), `Plug ${agentName} into your world`));
  await page.locator(".first-day-app-status").filter({ hasText: "Connect" }).first().waitFor();
  if (size === "desktop") await assertWiresAttached(page, `${label}: static wires`);
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation on step 2`);

  await startRecording(page);
  await appCard(page, "trello").getByRole("button").click();
  await sheet(page).getByRole("heading", { name: `What ${agentName} gets in Trello`, exact: true }).waitFor();
  await nextFrames(page, 3);
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation with the sheet open`);
  const shape = await sheet(page).evaluate(form => getComputedStyle(form).transform);
  assert(shape === "none" || shape === "matrix(1, 0, 0, 1, 0, 0)", `${label}: the sheet neither slides nor scales (${shape})`);
  frames.push(...await stopRecording(page));
  // Connecting: the wire turns live without drawing in, and no pulse shows.
  await startRecording(page, true);
  await sheet(page).getByRole("button", { name: "Continue to Trello", exact: true }).click();
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation as an app connects`);
  if (size === "desktop") {
    await assertWiresAttached(page, `${label}: live wire`);
    assert.equal(await page.locator('path[data-app="trello"][data-live="true"]').count(), 1);
    assert(await page.locator("path[data-pulse]").evaluateAll(paths => paths.every(path => getComputedStyle(path).display === "none")), `${label}: no pulse`);
  }
  await capture(page, size, "9-reduced-motion-connect");
  frames.push(...await stopRecording(page));
  assertNoMotion(frames, label);
  // Step 3 arrives still: nothing finite runs as it renders, and no CSS animation (no card cascade, shimmer or breathing).
  await page.getByRole("button", { name: `See what ${agentName} found →`, exact: true }).click();
  await page.getByRole("heading", { name: `${agentName} already had a look around`, exact: true }).waitFor();
  assert(await page.evaluate(() => (window as any).__still()), `${label}: step 3 renders with nothing finite running`);
  await page.getByText("Looking through Trello…", { exact: true }).waitFor();
  assert(await page.evaluate(() => (window as any).__still()), `${label}: the placeholders arrive still`);
  assert.deepEqual(await runningCssAnimations(page), [], `${label}: no CSS animation on step 3`);
  assert.deepEqual(errors, []);
  await close();
}

/**
 * An app connected elsewhere but without abilities: its sheet opens by itself as step 2 arrives, while
 * the step may still be rising. The sheet's backdrop must still cover the whole window.
 */
async function sheetOnArrival(browser: Browser, size: Size, headers: Record<string, string>) {
  const me = await getJson("/api/auth/me", headers);
  accounts.push({ id: `account-waiting-${size}`, user_id: `nest:test:${me.id ?? me.human.id}`, toolkit: "slack", status: "ACTIVE" });
  const { page, errors, close } = await openPage(browser, size, headers);
  const label = `${size} sheet on arrival`;
  await page.goto(`${BASE}/`);
  await page.getByRole("button", { name: "Let's begin →", exact: true }).click();
  await page.getByRole("heading", { name: /^Your agent is ready/ }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  await startRecording(page);
  await page.getByRole("button", { name: /^Continue with / }).click();
  await sheet(page).getByRole("heading", { name: /gets in Slack$/ }).waitFor();
  // Record until step 1 is gone and the rise, the hand-over and the sheet's entrance have all finished.
  await page.waitForFunction(() => document.querySelectorAll("[data-first-day-step]").length === 1 && (window as any).__still()
    && ["[data-first-day-step]", ".first-day-sheet"].map(selector => getComputedStyle(document.querySelector(selector)!))
      .every(style => ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(style.transform) && Number(style.opacity) === 1));
  await nextFrames(page, 3);
  const frames = await stopRecording(page);
  const covered = frames.filter(frame => frame.backdrop);
  assert(covered.length > 0, `${label}: the sheet opened by itself`);
  const arrived = frames.find(frame => frame.steps.some(step => step.step === "connect"))!;
  const rising = covered.filter(frame => frame.steps.some(step => step.step === "connect" && step.transform !== "none"));
  measured[label] = { sheetAfterStepMs: Math.round(covered[0].t - arrived.t), framesWithSheetWhileStepMoves: rising.length, firstBackdrop: covered[0].backdrop };
  // The regression this guards: a sheet opened while step 2 is still rising. Make sure some frames caught that.
  assert(rising.length > 0, `${label}: the sheet opened while step 2 was still rising`);
  for (const frame of covered) {
    const { x, y, w, h } = frame.backdrop!;
    assert(Math.abs(x) <= 1 && Math.abs(y) <= 1 && Math.abs(w - frame.viewport.w) <= 1 && Math.abs(h - frame.viewport.h) <= 1,
      `${label}: the backdrop covers the window (${JSON.stringify(frame.backdrop)} in ${JSON.stringify(frame.viewport)})`);
  }
  await capture(page, size, "6-sheet-on-arrival");
  await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
  await sheet(page).waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await close();
}
