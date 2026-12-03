import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp as createEngine } from "../../../../vendor/orgops/apps/api/src/app";
import { createOrgOpsClient } from "@nest/orgops-client";
import { createApp } from "../app";
import { LINKEDIN_TOOLKIT } from "./unipile";
import type { ConnectionProvider } from "./provider";
import { createComposioProvider } from "./composio";
import { actionChange } from "./action-lines";
import { MAX_CONNECTION_ACTIONS, MAX_CONNECTION_GRANT_BYTES, MAX_CONNECTION_CATALOG_PAGES } from "@nest/schemas";
import { generate } from "@orgops/llm";
import { createTurnExecutor } from "../../../../vendor/orgops/apps/agent-runner/src/turn-executor";
import { createRunnerApi } from "../../../../vendor/orgops/apps/agent-runner/src/runner/api";
import { createRunnerState } from "../../../../vendor/orgops/apps/agent-runner/src/runner/state";
vi.mock("@orgops/llm", async (original) => ({
  ...await original<typeof import("@orgops/llm")>(),
  generate: vi.fn(),
}));
vi.mock("models-dev-db", () => ({ getModel: async () => ({limit:{context:128000}}) }));
let dir: string,
  engine: ReturnType<typeof createEngine>,
  product: ReturnType<typeof createApp>,
  headers: Record<string, string>,
  subject: string,
  channel: string,
  localId: string;
let linkedinOwner = "", linkedinWrites = 0;
let executionCount = 0,
  shared = false,
  foreign = false,
  disabled = false,
  failExecute = false;
let toolTags: string[] = ["readOnlyHint"],
  providerSaysNo = false,
  providerThrows = false,
  failStatus = 500,
  engineDown = false,
  secretsDown = false;
