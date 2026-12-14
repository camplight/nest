
import { z } from "zod";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import {
  MAX_CONNECTION_CATALOG_PAGES,
  MAX_CONNECTION_GRANT_BYTES,
  connectionLinkInput,
  connectionGrantInput,
  connectionToolInput,
  connectionExecuteInput,
  type ConnectionAppAccess as AppAccess,
} from "@nest/schemas";
import type { ProductDb } from "@nest/db";
import type { OrgOpsClient, Human } from "@nest/orgops-client";
import { connectionRegistry } from "./registry";
import {
  AppSetupRequiredError,
  ProviderRequestError,
  type ConnectionProvider,
} from "./provider";
import { createActionLines, type ActionOutcome } from "./action-lines";
import { APP_ACCESS_TTL_MS } from "./access-renewal";
import { createAgentLocks, type AgentLocks } from "../agent-skills";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Connection = {
  id: string;
  owner_id: string;
  provider: string;
  account_id: string;
  subject: string;
  toolkit: string;
  revoked_at: number | null;
};
type Token = {
  id: string;
  agent_id: string;
  agent_name: string;
  owner_id: string;
  channel_id: string;
  expires_at: number;
  revoked_at: number | null;
  /** Set only when an automatic enable failed and revoked this token. */
  auto_failed_at: number | null;
};
type OwnedAgent = {
  id: string;
  name: string;
  ownerHumanId: string;
  visibility: string;
  mode: string;
  enabledSkills?: string[];
  alwaysPreloadedSkills?: string[];
};
type IntegrationEnv = {
  Variables: { human: Human | null; token: Token | null };
};
export function registerIntegrationRoutes(
  app: Hono,
  {
    store,
    orgops,
    provider,
    additionalProviders = [],
    engineToken,
    locks = createAgentLocks(),
  }: {
    store: ProductDb;
    orgops: OrgOpsClient;
    provider?: ConnectionProvider;
    additionalProviders?: ConnectionProvider[];
    engineToken?: string;
    locks?: AgentLocks;
  },
) {
  const providers = [...(provider ? [provider] : []), ...additionalProviders];
  const registry = connectionRegistry(providers);
  const db = store.db;
  const routes = new Hono<IntegrationEnv>();
  const fail = (
    status: 400 | 401 | 403 | 404 | 409 | 503,
    message: string,
  ): never => {
    throw new HTTPException(status, { message });
  };
  const audit = (type: string, owner: string, payload: unknown) =>
    db
      .prepare(
        "INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES(?,?,?,?)",
      )
      .run(type, owner, JSON.stringify(payload), Date.now());
  const lines = createActionLines({ orgops, engineToken, audit });
  routes.onError((error, c) => {
    if (error instanceof HTTPException)
      return c.json({ error: error.message }, error.status);
    if (error instanceof AppSetupRequiredError)
      return c.json(
        { error: "This app needs administrator setup before you can connect it." },
        409,
      );
    // Status and slug only: provider messages and request details can carry private data.
    console.error(
      "Connection provider request failed:",
      error instanceof ProviderRequestError
        ? `${error.status}${error.code ? ` ${error.code}` : ""}`
        : error.name,
      c.req.method,
      c.req.routePath,
    );
    if (
      error instanceof ProviderRequestError &&
      (error.status === 401 || error.status === 403)
    )
      return c.json(
        {
          error:
            "The connection service key is missing a permission. Ask an administrator to check it.",
        },
        503,
      );
    return c.json({ error: "Connection service unavailable. Retry later." }, 502);
  });
  routes.use(
    "*",
    (c, next) => bodyLimit({
      // Only exact action-list updates need the larger body allowance.
      maxSize: c.req.method === "PUT" && /^\/api\/integrations\/agents\/[^/]+\/grants\/[^/]+$/.test(c.req.path)
        ? MAX_CONNECTION_GRANT_BYTES : 64_000,
      onError: (c) => c.json({ error: "Request too large" }, 413),
    })(c, next),
  );
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (
      !["GET", "DELETE"].includes(c.req.method) &&
      !c.req.header("content-type")?.startsWith("application/json")
    )
      return c.json({ error: "Use application/json" }, 415);
    const bearer = c.req.header("authorization");
    if (bearer) {
      if (!/^Bearer nest_connection_[a-f0-9]{64}$/.test(bearer))
        return c.json({ error: "Invalid connection token" }, 401);
      const token = db
        .prepare(
          "SELECT * FROM product_connection_tokens WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?",
        )
        .get(hash(bearer.slice(7)), Date.now()) as Token | undefined;
      if (!token)
        return c.json({ error: "Connection token expired or revoked" }, 401);
      c.set("token", token);
      c.set("human", null);
    } else {
      const human = await orgops.currentHuman(c.req.raw.headers);
      if (!human)
        return c.json({ error: "Sign in to manage connections" }, 401);
      if (human.mustChangePassword)
        return c.json({ error: "Complete password setup first" }, 403);
      c.set("human", human);
      c.set("token", null);
    }
    await next();
  });
  // A single Nest API owns this SQLite file. Serialize credential installation and revocation.
  const skillBusy = "Skill access is being updated; retry shortly";
  const withSkillLock = <T,>(key: string, run: () => Promise<T>): Promise<T> =>
    locks.run(key, skillBusy, run);
  routes.use("/agents/:name/skill", async (c, next) => {
    if (c.req.method === "GET") return next();
    await withSkillLock(c.req.param("name"), next);
  });
  const human = (c: Context<IntegrationEnv>): Human =>
    c.get("human") ?? fail(403, "Human sign-in required");
  const service = (id?: string) => {
    if (!providers.length || (id && !registry.has(id))) fail(503, "Connections are not configured");
    return registry.get(id);
  };
  async function body<T>(
    c: Context<IntegrationEnv>,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const result = schema.safeParse(await c.req.json().catch(() => null));
    return result.success ? result.data : fail(400, "Invalid request");
  }
  async function ownedAgent(name: string, owner: string, headers: Headers) {
    const r = await orgops.humanRequest(
      `/api/agents/${encodeURIComponent(name)}`,
      headers,
    );
    if (!r.ok) fail(403, "Private owned agent required");
    const a = (await r.json()) as OwnedAgent;
    if (
      a.ownerHumanId !== owner ||
      a.visibility !== "PRIVATE" ||
      a.mode === "WRAPPED"
    )
      fail(403, "Private owned agent required");
    return a;
  }
  function connection(localId: string, owner: string) {
    const r = db
      .prepare(
        "SELECT * FROM product_connections WHERE id=? AND owner_id=?",
      )
      .get(localId, owner) as Connection | undefined;
    return r ?? fail(404, "Connection not found");
  }
  async function account(r: Connection, active = true) {
    const p = service(r.provider);
    const a = await p.account(r.account_id);
    if (
      r.subject !== p.subject(r.owner_id) ||
      a.id !== r.account_id ||
      a.subject !== r.subject ||
      a.toolkit !== r.toolkit ||
      a.shared
    )
      fail(403, "Connection ownership mismatch");
    if (active && (r.revoked_at || a.status !== "ACTIVE" || a.disabled))
      fail(409, "Reconnect this account before using it");
    return a;
  }
  // App grants are agent-scoped. Conversation audiences do not grant or revoke them.
  async function connectedAgentContext(name:string,owner:string,id?:string,channelId?:string,_headers?:Headers) {
    if(!engineToken)fail(503,"Connection metadata is unavailable");
    const agent=await orgops.agentManagement(engineToken!).agent(name);
    if(!agent || agent.ownerHumanId!==owner || (id&&agent.id!==id) || agent.visibility!=="PRIVATE" || agent.mode==="WRAPPED")fail(403,"Agent ownership changed");
    // channel_id is legacy metadata only; existing credentials remain valid.
    return {agent:agent!,channelId:channelId??''};
  }
  // Old clients must not report a successful approval/revocation under the new policy.
  routes.all("/agents/:name/projects", async c => {
    await ownedAgent(c.req.param("name"), human(c).id, c.req.raw.headers);
    return c.json({error:"Project approvals have been replaced by trusted collaboration. Reload Nest. Turn off app access or remove tool grants to revoke access."},410);
  });
  routes.all("/agents/:name/projects/:id", async c => {
    await ownedAgent(c.req.param("name"), human(c).id, c.req.raw.headers);
    return c.json({error:"Project approvals have been replaced by trusted collaboration. Reload Nest. Turn off app access or remove tool grants to revoke access."},410);
  });
  routes.get("/config", (c) => {
    human(c);
    return c.json({
      configured: Boolean(providers.length),
      skillAvailable: Boolean(providers.length && engineToken),
    });
  });
  routes.get("/toolkits", async (c) => {
    human(c);
    service();
    const {items, nextCursor} = await registry.page(c.req.query("cursor"), (p, cursor) => p.apps((c.req.query("search") ?? "").slice(0, 120), cursor));
    return c.json({items, nextCursor});
  });
  routes.get("/connections", async (c) => {
    const owner = human(c).id;
    service();
    const page = await registry.page(c.req.query("cursor"), (p, cursor) => p.accounts(owner, cursor));
    const p = page.provider;
    const listed = [];
    for (const a of page.items) {
      if (a.subject !== p.subject(owner) || a.shared) continue;
      db.prepare(
        "INSERT INTO product_connections(id,owner_id,provider,account_id,subject,toolkit,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(provider,account_id) DO NOTHING",
      ).run(randomUUID(), owner, p.id, a.id, a.subject, a.toolkit, Date.now());
      const r = db
        .prepare(
          "SELECT * FROM product_connections WHERE provider=? AND account_id=? AND owner_id=?",
        )
        .get(p.id, a.id, owner) as Connection | undefined;
      // A disconnected account stays at the provider but is gone for the person.
      if (r && !r.revoked_at && r.subject === a.subject && r.toolkit === a.toolkit)
        listed.push({ id: r.id, toolkit: r.toolkit, status: a.status });
    }
    // Unfinished sign-ins linger at the provider; once the app is connected they are noise.
    const connected = new Set(
      listed.filter((i) => i.status === "ACTIVE").map((i) => i.toolkit),
    );
    const items = listed.filter(
      (i) => i.status === "ACTIVE" || !connected.has(i.toolkit),
    );
    return c.json({ items, nextCursor: page.nextCursor });
  });
  routes.post("/connections/link", async (c) => {
    const owner = human(c).id;
    const input = await body(c, connectionLinkInput);
    return c.json(await registry.forToolkit(input.toolkit).link(owner, input.toolkit), 201);
  });
  routes.post("/connections/:id/revoke", async (c) => {
    const owner = human(c).id,
      r = connection(c.req.param("id"), owner);
    await account(r, false);
    db.transaction(() => {
      db.prepare("UPDATE product_connections SET revoked_at=? WHERE id=?").run(
        Date.now(),
        r.id,
      );
      db.prepare(
        "DELETE FROM product_connection_grants WHERE connection_id=?",
      ).run(r.id);
      audit("audit.connection.revoked", owner, { connectionId: r.id });
    })();
    await service(r.provider).revoke(r.account_id);
    return c.json({ ok: true });
  });
  routes.get("/connections/:id/tools", async (c) => {
    const r = connection(c.req.param("id"), human(c).id);
    await account(r);
    const search = (c.req.query("search") ?? "").slice(0, 120);
    const page = await service(r.provider).tools(
      r.toolkit,
      search,
      c.req.query("cursor")?.slice(0, 500),
    );
    return c.json({
      items: page.items.map(({ slug, name, description }) => ({
        slug,
        name,
        description,
      })),
      nextCursor: page.nextCursor,
      ...(!search && page.total !== undefined ? { total: page.total } : {}),
    });
  });
  routes.put("/agents/:name/grants/:id", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers),
      r = connection(c.req.param("id"), owner);
    const input = await body(c, connectionGrantInput);
    await account(r);
    const tools = [...new Set(input.tools)];
    if (tools.length <= 20) {
      // Narrow selections avoid traversing a large catalog.
      for (const slug of tools) {
        const tool = await service(r.provider).tool(slug);
        if (tool.slug !== slug || tool.toolkit !== r.toolkit)
          fail(400, "Tool does not belong to this connection");
      }
    } else {
      // A full app grant needs catalog pages, not one provider request per action.
      // Only exact provider-confirmed IDs count; no prefix or wildcard grants.
      const remaining = new Set(tools);
      const visited = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      do {
        if (++pages > MAX_CONNECTION_CATALOG_PAGES)
          fail(503, "Could not verify all actions. Your saved access was kept.");
        const page = await service(r.provider).tools(r.toolkit, "", cursor);
        for (const tool of page.items) {
          if (tool.toolkit === r.toolkit) remaining.delete(tool.slug);
        }
        if (!remaining.size) break;
        const next = page.nextCursor ?? fail(400, "Tool does not belong to this connection");
        if (visited.has(next))
          fail(503, "Could not verify all actions. Your saved access was kept.");
        visited.add(next);
        cursor = next;
      } while (remaining.size);
    }
    const current = await ownedAgent(a.name, owner, c.req.raw.headers);
    if (connection(r.id, owner).revoked_at) fail(409, "Connection was revoked");
    db.prepare(
      "INSERT INTO product_connection_grants VALUES(?,?,?,?) ON CONFLICT(agent_id,connection_id) DO UPDATE SET owner_id=excluded.owner_id,tools_json=excluded.tools_json",
    ).run(a.id, owner, r.id, JSON.stringify(tools));
    audit("audit.connection.granted", owner, {
      agentId: a.id,
      connectionId: r.id,
      tools: input.tools,
    });
    return c.json({
      ok: true,
      appAccess: await autoEnableAppAccess(c, current, owner, tools.length),
    });
  });
  /**
   * The first saved tools turn app access on, so saving is the only step.
   * Any earlier credential, even revoked or expired, means the owner already
   * managed access; it stays as they left it. A failed automatic attempt does
   * not count, so the next save retries. A failure never fails the save.
   */
  async function autoEnableAppAccess(
    c: Context<IntegrationEnv>,
    a: OwnedAgent,
    owner: string,
    savedToolCount: number,
  ): Promise<AppAccess> {
    const key = c.req.param("name")!;
    if (
      savedToolCount > 0 &&
      engineToken &&
      !locks.busy(key) &&
      !db
        .prepare(
          "SELECT 1 FROM product_connection_tokens WHERE agent_id=? AND owner_id=? AND auto_failed_at IS NULL LIMIT 1",
        )
        .get(a.id, owner)
    ) {
      try {
        const enabled = await withSkillLock(key, () =>
          enableAppAccess(a, owner, c.req.raw.headers, true),
        );
        return { enabled: true, expiresAt: enabled.expiresAt, autoEnabled: true };
      } catch (error) {
        console.error(
          "Automatic app access failed:",
          error instanceof HTTPException ? error.status : (error as Error)?.name,
        );
        return {
          ...activeAppAccess(a.id, owner),
          autoEnabled: false,
          // Only Nest's own messages; engine transport errors may carry request details.
          error:
            error instanceof HTTPException ||
            (error instanceof Error && error.message.startsWith("Could not "))
              ? error.message
              : "Connection service unavailable. Retry later.",
        };
      }
    }
    return activeAppAccess(a.id, owner);
  }
  function activeAppAccess(agentId: string, owner: string): AppAccess {
    const token = db
      .prepare(
        "SELECT expires_at FROM product_connection_tokens WHERE agent_id=? AND owner_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 1",
      )
      .get(agentId, owner, Date.now()) as { expires_at: number } | undefined;
    return { enabled: Boolean(token), expiresAt: token?.expires_at ?? null };
  }
  routes.get("/agents/:name/grants", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers);
    const rows = db
      .prepare(
        "SELECT connection_id,tools_json FROM product_connection_grants WHERE agent_id=? AND owner_id=?",
      )
      .all(a.id, owner) as { connection_id: string; tools_json: string }[];
    return c.json(
      rows.map((r) => ({
        connectionId: r.connection_id,
        tools: JSON.parse(r.tools_json),
      })),
    );
  });
  routes.delete("/agents/:name/grants/:id", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers);
    db.prepare(
      "DELETE FROM product_connection_grants WHERE agent_id=? AND owner_id=? AND connection_id=?",
    ).run(a.id, owner, c.req.param("id"));
    audit("audit.connection.grant.revoked", owner, {
      agentId: a.id,
      connectionId: c.req.param("id"),
    });
    return c.json({ ok: true });
  });
  function grantedToolCount(agentId: string, owner: string) {
    const grants = db.prepare(
      "SELECT g.tools_json,c.provider FROM product_connection_grants g JOIN product_connections c ON c.id=g.connection_id WHERE g.agent_id=? AND g.owner_id=? AND c.owner_id=? AND c.revoked_at IS NULL",
    ).all(agentId, owner, owner) as { tools_json: string; provider: string }[];
    return grants.filter(g => registry.has(g.provider)).reduce((count, grant) => count + JSON.parse(grant.tools_json).length, 0);
  }
  routes.get("/agents/:name/skill", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers);
    return c.json({
      ...activeAppAccess(a.id, owner),
      grantedToolCount: grantedToolCount(a.id, owner),
      preloadConfigured: (a.enabledSkills ?? []).includes("nest-connections") &&
        (a.alwaysPreloadedSkills ?? []).includes("nest-connections"),
    });
  });
  routes.post("/agents/:name/skill", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers);
    return c.json(await enableAppAccess(a, owner, c.req.raw.headers));
  });
  /**
   * Installs a fresh agent credential and preloads the helper. Callers hold the
   * agent's skill lock. The new token is revoked if any step fails.
   */
  async function enableAppAccess(
    a: OwnedAgent,
    owner: string,
    headers: Headers,
    auto = false,
  ) {
    service();
    const context = await connectedAgentContext(
      a.name,
      owner,
      a.id,
      undefined,
      headers,
    );
    const toolCount = grantedToolCount(a.id, owner);
    if (!toolCount) fail(409, "Choose and save at least one tool for this agent before enabling skill access. Connecting an account does not grant tool access.");
    const token = "nest_connection_" + randomBytes(32).toString("hex"),
      tokenId = randomUUID(),
      expires = Date.now() + APP_ACCESS_TTL_MS;
    db.prepare(
      "INSERT INTO product_connection_tokens(id,token_hash,agent_id,agent_name,owner_id,channel_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      tokenId,
      hash(token),
      a.id,
      a.name,
      owner,
      context.channelId,
      expires,
      Date.now(),
    );
    try {
      const secret = await orgops.humanRequest(
        "/api/secrets",
        headers,
        "POST",
        {
          key: "NEST_CONNECTION_TOKEN",
          scopeType: "private",
          scopeId: a.name,
          value: token,
        },
      );
      if (!secret.ok) throw Error("Could not install skill credential");
      // Merge onto the agent as it is now, not as it was before the credential write.
      const current = await orgops.humanRequest(
        `/api/agents/${encodeURIComponent(a.name)}`,
        headers,
      );
      if (!current.ok) throw Error("Could not read agent skills");
      const latest = (await current.json()) as Pick<
        OwnedAgent,
        "enabledSkills" | "alwaysPreloadedSkills"
      >;
      const enabled = await orgops.humanRequest(
        `/api/agents/${encodeURIComponent(a.name)}`,
        headers,
        "PATCH",
        {
          enabledSkills: [
            ...new Set([...(latest.enabledSkills ?? []), "nest-connections"]),
          ],
          // Preload the connection workflow through the existing engine contract,
          // so the agent does not need to discover its setup instructions.
          alwaysPreloadedSkills: [
            ...new Set([...(latest.alwaysPreloadedSkills ?? []), "nest-connections"]),
          ],
        },
      );
      if (!enabled.ok) throw Error("Could not enable skill");
      await connectedAgentContext(a.name, owner, a.id, context.channelId);
    } catch (error) {
      // An automatic attempt is marked so it is not mistaken for the owner's choice.
      const now = Date.now();
      db.prepare(
        "UPDATE product_connection_tokens SET revoked_at=?,auto_failed_at=? WHERE id=?",
      ).run(now, auto ? now : null, tokenId);
      throw error;
    }
    db.prepare(
      "UPDATE product_connection_tokens SET revoked_at=? WHERE agent_id=? AND owner_id=? AND id!=? AND revoked_at IS NULL",
    ).run(Date.now(), a.id, owner, tokenId);
    audit("audit.connection.skill.enabled", owner, {
      agentId: a.id,
      expiresAt: expires,
      ...(auto ? { auto: true } : {}),
    });
    return { enabled: true, expiresAt: expires, grantedToolCount: toolCount, preloadConfigured: true };
  }
  routes.delete("/agents/:name/skill", async (c) => {
    const owner = human(c).id,
      a = await ownedAgent(c.req.param("name"), owner, c.req.raw.headers);
    db.prepare(
      "UPDATE product_connection_tokens SET revoked_at=? WHERE agent_id=? AND owner_id=?",
    ).run(Date.now(), a.id, owner);
    audit("audit.connection.skill.revoked", owner, { agentId: a.id });
    return c.json({ ok: true });
  });
  async function skill(c: Context<IntegrationEnv>) {
    const t = c.get("token") as Token | null;
    if (!t) fail(403, "Agent connection token required");
    await connectedAgentContext(
      t!.agent_name,
      t!.owner_id,
      t!.agent_id,
      t!.channel_id,
    );
    if (
      !db
        .prepare(
          "SELECT 1 FROM product_connection_tokens WHERE id=? AND revoked_at IS NULL AND expires_at>?",
        )
        .get(t!.id, Date.now())
    )
      fail(401, "Connection token expired or revoked");
    return t!;
  }
  function grant(t: Token, connectionId: string, tool: string) {
    const active = db
      .prepare(
        "SELECT 1 FROM product_connection_tokens WHERE id=? AND revoked_at IS NULL AND expires_at>?",
      )
      .get(t.id, Date.now());
    if (!active) fail(401, "Connection token expired or revoked");
    const r = db
      .prepare(
        "SELECT tools_json FROM product_connection_grants WHERE agent_id=? AND owner_id=? AND connection_id=?",
      )
      .get(t.agent_id, t.owner_id, connectionId) as
      { tools_json: string } | undefined;
    if (!r || !JSON.parse(r.tools_json).includes(tool))
      fail(403, "Tool access has not been granted by the owner");
    const conn = connection(connectionId, t.owner_id);
    if (conn.revoked_at) fail(403, "Connection revoked");
    return conn;
  }
  // Argument names per action, so an agent can usually call a granted action
  // without a separate schema request. Action definitions are not per user.
  const argumentCache = new Map<string, { at: number; args: Map<string, string> }>();
  function argumentSummary(parameters: unknown) {
    const schema = (parameters ?? {}) as { properties?: unknown; required?: unknown };
    const names =
      schema.properties && typeof schema.properties === "object"
        ? Object.keys(schema.properties)
        : [];
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const text = names.map((name) => (required.has(name) ? `${name}*` : name)).join(", ");
    return text.length > 240 ? `${text.slice(0, 239)}…` : text;
  }
  async function toolkitArguments(providerId: string, toolkit: string, granted: string[]) {
    const key = JSON.stringify([providerId, toolkit]);
    const hit = argumentCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000 && granted.every((slug) => hit.args.has(slug)))
      return hit.args;
    const args = new Map<string, string>();
    const remaining = new Set(granted);
    const visited = new Set<string>();
    let cursor: string | undefined;
    for (let pages = 0; pages < MAX_CONNECTION_CATALOG_PAGES && remaining.size; pages++) {
      const page = await service(providerId).tools(toolkit, "", cursor);
      for (const tool of page.items)
        if (tool.toolkit === toolkit) {
          args.set(tool.slug, argumentSummary(tool.inputParameters));
          remaining.delete(tool.slug);
        }
      if (!page.nextCursor || visited.has(page.nextCursor)) break;
      visited.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    if (argumentCache.size >= 50 && !argumentCache.has(key))
      argumentCache.delete(argumentCache.keys().next().value!);
    argumentCache.set(key, { at: Date.now(), args });
    return args;
  }
  routes.get("/skill/tools", async (c) => {
    const t = await skill(c);
    const rows = db
      .prepare(
        "SELECT g.connection_id,g.tools_json,c.toolkit,c.provider FROM product_connection_grants g LEFT JOIN product_connections c ON c.id=g.connection_id WHERE g.agent_id=? AND g.owner_id=?",
      )
      .all(t.agent_id, t.owner_id) as {
      connection_id: string;
      tools_json: string;
      toolkit: string | null;
      provider: string;
    }[];
    const connections = await Promise.all(
      rows.map(async (r) => {
        const tools = JSON.parse(r.tools_json) as string[];
        // Arguments are a shortcut; the list still works when the catalog is unavailable.
        const known = r.toolkit
          ? await toolkitArguments(r.provider, r.toolkit, tools).catch(() => undefined)
          : undefined;
        const args = Object.fromEntries(
          tools.flatMap((slug) => (known?.has(slug) ? [[slug, known.get(slug)!]] : [])),
        );
        return {
          connectionId: r.connection_id,
          ...(r.toolkit ? { app: r.toolkit } : {}),
          tools,
          arguments: args,
        };
      }),
    );
    return c.json({
      connections,
      help: "arguments lists each action's argument names; * marks a required one. Run schema CONNECTION TOOL for types and descriptions.",
    });
  });
  for (const action of ["schema", "execute"] as const)
    routes.post(`/skill/${action}`, async (c) => {
      const input = await body(
        c,
        action === "execute" ? connectionExecuteInput : connectionToolInput,
      );
      const t = await skill(c),
        conn = grant(t, input.connectionId, input.tool),
        a = await account(conn),
        tool = await service(conn.provider).tool(input.tool);
      if (tool.slug !== input.tool || tool.toolkit !== conn.toolkit)
        fail(403, "Tool does not match connection");
      await skill(c);
      grant(t, input.connectionId, input.tool);
      if (action === "schema")
        return c.json({
          slug: tool.slug,
          description: tool.description,
          inputParameters: tool.inputParameters,
        });
      const requestId = randomUUID();
      audit("audit.connection.tool.requested", t.owner_id, {
        requestId,
        agentId: t.agent_id,
        connectionId: conn.id,
        tool: input.tool,
      });
      // Recorded before answering the helper, so the line lands inside the agent's turn.
      const line = (outcome: ActionOutcome) =>
        lines.record({
          channelId: c.req.header("x-nest-channel-id")?.slice(0, 200) || undefined,
          ownerId: t.owner_id,
          agentId: t.agent_id,
          agentName: t.agent_name,
          connectionId: conn.id,
          tool,
          outcome,
          requestId,
        });
      try {
        const result = await service(conn.provider).execute(
          a,
          input.tool,
          "arguments" in input
            ? (input.arguments as Record<string, unknown>)
            : {},
        );
        audit("audit.connection.tool.completed", t.owner_id, { requestId });
        await line(
          (result as { successful?: unknown } | null)?.successful === false ? "failed" : "ok",
        );
        return new Response(JSON.stringify(result), {
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
          },
        });
      } catch (error) {
        audit("audit.connection.tool.failed", t.owner_id, { requestId });
        // The provider refused (4xx) → failed. Its own 5xx or a timeout may have run the change → unknown.
        await line(
          error instanceof ProviderRequestError && error.status < 500 && error.status !== 408
            ? "failed"
            : "unknown",
        );
        throw new HTTPException(502, {
          message:
            "Tool execution failed or its response was lost. It may have completed; verify before retrying.",
        });
      }
    });
  app.route("/api/integrations", routes);
  app.all("/api/integrations/*", (c) => c.json({ error: "Not found" }, 404));
  // The retired engine-specific proposal is never proxied to the engine.
  app.all("/api/composio/*", (c) =>
    c.json({ error: "Use Nest /api/integrations endpoints" }, 410),
  );
}
