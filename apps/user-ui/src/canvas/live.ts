// Live card state for the canvas: seeds engine events over HTTP, takes realtime events from App's
// WebSocket fan-out, and publishes one CardPulse per covered chat (board cards now, loose chats later).
import {createServerClock, type ServerClock} from '../server-clock';
import type {MentionNotification, SendMessage} from '@nest/schemas';
import type {Agent,EventRow} from '../types';
import {agentLifecycleStart,fetchAgentStarts,mergeAgentStarts,type AgentStarts} from '../chat/lifecycles';
import {foldInspected,inspectToolEvent,type AppCall,type Inspected} from '../app-activity';
import {cardPulse,type CardPulse,type PulseCard} from './pulse';
import {jobMessage} from './invite';

export type CanvasLive = {
  subscribe(listener: () => void): () => void;
  snapshot(): Map<string, CardPulse>;
  /** The chats to keep pulses for. Any list of channels with their agents: board cards, loose chats. */
  setCards(cards: PulseCard[]): void;
  ingest(event: EventRow): void;
  refresh(): Promise<void>;
  /**
   * Whether App's WebSocket is up. While it is, realtime events carry the cards: no 30 s reseed, only a 5 min safety
   * one. A change to up after a drop (a reconnect) reseeds once for the events missed meanwhile.
   */
  setConnected(connected: boolean): void;
  /** Refresh now, then on a timer (30 s with the socket down, 5 min with it up) while the page is visible, until stop(). */
  start(): void;
  stop(): void;
};
type FetchJson = <T>(url: string) => Promise<T>;
export type CanvasLiveOptions = {
  fetchJson: FetchJson;
  now(): number;
  /** The shared server clock; a private one on `now` when omitted (tests). */
  clock?: ServerClock;
  /** Schedules one coalesced recompute; requestAnimationFrame by default. */
  frame?(callback: () => void): void;
  /** The reseed interval while the WebSocket is down. */
  intervalMs?: number;
  /** The safety reseed interval while the WebSocket is up. */
  connectedIntervalMs?: number;
  doc?: Document;
  win?: Window;
};

const REFRESH_MS = 30_000;
/** With the WebSocket up, a safety reseed bounds what realtime events cannot carry (an agent stopped elsewhere). */
const CONNECTED_REFRESH_MS = 5 * 60_000;
/**
 * A focus or visibility change refreshes only when the last refresh started this long ago: 15 s with the WebSocket
 * down, 5 min with it up (realtime events cover the rest).
 */
const FOCUS_REFRESH_GAP_MS = 15_000;
const CONNECTED_FOCUS_GAP_MS = 5 * 60_000;
const MENTIONS_DELAY_MS = 1500;
// Enough history per chat to find the open turn, the latest ending and the newest artifacts.
// Over the cap a channel is trimmed back to TRIM_TO, progress phases first, so a start is not evicted.
const MAX_EVENTS_PER_CHANNEL = 400;
const TRIM_TO = 300;
// Classified app calls kept per channel (a few words each), newest first when trimmed.
const MAX_APP_EVENTS = 300;
/** The event kinds kept in full, per channel (wrapped agents report their turns as wrapper.turn.*, which activeTurns reads too). */
const KINDS = ['agent.turn.', 'wrapper.turn.', 'message.created'];
/**
 * The seeds: one exact type each, because the engine reads an exact type by index, while a type prefix scans every event
 * (seconds on a large database). Each seed's page also sets how far back a refresh can vouch for its type.
 */
const seed = (type: string, limit: number) => ({type, limit, url: `/api/events?type=${type}&order=desc&limit=${limit}`});
// Each start page holds no more rows than any of its endings pages, so it reaches less far back than they do (turns
// start and end at about the same rate): the ending of every seeded start is seeded too, even when the
// engine hides rows of chats the viewer cannot see and a full page comes back short.
const SEEDS = [
  seed('agent.turn.started', 400), seed('agent.turn.completed', 500), seed('agent.turn.failed', 400),
  seed('agent.turn.phase', 200), seed('agent.turn.cancel_requested', 50),
  seed('wrapper.turn.started', 150), seed('wrapper.turn.completed', 200), seed('wrapper.turn.failed', 150),
  seed('message.created', 500),
];
/**
 * A native turn's mid-turn signals are its tool events. Only their timestamps matter, so each is kept
 * stripped (toSignal) and only the latest per channel and agent.
 */