let catalogTools: {slug:string;toolkit:{slug:string};input_parameters?:unknown}[] = [];
let linkStatus = 200;
let extraAccounts: Record<string, unknown>[] = [];
let catalogMode: "normal" | "failure" | "repeated" | "endless" = "normal";
let duringTool: (()=>Promise<void>) | undefined;
let duringCatalog: (()=>Promise<void>) | undefined;
const largeTools = (count = 175) => Array.from({length:count}, (_, i) => ({
  slug: `TRELLO_${i}_${"A".repeat(180)}`, toolkit: {slug:"trello"},
}));
const requests: { path: string; body: any }[] = [];
const call = (path: string, method = "GET", body?: unknown, h = headers) =>
  product.app.request(path, {
    method,
    headers: h,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const account = () => ({
  id: "provider-account",
  user_id: foreign ? "foreign" : subject,
  toolkit: { slug: "trello" },
  status: "ACTIVE",
  is_disabled: disabled,
  experimental: { account_type: shared ? "SHARED" : "PRIVATE" },
});
beforeEach(async () => {
  vi.stubEnv("ORGOPS_MASTER_KEY", Buffer.alloc(32, 171).toString("base64"));
  dir = mkdtempSync(join(tmpdir(), "nest-connections-"));
  executionCount = 0; linkedinWrites = 0;
  shared = false;
  foreign = false;
  disabled = false;
  failExecute = false;
  toolTags = ["readOnlyHint"]; providerSaysNo = false; providerThrows = false; failStatus = 500; engineDown = false; secretsDown = false;
  // The skill's event shapes import zod, so the engine reads them where the repo's packages resolve.
  vi.stubEnv("ORGOPS_SKILL_ROOTS", join(process.cwd(), "skills"));
  requests.length = 0;
  catalogTools = []; catalogMode = "normal"; linkStatus = 200; extraAccounts = []; duringCatalog = undefined; duringTool = undefined;
  engine = createEngine({
    projectRoot: dir,
    dataDir: dir,
    dbPath: join(dir, "engine.sqlite"),
    adminUser: "owner",
    adminPass: "password",
    runnerToken: "runner",
  });
  const provider = createComposioProvider({
    apiKey: "secret-service-key",
    instanceId: "test",
    callbackUrl: "https://nest.example/onboarding",
    authConfigs: { trello: "auth-config" },
    fetch: async (url, init) => {
      const u = new URL(String(url)),
        path = u.pathname.replace("/api/v3.1", ""),
        body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, body });
      expect(u.origin).toBe("https://backend.composio.dev");
      expect(new Headers(init?.headers).get("x-api-key")).toBe(
        "secret-service-key",
      );
      expect(init?.redirect).toBe("error");
      if (path === "/connected_accounts")
        return Response.json({
          items: [
            account(),
            { ...account(), id: "foreign-account", user_id: "foreign" },
            ...extraAccounts,
          ],
        });
      if (path === "/connected_accounts/provider-account")
        return Response.json(account());
      if (path === "/connected_accounts/link")
        return linkStatus === 200
          ? Response.json({ redirect_url: "https://connect.composio.dev/fixture" })
          : Response.json(
              { error: { slug: "APIKey_InsufficientPermissions", message: "secret-provider-detail" } },
              { status: linkStatus },
            );
      if (path === "/toolkits") {
        // The provider rejects an empty search parameter.
        if (u.searchParams.get("search") === "") return Response.json({}, { status: 400 });
        return Response.json({
          items: [
            { slug: "trello", name: "Trello", meta: { description: "Boards" } },
            { slug: "asana", name: "Asana", meta: { description: "Tasks" } },
          ],
          next_cursor: "next-page",
        });
      }
      if (path === "/toolkits/trello")
        return Response.json({ slug: "trello", name: "Trello", meta: { description: "Boards" } });
      if (path.endsWith("/revoke")) return Response.json({ ok: true });
      if (path === "/tools") {
        const cursor = Number(u.searchParams.get("cursor") ?? 0);
        if (duringCatalog) { const action = duringCatalog; duringCatalog = undefined; await action(); }
        if (catalogMode === "failure" && cursor >= 50) return Response.json({}, {status:503});
        return Response.json({items:catalogMode === "endless" ? [] : catalogTools.slice(cursor,cursor+50),
          ...(catalogMode === "endless" ? {} : {total_items: catalogTools.length}),
          next_cursor: catalogMode === "endless" ? String(cursor+50) : catalogMode === "repeated" ? "50" : catalogTools.length>cursor+50 ? String(cursor+50) : null});
      }
      if (path === "/tools/TRELLO_GET_BOARDS") {
        if (duringTool) {const action=duringTool; duringTool=undefined; await action();}
        return Response.json({
          slug: "TRELLO_GET_BOARDS",
          name: "Get boards",
          toolkit: { slug: "trello" },
          tags: toolTags,
          input_parameters: { type: "object" },
        });
      }
      if (path === "/tools/OTHER_TOOL")
        return Response.json({
          slug: "OTHER_TOOL",
          toolkit: { slug: "slack" },
        });
      if (path === "/tools/execute/TRELLO_GET_BOARDS") {
        executionCount++;
        if (providerThrows) throw new TypeError("fetch failed");
        if (providerSaysNo)
          return Response.json({ data: {}, successful: false, error: "secret-provider-detail" });
        return Response.json(
          failExecute
            ? { error: "secret-provider-detail" }
            : { data: { boards: ["private-result"] } },
          { status: failExecute ? failStatus : 200 },
        );
      }
      throw Error("Unexpected provider request " + path);
    },
  });
  const client = createOrgOpsClient("http://engine", async (url, init) => {
    expect(new URL(String(url)).pathname.startsWith("/api/composio")).toBe(
      false,
    );
    if (engineDown && init?.method === "POST" && new URL(String(url)).pathname === "/api/events")
      throw new TypeError("engine unreachable");
    // The engine refuses the credential; the human-scoped request itself is real.
    if (secretsDown && init?.method === "POST" && new URL(String(url)).pathname === "/api/secrets")
      return Response.json({ error: "secret store unavailable" }, { status: 503 });
    return engine.app.fetch(new Request(url, init));
  });
  product = createApp({
    orgops: client,
    connections: provider,
    additionalConnections: [{
      id:'linkedin-fixture',toolkits:[LINKEDIN_TOOLKIT],subject:owner=>`li:${owner}`,
      apps:async()=>({items:[{slug:LINKEDIN_TOOLKIT,name:'LinkedIn',description:'',connectable:true}],nextCursor:null}),
      accounts:async owner=>({items:[{id:'provider-account',subject:`li:${owner}`,toolkit:LINKEDIN_TOOLKIT,status:'ACTIVE',disabled:false,shared:false}],nextCursor:null}),
      account:async id=>({id,subject:`li:${linkedinOwner}`,toolkit:LINKEDIN_TOOLKIT,status:'ACTIVE',disabled:false,shared:false}),
      link:async()=>({redirectUrl:'https://auth.unipile.com/test'}),revoke:async()=>{},
      tools:async()=>({items:[{slug:'LINKEDIN_PUBLISH_PERSONAL',name:'Publish',description:'',toolkit:LINKEDIN_TOOLKIT,tags:['createHint'],inputParameters:{}}],nextCursor:null}),
      tool:async slug=>({slug,name:'Publish',description:'',toolkit:LINKEDIN_TOOLKIT,tags:['createHint'],inputParameters:{}}),
      execute:async()=>{linkedinWrites++;return {id:'linkedin-post'};},
    } satisfies ConnectionProvider],
    connectionEngineToken: "runner",
    dbPath: join(dir, "product.sqlite"),
    personalAgent: {
      modelId: "model",
      runnerId: "runner",
      workspaceRoot: join(dir, "personal"),
    },
  });
  const login = await call(
    "/api/auth/login",
    "POST",
    { username: "owner", password: "password" },
    { "content-type": "application/json" },
  );
  headers = {
    "content-type": "application/json",
    cookie: login.headers.getSetCookie()[0].split(";")[0],
  };
  const me = await (await call("/api/auth/me")).json();
  subject = provider.subject(me.id); linkedinOwner = me.id;
  await call("/api/models", "POST", {
    id: "model",
    provider: "openrouter",
    modelName: "test-only",
    enabled: true,
  });
  await call(
    "/api/runners/register",
    "POST",
    { existingRunnerId: "runner", displayName: "Test" },
    { "content-type": "application/json", "x-nest-runner-token": "runner" },
  );
  const setup = await call("/api/onboarding/agent", "POST", {
    name: "PuffOwner",
    character: "puff",
    brief: "Test",
  });
  expect(setup.status).toBe(200);
  channel = (await setup.json()).channelId;
  const list = await (await call("/api/integrations/connections")).json();
  expect(list.items).toHaveLength(1);
  localId = list.items[0].id;
});
afterEach(() => {
  product.store.close();
  engine.db.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function enable() {
  expect(
    (
      await call(
        "/api/integrations/agents/PuffOwner/grants/" + localId,
        "PUT",
        { tools: ["TRELLO_GET_BOARDS"] },
      )
    ).status,
  ).toBe(200);
  const enabled = await call(
    "/api/integrations/agents/PuffOwner/skill",
    "POST",
    {},
  );
  expect(enabled.status).toBe(200);
  expect(await enabled.text()).not.toContain("nest_connection_");
  const secrets = await engine.app.request("/api/secrets/env", {
    headers: {
      "x-orgops-runner-token": "runner",
      "x-orgops-agent-name": "PuffOwner",
      "x-orgops-channel-id": channel,
    },
  });
  expect(secrets.status).toBe(200);
  const env = await secrets.json();
  const token = env.NEST_CONNECTION_TOKEN ?? env.env?.NEST_CONNECTION_TOKEN;
  expect(token).toMatch(/^nest_connection_/);
  return {
    "content-type": "application/json",
    authorization: "Bearer " + token,
  };
}
const execute = (
  h: Record<string, string>,
  args = { board: "private-argument" },
) =>
  call(
    "/api/integrations/skill/execute",
    "POST",
    { connectionId: localId, tool: "TRELLO_GET_BOARDS", arguments: args },
    h,
  );
it("keeps user sessions, provider account IDs and agent credentials separate", async () => {
  expect(
    (await call("/api/integrations/config", "GET", undefined, {})).status,
  ).toBe(401);
  expect(
    (
      await call("/api/integrations/config", "GET", undefined, {
        "x-nest-runner-token": "runner",
      })
    ).status,
  ).toBe(401);
  expect((await call("/api/composio/config")).status).toBe(410);
  expect(localId).not.toBe("provider-account");
  const linked = await call("/api/integrations/connections/link", "POST", {
    toolkit: "trello",
  });
  expect(linked.status).toBe(201);
  expect(requests.at(-1)?.body).toEqual({
    auth_config_id: "auth-config",
    user_id: subject,
    callback_url: "https://nest.example/onboarding",
  });
  const h = await enable();
  expect(
    (await call("/api/integrations/connections", "GET", undefined, h)).status,
  ).toBe(403);
  expect(
    (await call("/api/integrations/skill/tools", "GET", undefined, headers))
      .status,
  ).toBe(403);
  const result = await execute(h);
  expect(result.status).toBe(200);
  expect(executionCount).toBe(1);
  expect(requests.at(-1)?.body).toEqual({
    user_id: subject,
    connected_account_id: "provider-account",
    arguments: { board: "private-argument" },
  });
  const audit = JSON.stringify(
    product.store.db.prepare("SELECT * FROM product_audit").all(),
  );
  for (const value of [
    "secret-service-key",
    "nest_connection_",
    "private-argument",
    "private-result",
  ])
    expect(audit).not.toContain(value);
  const row = product.store.db
    .prepare("SELECT * FROM product_connection_tokens")
    .get() as any;
  expect(row.token_hash).toHaveLength(64);
  expect(JSON.stringify(row)).not.toContain(h.authorization.slice(7));
});
it("lists granted actions with their argument names and still lists them without the catalog", async () => {
  const h = await enable();
  catalogTools = [
    {slug:"TRELLO_OTHER", toolkit:{slug:"trello"}, input_parameters:{properties:{secret_flag:{}}}},
    ...Array.from({length:50}, (_, i) => ({slug:`TRELLO_FILLER_${i}`, toolkit:{slug:"trello"}})),
    {slug:"TRELLO_GET_BOARDS", toolkit:{slug:"trello"}, input_parameters:{type:"object", properties:{board_id:{type:"string"}, limit:{type:"integer"}}, required:["board_id"]}},
  ];
  const before = requests.filter(request => request.path === "/tools").length;
  const listed = await (await call("/api/integrations/skill/tools", "GET", undefined, h)).json() as any;
  expect(listed.connections).toEqual([{connectionId: localId, app: "trello", tools: ["TRELLO_GET_BOARDS"], arguments: {TRELLO_GET_BOARDS: "board_id*, limit"}}]);
  expect(listed.help).toContain("* marks a required");
  // Catalog pages are followed until every granted action is found, then cached.
  expect(requests.filter(request => request.path === "/tools").length - before).toBe(2);
  await call("/api/integrations/skill/tools", "GET", undefined, h);
  expect(requests.filter(request => request.path === "/tools").length - before).toBe(2);
  // Ungranted actions in the catalog are never listed.
  expect(JSON.stringify(listed)).not.toContain("secret_flag");
});
it("still lists granted actions when the provider catalog fails", async () => {
  const h = await enable();
  catalogMode = "failure";
  catalogTools = Array.from({length:60}, (_, i) => ({slug:`TRELLO_FILLER_${i}`, toolkit:{slug:"trello"}}));
  const listed = await call("/api/integrations/skill/tools", "GET", undefined, h);
  expect(listed.status).toBe(200);
  expect((await listed.json() as any).connections[0]).toMatchObject({tools: ["TRELLO_GET_BOARDS"], arguments: {}});
});
it("validates exact grants, cross-toolkit tools, provider ownership and revocation", async () => {
  expect(
    (
      await call(
        "/api/integrations/agents/PuffOwner/grants/" + localId,
        "PUT",
        { tools: ["OTHER_TOOL"] },
      )
    ).status,
  ).toBe(400);
  const h = await enable();
  for (const flag of ["shared", "foreign", "disabled"]) {
    shared = flag === "shared";
    foreign = flag === "foreign";
    disabled = flag === "disabled";
    expect((await execute(h)).ok).toBe(false);
  }
  shared = foreign = disabled = false;
  expect(executionCount).toBe(0);
  expect(
    (
      await call(
        "/api/integrations/agents/PuffOwner/grants/" + localId,
        "DELETE",
      )
    ).status,
  ).toBe(200);
  expect((await execute(h)).status).toBe(403);
  await call("/api/integrations/agents/PuffOwner/grants/" + localId, "PUT", {
    tools: ["TRELLO_GET_BOARDS"],
  });
  await call(
    "/api/integrations/connections/" + localId + "/revoke",
    "POST",
    {},
  );
  expect((await execute(h)).status).toBe(403);
});
it("saves a 2,000-action catalog over 64 KB using pages rather than individual lookups", async () => {
  const capabilityHeaders = await enable();
  catalogTools = largeTools(MAX_CONNECTION_ACTIONS);
  const tools = catalogTools.map(tool=>tool.slug);
  const path = "/api/integrations/agents/PuffOwner/grants/"+localId;
  expect(JSON.stringify({tools}).length).toBeGreaterThan(64_000);
  requests.length = 0;
  expect((await call(path,"PUT",{tools})).status).toBe(200);
  expect(requests.filter(request=>request.path === "/tools")).toHaveLength(40);
  expect(requests.some(request=>request.path.startsWith("/tools/"))).toBe(false);
  expect((await (await call("/api/integrations/agents/PuffOwner/grants")).json())[0].tools).toEqual(tools);
  // Future additions and forged IDs are never implicitly granted.
  expect((await call("/api/integrations/skill/execute","POST",{connectionId:localId,tool:"TRELLO_FUTURE_ACTION",arguments:{}}, capabilityHeaders)).status).toBe(403);
});
it("reports the provider's action count only for the unsearched catalog", async () => {
  catalogTools = largeTools(60);
  const path = "/api/integrations/connections/"+localId+"/tools";
  const first = await (await call(path+"?search=")).json() as any;
  expect(first.items).toHaveLength(50);
  expect(first.total).toBe(60);
  expect((await (await call(path+"?search=board")).json() as any).total).toBeUndefined();
});
it("rejects unknown and foreign tools in large lists without changing saved grants", async () => {
  const path = "/api/integrations/agents/PuffOwner/grants/"+localId;
  await call(path,"PUT",{tools:["TRELLO_GET_BOARDS"]});
  catalogTools = largeTools();
  const tools = catalogTools.map(tool=>tool.slug);
  expect((await call(path,"PUT",{tools:[...tools,"TRELLO_FORGED"]})).status).toBe(400);
  catalogTools[0].toolkit.slug = "slack";
  expect((await call(path,"PUT",{tools})).status).toBe(400);
  expect((await (await call("/api/integrations/agents/PuffOwner/grants")).json())[0].tools).toEqual(["TRELLO_GET_BOARDS"]);
});
it.each(["failure","repeated","endless"] as const)("keeps saved grants when large catalog validation has a %s", async mode => {
  const path = "/api/integrations/agents/PuffOwner/grants/"+localId;
  await call(path,"PUT",{tools:["TRELLO_GET_BOARDS"]});
  catalogTools = largeTools(); catalogMode = mode;
  const response = await call(path,"PUT",{tools:catalogTools.map(tool=>tool.slug)});
  expect(response.status).toBe(mode === "failure" ? 502 : 503);
  if (mode === "endless") expect(requests.filter(request=>request.path === "/tools")).toHaveLength(MAX_CONNECTION_CATALOG_PAGES);
  expect((await (await call("/api/integrations/agents/PuffOwner/grants")).json())[0].tools).toEqual(["TRELLO_GET_BOARDS"]);
});
it.each(["revoke","public"] as const)("rechecks %s after paged validation before saving", async change => {
  catalogTools = largeTools();
  duringCatalog = async () => {
    const response = change === "revoke"
      ? await call("/api/integrations/connections/"+localId+"/revoke","POST",{})
      : await call("/api/agents/PuffOwner","PATCH",{visibility:"PUBLIC"});
    expect(response.ok).toBe(true);
  };
  const response = await call("/api/integrations/agents/PuffOwner/grants/"+localId,"PUT",{tools:catalogTools.map(tool=>tool.slug)});
  expect(response.status).toBe(change === "revoke" ? 409 : 403);
  expect(product.store.db.prepare("SELECT * FROM product_connection_grants").all()).toEqual([]);
});
it("bounds action-list counts and bytes without enlarging execution requests", async () => {
  const path = "/api/integrations/agents/PuffOwner/grants/"+localId;
  expect((await call(path,"PUT",{tools:largeTools(MAX_CONNECTION_ACTIONS+1).map(tool=>tool.slug)})).status).toBe(400);
  expect((await call(path,"PUT",{tools:[],padding:"x".repeat(MAX_CONNECTION_GRANT_BYTES)})).status).toBe(413);
  expect((await call("/api/integrations/skill/execute","POST",{padding:"x".repeat(64_000)})).status).toBe(413);
});
it("keeps grants across channel archival but denies changed agent ownership", async () => {
  const h = await enable();
  const extra = await call("/api/channels", "POST", {
    name: "extra",
    visibility: "PRIVATE",
  });
  expect(extra.status).toBe(201);
  const id = (await extra.json()).id;
  const subscribed = await call("/api/channels/" + id + "/subscribe", "POST", {
    subscriberType: "AGENT",
    subscriberId: "PuffOwner",
  });
  expect(subscribed.ok).toBe(true);
  expect((await execute(h)).status).toBe(200);
  expect(executionCount).toBe(1);
  expect((await call("/api/channels/" + id + "/archive", "POST", {})).ok).toBe(
    true,
  );
  expect((await execute(h)).status).toBe(200);
  engine.db
    .prepare("UPDATE agents SET owner_human_id=NULL WHERE name='PuffOwner'")
    .run();
  expect((await execute(h)).status).toBe(403);
});
it("expires, renews and revokes credentials; never retries ambiguous execution failures", async () => {
  const h = await enable();
  failExecute = true;
  const r = await execute(h);
  expect(r.status).toBe(502);
  expect(await r.text()).not.toContain("secret-provider-detail");
  expect(executionCount).toBe(1);
  const renewed = await enable();
  expect((await execute(h)).status).toBe(401);
  product.store.db
    .prepare("UPDATE product_connection_tokens SET expires_at=0")
    .run();
  expect((await execute(renewed)).status).toBe(401);
  const fresh = await enable();
  await call("/api/integrations/agents/PuffOwner/skill", "DELETE");
  expect((await execute(fresh)).status).toBe(401);
});

it("denies other humans account management while allowing shared-chat tool use", async () => {
  const tokenHeaders = await enable();
  await call("/api/humans/invite", "POST", {
    username: "other",
    tempPassword: "password",
  });
  engine.db
    .prepare("UPDATE humans SET must_change_password=0 WHERE username='other'")
    .run();
  const login = await call(
    "/api/auth/login",
    "POST",
    { username: "other", password: "password" },
    { "content-type": "application/json" },
  );
  const other = {
    ...headers,
    cookie: login.headers.getSetCookie()[0].split(";")[0],
  };
  expect(
    (await call("/api/integrations/agents/PuffOwner/skill", "POST", {}, other))
      .status,
  ).toBe(403);
  expect(
    (
      await call(
        "/api/integrations/connections/" + localId + "/revoke",
        "POST",
        {},
        other,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await call(
        "/api/integrations/agents/PuffOwner/grants/" + localId,
        "PUT",
        { tools: ["TRELLO_GET_BOARDS"] },
        other,
      )
    ).status,
  ).toBe(403);
  const share = await (
    await call("/api/channels/" + channel + "/share-link", "POST", {})
  ).json();
  expect(
    (
      await call(
        "/api/channel-share-links/" + share.token + "/claim",
        "POST",
        {},
        other,
      )
    ).ok,
  ).toBe(true);
  expect((await execute(tokenHeaders)).status).toBe(200);
  expect(executionCount).toBe(1);
});
it("rejects simultaneous credential changes rather than installing a revoked token", async () => {
  await call("/api/integrations/agents/PuffOwner/grants/" + localId, "PUT", {tools:["TRELLO_GET_BOARDS"]});
  const results = await Promise.all([
    call("/api/integrations/agents/PuffOwner/skill", "POST", {}),
    call("/api/integrations/agents/PuffOwner/skill", "POST", {}),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (
      product.store.db
        .prepare(
          "SELECT COUNT(*) n FROM product_connection_tokens WHERE revoked_at IS NULL",
        )
        .get() as any
    ).n,
  ).toBe(1);
});
const grantPath = "/api/integrations/agents/PuffOwner/grants/";
const tokenRows = () =>
  product.store.db.prepare("SELECT revoked_at FROM product_connection_tokens").all() as { revoked_at: number | null }[];
const agentSecretToken = async () => {
  const response = await engine.app.request("/api/secrets/env", {
    headers: { "x-orgops-runner-token": "runner", "x-orgops-agent-name": "PuffOwner", "x-orgops-channel-id": channel },
  });
  const env = await response.json();
  return (env.NEST_CONNECTION_TOKEN ?? env.env?.NEST_CONNECTION_TOKEN) as string | undefined;
};
it("turns on app access the first time tools are saved, once", async () => {
  const saved = await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect(saved.status).toBe(200);
  const body = await saved.json();
  expect(body).toEqual({ ok: true, appAccess: { enabled: true, expiresAt: expect.any(Number), autoEnabled: true } });
  expect(JSON.stringify(body)).not.toContain("nest_connection_");
  expect(tokenRows()).toEqual([{ revoked_at: null }]);
  const token = await agentSecretToken();
  expect(token).toMatch(/^nest_connection_/);
  const agent = await (await call("/api/agents/PuffOwner")).json();
  expect(agent.enabledSkills).toContain("nest-connections");
  expect(agent.alwaysPreloadedSkills).toContain("nest-connections");
  expect(await (await call("/api/integrations/agents/PuffOwner/skill")).json())
    .toMatchObject({ enabled: true, expiresAt: body.appAccess.expiresAt, grantedToolCount: 1, preloadConfigured: true });
  const audits = product.store.db.prepare("SELECT payload_json FROM product_audit WHERE type='audit.connection.skill.enabled'").all() as { payload_json: string }[];
  expect(audits.map(a => JSON.parse(a.payload_json))).toEqual([{ agentId: agent.id, expiresAt: body.appAccess.expiresAt, auto: true }]);
  // The installed credential works through the agent boundary.
  expect((await execute({ "content-type": "application/json", authorization: "Bearer " + token })).status).toBe(200);
  const again = await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect(await again.json()).toEqual({ ok: true, appAccess: { enabled: true, expiresAt: body.appAccess.expiresAt } });
  expect(tokenRows()).toHaveLength(1);
  expect(await agentSecretToken()).toBe(token);
});
it("leaves app access off after the owner turned it off, and for a grant without tools", async () => {
  const empty = await call(grantPath + localId, "PUT", { tools: [] });
  expect(await empty.json()).toEqual({ ok: true, appAccess: { enabled: false, expiresAt: null } });
  expect(tokenRows()).toHaveLength(0);
  expect(await agentSecretToken()).toBeUndefined();
  expect((await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] })).status).toBe(200);
  expect((await call("/api/integrations/agents/PuffOwner/skill", "DELETE")).status).toBe(200);
  const resaved = await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect(await resaved.json()).toEqual({ ok: true, appAccess: { enabled: false, expiresAt: null } });
  expect(tokenRows()).toHaveLength(1);
  expect(tokenRows()[0].revoked_at).not.toBeNull();
  // Expired access is also left for the owner to renew.
  product.store.db.prepare("DELETE FROM product_connection_tokens").run();
  await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  product.store.db.prepare("UPDATE product_connection_tokens SET expires_at=0").run();
  expect(await (await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] })).json())
    .toEqual({ ok: true, appAccess: { enabled: false, expiresAt: null } });
  expect(tokenRows()).toHaveLength(1);
});
it("keeps the saved tools and reports the error when turning on app access fails", async () => {
  secretsDown = true;
  const saved = await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({
    ok: true,
    appAccess: { enabled: false, expiresAt: null, autoEnabled: false, error: "Could not install skill credential" },
  });
  expect(await (await call("/api/integrations/agents/PuffOwner/grants")).json())
    .toEqual([{ connectionId: localId, tools: ["TRELLO_GET_BOARDS"] }]);
  // The attempted credential never stays usable, and its row is kept as evidence.
  const failed = product.store.db.prepare("SELECT revoked_at,auto_failed_at FROM product_connection_tokens").all() as any[];
  expect(failed).toEqual([{ revoked_at: expect.any(Number), auto_failed_at: expect.any(Number) }]);
  const agent = await (await call("/api/agents/PuffOwner")).json();
  expect(agent.enabledSkills ?? []).not.toContain("nest-connections");
  expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_audit WHERE type='audit.connection.skill.enabled'").get()).toEqual({ n: 0 });
  // A failed automatic attempt is not the owner's choice: once the engine is back, the next save retries.
  secretsDown = false;
  const retried = await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect(await retried.json()).toEqual({ ok: true, appAccess: { enabled: true, expiresAt: expect.any(Number), autoEnabled: true } });
  expect(product.store.db.prepare("SELECT revoked_at IS NULL active,auto_failed_at IS NOT NULL autoFailed FROM product_connection_tokens ORDER BY created_at,rowid").all())
    .toEqual([{ active: 0, autoFailed: 1 }, { active: 1, autoFailed: 0 }]);
  const token = await agentSecretToken();
  expect((await execute({ "content-type": "application/json", authorization: "Bearer " + token })).status).toBe(200);
  expect((await (await call("/api/agents/PuffOwner")).json()).alwaysPreloadedSkills).toContain("nest-connections");
});
it("still counts a failed manual enable as the owner managing access", async () => {
  secretsDown = true;
  await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] });
  expect((await call("/api/integrations/agents/PuffOwner/skill", "POST", {})).status).toBe(502);
  expect(product.store.db.prepare("SELECT auto_failed_at IS NOT NULL autoFailed FROM product_connection_tokens ORDER BY created_at,rowid").all())
    .toEqual([{ autoFailed: 1 }, { autoFailed: 0 }]);
  secretsDown = false;
  expect(await (await call(grantPath + localId, "PUT", { tools: ["TRELLO_GET_BOARDS"] })).json())
    .toEqual({ ok: true, appAccess: { enabled: false, expiresAt: null } });
  expect(tokenRows()).toHaveLength(2);
});
it("denies tampered execution bodies and reports an enabled Nest adapter independently of core", async () => {
  expect(await (await call("/api/integrations/config")).json()).toEqual({
    configured: true,
    skillAvailable: true,
  });
  expect(await (await call("/api/onboarding/connections")).json()).toEqual({
    available: true,
  });
  const h = await enable();
  for (const input of [
    {
      connectionId: localId,
      tool: "TRELLO_GET_BOARDS",
      arguments: {},
      user_id: "other",
    },
    {
      connectionId: "provider-account",
      tool: "TRELLO_GET_BOARDS",
      arguments: {},
    },
    { connectionId: localId, tool: "OTHER_TOOL", arguments: {} },
  ])
    expect(
      (await call("/api/integrations/skill/execute", "POST", input, h)).ok,
    ).toBe(false);
  expect(executionCount).toBe(0);
  const schema = await call(
    "/api/integrations/skill/schema",
    "POST",
    { connectionId: localId, tool: "TRELLO_GET_BOARDS" },
    h,
  );
  expect(schema.status).toBe(200);
  expect((await schema.json()).inputParameters).toEqual({ type: "object" });
});

