import { randomUUID } from "node:crypto";
import type { ProductDb, CanvasContextStore, CanvasStore } from "@nest/db";
import type { EngineEvent, Human, OrgOpsClient, ServiceClient } from "@nest/orgops-client";
import type { ContextAgents } from "./canvas-context";
import {
  areaFor,
  cardCentre,
  DEFAULT_CARD_WIDTH,
  homeAfterMove,
  firstLookRequest,
  memberFirstName,
  lookTurnEnded,
  parseLookFindings,
  starterCanvasName,
  type LookAccess,
  type LookFinding,
  type OnboardingApp,
  type StarterCanvas,
} from "@nest/schemas";

/** The part of a personal agent row the looks need: the engine agent id finds the grants that name the way in. */
export type LookSetup = { id: string; name: string; owner_id: string; agent_id: string | null };
/** The starter canvas also needs the agent's main chat. */
export type CanvasSetup = LookSetup & { channel_id: string };
type EngineChannel = {
  id: string;
  ownerHumanId: string;
  visibility: string;
  archivedAt?: number;
  metadata?: { nestFirstLook?: string; app?: string; nestFirstLookFinding?: string };
};
type EngineMessage = { id: string };
type LookRow = {
  app: string;
  /** '' until the request is posted into the app's working chat. */
  request_id: string;
  /** The app's own hidden working chat; null once the look is done and the chat deleted. */
  channel_id: string | null;
  chat_channel_id: string | null;
  opener_posted_at: number | null;
  created_at: number;
};
type Progress = { finished_at: number | null; canvas_id: string | null };

/** A look that has not answered or ended 10 minutes after its own request has given up. */
export const LOOK_GIVE_UP_MS = 10 * 60_000;
/** A finding that could not be read is only dropped with its working chat this long after its request. */
const UNREAD_GIVE_UP_MS = 2 * LOOK_GIVE_UP_MS;
// The canvas grid: 3 columns of cards 300 apart, under the area's title bar (the user UI's slotInArea).
const GRID = { columns: 3, step: 300, side: 32, top: 72, cardHeight: 260 };
const EVENT_LIMIT = 500;
/** Engine chat names are unique across the instance, archived chats included; a suffixed name stays within this cap. */
const NAME_CAP = 60;
/** After the plain name and `<name> (<first name>)`, a taken name is retried this many times with a random suffix. */
const RANDOM_NAME_ATTEMPTS = 3;
/** How long a look request waits for the toolkit's read-only tools before going out with every granted tool. */
const READ_TOOLS_WAIT_MS = 1000;

/** `<name> (<suffix>)`, cutting the name part (never inside a surrogate pair) so the whole fits NAME_CAP. */
function suffixed(name: string, suffix: string): string {
  const tail = ` (${suffix})`;
  let end = Math.max(0, NAME_CAP - tail.length);
  if (end < name.length) {
    const code = name.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end--;
  }
  return `${name.slice(0, end).trimEnd()}${tail}`;
}
/** A short random suffix: four lowercase letters or digits. */
const randomSuffix = () => randomUUID().replace(/-/g, "").slice(0, 4);

/** A chat create the engine refused under every name tried; `status` is the last answer's HTTP status. */
class ChatCreateError extends Error {
  constructor(readonly status: number | null) {
    super(`Chat create failed (${status ?? "no response"})`);
    this.name = "ChatCreateError";
  }
}

/**
 * One hidden private "First look at <app> with <agent>" chat per member and app, in which that app is asked for once.
 * The engine runs one agent turn per chat at a time, so separate chats let the looks run in parallel. The request is
 * posted as the member, so the agent answers exactly as it would to a typed message.
 */