const TOOL_SEEDS = [seed('tool.started', 200), seed('tool.executed', 200), seed('tool.failed', 50)];
const at = (event: EventRow) => event.createdAt ?? 0;
const kindOf = (type: string) => KINDS.findIndex(prefix => type.startsWith(prefix));

/** What a signal keeps of an agent event: no payload, so tool arguments and output never sit in memory. */
export function toSignal({id, type, source, channelId, createdAt}: EventRow): EventRow {
  return {id, type, source, channelId, createdAt};
}

const NUDGE_TEXT = 'are you still on this? Please post a short status update.';
/** A Nudge: a message targeted at the agent with a leading mention of it, through the normal send path. */
export function nudgeMessage(channelId: string, name: string, id: string = crypto.randomUUID()): SendMessage {
  return jobMessage(channelId, name, NUDGE_TEXT, id);
}

const samePulse = (a: CardPulse | undefined, b: CardPulse) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);
const sameNames = (a: string[] | undefined, b: string[]) => a !== undefined && a.length === b.length && a.every((name, i) => name === b[i]);

export function createCanvasLive({fetchJson, now, clock = createServerClock(now), frame, intervalMs = REFRESH_MS, connectedIntervalMs = CONNECTED_REFRESH_MS, doc = globalThis.document, win = globalThis.window}: CanvasLiveOptions): CanvasLive {
  const schedule = frame ?? ((callback: () => void) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(callback); else setTimeout(callback, 16);
  });
  const listeners = new Set<() => void>();
  const events = new Map<string, Map<string, EventRow>>();
  /** channel → agent → that agent's latest stripped signal there. */
  const signals = new Map<string, Map<string, EventRow>>();
  /** channel → event id → the classified app call. Never the tool's command or output. */
  const appEvents = new Map<string, Map<string, Inspected>>();
  const serverNow = () => clock.serverNow();
  let cards = new Map<string, string[]>();
  let agents: Agent[] = [];
  let starts: AgentStarts = {};
  let mentions: MentionNotification[] = [];
  let pulses = new Map<string, CardPulse>();
  let dirty = new Set<string>();
  let all = false;
  let scheduled = false;
  let generation = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let started = false;
  let connected = false;
  let mentionsTimer: ReturnType<typeof setTimeout> | null = null;

  function storeEvent(channelId: string, event: EventRow) {
    let channel = events.get(channelId);
    if (!channel) events.set(channelId, channel = new Map());
    channel.set(event.id, event);
    if (channel.size <= MAX_EVENTS_PER_CHANNEL) return;
    const newest = (rows: EventRow[]) => rows.sort((a, b) => at(b) - at(a));
    const rows = [...channel.values()];
    const others = newest(rows.filter(e => e.type !== 'agent.turn.phase')).slice(0, TRIM_TO);
    const phases = newest(rows.filter(e => e.type === 'agent.turn.phase')).slice(0, TRIM_TO - others.length);
    events.set(channelId, new Map([...others, ...phases].map(e => [e.id, e])));
  }

  /** Keeps the app call a tool event is, if it is one; the payload itself is not kept. */
  function storeApp(channelId: string, event: EventRow) {
    const call = inspectToolEvent(event, serverNow());
    if (!call) return;
    let channel = appEvents.get(channelId);
    if (!channel) appEvents.set(channelId, channel = new Map());
    channel.set(call.id, call);
    if (channel.size <= MAX_APP_EVENTS) return;
    const newest = [...channel.values()].sort((a, b) => b.at - a.at).slice(0, MAX_APP_EVENTS);
    appEvents.set(channelId, new Map(newest.map(item => [item.id, item])));
  }

  /** Keeps what the pulses read; returns false for anything else. */
  function store(event: EventRow) {
    const channelId = event.channelId;
    if (!channelId) return false;
    if (event.type.startsWith('tool.')) {
      if (event.createdAt !== undefined) clock.noteServerTime(event.createdAt);
      storeApp(channelId, event);
    }
    if (kindOf(event.type) >= 0) { storeEvent(channelId, event); return true; }
    if (!event.source.startsWith('agent:')) return false;
    const agent = event.source.slice(6);
    let channel = signals.get(channelId);
    if (!channel) signals.set(channelId, channel = new Map());
    const previous = channel.get(agent);
    if (!previous || at(event) >= at(previous)) channel.set(agent, toSignal(event));
    return true;
  }

  function foldChannel(id: string) {
    const items = [...(appEvents.get(id)?.values() ?? [])];
    return foldInspected(items, Math.max(serverNow(), ...items.map(item => item.at)));
  }

  /** Recomputes the dirty channels (or all of them) and publishes only if a pulse changed. */
  function recompute() {
    const ids = all ? [...cards.keys()] : [...dirty].filter(id => cards.has(id));
    const removed = [...pulses.keys()].filter(id => !cards.has(id));
    all = false; dirty = new Set();
    if (!ids.length && !removed.length) return;
    const subset = ids.map(channelId => ({channelId, agentNames: cards.get(channelId)!}));
    const rows = ids.flatMap(id => [...(events.get(id)?.values() ?? []), ...(signals.get(id)?.values() ?? [])]);
    const apps = new Map<string, AppCall[]>(ids.map(id => [id, foldChannel(id)]));
    const fresh = cardPulse({events: rows, agents, starts, mentions, cards: subset, now: now(), apps});
    let next: Map<string, CardPulse> | null = null;
    for (const [id, pulse] of fresh) {
      if (samePulse(pulses.get(id), pulse)) continue;
      (next ??= new Map(pulses)).set(id, pulse);
    }
    for (const id of removed) (next ??= new Map(pulses)).delete(id);
    if (!next) return;
    pulses = next;
    for (const listener of [...listeners]) listener();
  }

  function mark(id: string | 'all') {
    if (id === 'all') all = true; else dirty.add(id);
    if (scheduled) return;
    scheduled = true;
    schedule(() => { scheduled = false; recompute(); });
  }

  async function loadMentions() {
    try {
      const result = await fetchJson<{items: MentionNotification[]}>('/api/mentions');
      if (!Array.isArray(result.items)) return;
      mentions = result.items;
      mark('all');
    } catch {}
  }

  // One refresh at a time: a refresh asked for while one runs joins it.
  let running: Promise<void> | null = null;
  let lastStarted = -Infinity;
  function refresh(): Promise<void> {
    if (running) return running;
    lastStarted = now();
    running = load().finally(() => { running = null; });
    return running;
  }
  async function load() {
    const mine = ++generation;
    const rowsOf = (result: PromiseSettledResult<EventRow[]>) => result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : null;
    const [seedRows, toolRows, others] = await Promise.all([
      Promise.allSettled(SEEDS.map(item => fetchJson<EventRow[]>(item.url))),
      Promise.allSettled(TOOL_SEEDS.map(item => fetchJson<EventRow[]>(item.url))),
      Promise.allSettled([fetchAgentStarts(fetchJson), fetchJson<Agent[]>('/api/agents'), fetchJson<{items: MentionNotification[]}>('/api/mentions')] as const),
    ]);
    const [nextStarts, nextAgents, nextMentions] = others;
    if (mine !== generation) return;
    const pages = seedRows.map(rowsOf);
    // A full page vouches for its type back to its oldest row; a short or failed page sets no bound. A kind
    // (say agent.turn.*) is vouched for only as far back as its shortest-reaching full page: a held start older
    // than that may have ended beyond what the seed reaches, so it is dropped rather than left working.
    // A failed page vouches for nothing, so its kind keeps every held event: another full page of the kind
    // (say a busy phase page) must not drop held starts that the failed starts page would have covered.
    const horizons = KINDS.map(() => -Infinity);
    const failed = new Set(pages.flatMap((page, i) => page ? [] : [kindOf(SEEDS[i].type)]));
    pages.forEach((page, i) => {
      const kind = kindOf(SEEDS[i].type);
      if (!page || page.length < SEEDS[i].limit || failed.has(kind)) return;
      horizons[kind] = Math.max(horizons[kind], page.reduce((oldest, e) => Math.min(oldest, at(e)), Infinity));
    });
    // The seed replaces held events it vouches for, so a turn that ended while the canvas was closed does not
    // linger. Held events newer than the horizon (live ones, and any ingested during this fetch) are merged back by id.
    const held = [...events.values()].flatMap(channel => [...channel.values()]);
    events.clear();
    for (const page of pages) page?.forEach(store);
    for (const event of held) {
      const kind = kindOf(event.type);
      if (kind >= 0 && at(event) >= horizons[kind]) storeEvent(event.channelId!, event);
    }
    // Signals only ever move forward: a refresh never takes one back.
    for (const rows of toolRows.map(rowsOf)) rows?.forEach(store);
    if (nextStarts.status === 'fulfilled') starts = mergeAgentStarts(starts, nextStarts.value);
    if (nextAgents.status === 'fulfilled' && Array.isArray(nextAgents.value)) agents = nextAgents.value;
    if (nextMentions.status === 'fulfilled' && Array.isArray(nextMentions.value.items)) mentions = nextMentions.value.items;
    all = true;
    recompute();
  }

  const visible = () => !doc || doc.visibilityState !== 'hidden';
  const due = () => now() - lastStarted >= (connected ? CONNECTED_FOCUS_GAP_MS : FOCUS_REFRESH_GAP_MS);
  function arm() {
    if (timer) clearInterval(timer);
    timer = setInterval(() => { if (visible()) void refresh(); }, connected ? connectedIntervalMs : intervalMs);
  }
  const onFocus = () => { if (due()) void refresh(); };
  const onVisibility = () => { if (visible() && due()) void refresh(); };

  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => pulses,
    setCards(list) {
      const next = new Map(list.map(card => [card.channelId, card.agentNames]));
      for (const [id, names] of next) if (!sameNames(cards.get(id), names)) mark(id);
      const removed = [...cards.keys()].filter(id => !next.has(id));
      cards = next;
      // recompute() drops pulses for channels that are no longer covered.
      for (const id of removed) mark(id);
    },
    ingest(event) {
      if (!event?.id) return;
      // A realtime event was created a moment ago, so its stamp reads the server's clock.
      if (event.createdAt !== undefined) clock.noteServerTime(event.createdAt, {fresh: true});
      const start = agentLifecycleStart(event);
      if (start) {
        const merged = mergeAgentStarts(starts, {[start.agent]: start.at});
        if (merged !== starts) { starts = merged; mark('all'); }
        return;
      }
      if (!event.channelId || !store(event)) return;
      if (event.type === 'message.created') {
        if (mentionsTimer) clearTimeout(mentionsTimer);
        mentionsTimer = setTimeout(() => { mentionsTimer = null; void loadMentions(); }, MENTIONS_DELAY_MS);
      }
      if (cards.has(event.channelId)) mark(event.channelId);
    },
    refresh,
    setConnected(next) {
      if (next === connected) return;
      connected = next;
      if (!started) return;
      arm();
      if (connected) void refresh();
    },
    start() {
      if (started) return;
      started = true;
      void refresh();
      arm();
      win?.addEventListener('focus', onFocus);
      doc?.addEventListener('visibilitychange', onVisibility);
    },
    stop() {
      started = false;
      if (timer) clearInterval(timer);
      timer = null;
      if (mentionsTimer) clearTimeout(mentionsTimer);
      mentionsTimer = null;
      win?.removeEventListener('focus', onFocus);
      doc?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