// Match the unchanged runner's ensureLifecycleChannel HTTP contract. No DB seed.
async function lifecycle(name = "agent.lifecycle.PuffOwner") {
  const runnerHeaders = {
    "content-type": "application/json",
    "x-orgops-runner-token": "runner",
  };
  const created = await engine.app.request("/api/channels", {
    method: "POST",
    headers: runnerHeaders,
    body: JSON.stringify({
      name,
      description: "Lifecycle bootstrap channel for PuffOwner",
      kind: "GROUP",
    }),
  });
  expect(created.status).toBe(201);
  const id = (await created.json()).id;
  expect(
    (
      await engine.app.request(`/api/channels/${id}/subscribe`, {
        method: "POST",
        headers: runnerHeaders,
        body: JSON.stringify({
          subscriberType: "AGENT",
          subscriberId: "PuffOwner",
        }),
      })
    ).ok,
  ).toBe(true);
  return id as string;
}
it('keeps tool grants independent of lifecycle topology without mutating channel visibility',async()=>{
 const id=await lifecycle();const h=await enable();
 expect((await(await call('/api/channels')).json()).find((c:any)=>c.id===id).visibility).toBe('PUBLIC');
 expect((await execute(h)).status).toBe(200);
 await lifecycle('agent.lifecycle.PuffOwner.extra');
 expect((await execute(h)).status).toBe(200);
 const renewed=await enable();expect((await execute(h)).status).toBe(401);expect((await execute(renewed)).status).toBe(200);
});

