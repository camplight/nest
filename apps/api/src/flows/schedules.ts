import { randomUUID } from 'node:crypto';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { ProductDb } from '@nest/db';
import { EngineError, type EngineChannel, type EngineEvent, type EngineSchedule, type EngineSchedulePatch, type Human, type OrgOpsClient, type ServiceClient } from '@nest/orgops-client';
import {
  MAX_SCHEDULES_PER_CHAT, MAX_SCHEDULES_PER_CREATOR, NewScheduleSchema, SchedulePatchSchema, nextRunAt, ruleText, ruleToCron,
  type AgentMadeSchedule, type FlowNeed, type ScheduleRule, type ScheduleRun, type ScheduleView, type ShownRule, type TriggerView,
} from '@nest/schemas';
import type { Channel } from '../canvases';
import { accessReader, channelAccess, isAgentIn, serviceTeams } from './access';
import { SwitchyardUnavailableError, type Switchyard } from './identity';
import type { ForkRouteTools } from './forks';
import { LATE_WINDOW_MS, postedAt, readNest, scheduleFromEngine, scheduleFromOnce, scheduleNeeds, settleRun, type NestMeta, type RunHealth, type ScheduleBase } from './schedule-view';

export { schedulePausedWhy } from './schedule-view';

const DAY_MS = 24 * 3_600_000;
/** Taken off every `after` bound, so an event posted in the same second as its occurrence is never cut off. */
const MARGIN_MS = 60_000;
/** A canvas one-off runs at most a week after it was posted (a weekday and a time). */
const ONCE_AHEAD_MS = 7 * DAY_MS;
const HEALTHY: RunHealth = { runnerOnline: true, agentRunning: true };
/** Entries each in-process memo keeps; the oldest goes first. */
const MEMO_MAX = 5_000;
const SCHEDULER = 'system:scheduler';
const TRIGGER = 'agent.scheduled.trigger';
type Titles = ForkRouteTools['titles'];
/** The engine's name for a schedule: the prompt's first line, as its own Schedules page shows it. */
const NAME_MAX = 120;
const ONCE_NO_PAUSE = "One-off runs can't be paused; delete it instead";
const CHANGED = 'Schedule changed';
/** In the engine's refusal of a schedule or trigger whose target agent is not in the chat. */
const NOT_A_MEMBER = 'is not an AGENT participant';
/**
 * Events one engine list read may fetch again on their own: a list page carries at most 1 MiB of payloads, and the
 * events past it come back with `payloadTruncated` and no payload (so no `scheduleId`).
 */
const MAX_FULL_READS = 20;

/** A schedule the viewer can see, with the engine record behind it: an engine schedule, or a canvas one-off's event. */
export type FoundSchedule =
  | { kind: 'engine'; raw: EngineSchedule; base: ScheduleBase }
  | { kind: 'once'; event: EngineEvent; base: ScheduleBase; pending: boolean };

/** The text every run of a canvas schedule carries: who set it up first, then the prompt (`timeline.ts` reads line one). */
export const scheduledRunText = (rule: ShownRule, setBy: string, prompt: string) => `Scheduled run · ${ruleText(rule)} · set up by ${setBy}\n\n${prompt}`;
const scheduleName = (prompt: string) => prompt.split('\n')[0].slice(0, NAME_MAX);

/**
 * The flows rule: a person's schedule is managed by its creator or a member of the chat, and its settings are the
 * creator's; an agent's schedule is managed and edited by the chat's members. The creator keeps both rights whatever
 * gives them post access (a public chat, a team); creating and Run now still need post access.
 */
