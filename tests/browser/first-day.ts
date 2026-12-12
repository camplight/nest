// First-day onboarding in a real browser: a real engine, the Nest gateway, the user UI, and a
// test-only Composio transport. No provider, Google or model call leaves this process.
import { chromium, type Browser, type Page } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { AgentCharacterSchema, ONBOARDING_APPS, toolsForAbilities } from "../../packages/schemas/src/index";
import { createEngine } from "./engine";
import { createComposioProvider } from "../../apps/api/src/integrations/composio";
import { createOrgOpsClient } from "../../packages/orgops-client/src/index";
import { createApp } from "../../apps/api/src/app";

const PORT = 5331;
const BASE = `http://127.0.0.1:${PORT}`;
const PROVIDER = "https://connect.composio.dev";
const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const dir = mkdtempSync(join(tmpdir(), "nest-first-day-browser-"));
const screenshots = mkdtempSync(join(tmpdir(), "nest-first-day-screenshots-"));

// ---- Test-only Composio transport: auth configs for all seven toolkits, accounts per member.
const toolkitNames: Record<string, string> = {
  gmail: "Gmail", googledrive: "Google Drive", slack: "Slack", trello: "Trello",
  miro: "Miro", fathom: "Fathom", loomio: "Loomio",
};
const authConfigs = Object.fromEntries(Object.keys(toolkitNames).map(slug => [slug, `test-config-${slug}`]));
const toolkitOf = new Map(ONBOARDING_APPS.flatMap(app => app.abilities.flatMap(ability => ability.tools.map(tool => [tool, ability.toolkit] as const))));
type Account = { id: string; user_id: string; toolkit: string; status: string };
const accounts: Account[] = [];
const links = new Map<string, { user_id: string; toolkit: string }>();
const linked: string[] = [];
/** What the next hosted sign-in does: "failed" once, then back to "success". */
let nextOutcome: "success" | "failed" = "success";
const accountView = (a: Account) => ({ id: a.id, user_id: a.user_id, toolkit: { slug: a.toolkit }, status: a.status });
const toolView = (slug: string) => ({ slug, name: slug, description: "Test-only action.", toolkit: { slug: toolkitOf.get(slug) }, input_parameters: { type: "object" } });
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
const product = createApp({
  connections: createComposioProvider(composio),
  connectionEngineToken: "test-runner",
  personalAgent: { modelId: "test-model", runnerId: "test-runner", workspaceRoot: join(dir, "personal") },
  onboardingApps: ONBOARDING_APPS.map(app => app.id),
  orgops,
  dbPath: join(dir, "product.sqlite"),
});

const json = { "content-type": "application/json" };
const post = (path: string, body: unknown, headers: Record<string, string>) =>
  product.app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
const getJson = async (path: string, headers: Record<string, string>) => {
  const response = await product.app.request(path, { headers });
  assert(response.ok, `${path} answers ${response.status}`);
  return response.json() as Promise<any>;
};
async function signIn(username: string, password: string) {
  const login = await post("/api/auth/login", { username, password }, json);
  assert(login.ok, `${username} signs in`);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  return { cookie, ...json };
}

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
      method: "PUT", headers, body: JSON.stringify({ tools: toolsForAbilities(trello, "trello", ["boards", "mine"]) }),
    });
    assert(saved.ok);
    return headers;
  }

  // Members who existed before launch are offered Finish setup; members invited after it get the takeover.
  const before = { desktop: await existingMember("alex@example.com", "Alex-Agent"), mobile: await existingMember("sam@example.com", "Sam-Agent") };
  setLaunch(Date.now() + 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  const after = { desktop: await invite("robin@example.com"), mobile: await invite("kai@example.com") };

  const browser = await chromium.launch();
  try {
    await newMember(browser, "desktop", after.desktop, "Robin-Agent");
    await newMember(browser, "mobile", after.mobile, "Kai-Agent");
    await memberFromBefore(browser, "desktop", before.desktop, "Alex-Agent");
    await memberFromBefore(browser, "mobile", before.mobile, "Sam-Agent");
  } finally {
    await browser.close();
  }
  console.log(`Real engine; test-only Composio transport; no provider, Google or model call. Screenshots: ${screenshots}`);
  console.log("first-day browser checks passed");
} finally {
  if (heartbeat) clearInterval(heartbeat);
  server.kill("SIGTERM");
  product.store.close();
  engine.db.close();
  rmSync(dir, { recursive: true, force: true });
}