it("distinguishes linked accounts from saved permissions and refuses empty skill activation", async () => {
  const path = "/api/integrations/agents/PuffOwner/skill";
  expect(await (await call(path)).json()).toMatchObject({enabled:false,grantedToolCount:0,preloadConfigured:false});
  const denied = await call(path,"POST",{});
  expect(denied.status).toBe(409);
  expect(await denied.text()).toContain("Choose and save at least one tool");
  expect(product.store.db.prepare("SELECT COUNT(*) n FROM product_connection_tokens").get()).toEqual({n:0});
  await enable();
  expect(await (await call(path)).json()).toMatchObject({enabled:true,grantedToolCount:1,preloadConfigured:true});
  await call("/api/integrations/agents/PuffOwner/grants/"+localId,"PUT",{tools:[]});
  expect(await (await call(path)).json()).toMatchObject({enabled:true,grantedToolCount:0});
  expect((await call(path,"POST",{})).status).toBe(409);
});

it("renewal preserves other skills and preloads the helper through the real engine prompt", async () => {
  await call("/api/agents/PuffOwner","PATCH",{enabledSkills:["coordination"],alwaysPreloadedSkills:["coordination"]});
  await enable();
  const agent = await (await call("/api/agents/PuffOwner")).json();
  expect(agent.enabledSkills).toEqual(["coordination","nest-connections"]);
  expect(agent.alwaysPreloadedSkills).toEqual(["coordination","nest-connections"]);
  expect(agent.allowOutsideWorkspace).toBe(false);
  // A legacy enabled token can be upgraded by the owner without granting any
  // additional tools or altering the user's prompt or workspace permissions.
  await call("/api/agents/PuffOwner","PATCH",{alwaysPreloadedSkills:["coordination"]});
  expect(await (await call("/api/integrations/agents/PuffOwner/skill")).json()).toMatchObject({enabled:true,preloadConfigured:false});
  await enable();
  const refreshed = await (await call("/api/agents/PuffOwner")).json();
  const roots = join(dir,"skills");
  cpSync(join(process.cwd(),"skills/nest-connections"),join(roots,"nest-connections"),{recursive:true});
  vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => {
    expect(new URL(String(url)).origin).toBe("http://engine");
    return engine.app.fetch(new Request(url,init));
  });
  const api=createRunnerApi({apiUrl:"http://engine",runnerToken:"runner",heartbeatIntervalMs:30000,runnerIdFile:join(dir,"runner-id"),runnerState:createRunnerState()});
  const triggerResponse=await call("/api/messages","POST",{id:crypto.randomUUID(),channelId:channel,text:"What connected tools can you use?"});
  expect(triggerResponse.status).toBe(201);
  const trigger=await triggerResponse.json();
  vi.mocked(generate).mockImplementation(async (_model,messages,options) => {
    const prompt=JSON.stringify(messages);
    expect(prompt).toContain("Always pre-loaded skills (full SKILL.md contents)");
    expect(prompt).toContain("node SKILL_DIR/scripts/connections.mjs list");
    expect(prompt).toContain("Never try another account");
    expect(prompt).not.toContain(options?.env?.NEST_CONNECTION_TOKEN);
    expect(options?.env?.NEST_CONNECTION_TOKEN).toMatch(/^nest_connection_/);
    return {text:JSON.stringify({turnStatus:"WORK_FULLY_COMPLETE",type:"message.created",payload:{text:"Synthetic connected-tool reply."}}),toolCalls:[],toolResults:[]};
  });
  await createTurnExecutor({projectRoot:dir,skillRoots:[{path:roots}],llmCallTimeoutMs:5000,api})(
    {...refreshed,memoryContextMode:"OFF"},
    [{id:trigger.id,type:"message.created",source:"human:owner",channelId:channel,payload:{text:"What connected tools can you use?"}}],
  );
  expect(generate).toHaveBeenCalledTimes(1);
  const completed=await (await call("/api/events?channelId="+channel+"&type=agent.turn.completed")).json();
  expect(completed).toHaveLength(1);
  expect(completed[0].payload).not.toHaveProperty("completedWithFallback");
  const messages=await (await call("/api/events?channelId="+channel+"&type=message.created")).json();
  expect(messages.some((e:any)=>e.source==="agent:PuffOwner"&&e.payload.text==="Synthetic connected-tool reply.")).toBe(true);
});

