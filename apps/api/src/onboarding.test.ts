import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApp as createEngine } from "../../../vendor/orgops/apps/api/src/app";
import { createOrgOpsClient } from "@nest/orgops-client";
import { createApp } from "./app";
import { PersonalAgentSchema } from "@nest/schemas";
import type { PersonalAgentConfig } from "./onboarding";
describe("personal onboarding through the untouched engine", () => {
  let dir: string,
    engine: ReturnType<typeof createEngine>,
    product: ReturnType<typeof createApp>,
    client: ReturnType<typeof createOrgOpsClient>,
    headers: Record<string, string>,
    settings: PersonalAgentConfig;
  let lose = "";
  /** An engine path that answers 500 (any method) until cleared. */
  let fail = "";
  let enginePaths: string[] = [];
  const call = (path = "/api/onboarding", body?: unknown, h = headers) =>
    product.app.request(path, {
      headers: h,
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const input = {
    name: "PuffOwner",
    character: "puff",
    brief: "Help plan my week",
  };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "nest-onboarding-"));
    lose = "";
    fail = "";
    enginePaths = [];
    engine = createEngine({
      projectRoot: dir,
      dataDir: dir,
      dbPath: join(dir, "engine.sqlite"),
      adminUser: "owner",
      adminPass: "password",
      runnerToken: "runner",
    });
    client = createOrgOpsClient("http://engine", async (url, init) => {
      const path = new URL(String(url)).pathname;
      enginePaths.push(path);
      if (fail === path) return Response.json({ error: "Test engine failure" }, { status: 500 });
      const r = await engine.app.fetch(new Request(url, init));
      if (lose === new URL(String(url)).pathname && init?.method === "POST") {
        lose = "";
        throw Error("Lost committed response");
      }
      return r;
    });
    settings = {
      modelId: "test-model",
      runnerId: "test-runner",
      workspaceRoot: join(dir, "personal"),
    };
    product = createApp({
      orgops: client,
      dbPath: join(dir, "product.sqlite"),
      personalAgent: settings,
    });
    const login = await call(
      "/api/auth/login",
      { username: "owner", password: "password" },
      { "content-type": "application/json" },
    );
    headers = {
      "content-type": "application/json",
      cookie: login.headers.getSetCookie()[0].split(";")[0],
    };
    await call("/api/models", {
      id: "test-model",
      provider: "openrouter",
      modelName: "test-only",
      enabled: true,
    });
    await call(
      "/api/runners/register",
      { existingRunnerId: "test-runner", displayName: "Test runner" },
      { "content-type": "application/json", "x-nest-runner-token": "runner" },
    );
  });
  afterEach(() => {
    product.store.close();
    engine.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  it("uses the built-in GLM default for personal onboarding without a registry preset", async () => {
    product.store.close();
    product = createApp({orgops:client, dbPath:join(dir,'product.sqlite'), personalAgent:settings, defaultAgentModelId:'openrouter:z-ai/glm-5.3'});
    expect((await call('/api/onboarding/agent', input)).ok).toBe(true);
    expect(await (await call('/api/agents/PuffOwner')).json()).toMatchObject({modelId:'openrouter:z-ai/glm-5.3'});
  });
  it("lets a member add and remove a routine schedule in their personal agent's chat", async () => {
    product.store.close();
    product = createApp({
      orgops: client,
      dbPath: join(dir, "product.sqlite"),
      personalAgent: settings,
      canvasEnabled: true,
      connectionEngineToken: "runner",
      switchyardName: "Switchyard",
      switchyardCreator: "NestSystem",
      switchyardWorkspaceRoot: join(dir, "switchyard"),
    });
    // Nest's SYSTEM-role management agent: the engine takes Switchyard's owner and visibility only from one.
    expect(
      (
        await call("/api/agents", {
          name: "NestSystem",
          agentRole: "SYSTEM",
          modelId: "test-model",
          workspacePath: join(dir, "NestSystem"),
          desiredState: "STOPPED",
        })
      ).status,
    ).toBe(201);
    const setup = await (await call("/api/onboarding/agent", input)).json();
    const create = await call("/api/flows/schedules", {
      id: randomUUID(),
      channelId: setup.channelId,
      agent: setup.name,
      prompt: "Routine \u00b7 Morning briefing\n\nTest prompt",
      rule: { kind: "weekdays", time: "09:00" },
      timezone: "Europe/Sofia",
    });
    expect(create.status, await create.clone().text()).toBe(201);
    const inChat = async () =>
      ((await (await call("/api/flows/schedules")).json()).schedules as any[]).filter(
        (s) => s.channelId === setup.channelId,
      );
    const listed = await inChat();
    expect(listed).toHaveLength(1);
    expect(listed[0].prompt.startsWith("Routine \u00b7 Morning briefing")).toBe(true);
    const del = await product.app.request(`/api/flows/schedules/${listed[0].id}?version=${listed[0].version}`, { method: "DELETE", headers });
    expect(del.status).toBeLessThan(300);
    expect(await inChat()).toHaveLength(0);
  });
  it("requires a human and ignores injected runner credentials", async () => {
    expect((await call("/api/onboarding", undefined, {})).status).toBe(401);
    expect(
      (
        await call("/api/onboarding", undefined, {
          "x-nest-runner-token": "runner",
        })
      ).status,
    ).toBe(401);
    const state = await (await call()).json();
    expect(state).toMatchObject({
      setup: null,
      provisioningAvailable: true,
      connectionsAvailable: false,
      suggestedName: "Owner-Agent",
    });
  });
  it("loads the setup summary without calling runtime or integration health endpoints", async () => {
    const created = await (await call("/api/onboarding/agent", input)).json();
    enginePaths = [];
    const response = await call("/api/onboarding/summary");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({setup:created,flow:null});
    expect(enginePaths).toEqual(["/api/auth/me"]);
    expect((await call("/api/onboarding/summary", undefined, {})).status).toBe(401);
  });
  it("loads Nest connection capability without probing engine provider routes", async () => {
    enginePaths = [];
    expect(await (await call("/api/onboarding/connections")).json()).toEqual({available:false});
    expect(enginePaths).toEqual(["/api/auth/me"]);
    expect((await call("/api/onboarding/connections", undefined, {})).status).toBe(401);
  });
  it("creates one private agent and owner conversation across concurrent retries and restarts", async () => {
    const results = await Promise.all([
      call("/api/onboarding/agent", input),
      call("/api/onboarding/agent", input),
    ]);
    expect(results.some((r) => r.ok)).toBe(true);
    const setup = await (await call("/api/onboarding/agent", input)).json();
    expect(setup.channelId).toBeTruthy();
    expect(setup.agentId).toBeTruthy();
    const agents = await (await call("/api/agents")).json();
    expect(agents.filter((a: any) => a.name === input.name)).toHaveLength(1);
    const a = await (await call("/api/agents/PuffOwner")).json();
    expect(a).toMatchObject({
      visibility: "PRIVATE",
      mode: "CLASSIC",
      modelId: "openrouter:test-only",
      assignedRunnerId: "test-runner",
      allowOutsideWorkspace: false,
      allowOwnerHumanSecrets: false,
      memoryContextMode: "FULL_CHANNEL_EVENTS",
    });
    const channels = await (await call("/api/channels")).json();
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      visibility: "PRIVATE",
      id: setup.channelId,
    });
    expect(channels[0].participants).toContainEqual({
      subscriberType: "AGENT",
      subscriberId: "PuffOwner",
    });
    const completed = await (await call("/api/onboarding/complete", {})).json();
    expect(completed.completedAt).toBeGreaterThan(0);
    product.store.close();
    product = createApp({
      orgops: client,
      dbPath: join(dir, "product.sqlite"),
      personalAgent: settings,
    });
    expect((await (await call()).json()).setup).toEqual(completed);
    expect(
      (await call("/api/onboarding/agent", { ...input, name: "SecondAgent" }))
        .status,
    ).toBe(409);
  });
  it("an agent created without a colour keeps the plain mascot icon", async () => {
    // The legacy setup form sends no colour; flow-off instances keep the plain puff art.
    const response = await call("/api/onboarding/agent", input);
    expect(response.status).toBe(200);
    expect((await response.json()).color).toBeNull();
    expect(product.store.db.prepare("SELECT color FROM product_personal_agents").get()).toEqual({ color: null });
    expect((await (await call("/api/agents/PuffOwner")).json()).icon).toBe("puff");
  });
  it("uses the common default for new onboarding instead of the legacy personal default", async () => {
    await call('/api/models',{id:'new-default',provider:'openrouter',modelName:'new-test',enabled:true});
    product.store.close();
    product = createApp({orgops:client, dbPath:join(dir,'product.sqlite'),personalAgent:settings,defaultAgentModelId:'new-default'});
    expect((await call('/api/onboarding/agent',input)).status).toBe(200);
    expect(await (await call('/api/agents/PuffOwner')).json()).toMatchObject({modelId:'openrouter:new-test'});
  });
  it("provisions on an openai-compatible model named by NEST_DEFAULT_AGENT_MODEL_ID", async () => {
    await call('/api/models',{id:'fireworks-glm',provider:'openai-compatible',modelName:'accounts/fireworks/models/glm-5p3',enabled:true});
    vi.stubEnv('NEST_DEFAULT_AGENT_MODEL_ID','fireworks-glm');
    try {
      product.store.close();
      product = createApp({orgops:client, dbPath:join(dir,'product.sqlite'), personalAgent:settings});
      expect((await call('/api/onboarding/agent',input)).status).toBe(200);
      expect(await (await call('/api/agents/PuffOwner')).json()).toMatchObject({modelId:'openai-compatible:accounts/fireworks/models/glm-5p3'});
      expect(await (await call('/api/agent-models')).json()).toMatchObject({defaultModel:'openai-compatible:accounts/fireworks/models/glm-5p3'});
    } finally { vi.unstubAllEnvs(); }
  });
  for (const path of ["/api/agents", "/api/channels"])
    it(`recovers after losing ${path} response`, async () => {
      lose = path;
      expect((await call("/api/onboarding/agent", input)).status).toBe(502);
      product.store.close();
      product = createApp({
        orgops: client,
        dbPath: join(dir, "product.sqlite"),
        personalAgent: settings,
        defaultAgentModelId: "later-unavailable-default",
      });
      expect((await call("/api/onboarding/agent", input)).status).toBe(200);
      expect(await (await call("/api/channels")).json()).toHaveLength(1);
      expect(await (await call("/api/agents")).json()).toHaveLength(1);
      expect(await (await call("/api/agents/PuffOwner")).json()).toMatchObject({modelId:"openrouter:test-only"});
    });
  it("does not overwrite existing agents or accept runtime configuration from the browser", async () => {
    expect(
      (
        await call("/api/onboarding/agent", {
          ...input,
          workspacePath: "/etc",
          ownerHumanId: "other",
        })
      ).status,
    ).toBe(400);
    await call("/api/agents", {
      name: "PuffOwner",
      modelId: "test-model",
      workspacePath: join(dir, "existing"),
    });
    expect((await call("/api/onboarding/agent", input)).status).toBe(409);
    expect((await (await call()).json()).setup).toBeNull();
  });
  it("does not report completed setup if the engine ownership changes", async () => {
    await call("/api/onboarding/agent", input);
    engine.db
      .prepare(
        "UPDATE agents SET owner_human_id=NULL,visibility='PUBLIC' WHERE name='PuffOwner'",
      )
      .run();
    expect((await call("/api/onboarding/complete", {})).status).toBe(409);
    expect((await (await call()).json()).problem).toContain("ownership");
  });
  it("refuses creation when the default model is disabled and does not reserve a broken setup", async () => {
    engine.db.prepare("UPDATE models SET enabled=0").run();
    expect((await call("/api/onboarding/agent", input)).status).toBe(503);
    expect((await (await call()).json()).setup).toBeNull();
  });
  it("refuses to adopt an unbound member agent without its reservation proof", async () => {
    await call('/api/humans/invite',{username:'member',tempPassword:'password'});
    engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username='member'").run();
    const login = await call('/api/auth/login',{username:'member',password:'password'},{'content-type':'application/json'});
    const member = {...headers,cookie:login.headers.getSetCookie()[0].split(';')[0]};
    const body = {...input,name:'PuffMember'};
    lose = '/api/agents';
    expect((await call('/api/onboarding/agent',body,member)).status).toBe(502);
    const patched = await product.app.request('/api/agents/PuffMember',{
      method:'PATCH',headers:member,body:JSON.stringify({systemInstructions:'Unrelated configuration without the reservation proof'}),
    });
    expect(patched.status).toBe(200);
    expect((await call('/api/onboarding/agent',body,member)).status).toBe(409);
    const pending = product.store.db.prepare('SELECT agent_id,channel_id FROM product_personal_agents WHERE name=?').get('PuffMember');
    expect(pending).toEqual({agent_id:null,channel_id:null});
  });
  for (const lostPath of ["", "/api/agents", "/api/channels"])
  it(`keeps member setup isolated with engine-assigned paths${lostPath ? ` after losing ${lostPath}` : ""}`, async () => {
    await call("/api/onboarding/agent", input);
    await call("/api/humans/invite", {
      username: "other",
      tempPassword: "password",
    });
    engine.db
      .prepare(
        "UPDATE humans SET must_change_password=0 WHERE username='other'",
      )
      .run();
    const login = await call(
      "/api/auth/login",
      { username: "other", password: "password" },
      { "content-type": "application/json" },
    );
    const other = {
      ...headers,
      cookie: login.headers.getSetCookie()[0].split(";")[0],
    };
    expect(
      (await (await call("/api/onboarding", undefined, other)).json()).setup,
    ).toBeNull();
    if (lostPath) {
      lose = lostPath;
      expect((await call("/api/onboarding/agent", {...input,name:"PuffOther"}, other)).status).toBe(502);
      product.store.close();
      product = createApp({orgops:client,dbPath:join(dir,"product.sqlite"),personalAgent:settings});
    } else {
      const concurrent = await Promise.all([1,2].map(()=>call('/api/onboarding/agent',{...input,name:'PuffOther'},other)));
      expect(concurrent.some(result=>result.status===200)).toBe(true);
    }
    expect(
      (
        await call(
          "/api/onboarding/agent",
          { ...input, name: "PuffOther" },
          other,
        )
      ).status,
    ).toBe(200);
    expect(
      (await (await call("/api/onboarding", undefined, other)).json()).setup
        .name,
    ).toBe("PuffOther");
    expect((await (await call()).json()).setup.name).toBe("PuffOwner");
    const memberAgent = await (await call('/api/agents/PuffOther',undefined,other)).json();
    expect(memberAgent.workspacePath).not.toContain(settings.workspaceRoot);
    const saved = product.store.db.prepare('SELECT agent_id,workspace_path FROM product_personal_agents WHERE name=?').get('PuffOther');
    expect(saved).toMatchObject({agent_id:memberAgent.id,workspace_path:memberAgent.workspacePath});
    expect((await call('/api/onboarding/complete',{},other)).status).toBe(200);
    expect(await (await call('/api/channels',undefined,other)).json()).toHaveLength(1);
    // Once bound, even a correctly marked agent may not silently change workspace.
    engine.db.prepare('UPDATE agents SET workspace_path=? WHERE name=?').run(join(dir,'changed'),'PuffOther');
    expect((await call('/api/onboarding/complete',{},other)).status).toBe(409);
  });
  describe("first-day flow", () => {
    const withApps = (onboardingApps: string[] = ["gmail", "trello"]) => {
      product.store.close();
      product = createApp({ orgops: client, dbPath: join(dir, "product.sqlite"), personalAgent: settings, onboardingApps });
    };
    const launchedAt = (value: number) =>
      product.store.db
        .prepare("INSERT INTO product_settings(key,value_json) VALUES('onboarding.launchedAt',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json")
        .run(String(value));
    const patch = (path: string, body: unknown, h = headers) =>
      product.app.request(path, { method: "PATCH", headers: h, body: JSON.stringify(body) });
    const flow = async (h = headers) => (await (await call("/api/onboarding", undefined, h)).json()).flow;
    const member = async (username = "member") => {
      await call("/api/humans/invite", { username, tempPassword: "password" });
      engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username=?").run(username);
      const login = await call("/api/auth/login", { username, password: "password" }, { "content-type": "application/json" });
      return { ...headers, cookie: login.headers.getSetCookie()[0].split(";")[0] };
    };
    const agentInput = { name: "Owner-Agent", character: "pom", color: "violet", brief: "" };
    beforeEach(() => withApps());

    it("the summary carries the flow so the shell can open the takeover", async () => {
      launchedAt(0);
      const summary = await (await call("/api/onboarding/summary")).json();
      expect(summary).toEqual({ setup: null, flow: { eligible: true, offerFinish: false, step: "personalise", apps: ["gmail", "trello"] } });
      // Once finished, the summary stays cheap: no runtime checks.
      await call("/api/onboarding/step", { step: "done" });
      enginePaths = [];
      expect((await (await call("/api/onboarding/summary")).json()).flow).toMatchObject({ eligible: false, offerFinish: false, step: "done" });
      expect(enginePaths).toEqual(["/api/auth/me"]);
    });
    it("makes no engine call on a finished member's visit without a working chat", async () => {
      // A member who finished before first looks existed (or whose looks are all done) has no look with a working chat.
      launchedAt(0);
      expect((await call("/api/onboarding/agent", agentInput)).status).toBe(200);
      await call("/api/onboarding/step", { step: "done" });
      // A look whose working chat is gone, and the unused single-chat column set from before: neither costs a call.
      product.store.db
        .prepare("INSERT INTO product_onboarding_looks(owner_id,app,request_id,channel_id,created_at) SELECT owner_id,'gmail','request-1',NULL,0 FROM product_onboarding")
        .run();
      product.store.db.prepare("UPDATE product_onboarding SET look_channel_id='old-working-chat'").run();
      enginePaths = [];
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      expect(enginePaths).toEqual(["/api/auth/me"]);
      // With a starter canvas too.
      product.store.db.prepare("UPDATE product_onboarding SET canvas_id='canvas-1'").run();
      enginePaths = [];
      expect((await call("/api/onboarding/summary")).status).toBe(200);
      expect(enginePaths).toEqual(["/api/auth/me"]);
    });
    it("GET /apps returns the instance's cards for a signed-in member", async () => {
      const res = await call("/api/onboarding/apps");
      expect(res.status).toBe(200);
      const { apps } = await res.json();
      expect(apps.map((a: { id: string }) => a.id)).toEqual(["gmail", "trello"]);
      expect(apps[0]).toMatchObject({ name: "Gmail" });
      expect(apps[0].abilities[0]).toMatchObject({ id: "read-mail" });
      withApps([]);
      expect(await (await call("/api/onboarding/apps")).json()).toEqual({ apps: [] });
    });
    it("GET /apps needs sign-in", async () => {
      expect((await call("/api/onboarding/apps", undefined, {})).status).toBe(401);
    });
    it("flow is null when the instance has no onboarding apps", async () => {
      withApps([]);
      expect(await flow()).toBeNull();
    });
    it("offers one app per Composio auth config key, in key order", async () => {
      const keys = ["NEST_COMPOSIO_API_KEY", "NEST_COMPOSIO_INSTANCE_ID", "NEST_COMPOSIO_CALLBACK_URL", "NEST_COMPOSIO_AUTH_CONFIGS"] as const;
      const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
      Object.assign(process.env, {
        NEST_COMPOSIO_API_KEY: "test-only-key", NEST_COMPOSIO_INSTANCE_ID: "test", NEST_COMPOSIO_CALLBACK_URL: "https://nest.example/onboarding",
        NEST_COMPOSIO_AUTH_CONFIGS: JSON.stringify({ gmail: "ac_1", trello: "ac_2", loomio: "ac_3", googlecalendar: "ac_4" }),
      });
      try {
        product.store.close();
        product = createApp({ orgops: client, dbPath: join(dir, "product.sqlite"), personalAgent: settings });
        launchedAt(0);
        expect(await flow()).toMatchObject({ apps: ["gmail", "trello", "loomio", "googlecalendar"] });
        // Without auth configs (no Composio), the flow stays off.
        delete process.env.NEST_COMPOSIO_AUTH_CONFIGS;
        delete process.env.NEST_COMPOSIO_API_KEY;
        product.store.close();
        product = createApp({ orgops: client, dbPath: join(dir, "product.sqlite"), personalAgent: settings });
        expect(await flow()).toBeNull();
      } finally {
        for (const key of keys) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
      }
    });
    it("existing members are offered finish setup, never taken over", async () => {
      launchedAt(Date.now() + 60_000);
      expect(await flow()).toMatchObject({ eligible: false, offerFinish: true });
      expect((await call("/api/onboarding/step", { step: "done" })).status).toBe(200);
      expect((await flow()).offerFinish).toBe(false);
    });
    it("new members start at personalise with a handle-shaped suggestion", async () => {
      launchedAt(0);
      expect(await flow()).toEqual({ eligible: true, offerFinish: false, step: "personalise", apps: ["gmail", "trello"] });
      const { suggestedName } = await (await call()).json();
      expect(suggestedName).toMatch(/^[A-Z][A-Za-z0-9]*-Agent$/);
      expect(PersonalAgentSchema.shape.name.safeParse(suggestedName).success).toBe(true);
    });
    it("creating the agent stores colour and writes the icon", async () => {
      const response = await call("/api/onboarding/agent", agentInput);
      expect(response.status).toBe(200);
      expect((await response.json()).color).toBe("violet");
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pom:violet");
    });
    it("custom colours are stored and written to the icon", async () => {
      const response = await call("/api/onboarding/agent", { ...agentInput, color: "#FF4FA3" });
      expect(response.status).toBe(200);
      expect((await response.json()).color).toBe("#ff4fa3");
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pom:#ff4fa3");
      const patched = await patch("/api/onboarding/appearance", { character: "pip", color: "#14b8a6" });
      expect(patched.status).toBe(200);
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pip:#14b8a6");
      expect((await patch("/api/onboarding/appearance", { character: "pip", color: "#fff" })).status).toBe(400);
    });
    it("a member with an existing agent starts at personalise and can restyle it", async () => {
      await call("/api/onboarding/agent", { ...agentInput, character: "puff" });
      product.store.db.prepare("UPDATE product_personal_agents SET color=NULL").run();
      launchedAt(0);
      const state = await (await call()).json();
      expect(state.flow.step).toBe("personalise");
      expect(state.setup.color).toBeNull();
      const response = await patch("/api/onboarding/appearance", { character: "pip", color: "sun" });
      expect(response.status).toBe(200);
      const setup = await response.json();
      expect(setup).toMatchObject({ character: "pip", color: "sun", name: "Owner-Agent" });
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pip:sun");
    });
    it("appearance is only for your own personal agent", async () => {
      const other = await member();
      expect((await patch("/api/onboarding/appearance", { character: "pip", color: "sun" }, other)).status).toBe(404);
      await call("/api/onboarding/agent", agentInput);
      expect((await patch("/api/onboarding/appearance", { character: "pip", color: "mauve" })).status).toBe(400);
    });
    it("name check treats other members' private agents as taken", async () => {
      const a = await member("membera"), b = await member("memberb");
      await call("/api/onboarding/agent", { ...agentInput, name: "Maria-Agent" }, a);
      expect(await (await call("/api/onboarding/name?value=Maria-Agent", undefined, b)).json()).toEqual({ available: false, suggestion: "Maria-Agent-2", problem: null });
    });
    it("flow works for plain members", async () => {
      const m = await member("plain");
      launchedAt(0);
      expect(await flow(m)).toEqual({ eligible: true, offerFinish: false, step: "personalise", apps: ["gmail", "trello"] });
      launchedAt(Date.now() + 60_000);
      expect(await flow(m)).toMatchObject({ eligible: false, offerFinish: true });
    });
    it("a legacy agent row without colour adopts the colour of the retry", async () => {
      await call("/api/onboarding/agent", agentInput);
      product.store.db.prepare("UPDATE product_personal_agents SET color=NULL,agent_id=NULL,channel_id=NULL").run();
      engine.db.prepare("DELETE FROM agents WHERE name='Owner-Agent'").run();
      const response = await call("/api/onboarding/agent", { ...agentInput, color: "coral" });
      expect(response.status).toBe(200);
      expect((await response.json()).color).toBe("coral");
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pom:coral");
    });
    it("a failed reservation can be retried with a different look", async () => {
      await call("/api/onboarding/agent", agentInput);
      product.store.db.prepare("UPDATE product_personal_agents SET agent_id=NULL,channel_id=NULL").run();
      engine.db.prepare("DELETE FROM agents WHERE name='Owner-Agent'").run();
      const response = await call("/api/onboarding/agent", { ...agentInput, character: "moss", color: "sky" });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ name: "Owner-Agent", character: "moss", color: "sky" });
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("moss:sky");
      expect(product.store.db.prepare("SELECT character,color FROM product_personal_agents").get()).toEqual({ character: "moss", color: "sky" });
      // Once the agent exists, a different look is a restyle (PATCH /appearance), not a create retry.
      expect((await call("/api/onboarding/agent", { ...agentInput, character: "pip", color: "sky" })).status).toBe(409);
      // The name is still bound to the reservation.
      product.store.db.prepare("UPDATE product_personal_agents SET agent_id=NULL,channel_id=NULL").run();
      expect((await call("/api/onboarding/agent", { ...agentInput, name: "Other-Agent", character: "moss", color: "sky" })).status).toBe(409);
    });
    it("a reservation whose agent was created but not bound takes the retry's look", async () => {
      await call("/api/onboarding/agent", agentInput);
      // The engine agent exists (a lost create response); only the binding is missing.
      product.store.db.prepare("UPDATE product_personal_agents SET agent_id=NULL").run();
      const response = await call("/api/onboarding/agent", { ...agentInput, character: "muff", color: "pearl" });
      expect(response.status).toBe(200);
      expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("muff:pearl");
    });
    it("an engine error hides the flow but keeps the member's setup", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        launchedAt(Date.now() + 60_000);
        // Without an agent the availability check (models, runners) runs; a failure there closes the flow.
        fail = "/api/runners";
        const before = await call("/api/onboarding/summary");
        expect(before.status).toBe(200);
        expect(await before.json()).toEqual({ setup: null, flow: { eligible: false, offerFinish: false, step: "personalise", apps: ["gmail", "trello"] } });
        fail = "";
        const created = await (await call("/api/onboarding/agent", agentInput)).json();
        // With an agent, the member lookup still decides takeover or Finish setup.
        fail = "/api/humans";
        const summary = await call("/api/onboarding/summary");
        expect(summary.status).toBe(200);
        expect(await summary.json()).toEqual({ setup: created, flow: { eligible: false, offerFinish: false, step: "personalise", apps: ["gmail", "trello"] } });
        const state = await call("/api/onboarding");
        expect(state.status).toBe(200);
        expect(await state.json()).toMatchObject({ setup: created, flow: { eligible: false, offerFinish: false } });
        // Only the error's name is logged: no engine response or credential.
        expect(warn).toHaveBeenCalledWith("Onboarding flow check failed:", "Error");
        fail = "";
        expect(await flow()).toMatchObject({ eligible: false, offerFinish: true });
      } finally { warn.mockRestore(); }
    });
    for (const legacy of [false, true])
      it(`a bound agent without its channel can be completed by retrying (${legacy ? "legacy body without colour" : "first-day body"})`, async () => {
        // The agent is created and bound, then the conversation call fails.
        fail = "/api/channels";
        expect((await call("/api/onboarding/agent", agentInput)).status).toBe(502);
        expect(product.store.db.prepare("SELECT agent_id IS NOT NULL AS bound,channel_id FROM product_personal_agents").get()).toEqual({ bound: 1, channel_id: null });
        fail = "";
        const { color: _color, ...legacyBody } = agentInput;
        const response = await call("/api/onboarding/agent", legacy ? legacyBody : agentInput);
        expect(response.status).toBe(200);
        const setup = await response.json();
        expect(setup.channelId).toBeTruthy();
        expect(setup).toMatchObject({ character: "pom", color: "violet" });
        expect((await (await call("/api/agents/Owner-Agent")).json()).icon).toBe("pom:violet");
        expect(await (await call("/api/channels")).json()).toHaveLength(1);
        // A different colour on a bound agent is still a restyle, not a create retry.
        expect((await call("/api/onboarding/agent", { ...agentInput, color: "sky" })).status).toBe(409);
      });
    it("progress resumes and done finishes for good", async () => {
      launchedAt(0);
      await call("/api/onboarding/step", { step: "first-look" });
      expect((await flow()).step).toBe("first-look");
      await call("/api/onboarding/step", { step: "done" });
      expect((await flow()).eligible).toBe(false);
    });
    it("name check suggests the next free handle", async () => {
      await call("/api/onboarding/agent", agentInput);
      expect(await (await call("/api/onboarding/name?value=Owner-Agent")).json()).toEqual({ available: false, suggestion: "Owner-Agent-2", problem: null });
      const bad = await (await call("/api/onboarding/name?value=no%20spaces")).json();
      expect(bad.available).toBe(false);
      expect(bad.problem).toBe("Use 3–48 letters, numbers, underscores or hyphens.");
    });
    it("name race returns 409 without a second reservation", async () => {
      const other = await member();
      expect((await call("/api/onboarding/agent", { ...agentInput, name: "Taken-Agent" }, other)).status).toBe(200);
      expect((await call("/api/onboarding/agent", { ...agentInput, name: "Taken-Agent" })).status).toBe(409);
      const me = await (await call("/api/auth/me")).json();
      const owner = me.id ?? me.human.id;
      expect(product.store.db.prepare("SELECT COUNT(*) AS n FROM product_personal_agents WHERE owner_id=?").get(owner)).toEqual({ n: 0 });
    });
    it("offline runner refuses creation and keeps the member on personalise", async () => {
      launchedAt(0);
      engine.db.prepare("UPDATE runner_nodes SET last_seen_at=0").run();
      expect((await call("/api/onboarding/agent", agentInput)).status).toBe(503);
      expect(await flow()).toMatchObject({ step: "personalise", eligible: false });
    });
    it("a reservation without its agent is not a way past the availability check", async () => {
      launchedAt(0);
      await call("/api/onboarding/agent", agentInput);
      product.store.db.prepare("UPDATE product_personal_agents SET agent_id=NULL,channel_id=NULL").run();
      engine.db.prepare("DELETE FROM agents WHERE name='Owner-Agent'").run();
      const lastSeen = (engine.db.prepare("SELECT last_seen_at FROM runner_nodes").get() as { last_seen_at: number }).last_seen_at;
      engine.db.prepare("UPDATE runner_nodes SET last_seen_at=0").run();
      expect(await flow()).toMatchObject({ eligible: false, offerFinish: false });
      expect((await (await call("/api/onboarding/summary")).json()).flow).toMatchObject({ eligible: false, offerFinish: false });
      engine.db.prepare("UPDATE runner_nodes SET last_seen_at=?").run(Math.max(lastSeen, Date.now()));
      expect(await flow()).toMatchObject({ eligible: true, offerFinish: false });
    });
  });
  it("a visit keeps the member's app access alive", async () => {
    const me = await (await call("/api/auth/me")).json();
    const DAY = 86_400_000;
    const now = Date.now();
    const insert = product.store.db.prepare(
      "INSERT INTO product_connection_tokens(id,token_hash,agent_id,agent_name,owner_id,channel_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
    );
    insert.run("live", "hash-live", "agent", "Agent", (me.id ?? me.human.id), "", now + 2 * DAY, now);
    insert.run("other", "hash-other", "agent", "Agent", "someone-else", "", now + 2 * DAY, now);
    const expiry = (id: string) =>
      (product.store.db.prepare("SELECT expires_at FROM product_connection_tokens WHERE id=?").get(id) as { expires_at: number }).expires_at;
    expect((await call("/api/onboarding/summary")).status).toBe(200);
    expect(Math.abs(expiry("live") - (now + 30 * DAY))).toBeLessThan(60_000);
    expect(expiry("other")).toBe(now + 2 * DAY);
  });
});
