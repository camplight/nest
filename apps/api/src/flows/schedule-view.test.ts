import { describe, expect, it } from 'vitest';
import type { EngineEvent, EngineSchedule, Human } from '@nest/orgops-client';
import { MISSED_GRACE_MS, editVersion, type ScheduleView } from '@nest/schemas';
import { promptOf, readNest, scheduleFromEngine, scheduleFromOnce, scheduleNeeds, settleRun } from './schedule-view';

const MIN = 60_000;
const T = Date.UTC(2026, 10, 16, 9);
const WEEKLY = { kind: 'weekly' as const, days: [0], time: '09:00' };
const HEALTHY = { runnerOnline: true, agentRunning: true };

const engine = (over: Partial<EngineSchedule> = {}): EngineSchedule => ({
  id: 'sch-1', channelId: 'ch-a', targetAgentName: 'Pip', cronExpression: '0 9 * * 1', timezone: 'UTC',
  text: 'Scheduled run · Every Monday at 09:00 · set up by owner\n\nRecap the week', payload: {}, status: 'ACTIVE',
  misfirePolicy: 'FIRE_ONCE', nextFireAt: T, createdByType: 'HUMAN', createdById: 'human-1', version: 1,
  createdAt: T - 60 * MIN, updatedAt: T - 30 * MIN, ...over,
});
const trigger = (id: string, createdAt: number, payload: Record<string, unknown> = {}, over: Partial<EngineEvent> = {}): EngineEvent => ({
  id, type: 'agent.scheduled.trigger', source: 'system:scheduler', channelId: 'ch-a', status: 'DELIVERED', createdAt,
  payload: { scheduleId: 'sch-1', scheduledFor: createdAt, text: 'x', targetAgentName: 'Pip', ...payload }, ...over,
});

describe('readNest', () => {
  it('reads valid canvas metadata and nothing else', () => {
    const nest = { v: 1, rule: WEEKLY, prompt: 'Recap the week', setBy: 'owner' };
    expect(readNest({ nest })).toEqual(nest);
    // The prompt is no longer written; a row without it reads.
    const { prompt: _prompt, ...current } = nest;
    expect(readNest({ nest: current })).toEqual(current);
    expect(readNest({ nest: { ...nest, paused: 'access' } })).toEqual({ ...nest, paused: 'access' });
    expect(readNest({ nest: { ...nest, v: 2 } })).toBeNull();
    expect(readNest({ nest: { ...nest, rule: { kind: 'interval', mins: 45 } } })).toBeNull();
    expect(readNest({ nest: { ...nest, paused: 'agent-left' } })).toBeNull();
    expect(readNest({})).toBeNull();
    expect(readNest(null)).toBeNull();
    expect(readNest('nest')).toBeNull();
  });
});

describe('promptOf', () => {
  it('reads the prompt after the canvas header, else the whole text', () => {
    expect(promptOf('Scheduled run · Every Monday at 09:00 · set up by owner\n\nRecap\n\nthe week', null)).toBe('Recap\n\nthe week');
    expect(promptOf('Post the standup', null)).toBe('Post the standup');
    expect(promptOf('Post the standup', { v: 1, rule: WEEKLY, setBy: 'owner', prompt: 'Old' })).toBe('Post the standup');
  });
  it("falls back to an older row's nest.prompt only when the text has none", () => {
    const nest = { v: 1, rule: WEEKLY, setBy: 'owner', prompt: 'Recap the week' } as const;
    expect(promptOf('Scheduled run · Every Monday at 09:00 · set up by owner', nest)).toBe('Recap the week');
    expect(promptOf('', nest)).toBe('Recap the week');
    expect(promptOf('', null)).toBe('');
  });
});