const projectPath = "/api/integrations/agents/PuffOwner/projects";
async function connectionProject() {
  const response = await call('/api/channels', 'POST', {name:'Trusted project', visibility:'PRIVATE'});
  expect(response.status).toBe(201);
  const id = (await response.json()).id;
  expect((await call(`/api/channels/${id}/subscribe`, 'POST', {subscriberType:'AGENT',subscriberId:'PuffOwner'})).ok).toBe(true);
  const owner = await (await call('/api/auth/me')).json();
  product.store.db.prepare("INSERT INTO product_projects(id,owner_id,channel_id,name,description,created_at,collaboration) VALUES(?,?,?,?,?,?,'team')")
    .run('project',owner.id,id,'Trusted project','',Date.now());
  return id;
}

it('trusts project participants by default with exact existing grants', async () => {
  const h=await enable(); const id=await connectionProject();
  await call('/api/humans/invite','POST',{username:'other',tempPassword:'password'});
  expect((await call('/api/channels/'+id+'/subscribe','POST',{subscriberType:'HUMAN',subscriberId:'other'})).ok).toBe(true);
  expect((await call('/api/integrations/skill/tools','GET',undefined,h)).status).toBe(200);
  expect((await call('/api/integrations/skill/schema','POST',{connectionId:localId,tool:'TRELLO_GET_BOARDS'},h)).status).toBe(200);
  expect((await execute(h)).status).toBe(200);
  await call('/api/channels/'+id+'/unsubscribe','POST',{subscriberType:'HUMAN',subscriberId:'other'});
  expect((await execute(h)).status).toBe(200);
  expect((await execute(await enable())).status).toBe(200);
});
it.each(['public','foreign-project','foreign-channel','private-project'] as const)('trusts owner membership independent of %s metadata', async change=>{
  const h=await enable();const id=await connectionProject();
  if(change==='public')await call('/api/channels/'+id,'PATCH',{visibility:'PUBLIC'});
  if(change==='foreign-channel')engine.db.prepare("UPDATE channels SET owner_human_id=NULL WHERE id=?").run(id);
  if(change==='foreign-project')product.store.db.prepare("UPDATE product_projects SET owner_id='foreign'").run();
  if(change==='private-project')product.store.db.prepare("UPDATE product_projects SET collaboration='private'").run();
  expect((await execute(h)).status).toBe(200);
});
it.each(['archive','share','owner-removed'] as const)('keeps existing grants after %s', async change=>{
  const h=await enable();const id=await connectionProject();
  if(change==='archive')await call('/api/channels/'+id+'/archive','POST',{});
  if(change==='share')expect((await call('/api/channels/'+id+'/share','POST',{viewerType:'HUMAN',viewerId:'owner'})).ok).toBe(true);
  if(change==='owner-removed')await call('/api/channels/'+id+'/unsubscribe','POST',{subscriberType:'HUMAN',subscriberId:'owner'});
  expect((await call('/api/integrations/skill/tools','GET',undefined,h)).status).toBe(200);
  expect((await call('/api/integrations/skill/schema','POST',{connectionId:localId,tool:'TRELLO_GET_BOARDS'},h)).status).toBe(200);
  expect((await execute(h)).status).toBe(200);expect(executionCount).toBe(1);
});
it('retires old consent endpoints explicitly and retains owner-only management',async()=>{
  const h=await enable();await connectionProject();
  await call('/api/humans/invite','POST',{username:'other',tempPassword:'password'});
  engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username='other'").run();
  const login=await call('/api/auth/login','POST',{username:'other',password:'password'},{'content-type':'application/json'});
  const other={...headers,cookie:login.headers.getSetCookie()[0].split(';')[0]};
  for(const actor of [h,other]){
    expect((await call(projectPath,'GET',undefined,actor)).status).toBe(403);
    expect((await call(projectPath+'/project','DELETE',undefined,actor)).status).toBe(403);
  }
  for(const method of ['PUT','DELETE'])expect((await call(projectPath+'/project',method,{})).status).toBe(410);
  expect((await call(projectPath)).status).toBe(410);
});
it('rechecks agent ownership after provider lookup before executing',async()=>{
  const h=await enable();const id=await connectionProject();
  duringTool=async()=>{engine.db.prepare("UPDATE agents SET owner_human_id=NULL WHERE name='PuffOwner'").run();};
  expect((await execute(h)).status).toBe(403);expect(executionCount).toBe(0);
});
it('trusts ordinary group chats but still enforces tool revocation',async()=>{
  const h=await enable();
  const extra=await(await call('/api/channels','POST',{name:'Team chat',visibility:'PRIVATE'})).json();
  await call('/api/channels/'+extra.id+'/subscribe','POST',{subscriberType:'AGENT',subscriberId:'PuffOwner'});
  await call('/api/humans/invite','POST',{username:'other',tempPassword:'password'});
  await call('/api/channels/'+extra.id+'/subscribe','POST',{subscriberType:'HUMAN',subscriberId:'other'});
  expect((await execute(h)).status).toBe(200);
  await call('/api/integrations/agents/PuffOwner/grants/'+localId,'DELETE');
  expect((await execute(h)).status).toBe(403);expect(executionCount).toBe(1);
});