type Size = "desktop" | "mobile";

async function openPage(browser: Browser, size: Size, headers: Record<string, string>) {
  const context = await browser.newContext({ viewport: size === "desktop" ? DESKTOP : MOBILE });
  await context.addCookies([{ name: "nest_session", value: headers.cookie.slice("nest_session=".length), url: BASE, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    const response = await product.app.request(url.pathname + url.search, {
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

function appCard(page: Page, app: string) { return page.locator(`.first-day-app[data-app="${app}"]`); }
function appStatus(page: Page, app: string) { return appCard(page, app).locator(".first-day-app-status"); }
function layer(page: Page) { return page.getByRole("dialog", { name: "Set up your agent", exact: true }); }
function sheet(page: Page) { return page.locator(".first-day-sheet"); }

async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: "Account", exact: true }).click();
  return page.getByRole("menu");
}

async function grantsOf(agentName: string, headers: Record<string, string>) {
  return getJson(`/api/integrations/agents/${agentName}/grants`, headers) as Promise<{ connectionId: string; tools: string[] }[]>;
}

/** A member invited after launch: takeover, personalise, connect, a cancelled sign-in, resume and skip. */
async function newMember(browser: Browser, size: Size, headers: Record<string, string>, agentName: string) {
  const { page, errors, close } = await openPage(browser, size, headers);
  // 1. Sign-in lands on the takeover, without the workspace sidebar.
  await page.goto(`${BASE}/`);
  await page.getByRole("heading", { name: /^Your agent is ready/ }).waitFor();
  assert.equal(await page.locator("aside.sidebar").count(), 0, "The takeover hides the sidebar");
  assert.equal(await page.getByRole("navigation", { name: "Main navigation" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Sign out", exact: true }).count(), 1, "The takeover's way out");
  assert.equal(await page.getByLabel("Agent name", { exact: true }).inputValue(), agentName, "The suggested name comes from the email");
  await capture(page, size, "1-personalise");

  // 2. Pom in violet, keeping the suggested name.
  const pom = AgentCharacterSchema.options.indexOf("pom") + 1;
  await page.getByRole("button", { name: `Mascot ${pom}`, exact: true }).click();
  await page.getByRole("button", { name: "Violet", exact: true }).click();
  const proceed = page.getByRole("button", { name: `Continue with ${agentName} →`, exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.startsWith("Continue with") && !b.disabled));
  await proceed.click();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  assert.match(await page.locator(".first-day-agent img").getAttribute("src") ?? "", /pom-violet\.png$/);
  assert.equal((await getJson(`/api/agents/${agentName}`, headers)).icon, "pom:violet");
  await page.locator(".first-day-app-status").filter({ hasText: "Connect" }).first().waitFor();
  await capture(page, size, "2-connect");

  // 3. Trello without "Move or archive cards": one sign-in, then exactly three abilities' tools.
  await appCard(page, "trello").getByRole("button").click();
  await sheet(page).getByRole("heading", { name: `What ${agentName} gets in Trello`, exact: true }).waitFor();
  await sheet(page).getByRole("checkbox", { name: "Move or archive cards" }).uncheck();
  await capture(page, size, "3-trello-sheet");
  await sheet(page).getByRole("button", { name: "Continue to Trello", exact: true }).click();
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  assert(!new URL(page.url()).searchParams.has("status"), "The provider's return parameters are cleared");
  const trello = ONBOARDING_APPS.find(app => app.id === "trello")!;
  const afterTrello = await grantsOf(agentName, headers);
  assert.equal(afterTrello.length, 1);
  assert.deepEqual([...afterTrello[0].tools].sort(), toolsForAbilities(trello, "trello", ["boards", "mine", "create"]).sort());
  assert.equal((await getJson(`/api/integrations/agents/${agentName}/skill`, headers)).enabled, true, "Saving abilities turns app access on");
  await page.locator(".first-day-bubble").filter({ hasText: trello.connectedLine }).waitFor();

  // 4. Gmail + Drive: two sign-ins in a row, one card, live only after both.
  const before = linked.length;
  await appCard(page, "google").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Continue to Gmail + Drive", exact: true }).click();
  await appStatus(page, "google").filter({ hasText: "● live" }).waitFor({ timeout: 30000 });
  assert.deepEqual(linked.slice(before), ["gmail", "googledrive"], "Google signs in to Gmail, then Drive");
  await page.getByRole("status").filter({ hasText: "3 of 7 tools plugged in" }).waitFor();
  assert.equal((await grantsOf(agentName, headers)).length, 3);
  await capture(page, size, "4-connected");

  // 5. A cancelled sign-in leaves the card unconnected with a reason.
  nextOutcome = "failed";
  await appCard(page, "slack").getByRole("button").click();
  await sheet(page).getByRole("button", { name: "Continue to Slack", exact: true }).click();
  await appCard(page, "slack").getByRole("alert").filter({ hasText: "Sign-in was cancelled. Try again." }).waitFor();
  assert.equal(await appStatus(page, "slack").innerText(), "Connect");
  await capture(page, size, "5-cancelled");

  // 6. A reload mid-flow resumes at the connect step.
  await page.reload();
  await page.getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "google").filter({ hasText: "● live" }).waitFor();
  assert.equal(await page.locator("aside.sidebar").count(), 0);

  // 7. Skip for now finishes and opens the agent chat; the workspace takes over from then on.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click();
  const setup = product.store.db.prepare("SELECT channel_id FROM product_personal_agents WHERE name=?").get(agentName) as { channel_id: string };
  await page.waitForURL(url => new URL(url).searchParams.get("channel") === setup.channel_id);
  await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
  await page.reload();
  await page.locator("aside.sidebar").waitFor({ state: "attached" });
  await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
  assert.equal(await page.locator(".first-day").count(), 0, "A finished member is not taken over again");
  assert.equal(await page.locator(".setup-card").count(), 0, "No setup card once onboarding is finished");
  const menu = await openAccountMenu(page);
  assert.equal(await menu.getByRole("menuitem", { name: "Finish setup", exact: true }).count(), 0);
  await menu.getByRole("menuitem", { name: "Connect your apps", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await capture(page, size, "7-connect-your-apps");
  // A re-entry's Skip for now just closes the layer and stays in the chat.
  const chatUrl = page.url();
  await layer(page).getByRole("button", { name: "Skip for now", exact: true }).click();
  await layer(page).waitFor({ state: "detached" });
  assert.equal(page.url(), chatUrl);
  await noApprovalPromise(page);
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
  assert.equal((await page.locator(".quick-tour-trigger").textContent())?.trim(), "Quick tour", "One call to action at a time");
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
  await layer(page).getByRole("heading", { name: `Make ${agentName} yours`, exact: true }).waitFor();
  assert.equal(await layer(page).getByLabel("Agent name", { exact: true }).count(), 0, "The name is read-only");
  assert.equal((await layer(page).locator(".first-day-name strong").innerText()).trim(), agentName);
  await layer(page).getByRole("button", { name: "Sky blue", exact: true }).click();
  await capture(page, size, "8-appearance");
  await layer(page).getByRole("button", { name: "Continue →", exact: true }).click();
  await layer(page).getByRole("heading", { name: `Plug ${agentName} into your world`, exact: true }).waitFor();
  assert.equal((await getJson(`/api/agents/${agentName}`, headers)).icon, "moss:sky");

  // Step 2: the existing Trello connection is live with its two abilities ticked.
  await appStatus(page, "trello").filter({ hasText: "● live" }).waitFor();
  await page.getByRole("status").filter({ hasText: "1 of 7 tools plugged in" }).waitFor();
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

  // Closing keeps progress and changes nothing: the card is still there after a reload.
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
  await page.keyboard.press("Escape");
  await layer(page).waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Account");

  // A sign-in from the layer: the provider's return reopens the layer at step 2 with the app live.
  if (size === "mobile") await page.getByRole("button", { name: "Menu", exact: true }).click();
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
  await page.getByRole("status").filter({ hasText: "2 of 7 tools plugged in" }).waitFor();
  const miro = ONBOARDING_APPS.find(app => app.id === "miro")!;
  const miroGrant = (await grantsOf(agentName, headers)).find(grant => grant.tools.some(tool => miro.abilities.some(ability => ability.tools.includes(tool))));
  assert(miroGrant, "Miro abilities are saved as the agent's grants");
  assert.deepEqual([...miroGrant.tools].sort(), toolsForAbilities(miro, "miro", miro.abilities.map(ability => ability.id)).sort());
  await capture(page, size, "8-layer-provider-return");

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