describe('scheduleFromEngine', () => {
  it('shows a canvas schedule from its payload.nest', () => {
    const s = engine({ payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } } });
    const view = scheduleFromEngine(s);
    expect(view).toEqual({
      id: 'sch-1', channelId: 'ch-a', agent: 'Pip', prompt: 'Recap the week', rule: WEEKLY, timezone: 'UTC',
      on: true, pausedReason: null, nextAt: T, createdBy: 'human-1', createdAt: T - 60 * MIN, updatedAt: T - 30 * MIN,
      version: editVersion({ rule: WEEKLY, prompt: 'Recap the week', agent: 'Pip', on: true }), source: 'canvas', setBy: 'owner',
    });
  });

  it("trusts the engine's cron and text over payload.nest when they no longer agree", () => {
    // An agent (or the engine's own page) moved it to Tuesdays at 10:00 and rewrote the prompt.
    const moved = scheduleFromEngine(engine({
      cronExpression: '0 10 * * 2', text: 'Scheduled run · Every Tuesday at 10:00 · set up by owner\n\nRecap the sprint',
      payload: { nest: { v: 1, rule: WEEKLY, prompt: 'Recap the week', setBy: 'owner' } },
    }));
    expect(moved).toMatchObject({ rule: { kind: 'weekly', days: [1], time: '10:00' }, prompt: 'Recap the sprint', setBy: 'owner' });
    const raw = scheduleFromEngine(engine({ cronExpression: '*/7 9-17 * * 1-5', text: 'Check', payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } } }));
    expect(raw).toMatchObject({ rule: { kind: 'cron', expression: '*/7 9-17 * * 1-5', timezone: 'UTC' }, prompt: 'Check' });
    // A 24-hour interval and a daily 00:00 share a cron: the canvas's own rule is kept.
    const day = scheduleFromEngine(engine({ cronExpression: '0 0 * * *', payload: { nest: { v: 1, rule: { kind: 'interval', mins: 1440 }, setBy: 'owner' } } }));
    expect(day.rule).toEqual({ kind: 'interval', mins: 1440 });
  });

  it("shows an agent's schedule with a mappable cron as that rule, set by the agent", () => {
    const view = scheduleFromEngine(engine({ createdByType: 'AGENT', createdById: 'Pip', text: 'Post the standup', payload: {} }));
    expect(view).toMatchObject({ source: 'agent', setBy: 'Pip', createdBy: 'Pip', prompt: 'Post the standup', rule: { kind: 'weekly', days: [0], time: '09:00' } });
  });

  it('shows an unmappable cron as a cron rule', () => {
    const view = scheduleFromEngine(engine({ createdByType: 'AGENT', createdById: 'Pip', cronExpression: '*/7 9-17 * * 1-5', timezone: 'Europe/Sofia' }));
    expect(view.rule).toEqual({ kind: 'cron', expression: '*/7 9-17 * * 1-5', timezone: 'Europe/Sofia' });
  });

  it('shows a schedule the engine paused because the agent left as agent-left, with no next run', () => {
    const view = scheduleFromEngine(engine({
      status: 'PAUSED', lastError: 'Target agent "Pip" is no longer an active AGENT participant in channel "ch-a".',
    }));
    expect(view).toMatchObject({ on: false, nextAt: null, pausedReason: 'agent-left' });
    // A person's pause has no reason; Nest's own pause reads from payload.nest.
    expect(scheduleFromEngine(engine({ status: 'PAUSED' })).pausedReason).toBeNull();
    expect(scheduleFromEngine(engine({ status: 'PAUSED', payload: { nest: { v: 1, rule: WEEKLY, prompt: 'p', setBy: 'owner', paused: 'access' } } })).pausedReason).toBe('access');
    // A schedule resumed elsewhere (ACTIVE) with a stale Nest pause mark is not paused.
    expect(scheduleFromEngine(engine({ status: 'ACTIVE', payload: { nest: { v: 1, rule: WEEKLY, prompt: 'p', setBy: 'owner', paused: 'access' } } })).pausedReason).toBeNull();
  });
});