it('routes a second provider through its own saved connection and exact agent grants', async()=>{
  const first=await (await call('/api/integrations/connections')).json();
  const second=await (await call('/api/integrations/connections?cursor='+encodeURIComponent(first.nextCursor))).json();
  expect(second.items).toHaveLength(1);
  const linkedinId=second.items[0].id;
  expect(linkedinId).not.toBe(localId); // Identical remote IDs in different providers do not collide.
  const h=await enable();
  const publish=()=>call('/api/integrations/skill/execute','POST',{connectionId:linkedinId,tool:'LINKEDIN_PUBLISH_PERSONAL',arguments:{text:'Test'}},h);
  expect((await publish()).status).toBe(403);
  expect(linkedinWrites).toBe(0);
  expect((await call('/api/integrations/agents/PuffOwner/grants/'+linkedinId,'PUT',{tools:['LINKEDIN_PUBLISH_PERSONAL']})).status).toBe(200);
  const catalog=await (await call('/api/integrations/skill/tools','GET',undefined,h)).json();
  expect(catalog.connections.find((c:any)=>c.connectionId===linkedinId).arguments).toHaveProperty('LINKEDIN_PUBLISH_PERSONAL');
  const result=await publish();
  expect(result.status).toBe(200);expect(await result.json()).toEqual({id:'linkedin-post'});
  expect(linkedinWrites).toBe(1);expect(executionCount).toBe(0);
  expect((await execute(h)).status).toBe(200);expect(executionCount).toBe(1);
  expect((await call('/api/integrations/connections/'+linkedinId+'/revoke','POST',{})).status).toBe(200);
  expect((await publish()).status).toBe(403);expect(linkedinWrites).toBe(1);
});
it("lists the configured apps before any search and searches the full catalog on request", async () => {
  const configured = await call("/api/integrations/toolkits?search=");
  expect(configured.status).toBe(200);
  expect(await configured.json()).toEqual({
    items: [{ slug: "trello", name: "Trello", description: "Boards", connectable: true }],
    nextCursor: expect.stringMatching(/^nest-provider:/),
  });
  expect(requests.some((r) => r.path === "/toolkits")).toBe(false);
  const searched = await call("/api/integrations/toolkits?search=a");
  expect(searched.status).toBe(200);
  expect(await searched.json()).toEqual({
    items: [
      { slug: "trello", name: "Trello", description: "Boards", connectable: true },
      { slug: "asana", name: "Asana", description: "Tasks", connectable: false },
    ],
    nextCursor: expect.stringMatching(/^nest-provider:/),
  });
});
it("reports a provider key without link permission as a setup problem and logs it without secrets", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  linkStatus = 403;
  const linked = await call("/api/integrations/connections/link", "POST", { toolkit: "trello" });
  expect(linked.status).toBe(503);
  expect(await linked.json()).toEqual({
    error: "The connection service key is missing a permission. Ask an administrator to check it.",
  });
  const logged = JSON.stringify(log.mock.calls);
  expect(logged).toContain("403");
  expect(logged).toContain("APIKey_InsufficientPermissions");
  expect(logged).not.toContain("secret-service-key");
  expect(logged).not.toContain("secret-provider-detail");
  log.mockRestore();
});
it("answers an app without an administrator configuration as a client error", async () => {
  const linked = await call("/api/integrations/connections/link", "POST", { toolkit: "asana" });
  expect(linked.status).toBe(409);
  expect(await linked.json()).toEqual({ error: "This app needs administrator setup before you can connect it." });
});