function rightsOf(s: ScheduleBase, channels: Map<string, Channel>, viewer: Human) {
  const creator = s.source !== 'agent' && s.createdBy === viewer.id;
  const member = channelAccess(channels.get(s.channelId), viewer).member;
  return { canManage: creator || member, canEdit: s.source === 'agent' ? member : creator };
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** An engine payload without Nest's pause mark (`nest.paused`). */
function unmarked(payload: Record<string, unknown>): Record<string, unknown> {
  const { paused: _paused, ...nest } = record(payload.nest);
  return { ...payload, nest };
}
const marked = (payload: Record<string, unknown>) => 'paused' in record(payload.nest);

type TickReads = {
  access: (channel: EngineChannel | undefined, human: { id: string; username: string }) => Promise<{ post: boolean }>;
  channels: () => Promise<Map<string, EngineChannel>>;
  humans: () => Promise<Map<string, { id: string; username: string }>>;
};

/** Why a canvas schedule may not run now, by the flows access rule: its chat is gone, or its creator cannot post. Null when it may. */
export async function schedulePauseReason(s: Pick<EngineSchedule, 'channelId' | 'createdById'>, ctx: TickReads): Promise<'access' | 'unavailable' | null> {
  const channel = (await ctx.channels()).get(s.channelId);
  if (!channel) return 'unavailable';
  const creator = (await ctx.humans()).get(s.createdById ?? '');
  return creator && (await ctx.access(channel, creator)).post ? null : 'access';
}

/**
 * Canvas schedules on the engine's recurring schedules. Schedules and scheduled events are read with the viewer's own
 * session, so the engine's access rule decides what they see; runs (`agent.scheduled.trigger`, posted by
 * `system:scheduler` or by Switchyard) and turns are read with the service token, which sees every chat. Nest keeps no
 * runs: each schedule's newest run is derived from those events when it is listed. Logs carry ids, never prompts.
 */
export function createSchedules({ store, orgops, token, switchyard, now = Date.now, log = line => console.warn(line) }: {
  store: ProductDb; orgops: OrgOpsClient; token: string | undefined; switchyard: Switchyard;
  now?: () => number; log?: (line: string) => void;
}) {
  /** Schedules the tick could not pause in the engine; shown as paused for that reason while ACTIVE. */
  const flags = new Map<string, 'access' | 'unavailable'>();
  /** Schedules whose last check failed for a reason other than an engine refusal; logged once each. */
  const failing = new Set<string>();
  /** Queued cancels whose last attempt failed; logged once each. */
  const failingCancels = new Set<string>();

  /** The Switchyard service client, once its agent is ready; null (and nothing to do) when there is none. */
  async function serviceOrNull(): Promise<ServiceClient | null> {
    try {
      const state = await switchyard.ensure();
      return state.ok && token ? orgops.service(token) : null;
    } catch (error) {
      log(`[flows] the service agent check failed: ${(error as Error).name}`);
      return null;
    }
  }

  /**
   * Deletes the future runs the retired product schedules had booked (queued by migration 021). Already delivered (409)
   * or gone (404) is done; a transport or other engine failure keeps the id for the next tick. Logs carry ids only.
   */
  async function cancelLeftovers(service: ServiceClient): Promise<void> {
    for (const id of store.schedules.pendingCancels()) {
      try { await service.deleteEvent(id); } catch (error) {
        if (!(error instanceof EngineError && error.status === 404)) {
          if (!failingCancels.has(id)) log(`[flows] event ${id} could not be cancelled: ${(error as Error).name}`);
          failingCancels.add(id);
          continue;
        }
      }
      failingCancels.delete(id);
      store.schedules.cancelled(id);
    }
  }

  /**
   * A list page with each event the engine sent without its payload (past its page cap) read again on its own, so a
   * long prompt never hides a one-off or a run. At most MAX_FULL_READS per page; past that the rest are left out and
   * that is logged. Without the service token they are left out.
   */
  async function complete(service: ServiceClient | null, page: EngineEvent[]): Promise<EngineEvent[]> {
    const cut = page.filter(e => e.payloadTruncated);
    if (!cut.length) return page;
    if (cut.length > MAX_FULL_READS) log(`[flows] more than ${MAX_FULL_READS} events came back without their payload; the rest are left out`);
    const full = new Map<string, EngineEvent | null>();
    if (service) {
      const read = cut.slice(0, MAX_FULL_READS);
      (await Promise.all(read.map(e => service.event(e.id)))).forEach((e, i) => full.set(read[i].id, e));
    }
    return page.flatMap(e => {
      if (!e.payloadTruncated) return [e];
      const again = full.get(e.id);
      return again && !again.payloadTruncated ? [again] : [];
    });
  }

  /** Chats and humans read at most once per tick, with the humans' teams. */
  function tickSnapshot(service: ServiceClient) {
    let channels: Promise<Map<string, EngineChannel>> | null = null;
    let humans: Promise<Map<string, { id: string; username: string }>> | null = null;
    return {
      access: accessReader(serviceTeams(service)),
      channels: () => (channels ??= service.channels().then(list => new Map(list.map(ch => [ch.id, ch])))),
      humans: () => (humans ??= service.humans().then(list => new Map(list.map(h => [h.id, { id: h.id, username: h.username }])))),
    };
  }

  /** Runner and agent state for missed reasons, read at most once per agent and request. */
  function healthReader(service: ServiceClient) {
    let runners: Promise<Map<string, boolean>> | null = null;
    const agents = new Map<string, Promise<RunHealth>>();
    return (name: string) => {
      let found = agents.get(name);
      if (!found) {
        agents.set(name, found = (async () => {
          const agent = await service.agent(name);
          const online = agent?.assignedRunnerId
            ? (await (runners ??= service.runners().then(list => new Map(list.map(r => [r.id, r.online]))))).get(agent.assignedRunnerId) === true
            : true;
          return { runnerOnline: online, agentRunning: agent?.desiredState === 'RUNNING' };
        })());
      }
      return found;
    };
  }

  // Results that can no longer change, so polling does not read them again: settled runs by run event id (started
  // and late at any age, missed once its 24 h late window is over), and each schedule's newest engine run by
  // `<scheduleId>:<lastOccurrenceAt>` (one event per occurrence, so a later occurrence is a new key).
  const settledRuns = new Map<string, ScheduleRun>();
  const scheduledRuns = new Map<string, EngineEvent>();
  const remember = <T>(memo: Map<string, T>, key: string, value: T) => {
    memo.set(key, value);
    if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  };
  const final = (run: ScheduleRun, e: EngineEvent, at: number) =>
    run.status === 'started' || run.status === 'late' || (run.status === 'missed' && at > postedAt(e) + LATE_WINDOW_MS);

  /**
   * Each schedule's newest settled run, read with the service token. Its candidates: the engine's newest run (found
   * from `lastOccurrenceAt`, so another schedule's many runs never push it out), the chat's Switchyard-posted runs
   * (Run now and one-offs, few, newest 200), and the run before the engine's newest one while that is still inside its
   * grace. Each candidate is settled by the first turn its agent started after it. Engine reads are made once per
   * request at most.
   */
  function runReader(service: ServiceClient, ours: string, at: number, extra: EngineEvent[]) {
    const health = healthReader(service);
    const switchyardIn = new Map<string, Promise<EngineEvent[]>>();
    const turns = new Map<string, Promise<number | null>>();
    const chatRuns = (channelId: string) => {
      let found = switchyardIn.get(channelId);
      if (!found) switchyardIn.set(channelId, found = service.events({ channelId, type: TRIGGER, source: ours, order: 'desc', limit: '200' }).then(page => complete(service, page)));
      return found;
    };
    const firstTurn = (e: EngineEvent, agent: string) => {
      let found = turns.get(e.id);
      if (!found) {
        turns.set(e.id, found = service.events({ channelId: e.channelId!, type: 'agent.turn.started', source: `agent:${agent}`, after: String(postedAt(e) - 1), order: 'asc', limit: '1' })
          .then(list => list[0]?.createdAt ?? null));
      }
      return found;
    };
    async function newestScheduled(s: ScheduleBase, lastOccurrenceAt: number): Promise<EngineEvent | null> {
      const key = `${s.id}:${lastOccurrenceAt}`;
      const known = scheduledRuns.get(key);
      if (known) return known;
      // Other schedules add a few runs a minute at most, so this one's run is on the first page.
      const page = await complete(service, await service.events({ channelId: s.channelId, type: TRIGGER, source: SCHEDULER, after: String(lastOccurrenceAt - MARGIN_MS), order: 'asc', limit: '50' }));
      const mine = page.filter(e => e.payload?.scheduleId === s.id);
      const newest = mine[mine.length - 1] ?? null;
      if (newest) remember(scheduledRuns, key, newest);
      return newest;
    }
    /**
     * The newest settled run among `candidates`, or undefined when none is settled. `seen.newer` is set when a newer run
     * was passed over because it is still inside its grace.
     */
    async function settleFirst(s: ScheduleBase, candidates: EngineEvent[], seen: { newer: boolean }): Promise<ScheduleRun | undefined> {
      const runs = [...new Map(candidates.map(e => [e.id, e])).values()].sort((x, y) => postedAt(y) - postedAt(x));
      for (let i = 0; i < runs.length; i++) {
        const e = runs[i];
        if (postedAt(e) > at) {
          // A one-off not yet delivered is no run yet; anything else posted is (its engine clock may run ahead of ours).
          if (typeof e.deliverAt !== 'number') seen.newer = true;
          continue;
        }
        const known = settledRuns.get(e.id);
        if (known) return known;
        const first = await firstTurn(e, s.agent);
        const newer = i > 0 ? postedAt(runs[i - 1]) : Infinity;
        let run = settleRun(s.id, e, first, newer, HEALTHY, at);
        if (!run) { seen.newer = true; continue; }
        // The reason is read only for a run that did not start in time.
        if (run.status !== 'started') run = settleRun(s.id, e, first, newer, await health(s.agent), at)!;
        if (final(run, e, at)) remember(settledRuns, e.id, run);
        return run;
      }
      return undefined;
    }
    /**
     * The schedule's newest settled run, and whether a newer run inside its grace supersedes it (a missed run then
     * leaves Needs you at once, as Run now did before: if no turn starts, the newer run is missed in its turn).
     */
    return async (s: ScheduleBase, lastOccurrenceAt: number | undefined): Promise<{ run: ScheduleRun | null; superseded: boolean }> => {
      const own = (list: EngineEvent[]) => list.filter(e => e.payload?.scheduleId === s.id);
      const scheduled = lastOccurrenceAt === undefined ? null : await newestScheduled(s, lastOccurrenceAt);
      const candidates = [...own(await chatRuns(s.channelId)), ...own(extra), ...(scheduled ? [scheduled] : [])];
      const seen = { newer: false };
      const run = await settleFirst(s, candidates, seen);
      if (run !== undefined || !scheduled) return { run: run ?? null, superseded: seen.newer };
      // The engine's newest run is still inside its grace: the run before it (rare, capped at one page).
      const before = await complete(service, await service.events({ channelId: s.channelId, type: TRIGGER, source: SCHEDULER, before: String(scheduled.createdAt), order: 'desc', limit: '200' }));
      return { run: (await settleFirst(s, [...candidates, ...own(before)], seen)) ?? null, superseded: seen.newer };
    };
  }

  /** An engine schedule as shown, with the tick's flag (Task 5) while the engine holds it ACTIVE. */
  const engineBase = (s: EngineSchedule): ScheduleBase => {
    const base = scheduleFromEngine(s);
    const flag = s.status === 'ACTIVE' ? flags.get(s.id) : undefined;
    return flag && base.pausedReason === null ? { ...base, pausedReason: flag } : base;
  };

  /**
   * The engine schedules and canvas one-offs in the viewer's chats, read with their own session, and agents' own
   * one-off events. `fired` also reads the one-offs delivered in the last day (service token), for Needs you and Run now.
   */
  async function read(headers: Headers, channels: Map<string, Channel>, at: number, fired: boolean) {
    const ours = `agent:${switchyard.name}`;
    const service = token ? orgops.service(token) : null;
    const [engine, scheduled] = await Promise.all([
      orgops.schedules.list(headers),
      // The engine lists future scheduled events in chats the viewer can see.
      orgops.humanJson<EngineEvent[]>('/api/events?scheduled=1&limit=200', headers).then(page => complete(service, page)),
    ]);
    const visible = (e: EngineEvent): e is EngineEvent & { channelId: string } => Boolean(e.channelId && channels.has(e.channelId));
    const isOnce = (e: EngineEvent) =>
      e.source === ours && e.payload?.kind === 'once' && visible(e) && typeof e.deliverAt === 'number'
      && str(e.payload?.scheduleId) !== '' && readNest(e.payload) !== null;

    const agentMade: AgentMadeSchedule[] = scheduled
      .filter(e => e.source.startsWith('agent:') && e.source !== ours && e.channelId && typeof e.deliverAt === 'number')
      .map(e => ({ eventId: e.id, channelId: e.channelId!, agent: e.source.slice('agent:'.length), at: e.deliverAt!, text: str(e.payload?.text) }));

    // One-offs: pending ones are listed; one delivered in the last day stays for Needs you until its run settles.
    const recent = fired && service
      ? await complete(service, await service.events({ type: TRIGGER, source: ours, after: String(at - ONCE_AHEAD_MS - DAY_MS - MARGIN_MS), order: 'desc', limit: '200' }))
      : [];
    const onces = new Map<string, EngineEvent>();
    for (const e of [...scheduled, ...recent]) {
      if (!isOnce(e)) continue;
      const id = str(e.payload.scheduleId);
      const known = onces.get(id);
      if (!known || e.deliverAt! > known.deliverAt!) onces.set(id, e);
    }
    return {
      service, ours, agentMade,
      engine: engine.filter(s => channels.has(s.channelId)),
      pendingOnce: [...onces.values()].filter(e => e.deliverAt! > at),
      firedOnce: [...onces.values()].filter(e => e.deliverAt! <= at && e.deliverAt! > at - DAY_MS),
    };
  }

  /**
   * Schedules as the viewer sees them, with their newest run (`extra`: fired one-off runs that are not in the chat's
   * page). `superseded` collects the schedules whose newest settled run has a newer run still inside its grace.
   */
  function presenter(viewer: Human, channels: Map<string, Channel>, at: number, extra: EngineEvent[]) {
    const ours = `agent:${switchyard.name}`;
    const lastRunOf = token ? runReader(orgops.service(token), ours, at, extra) : null;
    const superseded = new Set<string>();
    const view = async (s: ScheduleBase, lastOccurrenceAt: number | undefined, title: (id: string) => string): Promise<ScheduleView> => {
      const found = lastRunOf ? await lastRunOf(s, lastOccurrenceAt) : { run: null, superseded: false };
      if (found.superseded) superseded.add(s.id);
      return { ...s, lastRun: found.run, chatTitle: title(s.channelId), ...rightsOf(s, channels, viewer) };
    };
    return { view, superseded };
  }

  /**
   * Everything the viewer's schedules show: engine schedules and pending canvas one-offs in their chats, fired one-offs
   * of the last day (for Needs you only), agents' own one-off events, and each schedule's newest run.
   */
  async function gather(headers: Headers, viewer: Human, channels: Map<string, Channel>, titles?: Titles) {
    const at = now();
    const { engine, pendingOnce, firedOnce, agentMade } = await read(headers, channels, at, true);
    const lastOccurrence = new Map<string, number>();
    const listed: ScheduleBase[] = [
      ...engine.map(s => {
        if (s.lastOccurrenceAt != null) lastOccurrence.set(s.id, s.lastOccurrenceAt);
        return engineBase(s);
      }),
      ...pendingOnce.map(scheduleFromOnce),
    ];
    const fired = firedOnce.map(scheduleFromOnce);
    const chatTitle = titles ? titles(channels, [...listed, ...fired].map(s => s.channelId)) : () => '';
    const present = presenter(viewer, channels, at, firedOnce);
    const view = (s: ScheduleBase) => present.view(s, lastOccurrence.get(s.id), chatTitle);
    return { schedules: await Promise.all(listed.map(view)), fired: await Promise.all(fired.map(view)), agentMade, superseded: present.superseded };
  }

  return {
    flags,
    /** The viewer's schedules (engine schedules and pending one-offs) and agents' own one-off events. */
    async list(headers: Headers, viewer: Human, channels: Map<string, Channel>, titles: Titles): Promise<{ schedules: ScheduleView[]; agentMade: AgentMadeSchedule[] }> {
      const { schedules, agentMade } = await gather(headers, viewer, channels, titles);
      return { schedules, agentMade };
    },
    /** `list` and `needs` from one read of the engine, for the client's single poll. */
    async overview(headers: Headers, viewer: Human, channels: Map<string, Channel>, titles: Titles): Promise<{ schedules: ScheduleView[]; agentMade: AgentMadeSchedule[]; needs: FlowNeed[] }> {
      const { schedules, fired, agentMade, superseded } = await gather(headers, viewer, channels, titles);
      return { schedules, agentMade, needs: scheduleNeeds([...schedules, ...fired], viewer, superseded) };
    },
    /** The viewer's schedule items for Needs you, fired one-offs whose run was missed included (titles are the route's). */
    async needs(headers: Headers, viewer: Human, channels: Map<string, Channel>): Promise<FlowNeed[]> {
      const { schedules, fired, superseded } = await gather(headers, viewer, channels);
      return scheduleNeeds([...schedules, ...fired], viewer, superseded);
    },
    /**
     * Schedules counted against the limits: canvas-made engine schedules (a person's, with `payload.nest`) and pending
     * canvas one-offs, in `channelId` (`chat`) and made by the viewer in chats they see (`mine`). Agents' own schedules
     * and ones made on the engine's own page never count.
     */
    async counts(headers: Headers, viewer: Human, channels: Map<string, Channel>, channelId: string): Promise<{ chat: number; mine: number }> {
      const { engine, pendingOnce } = await read(headers, channels, now(), false);
      const made = engine.filter(s => s.createdByType === 'HUMAN' && readNest(s.payload) !== null);
      const canvas = [...made.map(scheduleFromEngine), ...pendingOnce.map(scheduleFromOnce)];
      return { chat: canvas.filter(s => s.channelId === channelId).length, mine: canvas.filter(s => s.createdBy === viewer.id).length };
    },
    /**
     * The schedule `id` in a chat the viewer sees: an engine schedule, a pending canvas one-off, or one delivered in
     * the last day (`pending: false`, read only with `fired`); null when there is none. With `clientId`, an engine
     * schedule also answers to the client id it was created under (`payload.nest.id`).
     */
    async find(headers: Headers, channels: Map<string, Channel>, id: string, { fired = true, clientId = false } = {}): Promise<FoundSchedule | null> {
      const at = now();
      let found = await read(headers, channels, at, false);
      const raw = found.engine.find(s => s.id === id || (clientId && readNest(s.payload)?.id === id));
      if (raw) return { kind: 'engine', raw, base: engineBase(raw) };
      const byId = (e: EngineEvent) => e.payload?.scheduleId === id;
      const pending = found.pendingOnce.find(byId);
      if (pending) return { kind: 'once', event: pending, base: scheduleFromOnce(pending), pending: true };
      if (!fired) return null;
      found = await read(headers, channels, at, true);
      const done = found.firedOnce.find(byId);
      return done ? { kind: 'once', event: done, base: scheduleFromOnce(done), pending: false } : null;
    },
    /** An engine schedule as found, shown as the list shows it (with the tick's flag). */
    engineFound: (raw: EngineSchedule): FoundSchedule => ({ kind: 'engine', raw, base: engineBase(raw) }),
    /** The view of one schedule the viewer acts on, with its newest run. */
    async present(found: FoundSchedule, viewer: Human, channels: Map<string, Channel>, titles: Titles): Promise<ScheduleView> {
      const extra = found.kind === 'once' && !found.pending ? [found.event] : [];
      const lastOccurrenceAt = found.kind === 'engine' ? found.raw.lastOccurrenceAt : undefined;
      return presenter(viewer, channels, now(), extra).view(found.base, lastOccurrenceAt, titles(channels, [found.base.channelId]));
    },
    /** A new schedule's view: no run yet. */
    fresh(base: ScheduleBase, viewer: Human, channels: Map<string, Channel>, titles: Titles): ScheduleView {
      return { ...base, lastRun: null, chatTitle: titles(channels, [base.channelId])(base.channelId), ...rightsOf(base, channels, viewer) };
    },
    /** Cancels a canvas one-off's event; false when it was already delivered (or gone), so there was nothing to cancel. */
    async cancelOnce(eventId: string): Promise<boolean> {
      if (!token) throw new SwitchyardUnavailableError('no-service-token');
      try { return await orgops.service(token).deleteEvent(eventId); } catch (error) {
        if (error instanceof EngineError && error.status === 404) return false;
        throw error;
      }
    },
    /**
     * The flows tick's schedule work: pauses each canvas-made engine schedule whose creator can no longer post in its
     * chat (`access`) or whose chat is gone (`unavailable`). It books nothing. A pause the engine refuses (its agent is
     * not in the chat) leaves the schedule ACTIVE and flagged, once logged; a version conflict waits for the next tick.
     */
    async tick(): Promise<void> {
      const service = await serviceOrNull();
      if (!service) return;
      await cancelLeftovers(service);
      let all: EngineSchedule[];
      try { all = await service.schedules(); } catch (error) { log(`[flows] schedule check skipped: ${(error as Error).name}`); return; }
      const mine = all.filter(s => s.status === 'ACTIVE' && s.createdByType === 'HUMAN' && readNest(s.payload));
      const live = new Set(mine.map(s => s.id));
      for (const id of [...flags.keys()]) if (!live.has(id)) flags.delete(id);
      for (const id of [...failing]) if (!live.has(id)) failing.delete(id);
      if (!mine.length) return;
      const ctx = tickSnapshot(service);
      try { await Promise.all([ctx.channels(), ctx.humans()]); } catch (error) { log(`[flows] schedule check skipped: ${(error as Error).name}`); return; }
      for (const s of mine) {
        let reason: 'access' | 'unavailable' | null;
        try { reason = await schedulePauseReason(s, ctx); } catch (error) {
          if (!failing.has(s.id)) log(`[flows] schedule ${s.id} check failed: ${(error as Error).name}`);
          failing.add(s.id);
          continue;
        }
        if (!reason) {
          flags.delete(s.id);
          // Its checks pass, so a pause mark left from before (resumed elsewhere) goes; a version conflict waits.
          if (marked(s.payload)) {
            try { await service.patchSchedule(s.id, { payload: unmarked(s.payload), version: s.version }); } catch (error) {
              if (!(error instanceof EngineError && error.status === 409)) {
                if (!failing.has(s.id)) log(`[flows] schedule ${s.id} check failed: ${(error as Error).name}`);
                failing.add(s.id);
                continue;
              }
            }
          }
          failing.delete(s.id);
          continue;
        }
        const nest = readNest(s.payload)!;
        try {
          await service.patchSchedule(s.id, { status: 'PAUSED', payload: { ...s.payload, nest: { ...nest, paused: reason } }, version: s.version });
          failing.delete(s.id);
          flags.delete(s.id);
        } catch (error) {
          if (!(error instanceof EngineError)) {
            if (!failing.has(s.id)) log(`[flows] schedule ${s.id} check failed: ${(error as Error).name}`);
            failing.add(s.id);
            continue;
          }
          failing.delete(s.id);
          if (error.status === 409) continue;
          if (!flags.has(s.id)) log(`[flows] schedule ${s.id} could not be paused: engine status ${error.status}`);
          flags.set(s.id, reason);
        }
      }
    },
    now,
    log,
  };
}
export type Schedules = ReturnType<typeof createSchedules>;

/**
 * Schedule routes, on the engine's recurring schedules. The engine is read and written with the viewer's own session,
 * so it records them as creator and applies its own access rule; one-offs and Run now are posted as Switchyard.
 * Creating needs post access to the chat (by the flows rule) and the agent in it. Settings (prompt, agent, rule) are
 * the creator's, or any member's for an agent's schedule; pausing, deleting and Run now are any member's.
 */
export function registerScheduleRoutes(routes: Hono<{ Variables: { human: Human } }>, { orgops, switchyard, schedules, tools, triggers = () => [] }: {
  store: ProductDb; orgops: OrgOpsClient; switchyard: Switchyard; schedules: Schedules; tools: ForkRouteTools;
  /** The webhook triggers in the viewer's chats, listed with the schedules. */
  triggers?: (channels: Map<string, Channel>, viewer: Human) => TriggerView[];
}) {
  const { fail, parse, body, viewerChannels, viewerAccess, titles, join } = tools;
  const notFound = () => fail(404, 'Not found');
  const uuid = z.string().uuid();

  const requireAgent = (channel: Channel | undefined, agent: string) => {
    if (agent === switchyard.name) throw fail(400, `${agent} cannot run scheduled work`);
    if (!isAgentIn(channel, agent)) throw fail(409, `Add ${agent} to the chat first`);
  };
  /**
   * The engine refused a write: no post access (403), the agent is not in the chat (its membership refusal), or any
   * other 400, answered without the engine's reason (it can quote what was sent).
   */
  const refused = (agent: string) => (error: unknown): never => {
    if (error instanceof EngineError && error.status === 403) throw fail(403, 'You need to be able to post in this chat');
    if (error instanceof EngineError && error.status === 400) {
      if (error.refusal?.includes(NOT_A_MEMBER)) throw fail(409, `Add ${agent} to the chat first`);
      throw fail(400, 'The engine refused this schedule');
    }
    throw error;
  };
  /** A canvas one-off: one delayed trigger posted as Switchyard, keyed by its id and due time, so a retry posts nothing more. */
  const postOnce = (o: { id: string; channelId: string; agent: string; rule: ScheduleRule; prompt: string; timezone: string; setBy: string; creatorId: string; dueAt: number }) => {
    // The prompt is in the run text only (see promptOf), so a long prompt is not stored twice.
    const nest: NestMeta = { v: 1, rule: o.rule, setBy: o.setBy, timezone: o.timezone };
    return switchyard.post({
      type: TRIGGER, channelId: o.channelId, target: o.agent, text: scheduledRunText(o.rule, o.setBy, o.prompt), kind: 'run',
      setBy: o.creatorId, idempotencyKey: `nest:once:${o.id}:${o.dueAt}`, deliverAt: o.dueAt, meta: { scheduleId: o.id },
      payload: { kind: 'once', scheduleId: o.id, nest },
    }).catch(refused(o.agent));
  };
  /** A canvas one-off's event posted again as it was, under its own key: an edit that cancelled it and then failed. */
  const repostOnce = (e: EngineEvent) => {
    const { text, targetAgentName, nestSwitchyard, ...payload } = e.payload;
    return switchyard.post({
      type: TRIGGER, channelId: e.channelId!, target: str(targetAgentName), text: str(text), kind: 'run', setBy: str(record(nestSwitchyard).setBy),
      idempotencyKey: e.idempotencyKey!, deliverAt: e.deliverAt!, meta: { scheduleId: str(payload.scheduleId) }, payload,
    });
  };
  /** A repeating canvas schedule on the engine, made with the viewer's session; `payload.nest.id` keeps the client's id. */
  const createEngine = (headers: Headers, o: { id: string; channelId: string; agent: string; rule: Exclude<ScheduleRule, { kind: 'once' }>; prompt: string; timezone: string; setBy: string }) => {
    const nest: NestMeta = { v: 1, rule: o.rule, setBy: o.setBy, id: o.id };
    return orgops.schedules.create(headers, {
      name: scheduleName(o.prompt), channelId: o.channelId, targetAgentName: o.agent, cronExpression: ruleToCron(o.rule), timezone: o.timezone,
      text: scheduledRunText(o.rule, o.setBy, o.prompt), payload: { nest }, misfirePolicy: 'FIRE_ONCE',
    }).catch(refused(o.agent));
  };

  /** A schedule the viewer may act on; one in a chat they cannot see is not found. */
  async function scheduleFor(c: any) {
    const id = c.req.param('id') as string;
    if (!uuid.safeParse(id).success) throw notFound();
    const human = c.get('human') as Human;
    const headers = c.req.raw.headers as Headers;
    const channels = await viewerChannels(headers);
    const found = await schedules.find(headers, channels, id);
    if (!found) throw notFound();
    return { id, found, human, headers, channels, channel: channels.get(found.base.channelId), rights: rightsOf(found.base, channels, human) };
  }
  type Target = Awaited<ReturnType<typeof scheduleFor>>;
  const conflict = async (c: any, t: Target, found: FoundSchedule | null) =>
    c.json({ error: CHANGED, current: found ? await schedules.present(found, t.human, t.channels, titles) : null }, 409);
  const respond = async (c: any, t: Target, found: FoundSchedule | null) =>
    found ? c.json(await schedules.present(found, t.human, t.channels, titles)) : conflict(c, t, null);
  const { engineFound } = schedules;
  /** The engine schedule as it is now, read with the viewer's session; null when it is gone. */
  const reread = async (t: Target) => {
    const again = await schedules.find(t.headers, t.channels, t.id);
    return again?.kind === 'engine' ? again : null;
  };

  routes.get('/api/flows/schedules', async c => {
    const human = c.get('human');
    const channels = await viewerChannels(c.req.raw.headers);
    const { schedules: list, agentMade } = await schedules.list(c.req.raw.headers, human, channels, titles);
    return c.json({ schedules: list, agentMade, triggers: triggers(channels, human) });
  });

  routes.post('/api/flows/schedules', async c => {
    const input = parse(NewScheduleSchema, await body(c));
    const human = c.get('human');
    const headers = c.req.raw.headers;
    const channels = await viewerChannels(headers);
    const channel = channels.get(input.channelId);
    if (!(await viewerAccess(headers, human)(channel)).post) throw fail(403, 'You need to be able to post in this chat');
    requireAgent(channel, input.agent);
    const dueAt = nextRunAt(input.rule, input.timezone, schedules.now());
    if (dueAt === null) throw fail(400, 'This schedule never runs');
    // A retry finds what the first request made under the client id (a pending one-off, or an engine schedule with
    // `payload.nest.id`) and answers it, counting and posting nothing again. Any other use of the id is refused.
    const same = await schedules.find(headers, channels, input.id, { clientId: true });
    if (same) {
      const b = same.base;
      const made = same.kind === 'once' ? same.pending : readNest(same.raw.payload)?.id === input.id;
      if (!made || b.channelId !== input.channelId || b.agent !== input.agent || b.prompt !== input.prompt || b.timezone !== input.timezone
        || JSON.stringify(b.rule) !== JSON.stringify(input.rule)) throw fail(409, 'Schedule ID already used');
      return c.json(await schedules.present(same, human, channels, titles), 200);
    }
    // The limits come before Switchyard joins, so a refused schedule changes nothing in the engine.
    const counts = await schedules.counts(headers, human, channels, input.channelId);
    if (counts.chat >= MAX_SCHEDULES_PER_CHAT) throw fail(400, `A chat can have at most ${MAX_SCHEDULES_PER_CHAT} schedules`);
    if (counts.mine >= MAX_SCHEDULES_PER_CREATOR) throw fail(400, `You can have at most ${MAX_SCHEDULES_PER_CREATOR} schedules`);
    await join([input.channelId]);
    const o = { channelId: input.channelId, agent: input.agent, prompt: input.prompt, timezone: input.timezone, setBy: human.username };
    const base = input.rule.kind === 'once'
      ? scheduleFromOnce(await postOnce({ ...o, id: input.id, rule: input.rule, creatorId: human.id, dueAt }))
      : scheduleFromEngine(await createEngine(headers, { ...o, id: input.id, rule: input.rule }));
    try {
      await switchyard.post({
        channelId: base.channelId, text: `Scheduled · ${ruleText(base.rule)} · ${base.agent}`, target: null,
        kind: 'note', setBy: human.id, idempotencyKey: `nest:note:schedule:${base.id}`, meta: { scheduleId: base.id },
      });
    } catch (error) {
      // The schedule stands without its note.
      schedules.log(`[flows] the note for schedule ${base.id} could not be posted: ${(error as Error).name}`);
    }
    return c.json(schedules.fresh(base, human, channels, titles), 201);
  });

  routes.patch('/api/flows/schedules/:id', async c => {
    const { version, ...patch } = parse(SchedulePatchSchema, await body(c));
    const t = await scheduleFor(c);
    const { found, human, rights } = t;
    const settings = patch.prompt !== undefined || patch.agent !== undefined || patch.rule !== undefined;
    if (settings && !rights.canEdit) throw fail(403, 'Only the person who set up this schedule can change it');
    if (!rights.canManage) throw fail(403, 'Only a member of the chat can pause this schedule');
    if (found.kind === 'once' && patch.on === false) throw fail(400, ONCE_NO_PAUSE);
    if (!settings) return onOff(c, t, patch.on);
    // A one-off is cancelled and posted as Switchyard, which the engine does not check against the viewer: a creator
    // who can no longer post (read-only, say) is refused here, before anything is cancelled or posted.
    if ((found.kind === 'once' || patch.rule?.kind === 'once') && !(await viewerAccess(t.headers, human)(t.channel)).post) {
      throw fail(403, 'You need to be able to post in this chat');
    }
    // A one-off that already fired is gone from the list, whatever version the edit carries.
    if (found.kind === 'once' && !found.pending) return conflict(c, t, null);
    if (version !== found.base.version) return conflict(c, t, found);
    const agent = patch.agent ?? found.base.agent;
    // A one-off's event is cancelled before it is posted again, so its agent is checked first, changed or not.
    if (agent !== found.base.agent || found.kind === 'once') requireAgent(t.channel, agent);
    const prompt = patch.prompt ?? found.base.prompt;
    // A raw cron (an agent's, or one made on the engine's own page) is kept when no rule is picked.
    const rule = patch.rule ?? found.base.rule;
    const at = schedules.now();
    const timezone = found.kind === 'engine' ? found.raw.timezone : found.base.timezone;
    const nextAt = rule.kind === 'cron' ? null : nextRunAt(rule, timezone, at);
    if (rule.kind !== 'cron' && nextAt === null) throw fail(400, 'This schedule never runs');

    if (found.kind === 'engine') {
      const { raw } = found;
      // An agent's schedule stays the agent's. A canvas one keeps its creator's name; one made on the engine's own page
      // has none yet, and only its creator edits it, so it is the editor's.
      const nest = readNest(raw.payload);
      const setBy = found.base.source === 'agent' ? raw.createdById ?? found.base.setBy : nest?.setBy ?? human.username;
      if (rule.kind === 'once') {
        if (found.base.source === 'agent') throw fail(400, "An agent's schedule can't become a one-off");
        // The one-off takes the schedule's id; the engine schedule goes once it is posted.
        const event = await postOnce({ id: raw.id, channelId: raw.channelId, agent, rule, prompt, timezone, setBy, creatorId: human.id, dueAt: nextAt! });
        await orgops.schedules.remove(t.headers, raw.id).catch(refused(agent));
        return respond(c, t, { kind: 'once', event, base: scheduleFromOnce(event), pending: true });
      }
      // `on` sent with settings turns it on or off too; turning it on or off drops Nest's pause marks.
      const status = patch.on === undefined || patch.on === found.base.on ? {} : { status: patch.on ? 'ACTIVE' as const : 'PAUSED' as const };
      const unmark = patch.on === true || 'status' in status;
      if (patch.on) schedules.flags.delete(raw.id);
      const write = (current: EngineSchedule): EngineSchedulePatch => {
        const common = { name: scheduleName(prompt), targetAgentName: agent, text: scheduledRunText(rule, setBy, prompt), ...status, version: current.version };
        // A raw cron is left as it is (cron, time zone and no rule written): only its text, name and agent change.
        if (rule.kind === 'cron') return { ...common, ...(unmark && marked(current.payload) ? { payload: unmarked(current.payload) } : {}) };
        const now = readNest(current.payload);
        const paused = unmark ? undefined : now?.paused;
        const meta: NestMeta = { v: 1, rule, setBy, ...(paused ? { paused } : {}), ...(now?.id ? { id: now.id } : {}) };
        return { ...common, cronExpression: ruleToCron(rule), payload: { ...current.payload, nest: meta } };
      };
      // The engine raises its version on every run and its own pauses: a conflict that changed nothing people edit is
      // retried once on the new version; anything else is the person's conflict.
      let current = raw;
      for (let attempt = 0; ; attempt++) {
        try {
          return respond(c, t, engineFound(await orgops.schedules.patch(t.headers, raw.id, write(current))));
        } catch (error) {
          if (error instanceof EngineError && error.status === 404) return conflict(c, t, null);
          if (!(error instanceof EngineError) || error.status !== 409) return refused(agent)(error);
          const again = await reread(t);
          if (!again || attempt > 0 || again.base.version !== version) return conflict(c, t, again);
          current = again.raw;
        }
      }
    }

    // A pending one-off: its event is replaced, or, for a repeating rule, becomes an engine schedule under a new id.
    const nest = readNest(found.event.payload)!;
    if (rule.kind === 'cron') throw fail(400, 'Choose when this schedule runs to change it');
    if (rule.kind !== 'once') {
      const created = await createEngine(t.headers, { id: found.base.id, channelId: found.base.channelId, agent, rule, prompt, timezone, setBy: nest.setBy });
      if (!(await schedules.cancelOnce(found.event.id))) {
        // It fired meanwhile: the edit is dropped.
        await orgops.schedules.remove(t.headers, created.id);
        return conflict(c, t, null);
      }
      return respond(c, t, engineFound(created));
    }
    const dueAt = JSON.stringify(rule) === JSON.stringify(found.base.rule) ? found.event.deliverAt! : nextAt!;
    if (!(await schedules.cancelOnce(found.event.id))) return conflict(c, t, null);
    let event: EngineEvent;
    try {
      event = await postOnce({
        id: found.base.id, channelId: found.base.channelId, agent, rule, prompt, timezone, setBy: nest.setBy, creatorId: found.base.createdBy || human.id, dueAt,
      });
    } catch (error) {
      // The edit is lost, never the one-off: the original goes back under its own key, and the failure is answered.
      await repostOnce(found.event).catch(again => schedules.log(`[flows] one-off ${found.base.id} could not be restored: ${(again as Error).name}`));
      throw error;
    }
    return respond(c, t, { kind: 'once', event, base: scheduleFromOnce(event), pending: true });
  });

  /**
   * Pause or resume (no version check: the engine's version moves on every run). Either drops Nest's pause mark (a pause
   * made here has no reason); resuming also clears the tick's flag.
   */
  async function onOff(c: any, t: Target, on: boolean | undefined) {
    const { found } = t;
    if (found.kind === 'once' || on === undefined) return respond(c, t, found);
    if (on) schedules.flags.delete(found.raw.id);
    // Already so; a resume still drops the tick's flag from what is shown.
    if (on === found.base.on) return respond(c, t, on ? engineFound(found.raw) : found);
    if (on) requireAgent(t.channel, found.raw.targetAgentName);
    const updated = await orgops.schedules.patch(t.headers, found.raw.id, {
      status: on ? 'ACTIVE' : 'PAUSED', ...(marked(found.raw.payload) ? { payload: unmarked(found.raw.payload) } : {}),
    }).catch(error => {
      if (error instanceof EngineError && error.status === 404) return null;
      return refused(found.raw.targetAgentName)(error);
    });
    return respond(c, t, updated && engineFound(updated));
  }

  // Runs already posted stay in the chat; only the schedule (or the one-off's pending event) goes.
  routes.delete('/api/flows/schedules/:id', async c => {
    const t = await scheduleFor(c);
    if (!t.rights.canManage) throw fail(403, 'Only a member of the chat can delete this schedule');
    if (t.found.kind === 'engine') await orgops.schedules.remove(t.headers, t.found.raw.id).catch(refused(t.found.base.agent));
    // A one-off that already fired has nothing left to cancel.
    else if (t.found.pending) await schedules.cancelOnce(t.found.event.id);
    return c.body(null, 204);
  });

  routes.post('/api/flows/schedules/:id/run', async c => {
    const { id, found, human, headers, channel, rights } = await scheduleFor(c);
    const { agent, prompt } = found.base;
    if (!rights.canManage || !(await viewerAccess(headers, human)(channel)).post) throw fail(403, 'Only a member of the chat can start a run');
    requireAgent(channel, agent);
    const event = await switchyard.post({
      type: TRIGGER, channelId: found.base.channelId, target: agent, text: `Run started by ${human.username}\n\n${prompt}`,
      kind: 'run', setBy: human.id, idempotencyKey: `nest:schedule:${id}:now:${randomUUID()}`, meta: { scheduleId: id },
      payload: { scheduleId: id, kind: 'manual' },
    }).catch(refused(agent));
    return c.json({ runId: event.id }, 201);
  });
}