describe('scheduleFromOnce', () => {
  it('shows a Switchyard one-off by its schedule id, due at its delivery time', () => {
    const rule = { kind: 'once', day: 0, time: '09:00' } as const;
    const event: EngineEvent = {
      id: 'ev-1', type: 'agent.scheduled.trigger', source: 'agent:Switchyard', channelId: 'ch-a', status: 'PENDING', deliverAt: T, createdAt: T - 60 * MIN,
      payload: { kind: 'once', scheduleId: 'once-1', text: 'Scheduled run · Once · Monday 09:00 · set up by owner\n\nRecap', targetAgentName: 'Pip', nest: { v: 1, rule, setBy: 'owner' }, nestSwitchyard: { kind: 'run', setBy: 'human-1' } },
    };
    expect(scheduleFromOnce(event)).toMatchObject({
      id: 'once-1', source: 'once', on: true, nextAt: T, agent: 'Pip', prompt: 'Recap', rule, setBy: 'owner', createdBy: 'human-1', pausedReason: null,
    });
  });

  it("shows a one-off in the time zone it was made in, else in UTC", () => {
    const rule = { kind: 'once', day: 0, time: '09:00' } as const;
    const event = (nest: Record<string, unknown>): EngineEvent => ({
      id: 'ev-1', type: 'agent.scheduled.trigger', source: 'agent:Switchyard', channelId: 'ch-a', status: 'PENDING', deliverAt: T, createdAt: T - 60 * MIN,
      payload: { kind: 'once', scheduleId: 'once-1', text: 'x', targetAgentName: 'Pip', nest: { v: 1, rule, prompt: 'Recap', setBy: 'owner', ...nest } },
    });
    expect(scheduleFromOnce(event({ timezone: 'Europe/Sofia' })).timezone).toBe('Europe/Sofia');
    expect(readNest(event({ timezone: 'Europe/Sofia' }).payload)).toMatchObject({ timezone: 'Europe/Sofia' });
    expect(scheduleFromOnce(event({})).timezone).toBe('UTC');
    expect(scheduleFromOnce(event({ timezone: 'Mars/Olympus' })).timezone).toBe('UTC');
  });
});

describe('settleRun', () => {
  // `first` is the first turn the agent started at or after the run; `newer` when the schedule's next run came.
  const settle = (e: EngineEvent, first: number | null, now: number, health = HEALTHY, newer = Infinity) => settleRun('sch-1', e, first, newer, health, now);

  it('is started when the agent starts a turn within the grace', () => {
    expect(settle(trigger('r1', T), T + 2 * MIN, T + 30 * MIN))
      .toEqual({ id: 'r1', eventId: 'r1', scheduleId: 'sch-1', dueAt: T, kind: 'scheduled', status: 'started', reason: null, createdAt: T });
  });

  it('is late when the turn comes after the grace, within 24 h and before the next run', () => {
    expect(settle(trigger('r1', T), T + MISSED_GRACE_MS + MIN, T + 60 * MIN)).toMatchObject({ status: 'late' });
    expect(settle(trigger('r1', T), T + 25 * 60 * MIN, T + 26 * 60 * MIN)).toMatchObject({ status: 'missed' });
    // A turn after the next run belongs to that one, so this one was missed.
    expect(settle(trigger('r1', T), T + 61 * MIN, T + 70 * MIN, HEALTHY, T + 60 * MIN)).toMatchObject({ status: 'missed' });
  });

  it('is missed after the grace, with the reason in order: runner offline, agent stopped, no turn started', () => {
    const at = T + MISSED_GRACE_MS + 1;
    const missed = (health: typeof HEALTHY) => settle(trigger('r1', T), null, at, health);
    expect(missed({ runnerOnline: false, agentRunning: false })).toMatchObject({ status: 'missed', reason: 'runner offline' });
    expect(missed({ runnerOnline: true, agentRunning: false })).toMatchObject({ status: 'missed', reason: 'agent stopped' });
    expect(missed(HEALTHY)).toMatchObject({ status: 'missed', reason: 'no turn started' });
    // A turn before the run was posted does not count.
    expect(settle(trigger('r1', T), T - MIN, at)).toMatchObject({ status: 'missed' });
  });

  it('is not settled inside its grace with no turn', () => {
    expect(settle(trigger('r1', T), null, T + 5 * MIN)).toBeNull();
  });

  it('reads a Run now as a manual run, due when it was posted', () => {
    const now = trigger('m1', T + 20 * MIN, { kind: 'manual', scheduledFor: undefined }, { source: 'agent:Switchyard' });
    expect(settle(now, T + 21 * MIN, T + 40 * MIN)).toMatchObject({ id: 'm1', kind: 'manual', status: 'started', dueAt: T + 20 * MIN });
  });

  it('counts a delayed one-off from its delivery, not from when it was posted', () => {
    const once = trigger('o1', T - 3 * 24 * 60 * MIN, { scheduledFor: undefined, kind: 'once' }, { source: 'agent:Switchyard', deliverAt: T });
    expect(settle(once, T + MIN, T + 30 * MIN)).toMatchObject({ status: 'started', dueAt: T, kind: 'scheduled' });
  });
});