it("lists neither disconnected accounts nor unfinished tries for an app that is connected", async () => {
  extraAccounts = [
    { ...account(), id: "abandoned-try", status: "INITIATED" },
    { ...account(), id: "slack-try", toolkit: { slug: "slack" }, status: "INITIATED" },
  ];
  const listed = async () =>
    ((await (await call("/api/integrations/connections")).json()).items as { toolkit: string; status: string }[])
      .map(({ toolkit, status }) => `${toolkit}:${status}`);
  // An unfinished try still shows while it is the only account for its app.
  expect(await listed()).toEqual(["trello:ACTIVE", "slack:INITIATED"]);
  expect((await call("/api/integrations/connections/" + localId + "/revoke", "POST", {})).status).toBe(200);
  // The provider keeps returning the disconnected account; Nest no longer lists it.
  expect(await listed()).toEqual(["trello:INITIATED", "slack:INITIATED"]);
});
const actionLines = async (channelId: string) =>
  ((await (await call("/api/events?channelId=" + encodeURIComponent(channelId) + "&limit=200")).json()) as any[])
    .filter((event) => event.type === "telemetry.nest.connection.action");
const executeIn = (h: Record<string, string>, channelId?: string) =>
  call(
    "/api/integrations/skill/execute",
    "POST",
    { connectionId: localId, tool: "TRELLO_GET_BOARDS", arguments: { board: "private-argument" } },
    channelId ? { ...h, "x-nest-channel-id": channelId } : h,
  );
