import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import type { ProductDb } from "@nest/db";
import type { OnboardingCatalogue } from "./onboarding-apps";
import type { OnboardingLooks } from "./onboarding-looks";
import { renewAppAccess } from "./integrations/access-renewal";
import type { Human, OrgOpsClient } from "@nest/orgops-client";
import {
  PersonalAgentSchema,
  type PersonalAgentSetup,
  AgentColorSchema,
  OnboardingStepSchema,
  agentIcon,
  type AgentCharacter,
  type AgentColor,
  type OnboardingStep,
  type OnboardingState,
  type OnboardingSummary,
  type LookRequestResponse,
  type StarterCanvas,
} from "@nest/schemas";
export type PersonalAgentConfig = {
  modelId: string;
  runnerId: string;
  workspaceRoot: string;
};
type Row = {
  owner_id: string;
  id: string;
  name: string;
  character: AgentCharacter;
  color: AgentColor | null;
  brief: string;
  model_id: string;
  runner_id: string;
  workspace_path: string;
  agent_id: string | null;
  channel_id: string | null;
  completed_at: number | null;
};
type EngineAgent = {
  id: string;
  name: string;
  ownerHumanId: string;
  visibility: string;
  workspacePath: string;
  runtimeState: string;
  soulContents?: string;
  systemInstructions?: string;
};
type EngineChannel = {
  id: string;
  ownerHumanId: string;
  visibility: string;
  archivedAt?: number;
  metadata?: { nestPersonalAgent?: string };
  participants?: { subscriberType: string; subscriberId: string }[];
  shares?: unknown[];
};
export function registerOnboardingRoutes(
  app: Hono,
  {
    store,
    orgops,
    config,
    defaultModelId,
    connectionsAvailable = false,
    catalogue,
    looks,
  }: { store: ProductDb; orgops: OrgOpsClient; config?: PersonalAgentConfig; defaultModelId?: string; connectionsAvailable?:boolean; catalogue?: OnboardingCatalogue; looks?: OnboardingLooks },
) {
  const routes = new Hono<{ Variables: { human: Human } }>();
  const db = store.db;
  const settings =
    config ??
    (defaultModelId &&
    process.env.NEST_PERSONAL_AGENT_RUNNER_ID
      ? {
          modelId: defaultModelId,
          runnerId: process.env.NEST_PERSONAL_AGENT_RUNNER_ID,
          workspaceRoot:
            process.env.NEST_PERSONAL_AGENT_WORKSPACE_ROOT ??
            "/app/.nest-data/workspaces/personal",
        }
      : undefined);
  const row = (owner: string) =>
    db
      .prepare("SELECT * FROM product_personal_agents WHERE owner_id=?")
      .get(owner) as Row | undefined;
  const reservationMarker = (r: Row) => `<!-- Nest onboarding reservation: ${r.id} -->`;
  const publicSetup = (r: Row): PersonalAgentSetup => ({
    id: r.id,
    name: r.name,
    character: r.character,
    color: r.color,
    brief: r.brief,
    agentId: r.agent_id,
    channelId: r.channel_id,
    completedAt: r.completed_at,
  });
  routes.onError((e, c) =>
    e instanceof HTTPException
      ? c.json({ error: e.message }, e.status)
      : c.json(
          {
            error:
              "Setup could not finish. Your progress is saved; retry to continue.",
          },
          502,
        ),
  );
  routes.use(
    "*",
    bodyLimit({
      maxSize: 16_000,
      onError: (c) => c.json({ error: "Request too large" }, 413),
    }),
  );
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const human = await orgops.currentHuman(c.req.raw.headers);
    if (!human) return c.json({ error: "Sign in to set up your agent" }, 401);
    if (human.mustChangePassword)
      return c.json({ error: "Complete password setup first" }, 403);
    c.set("human", human);
    await next();
  });
  async function agent(r: Row, headers: Headers) {
    const response = await orgops.humanRequest(
      `/api/agents/${encodeURIComponent(r.name)}`,
      headers,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw Error("Engine unavailable");
    const value = (await response.json()) as EngineAgent;
    if (
      value.ownerHumanId !== r.owner_id ||
      value.visibility !== "PRIVATE" ||
      (r.agent_id && (value.id !== r.agent_id || value.workspacePath !== r.workspace_path)) ||
      (!r.agent_id && value.workspacePath !== r.workspace_path &&
        !(value.soulContents ?? value.systemInstructions ?? "").includes(reservationMarker(r)))
    )
      throw new HTTPException(409, {
        message:
          "Agent ownership or configuration changed. Contact your administrator.",
      });
    // OrgOps assigns member workspace paths. Bind the returned identity/path once;
    // the reservation marker also reconciles a committed create with a lost response.
    // Existing setups retain their saved path and reject subsequent configuration drift.
    if (!r.agent_id) {
      if (!value.id || typeof value.workspacePath !== "string" || !value.workspacePath.trim())
        throw Error("Engine returned an incomplete agent");
      db.prepare(
        "UPDATE product_personal_agents SET agent_id=?,workspace_path=? WHERE owner_id=? AND id=? AND agent_id IS NULL AND workspace_path=?",
      ).run(value.id, value.workspacePath, r.owner_id, r.id, r.workspace_path);
      const bound = row(r.owner_id);
      if (bound?.id !== r.id || bound.agent_id !== value.id || bound.workspace_path !== value.workspacePath)
        throw new HTTPException(409, {message:"Agent ownership or configuration changed. Contact your administrator."});
      r.agent_id = bound.agent_id;
      r.workspace_path = bound.workspace_path;
    }
    return value;
  }
  async function channel(r: Row, headers: Headers) {
    const channels = await orgops.humanJson<EngineChannel[]>(
      "/api/channels?includeArchived=1",
      headers,
    );
    const found = channels.find((ch) =>
      r.channel_id
        ? ch.id === r.channel_id
        : ch.metadata?.nestPersonalAgent === r.id,
    );
    if (
      found &&
      (found.ownerHumanId !== r.owner_id ||
        found.visibility !== "PRIVATE" ||
        found.archivedAt ||
        found.metadata?.nestPersonalAgent !== r.id)
    )
      throw new HTTPException(409, {
        message:
          "Your personal conversation is unavailable. Contact your administrator.",
      });
    return found;
  }
  async function configured(
    headers: Headers,
    modelId = settings?.modelId,
    runnerId = settings?.runnerId,
  ) {
    if (!modelId || !runnerId) return false;
    const [model, runners] = await Promise.all([
      orgops.nativeModelReference(modelId, headers),
      orgops.humanJson<{ id: string; online: boolean }[]>(
        "/api/runners",
        headers,
      ),
    ]);
    return (
      !!model &&
      runners.some((r) => r.id === runnerId && r.online)
    );
  }
  // Cheap enough for every shell load: with the flow off it reads only product state,
  // and the runtime check runs only for an unfinished member without a personal agent.
  routes.get("/summary", async (c) => {
    const human = c.get("human"),
      setup = row(human.id),
      headers = c.req.raw.headers;
    // A visit keeps the member's live app access alive; a failure never fails the summary.
    try {
      renewAppAccess(db, human.id, Date.now());
    } catch {
      // Renewal is best effort; the manual Renew action remains.
    }
    // A finished member's looks that answered late join the starter canvas; never fails the summary.
    try {
      if (looks && setup?.agent_id && setup.channel_id)
        await looks.catchUp(human, { ...setup, channel_id: setup.channel_id }, headers);
    } catch (error) {
      console.warn("First look catch-up failed:", (error as Error).name);
    }
    return c.json<OnboardingSummary>({
      setup: setup ? publicSetup(setup) : null,
      flow: await flowFor(human, setup, () => configured(headers), headers),
    });
  });
  // The cards the connect step offers: one per configured auth config key.
  routes.get("/apps", async (c) => c.json({ apps: (await catalogue?.list()) ?? [] }));
  // Compatibility for clients from the settings rollout; capability now belongs to Nest.
  routes.get("/connections", c => c.json({available:connectionsAvailable}));
  routes.get("/", async (c) => {
    const human = c.get("human"),
      r = row(human.id),
      headers = c.req.raw.headers;
    let runtimeState: string | null = null,
      problem: string | null = null;
    if (r?.agent_id) {
      try {
        const a = await agent(r, headers);
        runtimeState = a?.runtimeState ?? null;
        if (!a)
          problem = "Your agent is unavailable. Contact your administrator.";
        if (r.channel_id && !(await channel(r, headers)))
          problem =
            "Your personal conversation is unavailable. Contact your administrator.";
      } catch (e) {
        problem =
          e instanceof HTTPException
            ? e.message
            : "Agent status is temporarily unavailable.";
      }
    }
    const available = await configured(headers, r?.model_id, r?.runner_id);
    return c.json<OnboardingState>({
      setup: r ? publicSetup(r) : null,
      provisioningAvailable: available,
      connectionsAvailable,
      suggestedName: `${
        human.username
          .split("@")[0]
          .replace(/[^A-Za-z0-9]/g, "")
          .slice(0, 30)
          .replace(/^./, (s) => s.toUpperCase()) || "Teammate"
      }-Agent`,
      runtimeState,
      problem,
      flow: await flowFor(human, r, async () => available, headers),
    });
  });
  async function flowFor(
    human: Human,
    r: Row | undefined,
    available: () => Promise<boolean>,
    headers: Headers,
  ): Promise<OnboardingState["flow"]> {
    if (!catalogue?.ids.length) return null;
    const progress = db
      .prepare("SELECT step,finished_at FROM product_onboarding WHERE owner_id=?")
      .get(human.id) as { step: OnboardingStep; finished_at: number | null } | undefined;
    const base = { apps: catalogue.ids, step: progress?.step ?? ("personalise" as OnboardingStep) };
    const closed = { ...base, eligible: false, offerFinish: false };
    if (progress?.finished_at) return closed;
    // An engine outage hides the flow for this load but never the member's setup.
    try {
      // Never a dead end: a reservation whose engine agent was never created still needs creation to work.
      if (!r?.agent_id && !(await available())) return closed;
      const launched = db
        .prepare("SELECT value_json FROM product_settings WHERE key='onboarding.launchedAt'")
        .get() as { value_json: string } | undefined;
      const launchedAt = launched ? Number(JSON.parse(launched.value_json)) : 0;
      const humans = await orgops.humanJson<{ id: string; createdAt?: number }[]>(
        "/api/humans",
        headers,
      );
      const created = humans.find((h) => h.id === human.id)?.createdAt ?? 0;
      const isNew = created >= launchedAt;
      return { ...base, eligible: isNew, offerFinish: !isNew };
    } catch (error) {
      console.warn("Onboarding flow check failed:", (error as Error).name);
      return closed;
    }
  }
  routes.post("/step", async (c) => {
    const human = c.get("human");
    const body = z
      .object({ step: OnboardingStepSchema })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Unknown onboarding step" }, 400);
    const now = Date.now();
    db.prepare(
      "INSERT INTO product_onboarding(owner_id,step,finished_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(owner_id) DO UPDATE SET step=excluded.step,finished_at=COALESCE(product_onboarding.finished_at,excluded.finished_at),updated_at=excluded.updated_at",
    ).run(human.id, body.data.step, body.data.step === "done" ? now : null, now);
    const saved = db
      .prepare("SELECT step,finished_at FROM product_onboarding WHERE owner_id=?")
      .get(human.id) as { step: string; finished_at: number | null };
    return c.json({ step: saved.step, finishedAt: saved.finished_at });
  });
  routes.get("/name", async (c) => {
    const value = c.req.query("value") ?? "";
    const parsed = PersonalAgentSchema.shape.name.safeParse(value);
    if (!parsed.success)
      return c.json({
        available: false,
        suggestion: value,
        problem: parsed.error.issues.map((i) => i.message).join("; "),
      });
    const free = async (name: string) => {
      const reserved = db
        .prepare("SELECT 1 FROM product_personal_agents WHERE name=? COLLATE NOCASE")
        .get(name);
      if (reserved) return false;
      const response = await orgops.humanRequest(
        `/api/agents/${encodeURIComponent(name)}`,
        c.req.raw.headers,
      );
      if (response.status === 404) return true;
      if (response.ok) return false;
      throw Error("Engine unavailable");
    };
    const name = parsed.data;
    if (await free(name))
      return c.json({ available: true, suggestion: name, problem: null });
    for (let n = 2; n <= 21; n++)
      if (await free(`${name}-${n}`))
        return c.json({ available: false, suggestion: `${name}-${n}`, problem: null });
    return c.json({ available: false, suggestion: name, problem: null });
  });
  routes.patch("/appearance", async (c) => {
    const human = c.get("human");
    const body = z
      .object({ character: PersonalAgentSchema.shape.character, color: AgentColorSchema })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json({ error: body.error.issues.map((i) => i.message).join("; ") }, 400);
    const r = row(human.id);
    if (!r) return c.json({ error: "Create your agent first" }, 404);
    // Engine first: if it refuses, nothing is stored.
    const updated = await orgops.humanRequest(
      `/api/agents/${encodeURIComponent(r.name)}`,
      c.req.raw.headers,
      "PATCH",
      { icon: agentIcon(body.data.character, body.data.color) },
    );
    if (!updated.ok) throw Error("Appearance update failed");
    db.prepare(
      "UPDATE product_personal_agents SET character=?,color=? WHERE owner_id=?",
    ).run(body.data.character, body.data.color, human.id);
    return c.json(publicSetup(row(human.id)!));
  });
  routes.post("/agent", async (c) => {
    const human = c.get("human"),
      headers = c.req.raw.headers;
    const input = PersonalAgentSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success)
      return c.json(
        { error: input.error.issues.map((i) => i.message).join("; ") },
        400,
      );
    let r = row(human.id);
    // No colour (the legacy setup form) means none was chosen: a new agent keeps the plain
    // mascot icon and a retry keeps the stored colour, so only a sent colour can differ.
    const sentColor = input.data.color;
    // Until its engine agent is bound, a reservation (for example one whose create hit an
    // offline runner) is retried with the same name and brief but may take a new look.
    // Once bound, a different look is a restyle through PATCH /appearance instead; a retry
    // with the same look completes a setup whose conversation was never created.
    if (
      r &&
      (r.name !== input.data.name ||
        r.brief !== input.data.brief ||
        (r.agent_id &&
          (r.character !== input.data.character ||
            (sentColor !== undefined && r.color !== null && r.color !== sentColor))))
    )
      return c.json(
        {
          error:
            "Your setup already exists. Resume it instead of creating another agent.",
        },
        409,
      );
    let restyled = false;
    const retryColor = sentColor ?? r?.color ?? null;
    if (r && !r.agent_id && (r.character !== input.data.character || r.color !== retryColor)) {
      db.prepare(
        "UPDATE product_personal_agents SET character=?,color=? WHERE owner_id=? AND agent_id IS NULL",
      ).run(input.data.character, retryColor, human.id);
      r = row(human.id)!;
      restyled = true;
    }
    if (!r) {
      if (!settings || !(await configured(headers)))
        return c.json(
          {
            error:
              "An administrator needs to configure an enabled model and runner before you can create your agent.",
          },
          503,
        );
      const modelReference = await orgops.nativeModelReference(settings.modelId, headers);
      if (!modelReference) return c.json({error:'The selected model is not available.'},503);
      const occupied = await orgops.humanRequest(
        `/api/agents/${encodeURIComponent(input.data.name)}`,
        headers,
      );
      if (occupied.ok)
        return c.json(
          { error: "That agent name is already in use. Choose another name." },
          409,
        );
      if (occupied.status !== 404) throw Error("Engine unavailable");
      const id = randomUUID();
      try {
        db.prepare(
          "INSERT INTO product_personal_agents(owner_id,id,name,character,color,brief,model_id,runner_id,workspace_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        ).run(
          human.id,
          id,
          input.data.name,
          input.data.character,
          sentColor ?? null,
          input.data.brief,
          modelReference,
          settings.runnerId,
          resolve(settings.workspaceRoot, id),
          Date.now(),
        );
      } catch (e) {
        if (!row(human.id))
          return c.json(
            { error: "That agent name is reserved. Choose another name." },
            409,
          );
      }
      r = row(human.id)!;
      if (
        r.name !== input.data.name ||
        r.character !== input.data.character ||
        r.color !== (sentColor ?? null) ||
        r.brief !== input.data.brief
      )
        return c.json(
          {
            error:
              "Another setup request has already started. Refresh to continue.",
          },
          409,
        );
    }
    let a = await agent(r, headers);
    // An engine agent created before a lost response still carries the old look.
    if (a && restyled) {
      const updated = await orgops.humanRequest(
        `/api/agents/${encodeURIComponent(r.name)}`,
        headers,
        "PATCH",
        { icon: agentIcon(r.character, r.color) },
      );
      if (!updated.ok) throw Error("Appearance update failed");
    }
    if (!a) {
      if (r.agent_id)
        return c.json(
          {
            error:
              "Your agent was removed. Contact your administrator before recreating it.",
          },
          409,
        );
      // Stable unique name + reservation marker reconcile lost responses; competing
      // creates cannot produce two engine agents with this name.
      const created = await orgops.humanRequest(
        "/api/agents",
        headers,
        "POST",
        {
          name: r.name,
          icon: agentIcon(r.character, r.color),
          modelId: r.model_id,
          assignedRunnerId: r.runner_id,
          workspacePath: r.workspace_path,
          visibility: "PRIVATE",
          mode: "CLASSIC",
          desiredState: "RUNNING",
          allowOutsideWorkspace: false,
          allowOwnerHumanSecrets: false,
          enabledSkills: [],
          // Room to recover from a failed tool call (for example a rejected post) in the same turn.
          classicMaxModelSteps: 25,
          // A personal assistant answers follow-ups from the chat itself; summarized
          // memory hides its own recent replies and adds model calls after every turn.
          memoryContextMode: "FULL_CHANNEL_EVENTS",
          description: `Personal assistant for ${human.username}`,
          systemInstructions: `You are ${r.name}, the personal assistant of ${human.username}. Help with planning, research and follow-through. ${r.brief}\nUse only explicitly granted connections. Never claim an integration or action succeeded without a tool result. Teammates may talk to you, but this does not grant access to your owner's accounts. Ask for clarification before destructive or externally visible actions.\n${reservationMarker(r)}`,
        },
      );
      a = await agent(r, headers);
      if (!a || (!created.ok && created.status < 500))
        throw Error("Agent create failed");
    }
    db.prepare(
      "UPDATE product_personal_agents SET agent_id=? WHERE owner_id=?",
    ).run(a.id, human.id);
    let ch = await channel(r, headers);
    if (!ch) {
      if (r.channel_id)
        return c.json(
          {
            error:
              "Your personal conversation was removed. Contact your administrator.",
          },
          409,
        );
      await orgops.humanRequest("/api/channels", headers, "POST", {
        name: `nest-personal-${r.id}`,
        description: `Your private workspace with ${r.name}`,
        visibility: "PRIVATE",
        metadata: { nestPersonalAgent: r.id },
      });
      ch = await channel(r, headers);
      if (!ch) throw Error("Conversation create failed");
    }
    await orgops.humanJson(`/api/channels/${ch.id}/subscribe`, headers, {
      subscriberType: "AGENT",
      subscriberId: r.name,
    });
    db.prepare(
      "UPDATE product_personal_agents SET channel_id=? WHERE owner_id=?",
    ).run(ch.id, human.id);
    return c.json(publicSetup(row(human.id)!));
  });
  routes.post("/complete", async (c) => {
    const r = row(c.get("human").id);
    if (!r?.agent_id || !r.channel_id)
      return c.json({ error: "Create your agent first" }, 409);
    const a = await agent(r, c.req.raw.headers),
      ch = await channel(r, c.req.raw.headers);
    if (!a || !ch)
      return c.json(
        { error: "Your agent or conversation is unavailable" },
        409,
      );
    db.prepare(
      "UPDATE product_personal_agents SET completed_at=COALESCE(completed_at,?) WHERE owner_id=?",
    ).run(Date.now(), r.owner_id);
    return c.json(publicSetup(row(r.owner_id)!));
  });
  // Ask the member's agent for a first look at one connected app, once per app, during onboarding only.
  routes.post("/looks", async (c) => {
    const human = c.get("human"),
      headers = c.req.raw.headers;
    const body = z
      .object({ app: z.string().min(1).max(100) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Name an app" }, 400);
    const r = row(human.id);
    if (!r?.agent_id || !r.channel_id || !looks)
      return c.json({ error: "Create your agent first" }, 409);
    // Looks belong to onboarding: once it has finished, a connected app gets no look (the user UI asks for none either).
    const finished = db
      .prepare("SELECT finished_at FROM product_onboarding WHERE owner_id=?")
      .get(human.id) as { finished_at: number | null } | undefined;
    if (finished?.finished_at) return c.json({ error: "Onboarding has finished" }, 409);
    const offered = ((await catalogue?.list()) ?? []).find((a) => a.id === body.data.app);
    if (!offered) return c.json({ error: "Unknown app" }, 404);
    return c.json<LookRequestResponse>(await looks.request(human, r, offered, headers));
  });
  // Finishing onboarding: finding chats from the first looks, and the member's private starter canvas.
  routes.post("/canvas", async (c) => {
    const human = c.get("human");
    const r = row(human.id);
    if (!r?.agent_id || !r.channel_id || !looks)
      return c.json({ error: "Create your agent first" }, 409);
    return c.json<StarterCanvas>(await looks.buildCanvas(human, { ...r, channel_id: r.channel_id }, c.req.raw.headers));
  });
  app.route("/api/onboarding", routes);
  app.all("/api/onboarding/*", (c) => c.json({ error: "Not found" }, 404));
}