describe('scheduleNeeds', () => {
  const viewer: Human = { id: 'human-1', username: 'owner' } as Human;
  const view = (over: Partial<ScheduleView> = {}): ScheduleView => ({
    ...scheduleFromEngine(engine({ payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } } })),
    lastRun: null, chatTitle: 'A', canEdit: true, canManage: true, ...over,
  });
  const missedRun = { id: 'r1', eventId: 'r1', scheduleId: 'sch-1', dueAt: T, kind: 'scheduled', status: 'missed', reason: 'agent stopped', createdAt: T } as const;

  it("lists a canvas schedule's paused and missed items for its creator only", () => {
    const items = scheduleNeeds([view({ on: false, nextAt: null, pausedReason: 'agent-left', lastRun: missedRun })], viewer);
    expect(items).toEqual([
      {
        key: 'schedule-paused:sch-1', kind: 'paused', channelId: 'ch-a', at: T - 30 * MIN, from: null,
        short: 'Schedule paused · Pip left the chat', reason: 'Pip left the chat',
        detail: 'Every Monday at 09:00 · Pip does not run until you resume it.', gate: { kind: 'schedule-paused', scheduleId: 'sch-1' },
      },
      {
        key: 'missed:r1', kind: 'missed', channelId: 'ch-a', at: T, from: 'Pip', short: 'Missed run · agent stopped', reason: 'agent stopped',
        detail: 'Scheduled run · Every Monday at 09:00 · Pip. Missed Mon 09:00: agent stopped. Nothing ran.', gate: { kind: 'missed', scheduleId: 'sch-1', runId: 'r1' },
      },
    ]);
    expect(scheduleNeeds([view({ lastRun: missedRun })], { id: 'human-2', username: 'mate' } as Human)).toEqual([]);
    expect(scheduleNeeds([view({ lastRun: { ...missedRun, status: 'late' } })], viewer)).toEqual([]);
  });

  it('drops a missed run superseded by a newer run still inside its grace, but keeps the pause', () => {
    const paused = view({ on: false, nextAt: null, pausedReason: 'agent-left', lastRun: missedRun });
    expect(scheduleNeeds([paused], viewer, new Set(['sch-1'])).map(i => i.kind)).toEqual(['paused']);
    expect(scheduleNeeds([paused], viewer, new Set(['other'])).map(i => i.kind)).toEqual(['paused', 'missed']);
  });

  it("lists an agent's schedule for every member who can manage it", () => {
    const agents = view({ source: 'agent', createdBy: 'Pip', setBy: 'Pip', lastRun: missedRun });
    const mate = { id: 'human-2', username: 'mate' } as Human;
    expect(scheduleNeeds([agents], mate).map(i => i.key)).toEqual(['missed:r1']);
    expect(scheduleNeeds([{ ...agents, canManage: false }], mate)).toEqual([]);
  });
});