it("posts one line for a change in the agent's chat", async () => {
  const h = await enable();
  toolTags = ["createHint", "openWorldHint"];
  const response = await executeIn(h, channel);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { boards: ["private-result"] } });
  const lines = await actionLines(channel);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ source: "system:nest-connections", status: "DELIVERED", channelId: channel });
  expect(lines[0].payload).toEqual({
    agentName: "PuffOwner", connectionId: localId, app: "trello", tool: "TRELLO_GET_BOARDS",
    title: "Get boards", change: "create", outcome: "ok", requestId: expect.any(String),
  });
  expect(JSON.stringify(lines[0])).not.toMatch(/private-argument|private-result/);
});
it("classifies delete over update over create", () => {
  expect(actionChange(["createHint", "updateHint", "destructiveHint"])).toBe("delete");
  expect(actionChange(["createHint", "updateHint"])).toBe("update");
  expect(actionChange(["createHint"])).toBe("create");
  expect(actionChange(["readOnlyHint", "createHint"])).toBe("read");
  expect(actionChange(["readOnlyHint"])).toBe("read");
  expect(actionChange([])).toBe("other");
});
it("records reads and untagged tools for the working ring", async () => {
  const h = await enable();
  expect((await executeIn(h, channel)).status).toBe(200);
  toolTags = [];
  expect((await executeIn(h, channel)).status).toBe(200);
  const recorded = await actionLines(channel);
  expect(recorded.map((line) => line.payload.change)).toEqual(["read", "other"]);
  expect(Object.keys(recorded[0].payload).sort()).toEqual(["agentName", "app", "change", "connectionId", "outcome", "requestId", "title", "tool"]);
  expect(JSON.stringify(recorded)).not.toMatch(/private-argument|private-result/);
});
it("records nothing for a call without a chat", async () => {
  const h = await enable();
  toolTags = ["createHint"];
  const unattributed = await executeIn(h);
  expect(unattributed.status).toBe(200);
  expect(await unattributed.json()).toEqual({ data: { boards: ["private-result"] } });
  expect(await actionLines(channel)).toHaveLength(0);
});
it("posts no line into a chat the agent is not in, an archived chat or an unknown chat", async () => {
  const h = await enable();
  toolTags = ["readOnlyHint"]; // reads follow the same chat checks as changes
  const other = (await (await call("/api/channels", "POST", { name: "other", visibility: "PRIVATE" })).json()).id;
  const archived = (await (await call("/api/channels", "POST", { name: "archived", visibility: "PRIVATE" })).json()).id;
  expect((await call("/api/channels/" + archived + "/subscribe", "POST", { subscriberType: "AGENT", subscriberId: "PuffOwner" })).ok).toBe(true);
  expect((await call("/api/channels/" + archived + "/archive", "POST", {})).ok).toBe(true);
  for (const target of [other, archived, "no-such-channel"]) expect((await executeIn(h, target)).status).toBe(200);
  expect(executionCount).toBe(3);
  for (const target of [channel, other, archived]) expect(await actionLines(target)).toHaveLength(0);
  const rejected = (product.store.db.prepare("SELECT payload_json FROM product_audit WHERE type='audit.connection.tool.line_rejected'").all() as { payload_json: string }[])
    .map((row) => JSON.parse(row.payload_json).reason);
  expect(rejected).toEqual(["not_participant", "archived", "missing"]);
});
it("marks provider refusals as failed and lost responses as unknown", async () => {
  const h = await enable();
  toolTags = ["updateHint"];
  failExecute = true; failStatus = 422;
  expect((await executeIn(h, channel)).status).toBe(502);
  // A provider-side 5xx or timeout may have run the change: never shown as a plain failure.
  failStatus = 504;
  expect((await executeIn(h, channel)).status).toBe(502);
  failExecute = false; providerSaysNo = true;
  const refused = await executeIn(h, channel);
  expect(refused.status).toBe(200);
  expect((await refused.json()).successful).toBe(false);
  providerSaysNo = false; providerThrows = true;
  expect((await executeIn(h, channel)).status).toBe(502);
  expect((await actionLines(channel)).map((line) => line.payload.outcome)).toEqual(["failed", "unknown", "failed", "unknown"]);
});
it("returns the tool result even when the line cannot be posted", async () => {
  const h = await enable();
  toolTags = ["destructiveHint"];
  engineDown = true;
  const response = await executeIn(h, channel);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { boards: ["private-result"] } });
  engineDown = false;
  expect(await actionLines(channel)).toHaveLength(0);
});
