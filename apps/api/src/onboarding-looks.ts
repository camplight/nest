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
  type LookFinding,
  type OnboardingApp,
  type StarterCanvas,
} from "@nest/schemas";

/** The part of a personal agent row the looks need. */
export type LookSetup = { id: string; name: string; owner_id: string };
/** The starter canvas also needs the agent's main chat. */
export type CanvasSetup = LookSetup & { channel_id: string };
type EngineChannel = {
  id: string;
  ownerHumanId: string;
  visibility: string;
  archivedAt?: number;
  /** The engine lists its row's snake_case creation time. */
  created_at?: number;
  metadata?: { nestFirstLook?: string; nestFirstLookFinding?: string };
};
type EngineMessage = { id: string };
type LookRow = {
  app: string;
  request_id: string;
  chat_channel_id: string | null;
  opener_posted_at: number | null;
  created_at: number;
};
type Progress = { finished_at: number | null; look_channel_id: string | null; canvas_id: string | null };

/** A look that has not answered or ended 10 minutes after the newest request has given up. */
export const LOOK_GIVE_UP_MS = 10 * 60_000;
/** Findings that could not be read are only dropped with the working chat this long after the newest request. */
const UNREAD_GIVE_UP_MS = 2 * LOOK_GIVE_UP_MS;
// The canvas grid: 3 columns of cards 300 apart, under the area's title bar (the user UI's slotInArea).
const GRID = { columns: 3, step: 300, side: 32, top: 72, cardHeight: 260 };
const EVENT_LIMIT = 500;
/** Engine chat names are unique across the instance, archived chats included; a suffixed name stays within this cap. */
const NAME_CAP = 60;
/** After the plain name and `<name> (<first name>)`, a taken name is retried this many times with a random suffix. */
const RANDOM_NAME_ATTEMPTS = 3;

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
 * One hidden private "First look with <agent>" chat per member, in which each connected app is asked for once.
 * The request is posted as the member, so the agent answers exactly as it would to a typed message.
 */