export function createOnboardingLooks({
  db,
  orgops,
  service,
  canvases,
  homes,
  agents,
  readOnlyTools,
  readToolsWaitMs = READ_TOOLS_WAIT_MS,
  canvasEnabled,
  now = Date.now,
}: {
  db: ProductDb["db"];
  orgops: OrgOpsClient;
  service?: ServiceClient;
  canvases?: CanvasStore;
  /** Chat homes: a starter card's first placement homes its chat in the area, as the canvas cards route does. */
  homes?: Pick<CanvasContextStore, "home" | "setHome">;
  /** Sets up the agents of chats whose home changed, as the canvas cards route does. */
  agents?: Pick<ContextAgents, "settle">;
  /** A toolkit's provider-tagged read-only tools (the onboarding catalogue's cached lookup), to list only granted read tools. */
  readOnlyTools?: (toolkit: string) => Promise<string[]>;
  /** How long a request waits for `readOnlyTools` before listing every granted tool instead. */
  readToolsWaitMs?: number;
  canvasEnabled: boolean;
  now?: () => number;
}) {
  const stored = (owner: string, app: string) =>
    db
      .prepare("SELECT request_id,channel_id FROM product_onboarding_looks WHERE owner_id=? AND app=?")
      .get(owner, app) as { request_id: string; channel_id: string | null } | undefined;
  const lookKey = (owner: string, app: string) => `${owner}\n${app}`;

  // Calls for the same app can arrive together; one in-flight lookup per member and app keeps one chat per app.
  const creating = new Map<string, Promise<string>>();
  function appChat(human: Human, setup: LookSetup, app: OnboardingApp, headers: Headers): Promise<string> {
    const key = lookKey(human.id, app.id);
    const running = creating.get(key);
    if (running) return running;
    const started = ensureAppChat(human, setup, app, headers).finally(() => creating.delete(key));
    creating.set(key, started);
    return started;
  }
  /**
   * The member's private chat carrying `marker`, created when missing. Names tried, in order: `name`, then
   * `<name> (<first name>)`, then `<name> (<4 random characters>)` up to RANDOM_NAME_ATTEMPTS times, so a common title
   * never reveals how many others have it. The marker is looked up once before and once after the creates, and between
   * tries only when a create's answer was lost or unclear (it may have committed); a taken name (409) just moves on.
   */
  async function markedChat(
    human: Human,
    headers: Headers,
    name: string,
    body: { description: string; metadata: Record<string, string> },
    marks: (ch: EngineChannel) => boolean,
  ): Promise<EngineChannel> {
    const find = async () =>
      (await orgops.humanJson<EngineChannel[]>("/api/channels?includeArchived=1", headers)).find(
        (ch) => marks(ch) && ch.ownerHumanId === human.id && ch.visibility === "PRIVATE" && !ch.archivedAt,
      );
    const existing = await find();
    if (existing) return existing;
    const first = memberFirstName(human.username);
    const names = [
      () => name,
      ...(first ? [() => suffixed(name, first)] : []),
      ...Array.from({ length: RANDOM_NAME_ATTEMPTS }, () => () => suffixed(name, randomSuffix())),
    ];
    let status: number | null = null;
    for (const [index, next] of names.entries()) {
      const response = await orgops
        .humanRequest("/api/channels", headers, "POST", { ...body, name: next(), visibility: "PRIVATE" })
        .catch(() => null);
      await response?.body?.cancel().catch(() => undefined);
      status = response?.status ?? null;
      if (response?.ok) break;
      if (status === 409 || index === names.length - 1) continue;
      const recovered = await find();
      if (recovered) return recovered;
    }
    const found = await find();
    if (found) return found;
    throw new ChatCreateError(status);
  }

  async function ensureAppChat(human: Human, setup: LookSetup, app: OnboardingApp, headers: Headers): Promise<string> {
    // Agent names are unique, so the working chat's name is too (unless the member already took it).
    const found = await markedChat(
      human,
      headers,
      `First look at ${app.name} with ${setup.name}`,
      {
        description: `A first look at ${app.name} with ${setup.name}`,
        metadata: { nestFirstLook: setup.id, app: app.id },
      },
      (ch) => ch.metadata?.nestFirstLook === setup.id && ch.metadata?.app === app.id,
    );
    await orgops.humanJson(`/api/channels/${found.id}/subscribe`, headers, {
      subscriberType: "AGENT",
      subscriberId: setup.name,
    });
    // A look means the member has reached the connect step, as before per-app chats.
    db.prepare(
      "INSERT INTO product_onboarding(owner_id,step,updated_at) VALUES(?,'connect',?) ON CONFLICT(owner_id) DO NOTHING",
    ).run(human.id, now());
    // The look's row exists from here, before its request, so a build can find (and in time clean up) the chat. Until
    // the request is posted, its clock runs from the latest attempt, so a retry's new chat is not taken at once.
    db.prepare(
      "INSERT INTO product_onboarding_looks(owner_id,app,request_id,channel_id,created_at) VALUES(?,?,'',?,?) ON CONFLICT(owner_id,app) DO UPDATE SET channel_id=excluded.channel_id,created_at=excluded.created_at WHERE product_onboarding_looks.request_id=''",
    ).run(human.id, app.id, found.id, now());
    return found.id;
  }

  /**
   * The way in for a look: the granted access, narrowed to the granted tools the provider tags read-only when that is
   * known within `readToolsWaitMs`. A slow or failed lookup, or no known read tool among the grants, lists every granted
   * tool (the request then tells the agent to pick read actions); the lookup goes on and fills the cache for later.
   */
  async function lookAccess(owner: string, setup: LookSetup, toolkit: string): Promise<LookAccess | null> {
    const access = grantedAccess(owner, setup, toolkit);
    if (!access || !readOnlyTools) return access;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const known = await Promise.race([
      readOnlyTools(toolkit).catch(() => null),
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), readToolsWaitMs))),
    ]).finally(() => clearTimeout(timer));
    const read = known ? access.tools.filter((tool) => known.includes(tool)) : [];
    return read.length ? { ...access, tools: read, readOnly: true } : access;
  }

  /**
   * The member's live connection for the app's toolkit that grants the agent tools, newest first; null when there is
   * none (or the grants can't be read), so the request goes out without a way in rather than failing.
   */
  function grantedAccess(owner: string, setup: LookSetup, toolkit: string): LookAccess | null {
    if (!setup.agent_id) return null;
    try {
      const rows = db
        .prepare(
          "SELECT g.connection_id,g.tools_json FROM product_connection_grants g JOIN product_connections c ON c.id=g.connection_id WHERE g.agent_id=? AND g.owner_id=? AND c.owner_id=? AND c.toolkit=? AND c.revoked_at IS NULL ORDER BY c.created_at DESC",
        )
        .all(setup.agent_id, owner, owner, toolkit) as { connection_id: string; tools_json: string }[];
      for (const row of rows) {
        const tools = JSON.parse(row.tools_json) as unknown;
        const granted = Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : [];
        if (granted.length) return { connectionId: row.connection_id, tools: granted };
      }
    } catch {
      // A grant that can't be read only loses the hint.
    }
    return null;
  }

  // Requests still on their way, per member and app: the app's working chat exists (and is stored) before its request
  // does, so a build never deletes the chat while the request is in flight.
  const inFlight = new Map<string, number>();
  const posting = (owner: string, app: string) => Boolean(inFlight.get(lookKey(owner, app)));
  async function request(
    human: Human,
    setup: LookSetup,
    app: OnboardingApp,
    headers: Headers,
  ): Promise<{ channelId: string | null; requestId: string }> {
    const key = lookKey(human.id, app.id);
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    try {
      return await post(human, setup, app, headers);
    } finally {
      const left = (inFlight.get(key) ?? 1) - 1;
      if (left > 0) inFlight.set(key, left);
      else inFlight.delete(key);
    }
  }
  async function post(
    human: Human,
    setup: LookSetup,
    app: OnboardingApp,
    headers: Headers,
  ): Promise<{ channelId: string | null; requestId: string }> {
    const existing = stored(human.id, app.id);
    if (existing?.request_id) return { channelId: existing.channel_id, requestId: existing.request_id };
    const channelId = await appChat(human, setup, app, headers);
    // Another call for this app may have posted while this one waited for the chat.
    const posted = stored(human.id, app.id);
    if (posted?.request_id) return { channelId: posted.channel_id, requestId: posted.request_id };
    // The key makes a retry after a lost response return the same event instead of asking twice.
    const event = await orgops.humanJson<EngineMessage>("/api/events", headers, {
      type: "message.created",
      source: `human:${human.username}`,
      channelId,
      idempotencyKey: `nest:first-look:${setup.id}:${app.id}:${channelId}`,
      payload: { targetAgentName: setup.name, text: firstLookRequest(app, await lookAccess(human.id, setup, app.id)) },
    });
    if (!event?.id) throw Error("First look request was not accepted");
    db.prepare(
      "UPDATE product_onboarding_looks SET request_id=?,created_at=? WHERE owner_id=? AND app=? AND request_id=''",
    ).run(event.id, now(), human.id, app.id);
    const row = stored(human.id, app.id)!;
    return { channelId: row.channel_id, requestId: row.request_id };
  }

  const looksOf = (owner: string) =>
    db
      .prepare(
        "SELECT app,request_id,channel_id,chat_channel_id,opener_posted_at,created_at FROM product_onboarding_looks WHERE owner_id=? ORDER BY created_at,app",
      )
      .all(owner) as LookRow[];
  const progressOf = (owner: string) =>
    db.prepare("SELECT finished_at,canvas_id FROM product_onboarding WHERE owner_id=?").get(owner) as
      | Progress
      | undefined;
  // Each step stands alone: a failure is logged by name only (never headers or tokens) and the build goes on.
  const attempt = async <T>(step: string, run: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false }> => {
    try {
      return { ok: true, value: await run() };
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      console.warn(`Starter canvas step failed (${step}):`, (error as Error).name, typeof status === "number" ? status : "");
      return { ok: false };
    }
  };

  // A double click or a visit during "Start chatting" joins the build already running for this member.
  const building = new Map<string, Promise<StarterCanvas>>();
  function buildCanvas(human: Human, setup: CanvasSetup, headers: Headers): Promise<StarterCanvas> {
    const running = building.get(human.id);
    if (running) return running;
    const started = build(human, setup, headers).finally(() => building.delete(human.id));
    building.set(human.id, started);
    return started;
  }

  /**
   * One look's working chat: the agent's turn events, then its messages oldest first (a turn's messages are in before
   * its end, so a read that sees the end also sees the answer). Null for a look without a chat or a posted request.
   */
  async function readLook(look: LookRow, setup: CanvasSetup, headers: Headers) {
    const channelId = look.channel_id;
    if (!channelId || !look.request_id) return null;
    const channel = encodeURIComponent(channelId);
    const turns = await attempt("turns", () =>
      orgops.humanJson<EngineEvent[]>(
        `/api/events?channelId=${channel}&source=${encodeURIComponent(`agent:${setup.name}`)}&typePrefix=agent.turn.&excludeTypePrefix=agent.turn.phase&order=desc&limit=${EVENT_LIMIT}`,
        headers,
      ),
    );
    const messages = await attempt("read", async () =>
      (
        await orgops.humanJson<EngineEvent[]>(
          `/api/events?channelId=${channel}&type=message.created&order=desc&limit=${EVENT_LIMIT}`,
          headers,
        )
      ).reverse(),
    );
    return { turns: turns.ok ? turns.value : null, events: messages.ok ? messages.value : null };
  }

  /**
   * Reads the agent's JSON answer from each app's own working chat, opens one chat per finding with the agent's
   * opener, lays out the starter canvas, and deletes each app's working chat once that app is done. Idempotent;
   * answers what exists.
   */
  async function build(human: Human, setup: CanvasSetup, headers: Headers): Promise<StarterCanvas> {
    const looks = looksOf(human.id);
    // Apps whose finding chat or opener failed in this build: their working chat waits for a retry.
    const failed = new Set<string>();

    // 1. Each app's own working chat. Only the agent's own messages count, and only its own app's object.
    const reads = new Map(await Promise.all(looks.map(async (look) => [look.app, await readLook(look, setup, headers)] as const)));
    const findings: Record<string, LookFinding> = {};
    for (const look of looks) {
      const events = reads.get(look.app)?.events;
      const found = events
        ? parseLookFindings(
            events
              .filter((e) => e.source === `agent:${setup.name}` && typeof e.payload?.text === "string")
              .map((e) => e.payload.text as string),
            [look.app],
          )[look.app]
        : undefined;
      if (found) findings[look.app] = found;
    }

    // 2. One private chat per finding, as the member, with the agent in it. Needs the service to post the opener.
    if (service) {
      for (const look of looks) {
        const chat = findings[look.app]?.chat;
        if (look.chat_channel_id || !chat) continue;
        const made = await attempt("chat", async () => {
          const marker = `${setup.id}:${look.app}`;
          const found = await markedChat(
            human,
            headers,
            chat.title,
            { description: findings[look.app]!.headline, metadata: { nestFirstLookFinding: marker } },
            (ch) => ch.metadata?.nestFirstLookFinding === marker,
          );
          await orgops.humanJson(`/api/channels/${found.id}/subscribe`, headers, {
            subscriberType: "AGENT",
            subscriberId: setup.name,
          });
          db.prepare("UPDATE product_onboarding_looks SET chat_channel_id=? WHERE owner_id=? AND app=?").run(
            found.id,
            human.id,
            look.app,
          );
          look.chat_channel_id = found.id;
        });
        if (!made.ok) failed.add(look.app);
      }
      // 3. The agent's own opener, posted once as the agent through Nest's service identity.
      for (const look of looks) {
        const opener = findings[look.app]?.chat?.opener;
        const chatId = look.chat_channel_id;
        if (!chatId || look.opener_posted_at || !opener) continue;
        const posted = await attempt("opener", async () => {
          await service.post({
            type: "message.created",
            source: `agent:${setup.name}`,
            channelId: chatId,
            payload: { text: opener },
            idempotencyKey: `first-look-opener:${chatId}`,
          });
          db.prepare("UPDATE product_onboarding_looks SET opener_posted_at=? WHERE owner_id=? AND app=?").run(
            now(),
            human.id,
            look.app,
          );
        });
        if (!posted.ok) failed.add(look.app);
      }
    }
    const chatIds = looks.flatMap((l) => (l.chat_channel_id ? [l.chat_channel_id] : []));

    // 4. The starter canvas: the main chat first, then the finding chats in request order.
    let canvasId: string | null = null;
    if (canvasEnabled && canvases) {
      const laidOut = await attempt("canvas", () => layOut(human, setup, [setup.channel_id, ...chatIds], looks.length));
      canvasId = laidOut.ok ? laidOut.value.canvasId : (progressOf(human.id)?.canvas_id ?? null);
      const homed = laidOut.ok ? laidOut.value.homed : [];
      // A new home may bring context with it, so the chats' agents are set up, as the canvas cards route does.
      if (agents && homed.length) await attempt("homes", () => agents.settle(homed));
    }

    // 5. Each app's working chat goes once that app is done (see lookDone). Never while its request is on its way.
    for (const look of looks) {
      const channelId = look.channel_id;
      if (!channelId || posting(human.id, look.app)) continue;
      if (!lookDone(look, reads.get(look.app) ?? null, findings[look.app], failed.has(look.app), setup.name)) continue;
      // A request that started or landed since the looks were read has not been judged yet: it keeps the chat.
      const current = stored(human.id, look.app);
      if (posting(human.id, look.app) || current?.request_id !== look.request_id || current?.channel_id !== channelId) continue;
      await attempt("cleanup", async () => {
        const response = await orgops.humanRequest(`/api/channels/${encodeURIComponent(channelId)}`, headers, "DELETE");
        await response.body?.cancel().catch(() => undefined);
        if (!response.ok && response.status !== 404) throw Error(`Working chat delete failed (${response.status})`);
        // Only the look this build judged: a request that went out into the chat while the delete ran keeps its row.
        db.prepare(
          "UPDATE product_onboarding_looks SET channel_id=NULL WHERE owner_id=? AND app=? AND channel_id=? AND request_id=?",
        ).run(human.id, look.app, channelId, look.request_id);
      });
    }
    return { canvasId, mainChannelId: setup.channel_id, chatIds };
  }

  /**
   * Whether a look is done with its working chat, on its own clock (its request's time):
   * - a request that never went out: 10 minutes after its chat was set up;
   * - a chat that could not be read: 20 minutes after the request;
   * - otherwise 10 minutes after the request regardless, or sooner once its finding has its chat and opener (or needs
   *   none), or once the agent's turn for the request ended without one.
   */
  function lookDone(
    look: LookRow,
    read: Awaited<ReturnType<typeof readLook>>,
    finding: LookFinding | undefined,
    chatFailed: boolean,
    agentName: string,
  ): boolean {
    const age = now() - look.created_at;
    if (!look.request_id) return age >= LOOK_GIVE_UP_MS;
    if (!read?.events) return age >= UNREAD_GIVE_UP_MS;
    if (age >= LOOK_GIVE_UP_MS) return true;
    if (finding) return !chatFailed;
    if (!read.turns) return false;
    // The request's engine time, so its turn is judged on the engine's clock.
    const requestedAt = read.events.find((e) => e.id === look.request_id)?.createdAt ?? look.created_at;
    return lookTurnEnded(read.turns, agentName, look.request_id, requestedAt);
  }

  /** Creates the member's private canvas once, then places the chats not on it yet in the area's next free slots. */
  function layOut(
    human: Human,
    setup: CanvasSetup,
    channelIds: string[],
    requested: number,
  ): { canvasId: string | null; homed: string[] } {
    const store = canvases!;
    const area = `Me & ${setup.name}`;
    let canvasId = progressOf(human.id)?.canvas_id ?? null;
    if (!canvasId) {
      const rows = Math.ceil((1 + requested) / GRID.columns);
      canvasId = db.transaction(() => {
        const canvas = store.create({ id: randomUUID(), name: starterCanvasName(human.username) }, human.id);
        store.createArea(
          canvas.id,
          {
            id: randomUUID(),
            title: area,
            x: 0,
            y: 0,
            w: 2 * GRID.side + (GRID.columns - 1) * GRID.step + DEFAULT_CARD_WIDTH,
            h: GRID.top + (rows - 1) * GRID.step + GRID.cardHeight + GRID.side,
          },
          human.id,
        );
        db.prepare(
          "INSERT INTO product_onboarding(owner_id,step,updated_at,canvas_id) VALUES(?,'first-look',?,?) ON CONFLICT(owner_id) DO UPDATE SET canvas_id=excluded.canvas_id",
        ).run(human.id, now(), canvas.id);
        return canvas.id;
      })();
    }
    // A canvas the member has since deleted is not made again.
    if (!store.get(canvasId, human.id)) return { canvasId: null, homed: [] };
    const placed = store.cards(canvasId);
    const fresh = channelIds.filter((id) => !placed.some((card) => card.channelId === id));
    if (!fresh.length) return { canvasId, homed: [] };
    const origin = store.areas(canvasId).find((a) => a.title === area) ?? { x: 0, y: 0 };
    const taken = placed.map((card) => ({ x: card.x, y: card.y, w: card.w, h: card.h ?? GRID.cardHeight }));
    const cards = fresh.map((channelId) => {
      const spot = freeSlot(origin, taken);
      taken.push({ ...spot, w: DEFAULT_CARD_WIDTH, h: GRID.cardHeight });
      return { channelId, projectId: null, ...spot, w: DEFAULT_CARD_WIDTH, ownerLabel: human.username };
    });
    const rows = store.placeCards(canvasId, cards, undefined, human.id);
    // A first placement homes the chat in the area it landed in (the member owns every starter chat).
    const areas = store.areas(canvasId);
    const homed: string[] = [];
    for (const row of rows) {
      if (!homes || !fresh.includes(row.channelId)) continue;
      const current = homes.home(row.channelId);
      const next = homeAfterMove(current, {
        canvasId,
        areaId: areaFor(cardCentre(row), areas)?.id ?? null,
        byMember: true,
        placement: true,
      });
      if (!next || (next.canvasId === current?.canvasId && next.areaId === current?.areaId)) continue;
      homes.setHome(row.channelId, next, human.id);
      homed.push(row.channelId);
    }
    return { canvasId, homed };
  }

  /** Only members who finished (or have a canvas) with some look's working chat still present cost engine calls on a visit. */
  async function catchUp(human: Human, setup: CanvasSetup, headers: Headers): Promise<void> {
    const progress = progressOf(human.id);
    if (!(progress?.finished_at || progress?.canvas_id)) return;
    if (!db.prepare("SELECT 1 FROM product_onboarding_looks WHERE owner_id=? AND channel_id IS NOT NULL").get(human.id)) return;
    await buildCanvas(human, setup, headers);
  }

  return { request, buildCanvas, catchUp };
}

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** The first grid spot in the area, row by row, that no card covers. */
function freeSlot(origin: { x: number; y: number }, taken: Rect[]): { x: number; y: number } {
  for (let i = 0; ; i++) {
    const spot = {
      x: origin.x + GRID.side + (i % GRID.columns) * GRID.step,
      y: origin.y + GRID.top + Math.floor(i / GRID.columns) * GRID.step,
    };
    if (!taken.some((rect) => overlaps(rect, { ...spot, w: DEFAULT_CARD_WIDTH, h: GRID.cardHeight }))) return spot;
  }
}
export type OnboardingLooks = ReturnType<typeof createOnboardingLooks>;