export function createOnboardingLooks({
  db,
  orgops,
  service,
  canvases,
  homes,
  agents,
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
  canvasEnabled: boolean;
  now?: () => number;
}) {
  const stored = (owner: string, app: string) =>
    db
      .prepare("SELECT request_id,created_at FROM product_onboarding_looks WHERE owner_id=? AND app=?")
      .get(owner, app) as { request_id: string; created_at: number } | undefined;

  // Looks for different apps can arrive together; one in-flight lookup per member keeps one chat.
  const pending = new Map<string, Promise<string>>();
  function workingChat(human: Human, setup: LookSetup, headers: Headers): Promise<string> {
    const running = pending.get(human.id);
    if (running) return running;
    const started = ensureWorkingChat(human, setup, headers).finally(() => pending.delete(human.id));
    pending.set(human.id, started);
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

  async function ensureWorkingChat(human: Human, setup: LookSetup, headers: Headers): Promise<string> {
    // Agent names are unique, so the working chat's name is too (unless the member already took it).
    const found = await markedChat(
      human,
      headers,
      `First look with ${setup.name}`,
      { description: `A first look at your apps with ${setup.name}`, metadata: { nestFirstLook: setup.id } },
      (ch) => ch.metadata?.nestFirstLook === setup.id,
    );
    await orgops.humanJson(`/api/channels/${found.id}/subscribe`, headers, {
      subscriberType: "AGENT",
      subscriberId: setup.name,
    });
    db.prepare(
      "INSERT INTO product_onboarding(owner_id,step,updated_at,look_channel_id) VALUES(?,'connect',?,?) ON CONFLICT(owner_id) DO UPDATE SET look_channel_id=excluded.look_channel_id",
    ).run(human.id, now(), found.id);
    return found.id;
  }

  // Requests still on their way, per member: the working chat exists (and is stored) before the request's row does,
  // so a build never deletes the chat while one is in flight.
  const inFlight = new Map<string, number>();
  async function request(
    human: Human,
    setup: LookSetup,
    app: OnboardingApp,
    headers: Headers,
  ): Promise<{ channelId: string; requestId: string }> {
    inFlight.set(human.id, (inFlight.get(human.id) ?? 0) + 1);
    try {
      return await post(human, setup, app, headers);
    } finally {
      const left = (inFlight.get(human.id) ?? 1) - 1;
      if (left > 0) inFlight.set(human.id, left);
      else inFlight.delete(human.id);
    }
  }
  async function post(
    human: Human,
    setup: LookSetup,
    app: OnboardingApp,
    headers: Headers,
  ): Promise<{ channelId: string; requestId: string }> {
    const channelId = await workingChat(human, setup, headers);
    const existing = stored(human.id, app.id);
    if (existing) return { channelId, requestId: existing.request_id };
    // The key makes a retry after a lost response return the same event instead of asking twice.
    const event = await orgops.humanJson<EngineMessage>("/api/events", headers, {
      type: "message.created",
      source: `human:${human.username}`,
      channelId,
      idempotencyKey: `nest:first-look:${setup.id}:${app.id}`,
      payload: { targetAgentName: setup.name, text: firstLookRequest(app) },
    });
    if (!event?.id) throw Error("First look request was not accepted");
    db.prepare(
      "INSERT OR IGNORE INTO product_onboarding_looks(owner_id,app,request_id,created_at) VALUES(?,?,?,?)",
    ).run(human.id, app.id, event.id, now());
    return { channelId, requestId: stored(human.id, app.id)!.request_id };
  }

  const looksOf = (owner: string) =>
    db
      .prepare(
        "SELECT app,request_id,chat_channel_id,opener_posted_at,created_at FROM product_onboarding_looks WHERE owner_id=? ORDER BY created_at,app",
      )
      .all(owner) as LookRow[];
  const progressOf = (owner: string) =>
    db.prepare("SELECT finished_at,look_channel_id,canvas_id FROM product_onboarding WHERE owner_id=?").get(owner) as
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
   * Reads the agent's JSON answers from the working chat, opens one chat per finding with the agent's opener, lays out
   * the starter canvas, and deletes the working chat once every look is done. Idempotent; answers what exists.
   */
  async function build(human: Human, setup: CanvasSetup, headers: Headers): Promise<StarterCanvas> {
    const looks = looksOf(human.id);
    const working = progressOf(human.id)?.look_channel_id ?? null;
    let chatsFailed = false;

    // 1. The working chat, oldest first. Only the agent's own messages count as findings.
    const read = working
      ? await attempt("read", async () =>
          (
            await orgops.humanJson<EngineEvent[]>(
              `/api/events?channelId=${encodeURIComponent(working)}&type=message.created&order=desc&limit=${EVENT_LIMIT}`,
              headers,
            )
          ).reverse(),
        )
      : null;
    const events = read?.ok ? read.value : null;
    const findings: Record<string, LookFinding> = events
      ? parseLookFindings(
          events
            .filter((e) => e.source === `agent:${setup.name}` && typeof e.payload?.text === "string")
            .map((e) => e.payload.text as string),
          looks.map((l) => l.app),
        )
      : {};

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
        if (!made.ok) chatsFailed = true;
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
        if (!posted.ok) chatsFailed = true;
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

    // 5. The working chat goes once every look is done and every finding has its chat and opener, or regardless
    // 10 minutes after the newest request (twice that when its findings could not be read). Without any request yet,
    // the clock runs from the chat's own creation. Never while a request is on its way.
    if (working && !inFlight.get(human.id)) {
      const since = looks.length ? Math.max(...looks.map((l) => l.created_at)) : await chatCreatedAt(working, headers);
      const age = since === null ? 0 : now() - since;
      const givenUp = age >= LOOK_GIVE_UP_MS;
      if (events ? givenUp || !chatsFailed : age >= UNREAD_GIVE_UP_MS) {
        const pending = givenUp ? [] : looks.filter((l) => !findings[l.app]);
        let done = givenUp || (looks.length > 0 && pending.length === 0);
        if (!done && pending.length && events) {
          const turns = await attempt("turns", () =>
            orgops.humanJson<EngineEvent[]>(
              `/api/events?channelId=${encodeURIComponent(working)}&source=${encodeURIComponent(`agent:${setup.name}`)}&typePrefix=agent.turn.&excludeTypePrefix=agent.turn.phase&order=desc&limit=${EVENT_LIMIT}`,
              headers,
            ),
          );
          // The request's engine time, so its turn is judged on the engine's clock.
          const requestedAt = (l: LookRow) => events.find((e) => e.id === l.request_id)?.createdAt ?? l.created_at;
          done = turns.ok && pending.every((l) => lookTurnEnded(turns.value, setup.name, l.request_id, requestedAt(l)));
        }
        // A request that started or landed during this build has not been read yet: it keeps the chat.
        const landed = () => looksOf(human.id).some((l) => !looks.some((seen) => seen.app === l.app));
        if (done && !inFlight.get(human.id) && !landed())
          await attempt("cleanup", async () => {
            const response = await orgops.humanRequest(`/api/channels/${encodeURIComponent(working)}`, headers, "DELETE");
            await response.body?.cancel().catch(() => undefined);
            if (!response.ok && response.status !== 404) throw Error(`Working chat delete failed (${response.status})`);
            db.prepare("UPDATE product_onboarding SET look_channel_id=NULL WHERE owner_id=? AND look_channel_id=?").run(
              human.id,
              working,
            );
          });
      }
    }
    return { canvasId, mainChannelId: setup.channel_id, chatIds };
  }

  /**
   * The working chat's engine creation time; null when the list can't be read (the chat then counts as new), and 0 when
   * the chat is gone (long given up, so its stored id is cleared).
   */
  async function chatCreatedAt(channelId: string, headers: Headers): Promise<number | null> {
    const listed = await attempt("chat age", () =>
      orgops.humanJson<EngineChannel[]>("/api/channels?includeArchived=1", headers),
    );
    if (!listed.ok) return null;
    const chat = listed.value.find((ch) => ch.id === channelId);
    if (!chat) return 0;
    return typeof chat.created_at === "number" ? chat.created_at : null;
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

  /** Only members who finished (or have a canvas) with a working chat still present cost engine calls on a visit. */
  async function catchUp(human: Human, setup: CanvasSetup, headers: Headers): Promise<void> {
    const progress = progressOf(human.id);
    if (!progress?.look_channel_id || !(progress.finished_at || progress.canvas_id)) return;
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
