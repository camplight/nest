import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp as createEngine } from '../../../../vendor/orgops/apps/api/src/app';
import { generateRunnerScopedToken } from '../../../../vendor/orgops/apps/api/src/agent-invite-auth';
import { createOrgOpsClient, type EngineEvent, type EngineSchedule } from '@nest/orgops-client';
import type { AgentMadeSchedule, FlowNeed, ScheduleView } from '@nest/schemas';
import { createApp } from '../app';
import { schedulePausedWhy, schedulePauseReason } from './schedules';

const RUNNER = 'runner-secret';
type H = Record<string, string>;
const json = { 'content-type': 'application/json' };
const MIN = 60_000;
const WEEK = 7 * 24 * 60 * MIN;
// Monday 2026-11-16. Schedules here run in UTC, so wall times are UTC times.
const MON_0800 = Date.UTC(2026, 10, 16, 8);
const MON_0900 = Date.UTC(2026, 10, 16, 9);
const WEEKLY = { kind: 'weekly', days: [0], time: '09:00' } as const;
const RUN_TEXT = 'Scheduled run · Every Monday at 09:00 · set up by owner\n\nRecap the week';

/**
 * Schedules against the unchanged engine. Time is faked for Date only (S7), so the engine's createdAt, its recurring
 * scheduler and Nest's injected clock (`flowsNow`) read the same time; timers stay real. The engine's own scheduler
 * timer is stopped: each test fires runs with `engine.recurringScheduler.tick()`.
 */
describe('schedules against the unchanged engine', () => {
  let dir: string, engine: ReturnType<typeof createEngine>, product: ReturnType<typeof createApp>;
  let owner: H, mate: H, ownerId: string, mateId: string, a: string, c: string;
  const logs: string[] = [];
  /** Every engine request Nest made, as `<METHOD> <url>`, to count reads and writes. */
  const requested: string[] = [];
  /**
   * Runs once, just before the next engine request `when` matches is sent (to land a change between Nest's read and
   * write). `answer` replaces the engine's answer instead (an engine refusal Nest cannot otherwise provoke).
   */
  let before: { when: (method: string, url: string) => boolean; run?: () => unknown; answer?: () => Response } | null = null;

  const call = (h: H, method: string, path: string, body?: unknown) =>
    product.app.request(path, { method, headers: h, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const runner = (method: string, path: string, body?: unknown, extra: H = {}) =>
    engine.app.request(path, { method, headers: { ...json, 'x-orgops-runner-token': RUNNER, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username: string) => {
    const r = await call(json, 'POST', '/api/auth/login', { username, password: 'password' });
    return { ...json, cookie: r.headers.get('set-cookie')!.split(';')[0] };
  };
  const chat = async (name: string, members: { type: 'HUMAN' | 'AGENT' | 'TEAM'; id: string }[]) => {
    const id = (await (await call(owner, 'POST', '/api/channels', { name, visibility: 'PRIVATE' })).json()).id as string;
    for (const m of members) expect((await call(owner, 'POST', `/api/channels/${id}/subscribe`, { subscriberType: m.type, subscriberId: m.id })).status).toBe(200);
    return id;
  };
  const emit = async (type: string, source: string, channelId: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const res = await runner('POST', '/api/events', { type, source, channelId, payload, ...extra });
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as EngineEvent;
  };
  const turnStarted = (channelId: string, agent = 'Pip') => emit('agent.turn.started', `agent:${agent}`, channelId, { triggerEventId: randomUUID(), eventCount: 1 });
  /** Every scheduled trigger in a chat (the runner token lists future events too), oldest first. */
  const triggers = async (channelId: string) =>
    ((await (await runner('GET', `/api/events?channelId=${channelId}&type=agent.scheduled.trigger&order=asc&limit=200`)).json()) as EngineEvent[]);
  const notes = async (channelId: string) =>
    ((await (await runner('GET', `/api/events?channelId=${channelId}&type=message.created&source=agent:Switchyard&order=asc&limit=200`)).json()) as EngineEvent[]);
  /** A canvas schedule, made on the engine with the person's own session as the canvas will (Task 4 adds the route). */
  const canvasSchedule = async (h: H, setBy: string, over: Record<string, unknown> = {}) => {
    const res = await call(h, 'POST', '/api/schedules', {
      name: 'Recap the week', channelId: a, targetAgentName: 'Pip', cronExpression: '0 9 * * 1', timezone: 'UTC', text: RUN_TEXT,
      payload: { nest: { v: 1, rule: WEEKLY, setBy } }, misfirePolicy: 'FIRE_ONCE', ...over,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as EngineSchedule;
  };
  /**
   * An agent's own schedule, made with that agent's scoped runner token as its runner does: the engine records it as
   * `AGENT` with the agent's name. (The global token alone records no creator.)
   */
  const agentSchedule = async (cronExpression: string, agent = 'Pip', channelId = a) => {
    const res = await asAgent(agent, channelId)('POST', '/api/schedules', { channelId, targetAgentName: agent, cronExpression, timezone: 'UTC', text: 'Post the standup' });
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as EngineSchedule;
  };
  /** Engine requests made as an agent's runner does, with its scoped token for one chat. */
  const asAgent = (agent = 'Pip', channelId = a) => {
    const scoped = generateRunnerScopedToken();
    engine.db.prepare('INSERT INTO runner_tokens (id, name, token_hash, token_prefix, allowed_agent_name, allowed_channel_ids_json, runner_scope_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), `${agent} token`, scoped.hash, scoped.prefix, agent, JSON.stringify([channelId]), 'SCOPED', Date.now());
    return (method: string, path: string, body?: unknown) => engine.app.request(path, {
      method, headers: { ...json, 'x-orgops-runner-token': scoped.token, 'x-orgops-agent-name': agent }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  };
  const list = async (h: H) => {
    const res = await call(h, 'GET', '/api/flows/schedules');
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as { schedules: ScheduleView[]; agentMade: AgentMadeSchedule[] };
  };
  /** A schedule made through the canvas route. */
  const create = async (h: H, body: Record<string, unknown>, status = 201) => {
    const res = await call(h, 'POST', '/api/flows/schedules', { id: randomUUID(), channelId: a, agent: 'Pip', prompt: 'Recap the week', rule: WEEKLY, timezone: 'UTC', ...body });
    expect(res.status, await res.clone().text()).toBe(status);
    return (await res.json()) as ScheduleView & { error?: string };
  };
  const patch = (h: H, id: string, body: Record<string, unknown>) => call(h, 'PATCH', `/api/flows/schedules/${id}`, body);
  /** The engine's own rows, read as the owner (who sees every chat here). */
  const rows = async () => ((await (await call(owner, 'GET', '/api/schedules')).json()) as EngineSchedule[]);
  const row = async (id: string) => (await rows()).find(r => r.id === id);
  const needs = async (h: H) => {
    const res = await call(h, 'GET', '/api/flows/needs');
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as { items: FlowNeed[] }).items;
  };
  const at = (ms: number) => vi.setSystemTime(ms);
  /** The engine fires whatever is due at `ms`. */
  const fire = async (ms: number) => { at(ms); await engine.recurringScheduler.tick(); };
  /** Sessions expire: after a jump of days, both people sign in again. */
  const relogin = async () => { owner = await login('owner'); mate = await login('mate'); };
  const running = (agent = 'Pip') => engine.db.prepare("UPDATE agents SET desired_state='RUNNING' WHERE name=?").run(agent);
  const unsubscribe = (type: 'HUMAN' | 'AGENT', id: string) => call(owner, 'POST', `/api/channels/${a}/unsubscribe`, { subscriberType: type, subscriberId: id });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    at(MON_0800);
    vi.stubEnv('ORGOPS_MASTER_KEY', Buffer.alloc(32, 99).toString('base64'));
    dir = mkdtempSync(join(tmpdir(), 'nest-schedules-test-'));
    logs.length = 0;
    engine = createEngine({ dbPath: join(dir, 'engine.sqlite'), dataDir: dir, projectRoot: dir, adminUser: 'owner', adminPass: 'password', runnerToken: RUNNER });
    engine.recurringScheduler.stop();
    requested.length = 0;
    before = null;
    const client = createOrgOpsClient('http://engine', (async (url, init) => {
      const method = init?.method ?? 'GET';
      requested.push(`${method} ${url}`);
      if (before?.when(method, String(url))) {
        const hook = before; before = null;
        await hook.run?.();
        if (hook.answer) return hook.answer();
      }
      return engine.app.fetch(new Request(url, init));
    }) as typeof fetch);
    product = createApp({
      orgops: client, dbPath: join(dir, 'product.sqlite'), canvasEnabled: true, contextFilesDir: join(dir, 'context-files'),
      connectionEngineToken: RUNNER, switchyardName: 'Switchyard', switchyardCreator: 'NestSystem', switchyardWorkspaceRoot: join(dir, 'managed'),
      summarize: async () => ({ text: 'unused', model: null }), flowsNow: () => Date.now(),
    });
    owner = await login('owner');
    expect((await call(owner, 'POST', '/api/humans/invite', { username: 'mate', tempPassword: 'password' })).status).toBeLessThan(300);
    engine.db.prepare("UPDATE humans SET must_change_password=0 WHERE username='mate'").run();
    mate = await login('mate');
    const humans = (await (await call(owner, 'GET', '/api/humans')).json()) as { id: string; username: string }[];
    ownerId = humans.find(h => h.username === 'owner')!.id;
    mateId = humans.find(h => h.username === 'mate')!.id;
    for (const name of ['Pip', 'Pom']) {
      const res = await call(owner, 'POST', '/api/agents', { name, modelId: 'test', workspacePath: join(dir, name), desiredState: 'STOPPED' });
      expect(res.status, await res.clone().text()).toBe(201);
    }
    // Nest's SYSTEM-role management agent: the engine takes Switchyard's owner and visibility only from one.
    expect((await call(owner, 'POST', '/api/agents', { name: 'NestSystem', agentRole: 'SYSTEM', modelId: 'test', workspacePath: join(dir, 'NestSystem'), desiredState: 'STOPPED' })).status).toBe(201);
    // A: Pip's chat, with mate as a member. C: Pom's chat, the owner's alone.
    a = await chat('A', [{ type: 'AGENT', id: 'Pip' }, { type: 'HUMAN', id: 'mate' }]);
    c = await chat('C', [{ type: 'AGENT', id: 'Pom' }]);
    vi.spyOn(console, 'warn').mockImplementation(line => { logs.push(String(line)); });
    vi.spyOn(console, 'error').mockImplementation(line => { logs.push(String(line)); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    product.store.close(); engine.db.close(); rmSync(dir, { recursive: true, force: true });
  });

  it("lists an agent's recurring schedule as set by the agent", async () => {
    const s = await agentSchedule('0 9 * * 1');
    expect(s).toMatchObject({ createdByType: 'AGENT', createdById: 'Pip' });
    const { schedules } = await list(mate);
    expect(schedules).toEqual([expect.objectContaining({
      id: s.id, channelId: a, agent: 'Pip', source: 'agent', setBy: 'Pip', createdBy: 'Pip', prompt: 'Post the standup',
      rule: WEEKLY, timezone: 'UTC', on: true, nextAt: MON_0900, pausedReason: null, lastRun: null, chatTitle: 'A',
      canEdit: true, canManage: true,
    })]);
    // Pom's chat is the owner's alone: mate sees nothing of it.
    await agentSchedule('0 9 * * 1', 'Pom', c);
    expect((await list(mate)).schedules.map(v => v.id)).toEqual([s.id]);
    expect((await list(owner)).schedules).toHaveLength(2);
  });

  it('lists an unmappable cron as a cron rule', async () => {
    const s = await agentSchedule('*/7 9-17 * * 1-5');
    const [view] = (await list(owner)).schedules;
    expect(view).toMatchObject({ id: s.id, rule: { kind: 'cron', expression: '*/7 9-17 * * 1-5', timezone: 'UTC' }, source: 'agent' });
  });

  it('lists a canvas schedule as its creator entered it; only the creator edits it, any member manages it', async () => {
    const s = await canvasSchedule(owner, 'owner');
    expect(s).toMatchObject({ createdByType: 'HUMAN', createdById: ownerId });
    expect((await list(owner)).schedules).toEqual([expect.objectContaining({
      id: s.id, source: 'canvas', setBy: 'owner', createdBy: ownerId, prompt: 'Recap the week', rule: WEEKLY, canEdit: true, canManage: true,
    })]);
    expect((await list(mate)).schedules).toEqual([expect.objectContaining({ id: s.id, canEdit: false, canManage: true })]);
  });

  it('derives the newest run from engine fires', async () => {
    const mine = await canvasSchedule(owner, 'owner');
    const agents = await agentSchedule('0 9 * * 1');
    await fire(MON_0900);
    at(MON_0900 + MIN);
    await turnStarted(a);
    at(MON_0900 + 5 * MIN);
    const first = (await triggers(a)).filter(t => t.payload.scheduleId === mine.id);
    expect(first).toEqual([expect.objectContaining({ source: 'system:scheduler', createdAt: MON_0900 })]);
    // The engine merges payload.nest into the run.
    expect(first[0].payload).toMatchObject({ nest: { setBy: 'owner' }, text: RUN_TEXT });
    const byId = async (h: H) => new Map((await list(h)).schedules.map(v => [v.id, v]));
    expect((await byId(owner)).get(mine.id)).toMatchObject({
      nextAt: MON_0900 + WEEK,
      lastRun: { id: first[0].id, eventId: first[0].id, scheduleId: mine.id, status: 'started', kind: 'scheduled', dueAt: MON_0900, reason: null },
    });
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([]);

    // The next week, no turn: inside the grace it still shows last week's run; after it, missed.
    running();
    await fire(MON_0900 + WEEK);
    await relogin();
    at(MON_0900 + WEEK + 5 * MIN);
    expect((await byId(owner)).get(mine.id)?.lastRun).toMatchObject({ id: first[0].id, status: 'started' });
    at(MON_0900 + WEEK + 11 * MIN);
    // The engine keeps createdAt strictly increasing, so runs fired in one tick are a millisecond apart.
    const second = (await triggers(a)).filter(t => t.createdAt >= MON_0900 + WEEK);
    const runOf = (id: string) => second.find(t => t.payload.scheduleId === id)!;
    expect((await byId(owner)).get(mine.id)?.lastRun).toMatchObject({ id: runOf(mine.id).id, status: 'missed', reason: 'no turn started', dueAt: MON_0900 + WEEK });

    // A canvas schedule's missed run goes to its creator; an agent's to every member who can manage it.
    const missed = (items: FlowNeed[]) => items.filter(n => n.kind === 'missed').map(n => n.key).sort();
    expect(missed(await needs(owner))).toEqual([`missed:${runOf(mine.id).id}`, `missed:${runOf(agents.id).id}`].sort());
    expect(missed(await needs(mate))).toEqual([`missed:${runOf(agents.id).id}`]);
    expect((await needs(owner)).find(n => n.key === `missed:${runOf(mine.id).id}`)).toMatchObject({
      channelId: a, from: 'Pip', at: MON_0900 + WEEK, short: 'Missed run · no turn started', chatTitle: 'A',
      gate: { kind: 'missed', scheduleId: mine.id, runId: runOf(mine.id).id },
    });

    // A turn within the day makes it late; the item goes.
    at(MON_0900 + WEEK + 30 * MIN);
    await turnStarted(a);
    expect((await byId(owner)).get(mine.id)?.lastRun?.status).toBe('late');
    expect(missed(await needs(owner))).toEqual([]);
  });

  it('says why a run was missed: agent stopped, and Run now clears the item', async () => {
    const s = await canvasSchedule(owner, 'owner');
    await fire(MON_0900);
    at(MON_0900 + 11 * MIN);
    const [item] = (await needs(owner)).filter(n => n.kind === 'missed');
    expect(item).toMatchObject({ short: 'Missed run · agent stopped', reason: 'agent stopped' });
    // Run now (Task 4 posts it) is a newer run of the same schedule.
    const now = await emit('agent.scheduled.trigger', 'agent:Switchyard', a, { scheduleId: s.id, kind: 'manual', text: 'Run started by mate\n\nRecap the week', targetAgentName: 'Pip' });
    at(MON_0900 + 12 * MIN);
    await turnStarted(a);
    expect((await list(owner)).schedules[0].lastRun).toMatchObject({ id: now.id, kind: 'manual', status: 'started' });
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([]);
  });

  it('one overview request answers Needs you and the schedule list with the engine reads of one', async () => {
    await canvasSchedule(owner, 'owner');
    await fire(MON_0900);
    at(MON_0900 + 11 * MIN);
    // Warm the remembered runs, so every read below finds the same state.
    const items = await needs(owner);
    const listed = await list(owner);
    requested.length = 0; await needs(owner); const needsReads = requested.length;
    requested.length = 0; await list(owner); const listReads = requested.length;
    requested.length = 0;
    const res = await call(owner, 'GET', '/api/flows/overview');
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { needs: FlowNeed[]; schedules: { schedules: ScheduleView[]; agentMade: AgentMadeSchedule[]; triggers: unknown[] } };
    expect(items.some(n => n.kind === 'missed')).toBe(true);
    expect(body.needs).toEqual(items);
    expect(body.schedules).toEqual({ ...listed, triggers: [] });
    expect(requested.length).toBeLessThanOrEqual(Math.max(needsReads, listReads));
    expect(requested.length).toBeLessThan(needsReads + listReads);
  });

  it('an overview whose schedule read fails answers no schedule list, so the client keeps the one it shows', async () => {
    await canvasSchedule(owner, 'owner');
    before = { when: (method, url) => method === 'GET' && url.includes('/api/schedules'), answer: () => new Response(JSON.stringify({ error: 'down' }), { status: 503 }) };
    const res = await call(owner, 'GET', '/api/flows/overview');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ needs: [], schedules: null });
  });

  it('shows a schedule the engine paused when its agent left, in Needs you', async () => {
    const s = await canvasSchedule(owner, 'owner');
    expect((await unsubscribe('AGENT', 'Pip')).status).toBe(200);
    await fire(MON_0900);
    expect((await list(owner)).schedules[0]).toMatchObject({ id: s.id, on: false, nextAt: null, pausedReason: 'agent-left' });
    expect((await needs(owner)).filter(n => n.kind === 'paused')).toEqual([expect.objectContaining({
      key: `schedule-paused:${s.id}`, short: 'Schedule paused · Pip left the chat', gate: { kind: 'schedule-paused', scheduleId: s.id },
    })]);
    expect((await needs(mate)).filter(n => n.kind === 'paused')).toEqual([]);
    expect([schedulePausedWhy('access', 'Pip'), schedulePausedWhy('unavailable', 'Pip')]).toEqual(["you can't post here any more", 'this chat is no longer available']);
  });

  it('a viewer who left the chat no longer sees its items', async () => {
    const s = await canvasSchedule(mate, 'mate');
    expect(s.createdById).toBe(mateId);
    await fire(MON_0900);
    at(MON_0900 + 11 * MIN);
    expect((await needs(mate)).filter(n => n.kind === 'missed').map(n => n.gate)).toEqual([expect.objectContaining({ scheduleId: s.id })]);
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([]);
    expect((await unsubscribe('HUMAN', 'mate')).status).toBe(200);
    expect((await list(mate)).schedules).toEqual([]);
    expect((await needs(mate)).filter(n => n.kind === 'missed')).toEqual([]);
  });

  it("lists canvas one-offs and agents' own one-off events, never other Switchyard events as agent-made", async () => {
    await product.switchyard.ensure();
    const id = randomUUID();
    const rule = { kind: 'once', day: 0, time: '09:00' } as const;
    const once = await emit('agent.scheduled.trigger', 'agent:Switchyard', a, {
      kind: 'once', scheduleId: id, text: 'Scheduled run · Once · Monday 09:00 · set up by owner\n\nRecap', targetAgentName: 'Pip',
      nest: { v: 1, rule, prompt: 'Recap', setBy: 'owner' }, nestSwitchyard: { kind: 'run', setBy: ownerId },
    }, { deliverAt: MON_0900, idempotencyKey: `nest:once:${id}:${MON_0900}` });
    const pom = await emit('agent.scheduled.trigger', 'agent:Pom', c, { text: 'Check the build', targetAgentName: 'Pom' }, { deliverAt: MON_0900 + 60 * MIN });
    const pip = await emit('agent.scheduled.trigger', 'agent:Pip', a, { text: 'Follow up', targetAgentName: 'Pip' }, { deliverAt: MON_0900 + 120 * MIN });
    const mine = await list(owner);
    expect(mine.schedules).toEqual([expect.objectContaining({
      id, source: 'once', rule, prompt: 'Recap', agent: 'Pip', setBy: 'owner', createdBy: ownerId, on: true, nextAt: MON_0900,
      canEdit: true, canManage: true, lastRun: null,
    })]);
    expect(mine.agentMade).toEqual(expect.arrayContaining([
      { eventId: pom.id, channelId: c, agent: 'Pom', at: MON_0900 + 60 * MIN, text: 'Check the build' },
      { eventId: pip.id, channelId: a, agent: 'Pip', at: MON_0900 + 120 * MIN, text: 'Follow up' },
    ]));
    expect(mine.agentMade).toHaveLength(2);
    expect((await list(mate)).agentMade).toEqual([{ eventId: pip.id, channelId: a, agent: 'Pip', at: MON_0900 + 120 * MIN, text: 'Follow up' }]);
    expect((await list(mate)).schedules).toEqual([expect.objectContaining({ id, canEdit: false, canManage: true })]);

    // Once it fires it leaves the list; a missed run stays in its creator's Needs you for a day.
    at(MON_0900 + 11 * MIN);
    expect((await list(owner)).schedules).toEqual([]);
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([expect.objectContaining({
      key: `missed:${once.id}`, at: MON_0900, short: 'Missed run · agent stopped', gate: { kind: 'missed', scheduleId: id, runId: once.id },
    })]);
    expect((await needs(mate)).filter(n => n.kind === 'missed')).toEqual([]);
    at(MON_0900 + 25 * 60 * MIN);
    await relogin();
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([]);
  });

  it('keeps prompts out of the log', async () => {
    const s = await create(owner, {});
    await fire(MON_0900);
    at(MON_0900 + 11 * MIN);
    await list(owner); await needs(owner);
    expect((await patch(owner, s.id, { prompt: 'Recap the week again', version: s.version })).status).toBe(200);
    expect((await call(mate, 'POST', `/api/flows/schedules/${s.id}/run`)).status).toBe(201);
    expect(logs.join('\n')).not.toContain('Recap the week');
  });

  it("finds a schedule's newest run however many runs another schedule in the chat posts after it", async () => {
    const daily = await canvasSchedule(owner, 'owner', {
      cronExpression: '0 9 * * *', payload: { nest: { v: 1, rule: { kind: 'daily', time: '09:00' }, setBy: 'owner' } },
    });
    await fire(MON_0900);
    at(MON_0900 + MIN);
    await turnStarted(a);
    // A 5-minute schedule's runs (the engine scheduler's), well over one 200-row page, all after the daily's run.
    for (let i = 0; i < 210; i++) {
      await emit('agent.scheduled.trigger', 'system:scheduler', a, { scheduleId: 'every-five', scheduledFor: MON_0900 + 2 * MIN + i, text: 'x', targetAgentName: 'Pip' });
    }
    at(MON_0900 + 30 * MIN);
    const [view] = (await list(owner)).schedules;
    expect(view).toMatchObject({ id: daily.id, lastRun: { status: 'started', dueAt: MON_0900 } });
  }, 30_000);

  it('sees the turn of a new run however many turns follow an old run in the chat', async () => {
    const weekly = await canvasSchedule(owner, 'owner');
    const hourly = await canvasSchedule(owner, 'owner', {
      cronExpression: '0 10 * * *', payload: { nest: { v: 1, rule: { kind: 'daily', time: '10:00' }, setBy: 'owner' } },
    });
    await fire(MON_0900);
    at(MON_0900 + MIN);
    // The weekly run's turn, then a busy hour: more turns than one 1000-row page.
    for (let i = 0; i < 1005; i++) await turnStarted(a);
    await fire(MON_0900 + 60 * MIN);
    at(MON_0900 + 61 * MIN);
    await turnStarted(a);
    at(MON_0900 + 75 * MIN);
    const views = new Map((await list(owner)).schedules.map(v => [v.id, v]));
    expect(views.get(weekly.id)?.lastRun).toMatchObject({ status: 'started', dueAt: MON_0900 });
    expect(views.get(hourly.id)?.lastRun).toMatchObject({ status: 'started', dueAt: MON_0900 + 60 * MIN });
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toEqual([]);
  }, 60_000);

  it('reads a settled run once: later polls take it from memory', async () => {
    await canvasSchedule(owner, 'owner');
    await fire(MON_0900);
    at(MON_0900 + MIN);
    await turnStarted(a);
    at(MON_0900 + 5 * MIN);
    const reads = () => requested.filter(u => u.includes('type=agent.turn.started') || u.includes('source=system%3Ascheduler')).length;
    expect((await list(owner)).schedules[0].lastRun?.status).toBe('started');
    const first = reads();
    expect(first).toBeGreaterThan(0);
    expect((await list(owner)).schedules[0].lastRun?.status).toBe('started');
    expect(reads()).toBe(first);
  });

  it('finds a Run now older than a day on a schedule that never fired', async () => {
    const s = await canvasSchedule(owner, 'owner', {
      cronExpression: '0 9 1 * *', payload: { nest: { v: 1, rule: { kind: 'monthly', dom: 1, time: '09:00' }, setBy: 'owner' } },
    });
    const now = await emit('agent.scheduled.trigger', 'agent:Switchyard', a, { scheduleId: s.id, kind: 'manual', text: 'Run started by owner\n\nRecap the week', targetAgentName: 'Pip' });
    at(MON_0800 + MIN);
    await turnStarted(a);
    at(MON_0800 + 3 * 24 * 60 * MIN);
    await relogin();
    expect((await list(owner)).schedules[0].lastRun).toMatchObject({ id: now.id, kind: 'manual', status: 'started' });
  });

  it('creates a weekly schedule on the engine', async () => {
    const view = await create(owner, {});
    const [made, ...rest] = await rows();
    expect(rest).toEqual([]);
    expect(made).toMatchObject({
      id: view.id, channelId: a, targetAgentName: 'Pip', cronExpression: '0 9 * * 1', timezone: 'UTC', name: 'Recap the week',
      createdByType: 'HUMAN', createdById: ownerId, misfirePolicy: 'FIRE_ONCE', status: 'ACTIVE', nextFireAt: MON_0900,
      payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } },
    });
    // The prompt lives once, in the run text.
    expect(made.payload.nest).not.toHaveProperty('prompt');
    expect(made.text).toBe(RUN_TEXT);
    expect(made.text.split('\n')[0]).toBe('Scheduled run · Every Monday at 09:00 · set up by owner');
    expect(view).toMatchObject({
      id: made.id, source: 'canvas', channelId: a, agent: 'Pip', prompt: 'Recap the week', rule: WEEKLY, timezone: 'UTC', on: true,
      nextAt: MON_0900, createdBy: ownerId, setBy: 'owner', chatTitle: 'A', canEdit: true, canManage: true, lastRun: null, pausedReason: null,
    });
    expect((await list(mate)).schedules).toEqual([expect.objectContaining({ id: made.id, version: view.version, canEdit: false, canManage: true })]);
    const [note, ...more] = await notes(a);
    expect(more).toEqual([]);
    expect(note.payload).toMatchObject({ text: 'Scheduled · Every Monday at 09:00 · Pip', targetAgentName: 'Switchyard', nestSwitchyard: { kind: 'note', setBy: ownerId, scheduleId: made.id } });
    // No booked event: the engine fires it.
    expect(await triggers(a)).toEqual([]);

    // Refused: a chat the viewer cannot post in, an agent not in the chat, the service agent, an unknown time zone.
    await create(mate, { channelId: c, agent: 'Pom' }, 403);
    expect((await create(owner, { agent: 'Pom' }, 409)).error).toBe('Add Pom to the chat first');
    await create(owner, { agent: 'Switchyard' }, 400);
    await create(owner, { timezone: 'Mars/Olympus' }, 400);
    expect(await rows()).toHaveLength(1);
  });

  it('refuses a 45 minute interval', async () => {
    const res = await create(owner, { rule: { kind: 'interval', mins: 45 } }, 400);
    expect(res.error).toContain('Repeat every 5, 10, 15, 20 or 30 minutes');
    expect(await rows()).toEqual([]);
    // An allowed one lands on the clock.
    await create(owner, { rule: { kind: 'interval', mins: 120 } });
    expect((await rows())[0]).toMatchObject({ cronExpression: '0 */2 * * *', text: expect.stringMatching(/^Scheduled run · Every 2 hours · set up by owner\n\n/) });
  });

  it('enforces the per-chat limit', async () => {
    // An agent's own schedule does not count; a pending canvas one-off does.
    await agentSchedule('0 9 * * 1');
    await create(owner, { rule: { kind: 'once', day: 2, time: '09:00' } });
    for (let i = 0; i < 9; i++) await create(i % 2 ? owner : mate, { rule: { kind: 'daily', time: `1${i}:00` } });
    // 400, as before schedules moved to the engine (and as the webhook limit): the bottom box reads it by status and text.
    const refused = await create(owner, {}, 400);
    expect(refused.error).toBe('A chat can have at most 10 schedules');
    expect(await rows()).toHaveLength(10);
    // Another chat has room.
    await create(owner, { channelId: c, agent: 'Pom' });
  });

  it('enforces the per-creator limit', async () => {
    // 99 canvas schedules of the owner's (with payload.nest), made on the engine directly across chats Nest has no
    // limit on, and one made on the engine's own page (no payload.nest), which is not the canvas's and does not count.
    const rooms = await Promise.all(Array.from({ length: 10 }, (_, i) => chat(`R${i}`, [{ type: 'AGENT', id: 'Pom' }])));
    for (const [r, room] of rooms.entries()) for (let i = 0; i < 10; i++) {
      const nest = r === 0 && i === 0 ? {} : { payload: { nest: { v: 1, rule: { kind: 'daily', time: `09:0${i}` }, setBy: 'owner' } } };
      const res = await call(owner, 'POST', '/api/schedules', { channelId: room, targetAgentName: 'Pom', cronExpression: `${i} 9 * * *`, timezone: 'UTC', text: 'x', ...nest });
      expect(res.status).toBe(201);
    }
    await create(owner, {});
    expect((await create(owner, {}, 400)).error).toBe('You can have at most 100 schedules');
    // Someone else's are not counted against them.
    await create(mate, {});
  }, 30_000);

  it('a once schedule is one delayed Switchyard trigger', async () => {
    const id = randomUUID();
    // Monday 11:00 in Sofia (UTC+2 in November) is 09:00 UTC.
    const rule = { kind: 'once', day: 0, time: '11:00' } as const;
    const view = await create(owner, { id, rule, timezone: 'Europe/Sofia' });
    expect(await rows()).toEqual([]);
    const [trigger, ...rest] = await triggers(a);
    expect(rest).toEqual([]);
    expect(trigger).toMatchObject({ source: 'agent:Switchyard', status: 'PENDING', deliverAt: MON_0900, idempotencyKey: `nest:once:${id}:${MON_0900}` });
    expect(trigger.payload).toEqual({
      kind: 'once', scheduleId: id, text: 'Scheduled run · Once · Monday 11:00 · set up by owner\n\nRecap the week', targetAgentName: 'Pip',
      nest: { v: 1, rule, setBy: 'owner', timezone: 'Europe/Sofia' },
      nestSwitchyard: { kind: 'run', setBy: ownerId, scheduleId: id },
    });
    expect(view).toMatchObject({ id, source: 'once', rule, timezone: 'Europe/Sofia', nextAt: MON_0900, createdBy: ownerId, setBy: 'owner', canEdit: true, canManage: true, lastRun: null });
    expect((await list(owner)).schedules).toEqual([expect.objectContaining({ id, source: 'once', timezone: 'Europe/Sofia' })]);
    // A retry of the same request answers 200 and books nothing more; the same id with other settings is refused.
    await create(owner, { id, rule, timezone: 'Europe/Sofia' }, 200);
    expect((await create(owner, { id, rule, timezone: 'Europe/Sofia', prompt: 'Other' }, 409)).error).toBe('Schedule ID already used');
    expect(await triggers(a)).toHaveLength(1);
    expect(await notes(a)).toHaveLength(1);
  });

  it("only the creator edits a canvas schedule; any poster edits an agent's", async () => {
    const s = await create(owner, {});
    const refused = await patch(mate, s.id, { prompt: 'Mine now', version: s.version });
    expect(refused.status).toBe(403);
    const edited = await patch(owner, s.id, { prompt: 'Recap the month', rule: { kind: 'daily', time: '18:00' }, version: s.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await edited.json()).toMatchObject({ id: s.id, prompt: 'Recap the month', rule: { kind: 'daily', time: '18:00' }, nextAt: Date.UTC(2026, 10, 16, 18), setBy: 'owner' });
    expect(await row(s.id)).toMatchObject({
      cronExpression: '0 18 * * *', name: 'Recap the month', text: 'Scheduled run · Every day at 18:00 · set up by owner\n\nRecap the month',
      createdByType: 'HUMAN', createdById: ownerId, payload: { nest: { v: 1, rule: { kind: 'daily', time: '18:00' }, setBy: 'owner' } },
    });
    // An agent not in the chat is refused.
    const fresh = (await list(owner)).schedules.find(v => v.id === s.id)!;
    expect(await (await patch(owner, s.id, { agent: 'Pom', version: fresh.version })).json()).toEqual({ error: 'Add Pom to the chat first' });

    const agents = await agentSchedule('0 9 * * 1');
    const seen = (await list(mate)).schedules.find(v => v.id === agents.id)!;
    const byMate = await patch(mate, agents.id, { prompt: 'Post the standup now', rule: { kind: 'daily', time: '10:00' }, version: seen.version });
    expect(byMate.status, await byMate.clone().text()).toBe(200);
    expect(await byMate.json()).toMatchObject({ source: 'agent', setBy: 'Pip', prompt: 'Post the standup now', canEdit: true });
    expect(await row(agents.id)).toMatchObject({
      createdByType: 'AGENT', createdById: 'Pip', cronExpression: '0 10 * * *', text: 'Scheduled run · Every day at 10:00 · set up by Pip\n\nPost the standup now',
      payload: { nest: { v: 1, rule: { kind: 'daily', time: '10:00' }, setBy: 'Pip' } },
    });

    // A schedule in a chat the viewer cannot read is not found.
    const pom = await create(owner, { channelId: c, agent: 'Pom' });
    expect((await patch(mate, pom.id, { on: false, version: 0 })).status).toBe(404);
    expect((await call(mate, 'DELETE', `/api/flows/schedules/${pom.id}?version=0`)).status).toBe(404);
    expect((await call(mate, 'POST', `/api/flows/schedules/${pom.id}/run`)).status).toBe(404);
    expect((await patch(owner, randomUUID(), { on: false, version: 0 })).status).toBe(404);
  });

  it('stale edit version answers 409 with current', async () => {
    const s = await create(owner, {});
    const first = await patch(owner, s.id, { prompt: 'Recap the month', version: s.version });
    expect(first.status).toBe(200);
    const moved = (await first.json()) as ScheduleView;
    expect(moved.version).not.toBe(s.version);
    const stale = await patch(owner, s.id, { prompt: 'Recap the year', version: s.version });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: 'Schedule changed', current: expect.objectContaining({ id: s.id, prompt: 'Recap the month', version: moved.version }) });
    expect((await row(s.id))?.text).toMatch(/\n\nRecap the month$/);
  });

  it('edit retries once when only the engine version moved', async () => {
    const s = await create(owner, {});
    at(MON_0900);
    // The engine fires the run (raising its version) after Nest read the schedule and before it writes.
    before = { when: (method, url) => method === 'PATCH' && url.includes('/api/schedules/'), run: () => engine.recurringScheduler.tick() };
    const edited = await patch(owner, s.id, { prompt: 'Recap the month', version: s.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(requested.filter(r => r.startsWith('PATCH') && r.includes('/api/schedules/'))).toHaveLength(2);
    expect((await triggers(a)).filter(t => t.source === 'system:scheduler')).toHaveLength(1);
    expect(await row(s.id)).toMatchObject({ version: 3, text: expect.stringMatching(/\n\nRecap the month$/) });

    // Someone else's edit in the same gap is a conflict, answered with what they saved.
    const current = (await edited.json()) as ScheduleView;
    before = {
      when: (method, url) => method === 'PATCH' && url.includes('/api/schedules/'),
      run: () => call(mate, 'PATCH', `/api/schedules/${s.id}`, { text: 'Scheduled run · Every Monday at 09:00 · set up by owner\n\nTheirs' }),
    };
    const lost = await patch(owner, s.id, { prompt: 'Mine', version: current.version });
    expect(lost.status).toBe(409);
    expect(await lost.json()).toMatchObject({ error: 'Schedule changed', current: { id: s.id, prompt: 'Theirs' } });
    expect((await row(s.id))?.text).toMatch(/\n\nTheirs$/);
  });

  it('editing a fired one-off answers 409 and posts nothing', async () => {
    const id = randomUUID();
    const once = await create(owner, { id, rule: { kind: 'once', day: 0, time: '09:00' } });
    // It fires between Nest's read and its delete.
    before = { when: (method, url) => method === 'DELETE' && url.includes('/api/events/'), run: async () => at(MON_0900 + MIN) };
    const raced = await patch(owner, id, { prompt: 'Recap the month', version: once.version });
    expect(raced.status).toBe(409);
    expect(await raced.json()).toEqual({ error: 'Schedule changed', current: null });
    // Later, once it has fired, even with a stale version.
    const late = await patch(owner, id, { prompt: 'Recap the month', version: once.version + 1 });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: 'Schedule changed', current: null });
    const [trigger, ...rest] = await triggers(a);
    expect(rest).toEqual([]);
    expect(trigger.payload.text).toMatch(/\n\nRecap the week$/);
  });

  it('edits a pending one-off by reposting it under the same id', async () => {
    const id = randomUUID();
    const once = await create(owner, { id, rule: { kind: 'once', day: 0, time: '09:00' } });
    const edited = await patch(owner, id, { prompt: 'Recap the month', rule: { kind: 'once', day: 1, time: '09:00' }, version: once.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    const moved = (await edited.json()) as ScheduleView;
    expect(moved).toMatchObject({ id, source: 'once', prompt: 'Recap the month', nextAt: MON_0900 + 24 * 60 * MIN });
    const [trigger, ...rest] = await triggers(a);
    expect(rest).toEqual([]);
    expect(trigger).toMatchObject({ deliverAt: MON_0900 + 24 * 60 * MIN, idempotencyKey: `nest:once:${id}:${MON_0900 + 24 * 60 * MIN}`, payload: { scheduleId: id, text: expect.stringMatching(/\n\nRecap the month$/) } });
    expect(trigger.payload.nest).not.toHaveProperty('prompt');
    // A prompt-only edit keeps the time and the key.
    const again = await patch(owner, id, { prompt: 'Recap the year', version: moved.version });
    expect(again.status, await again.clone().text()).toBe(200);
    expect((await triggers(a)).map(t => [t.deliverAt, String(t.payload.text).split('\n\n')[1]])).toEqual([[MON_0900 + 24 * 60 * MIN, 'Recap the year']]);
  });

  it('switches a schedule between repeating and one-off', async () => {
    const s = await create(owner, {});
    const once = await patch(owner, s.id, { rule: { kind: 'once', day: 1, time: '09:00' }, version: s.version });
    expect(once.status, await once.clone().text()).toBe(200);
    const asOnce = (await once.json()) as ScheduleView;
    expect(asOnce).toMatchObject({ id: s.id, source: 'once', nextAt: MON_0900 + 24 * 60 * MIN, prompt: 'Recap the week', setBy: 'owner' });
    expect(await rows()).toEqual([]);
    expect((await triggers(a)).map(t => t.idempotencyKey)).toEqual([`nest:once:${s.id}:${MON_0900 + 24 * 60 * MIN}`]);

    const back = await patch(owner, s.id, { rule: { kind: 'daily', time: '18:00' }, version: asOnce.version });
    expect(back.status, await back.clone().text()).toBe(200);
    const asDaily = (await back.json()) as ScheduleView;
    expect(asDaily).toMatchObject({ source: 'canvas', rule: { kind: 'daily', time: '18:00' }, nextAt: Date.UTC(2026, 10, 16, 18), setBy: 'owner' });
    expect(await triggers(a)).toEqual([]);
    expect((await rows()).map(r => [r.id, r.cronExpression])).toEqual([[asDaily.id, '0 18 * * *']]);

    // An agent's schedule stays the agent's: it cannot become a canvas one-off.
    const agents = await agentSchedule('0 9 * * 1');
    const seen = (await list(owner)).schedules.find(v => v.id === agents.id)!;
    expect((await patch(owner, agents.id, { rule: { kind: 'once', day: 1, time: '09:00' }, version: seen.version })).status).toBe(400);
  });

  it('resume clears both pause marks', async () => {
    const s = await create(owner, {});
    // The engine paused it when Pip left (lastError), and Nest marked it too (payload.nest.paused, and a tick flag).
    expect((await unsubscribe('AGENT', 'Pip')).status).toBe(200);
    await fire(MON_0900);
    const paused = (await row(s.id))!;
    expect(paused).toMatchObject({ status: 'PAUSED', lastError: expect.stringContaining('no longer an active AGENT participant') });
    engine.db.prepare('UPDATE recurring_schedules SET payload_json=? WHERE id=?')
      .run(JSON.stringify({ ...paused.payload, nest: { ...(paused.payload.nest as object), paused: 'access' } }), s.id);
    product.schedules.flags.set(s.id, 'access');
    await relogin();
    expect((await list(owner)).schedules[0]).toMatchObject({ on: false, pausedReason: 'access' });
    // Resuming without the agent in the chat is refused.
    expect(await (await patch(mate, s.id, { on: true, version: 0 })).json()).toEqual({ error: 'Add Pip to the chat first' });
    expect((await call(owner, 'POST', `/api/channels/${a}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'Pip' })).status).toBe(200);
    const resumed = await patch(mate, s.id, { on: true, version: 0 });
    expect(resumed.status, await resumed.clone().text()).toBe(200);
    expect(await resumed.json()).toMatchObject({ on: true, pausedReason: null, nextAt: MON_0900 + WEEK });
    const after = (await row(s.id))!;
    expect(after).toMatchObject({ status: 'ACTIVE', payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } } });
    expect(after.lastError).toBeUndefined();
    expect(after.payload.nest).not.toHaveProperty('paused');
    expect(product.schedules.flags.has(s.id)).toBe(false);

    // A member pauses with any version; a one-off cannot be paused.
    const off = await patch(mate, s.id, { on: false, version: 12345 });
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ on: false, nextAt: null, pausedReason: null });
    expect((await row(s.id))?.status).toBe('PAUSED');
    const once = await create(owner, { rule: { kind: 'once', day: 2, time: '09:00' } });
    const refused = await patch(owner, once.id, { on: false, version: once.version });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "One-off runs can't be paused; delete it instead" });
  });

  it('pauses a schedule whose creator can no longer post in the chat', async () => {
    const s = await canvasSchedule(mate, 'mate');
    await product.schedules.tick();
    expect((await row(s.id))?.status).toBe('ACTIVE');
    // An archived chat still reads for its members, so the creator sees the item; a member who left would see nothing.
    expect((await call(owner, 'POST', `/api/channels/${a}/archive`)).status).toBe(200);
    await product.schedules.tick();
    expect(await row(s.id)).toMatchObject({ status: 'PAUSED', payload: { nest: { v: 1, rule: WEEKLY, setBy: 'mate', paused: 'access' } } });
    expect(product.schedules.flags.has(s.id)).toBe(false);
    expect((await list(owner)).schedules[0]).toMatchObject({ on: false, pausedReason: 'access' });
    expect((await needs(mate)).map(n => n.key)).toContain(`schedule-paused:${s.id}`);
    expect(logs.filter(l => l.includes(s.id))).toEqual([]);
  });

  it('pauses a schedule whose creator left the chat, and the creator gets no Needs you item', async () => {
    const s = await canvasSchedule(mate, 'mate');
    expect((await unsubscribe('HUMAN', 'mate')).status).toBe(200);
    await product.schedules.tick();
    expect(await row(s.id)).toMatchObject({ status: 'PAUSED', payload: { nest: { paused: 'access' } } });
    expect(product.schedules.flags.has(s.id)).toBe(false);
    // The creator can no longer view the chat, so nothing of it reaches them; the owner (not the creator) has no item either.
    expect((await needs(mate)).map(n => n.key)).not.toContain(`schedule-paused:${s.id}`);
    expect((await list(mate)).schedules).toEqual([]);
    expect((await needs(owner)).map(n => n.key)).not.toContain(`schedule-paused:${s.id}`);
  });

  // The engine deletes a chat's schedules with the chat, so a schedule whose chat is gone cannot be reached through
  // it; the `unavailable` reason is checked against a snapshot that lacks the chat.
  it('reasons unavailable when the chat is missing from the snapshot', async () => {
    const s = await canvasSchedule(mate, 'mate');
    const ctx = { access: async () => ({ post: true }), channels: async () => new Map(), humans: async () => new Map([[mateId, { id: mateId, username: 'mate' }]]) };
    expect(await schedulePauseReason(s, ctx)).toBe('unavailable');
  });

  it('logs a failed check once per schedule and again after it recovers', async () => {
    const s = await canvasSchedule(mate, 'mate');
    expect((await unsubscribe('HUMAN', 'mate')).status).toBe(200);
    const fail = { when: (m: string, u: string) => m === 'PATCH' && u.includes('/api/schedules/'), answer: () => { throw new TypeError('network'); } };
    before = fail; await product.schedules.tick();
    before = fail; await product.schedules.tick();
    expect(logs.filter(l => l.includes(s.id))).toEqual([`[flows] schedule ${s.id} check failed: EngineUnreachableError`]);
    before = fail; await product.schedules.tick();
    expect(logs.filter(l => l.includes(s.id))).toHaveLength(1);
    await product.schedules.tick();
    expect((await row(s.id))?.status).toBe('PAUSED');
  });

  it('logs once per tick when the shared reads fail', async () => {
    await canvasSchedule(mate, 'mate');
    before = { when: (m, u) => m === 'GET' && u.includes('includeArchived=1'), answer: () => { throw new TypeError('network'); } };
    await product.schedules.tick();
    expect(logs.filter(l => l.includes('schedule check skipped'))).toEqual(['[flows] schedule check skipped: EngineUnreachableError']);
  });

  it('cancels events booked before the upgrade', async () => {
    const id = randomUUID();
    await create(owner, { id, rule: { kind: 'once', day: 0, time: '11:00' }, timezone: 'UTC' });
    const [future] = await triggers(a);
    const queue = (eventId: string) => product.store.db.prepare('INSERT INTO product_schedule_cancels(event_id) VALUES (?)').run(eventId);
    queue(future.id);
    queue('gone-event');
    await product.schedules.tick();
    expect((await triggers(a)).map(e => e.id)).not.toContain(future.id);
    expect(product.store.schedules.pendingCancels()).toEqual([]);
    expect(logs.join('\n')).not.toContain(future.id);
  });

  it('keeps a queued cancel when the engine cannot be reached', async () => {
    product.store.db.prepare('INSERT INTO product_schedule_cancels(event_id) VALUES (?)').run('e-keep');
    before = { when: (m, u) => m === 'DELETE' && u.includes('/api/events/'), answer: () => { throw new TypeError('network'); } };
    await product.schedules.tick();
    expect(product.store.schedules.pendingCancels()).toEqual(['e-keep']);
  });

  it('pauses a schedule whose creator is gone from the engine as access', async () => {
    const s = await canvasSchedule(owner, 'owner', { payload: { nest: { v: 1, rule: WEEKLY, setBy: 'owner' } } });
    engine.db.prepare('UPDATE recurring_schedules SET created_by_id=? WHERE id=?').run('no-such-human', s.id);
    await product.schedules.tick();
    expect((await row(s.id))?.payload.nest).toMatchObject({ paused: 'access' });
  });

  it('refused pause flags the schedule', async () => {
    const s = await canvasSchedule(mate, 'mate');
    // Without its agent in the chat the engine refuses any change to the schedule (400), and the creator has left too.
    expect((await unsubscribe('AGENT', 'Pip')).status).toBe(200);
    expect((await unsubscribe('HUMAN', 'mate')).status).toBe(200);
    await product.schedules.tick();
    expect((await row(s.id))?.status).toBe('ACTIVE');
    expect(product.schedules.flags.get(s.id)).toBe('access');
    expect((await list(owner)).schedules[0]).toMatchObject({ on: true, pausedReason: 'access' });
    const mine = logs.filter(l => l.includes(s.id));
    expect(mine).toEqual([`[flows] schedule ${s.id} could not be paused: engine status 400`]);
    await product.schedules.tick();
    expect(logs.filter(l => l.includes(s.id))).toEqual(mine);
    expect(logs.join('\n')).not.toContain('Recap the week');
    // Once the reason no longer holds the flag goes.
    expect((await call(owner, 'POST', `/api/channels/${a}/subscribe`, { subscriberType: 'HUMAN', subscriberId: 'mate' })).status).toBe(200);
    await product.schedules.tick();
    expect(product.schedules.flags.has(s.id)).toBe(false);
  });

  it('skips agent-made schedules', async () => {
    const s = await agentSchedule('0 9 * * 1');
    expect((await unsubscribe('HUMAN', 'mate')).status).toBe(200);
    await product.schedules.tick();
    expect((await row(s.id))?.status).toBe('ACTIVE');
    expect(product.schedules.flags.size).toBe(0);
  });

  it('the tick books nothing and reads schedules once', async () => {
    await canvasSchedule(mate, 'mate');
    const before = (await triggers(a)).length;
    requested.length = 0;
    await product.schedules.tick();
    expect((await triggers(a)).length).toBe(before);
    expect(requested.filter(r => r === 'GET http://engine/api/schedules')).toHaveLength(1);
    expect(requested.filter(r => r.startsWith('POST') && r.includes('/events'))).toEqual([]);
  });

  it('delete removes the engine row', async () => {
    const s = await create(owner, {});
    const once = await create(owner, { rule: { kind: 'once', day: 2, time: '09:00' } });
    expect((await call(mate, 'DELETE', `/api/flows/schedules/${s.id}?version=0`)).status).toBe(204);
    expect(await rows()).toEqual([]);
    expect((await call(mate, 'DELETE', `/api/flows/schedules/${once.id}`)).status).toBe(204);
    expect(await triggers(a)).toEqual([]);
    expect((await list(owner)).schedules).toEqual([]);
    expect((await call(mate, 'DELETE', `/api/flows/schedules/${s.id}?version=0`)).status).toBe(404);
  });

  it('Run now posts a manual trigger and clears the missed item', async () => {
    const s = await create(owner, {});
    const onceId = randomUUID();
    await create(owner, { id: onceId, prompt: 'Recap the day', rule: { kind: 'once', day: 0, time: '09:00' } });
    await fire(MON_0900);
    at(MON_0900 + 11 * MIN);
    const missed = async () => (await needs(owner)).filter(n => n.kind === 'missed').map(n => n.gate);
    expect(await missed()).toEqual(expect.arrayContaining([
      expect.objectContaining({ scheduleId: s.id }), expect.objectContaining({ scheduleId: onceId }),
    ]));

    const res = await call(mate, 'POST', `/api/flows/schedules/${s.id}/run`);
    expect(res.status, await res.clone().text()).toBe(201);
    const { runId } = (await res.json()) as { runId: string };
    const now = (await triggers(a)).find(t => t.id === runId)!;
    expect(now).toMatchObject({ source: 'agent:Switchyard', channelId: a });
    expect(now.deliverAt ?? null).toBeNull();
    expect(now.payload).toEqual({
      scheduleId: s.id, kind: 'manual', text: 'Run started by mate\n\nRecap the week', targetAgentName: 'Pip',
      nestSwitchyard: { kind: 'run', setBy: mateId, scheduleId: s.id },
    });
    // The fired one-off's Run now reposts its prompt.
    const again = await call(owner, 'POST', `/api/flows/schedules/${onceId}/run`);
    expect(again.status, await again.clone().text()).toBe(201);
    const rerunId = ((await again.json()) as { runId: string }).runId;
    const rerun = (await triggers(a)).find(t => t.id === rerunId)!;
    expect(rerun.payload).toMatchObject({ scheduleId: onceId, kind: 'manual', text: 'Run started by owner\n\nRecap the day', targetAgentName: 'Pip' });

    // Both items go at once, with no turn: the newer runs supersede the missed ones.
    expect(await missed()).toEqual([]);
    // No turn ever starts: after its grace the Run now is missed itself.
    at(MON_0900 + 22 * MIN);
    expect(await missed()).toEqual(expect.arrayContaining([
      { kind: 'missed', scheduleId: s.id, runId }, { kind: 'missed', scheduleId: onceId, runId: rerunId },
    ]));
    expect((await list(owner)).schedules.find(v => v.id === s.id)?.lastRun).toMatchObject({ id: runId, kind: 'manual', status: 'missed' });
  });

  it('a retried repeating POST answers the schedule it made', async () => {
    const id = randomUUID();
    const first = await create(owner, { id });
    const again = await create(owner, { id }, 200);
    expect(again).toMatchObject({ id: first.id, source: 'canvas', version: first.version });
    expect(await rows()).toHaveLength(1);
    expect((await row(first.id))?.payload).toMatchObject({ nest: { id } });
    expect(await notes(a)).toHaveLength(1);
    // An edit keeps the client id.
    expect((await patch(owner, first.id, { prompt: 'Recap the month', version: first.version })).status).toBe(200);
    expect(await row(first.id)).toMatchObject({ payload: { nest: { id } }, text: expect.stringMatching(/\n\nRecap the month$/) });
    // The id with other settings, an engine schedule's own id and a one-off's id are taken.
    expect((await create(owner, { id, prompt: 'Recap the week' }, 409)).error).toBe('Schedule ID already used');
    expect((await create(owner, { id: first.id }, 409)).error).toBe('Schedule ID already used');
    const onceId = randomUUID();
    await create(owner, { id: onceId, rule: { kind: 'once', day: 0, time: '09:00' } });
    await create(owner, { id: onceId }, 409);
    at(MON_0900 + MIN);
    await create(owner, { id: onceId, rule: { kind: 'once', day: 0, time: '09:00' } }, 409);
    expect(await rows()).toHaveLength(1);
  });

  it("edits a person's schedule made on the engine's own page as set up by them", async () => {
    const res = await call(owner, 'POST', '/api/schedules', { channelId: a, targetAgentName: 'Pip', cronExpression: '0 9 * * 1', timezone: 'UTC', text: 'Post the recap' });
    expect(res.status).toBe(201);
    const made = (await res.json()) as EngineSchedule;
    const seen = (await list(owner)).schedules.find(v => v.id === made.id)!;
    expect(seen).toMatchObject({ source: 'canvas', prompt: 'Post the recap', canEdit: true });
    const edited = await patch(owner, made.id, { prompt: 'Post the weekly recap', version: seen.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await row(made.id)).toMatchObject({
      text: 'Scheduled run · Every Monday at 09:00 · set up by owner\n\nPost the weekly recap', payload: { nest: { setBy: 'owner' } },
    });
  });

  it('tells an engine membership refusal from any other refusal', async () => {
    // Pip leaves between Nest's check and the engine's write: the engine refuses the target.
    before = { when: (method, url) => method === 'POST' && url.endsWith('/api/schedules'), run: () => unsubscribe('AGENT', 'Pip') };
    expect((await create(owner, {}, 409)).error).toBe('Add Pip to the chat first');
    expect((await call(owner, 'POST', `/api/channels/${a}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'Pip' })).status).toBe(200);
    before = {
      when: (method, url) => method === 'POST' && url.endsWith('/api/schedules'),
      answer: () => new Response(JSON.stringify({ error: 'Invalid cron/timezone: Recap the week' }), { status: 400, headers: json }),
    };
    const other = await create(owner, {}, 400);
    expect(other.error).toBe('The engine refused this schedule');
    expect(JSON.stringify(other)).not.toContain('Recap');
    expect(await rows()).toEqual([]);
  });

  it('deleting a schedule someone just deleted on the engine answers 204', async () => {
    const s = await create(owner, {});
    before = { when: (method, url) => method === 'DELETE' && url.includes('/api/schedules/'), run: () => call(owner, 'DELETE', `/api/schedules/${s.id}`) };
    expect((await call(mate, 'DELETE', `/api/flows/schedules/${s.id}`)).status).toBe(204);
    expect(await rows()).toEqual([]);
  });
  // Final review fixes.

  it("edits the prompt or agent of a cron-rule schedule and keeps its cron", async () => {
    const s = await agentSchedule('*/7 9-17 * * 1-5');
    const seen = (await list(mate)).schedules.find(v => v.id === s.id)!;
    expect(seen.rule).toEqual({ kind: 'cron', expression: '*/7 9-17 * * 1-5', timezone: 'UTC' });
    const edited = await patch(mate, s.id, { prompt: 'Post the standup at noon', version: seen.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await edited.json()).toMatchObject({ prompt: 'Post the standup at noon', rule: { kind: 'cron', expression: '*/7 9-17 * * 1-5' }, setBy: 'Pip' });
    const after = (await row(s.id))!;
    expect(after).toMatchObject({
      cronExpression: '*/7 9-17 * * 1-5', timezone: 'UTC', name: 'Post the standup at noon',
      text: 'Scheduled run · Cron */7 9-17 * * 1-5 · UTC · set up by Pip\n\nPost the standup at noon',
    });
    // No rule is written for a raw cron.
    expect(after.payload).not.toHaveProperty('nest');
    // The agent alone, too.
    expect((await call(owner, 'POST', `/api/channels/${a}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'Pom' })).status).toBe(200);
    const again = (await list(mate)).schedules.find(v => v.id === s.id)!;
    const moved = await patch(mate, s.id, { agent: 'Pom', version: again.version });
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect(await row(s.id)).toMatchObject({ targetAgentName: 'Pom', cronExpression: '*/7 9-17 * * 1-5', timezone: 'UTC' });
  });

  it("the creator keeps edit and manage rights with post access from a public chat or a team", async () => {
    // P: a public chat mate is not a member of. T: a private chat mate reaches through a team.
    const pub = (await (await call(owner, 'POST', '/api/channels', { name: 'P', visibility: 'PUBLIC' })).json()).id as string;
    expect((await call(owner, 'POST', `/api/channels/${pub}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'Pip' })).status).toBe(200);
    const team = (await (await call(owner, 'POST', '/api/teams', { name: 'Crew' })).json()).id as string;
    expect((await call(owner, 'POST', `/api/teams/${team}/members`, { memberType: 'HUMAN', memberId: 'mate' })).status).toBeLessThan(300);
    const crew = await chat('T', [{ type: 'AGENT', id: 'Pip' }, { type: 'TEAM', id: team }]);
    for (const channelId of [pub, crew]) {
      const s = await create(mate, { channelId });
      expect(s).toMatchObject({ canEdit: true, canManage: true });
      expect((await list(mate)).schedules.find(v => v.id === s.id)).toMatchObject({ canEdit: true, canManage: true });
      const edited = await patch(mate, s.id, { prompt: 'Recap the month', version: s.version });
      expect(edited.status, await edited.clone().text()).toBe(200);
      expect((await patch(mate, s.id, { on: false, version: 0 })).status).toBe(200);
      expect((await call(mate, 'POST', `/api/flows/schedules/${s.id}/run`)).status).toBe(201);
      expect((await call(mate, 'DELETE', `/api/flows/schedules/${s.id}`)).status).toBe(204);
    }
    // Someone else's schedule in the public chat: neither edit nor manage without membership.
    const theirs = await create(owner, { channelId: pub });
    expect((await list(mate)).schedules.find(v => v.id === theirs.id)).toMatchObject({ canEdit: false, canManage: false });
    expect((await patch(mate, theirs.id, { on: false, version: 0 })).status).toBe(403);
  });

  it("shows an agent's engine-side change to a canvas schedule, and a later prompt edit keeps it", async () => {
    const s = await create(owner, {});
    const pip = asAgent('Pip', a);
    // The agent moves it to Tuesdays at 10:00 and rewrites its prompt, on the engine.
    const moved = await pip('PATCH', `/api/schedules/${s.id}`, { cronExpression: '0 10 * * 2', text: 'Scheduled run · Every Tuesday at 10:00 · set up by owner\n\nRecap the sprint' });
    expect(moved.status, await moved.clone().text()).toBe(200);
    const seen = (await list(owner)).schedules.find(v => v.id === s.id)!;
    expect(seen).toMatchObject({ rule: { kind: 'weekly', days: [1], time: '10:00' }, prompt: 'Recap the sprint' });
    expect(seen.version).not.toBe(s.version);
    const edited = await patch(owner, s.id, { prompt: 'Recap the quarter', version: seen.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await row(s.id)).toMatchObject({ cronExpression: '0 10 * * 2', text: 'Scheduled run · Every Tuesday at 10:00 · set up by owner\n\nRecap the quarter' });

    // A cron the canvas cannot write, and a text without the canvas header: shown as they are, and kept by an edit.
    expect((await pip('PATCH', `/api/schedules/${s.id}`, { cronExpression: '*/7 9-17 * * 1-5', text: 'Check the queue' })).status).toBe(200);
    const raw = (await list(owner)).schedules.find(v => v.id === s.id)!;
    expect(raw).toMatchObject({ rule: { kind: 'cron', expression: '*/7 9-17 * * 1-5' }, prompt: 'Check the queue' });
    expect((await patch(owner, s.id, { prompt: 'Check the queue twice', version: raw.version })).status).toBe(200);
    expect(await row(s.id)).toMatchObject({ cronExpression: '*/7 9-17 * * 1-5', text: 'Scheduled run · Cron */7 9-17 * * 1-5 · UTC · set up by owner\n\nCheck the queue twice' });
  });

  it('keeps hand-off items in Needs you when the schedules cannot be read', async () => {
    const link = await call(owner, 'POST', '/api/flows/links', { id: randomUUID(), from: a, to: c, who: 'Pom' });
    expect(link.status, await link.clone().text()).toBe(201);
    product.store.flows.pause(((await link.json()) as { id: string }).id, 'cap', 'system');
    before = { when: (m, u) => m === 'GET' && u.endsWith('/api/schedules'), answer: () => new Response('{}', { status: 500, headers: json }) };
    const items = await needs(owner);
    expect(items.map(i => i.kind)).toEqual(['paused']);
    expect(logs.filter(l => l.includes('schedule'))).toEqual(['[flows] schedule items skipped: EngineError']);
  });

  it('lists one-offs with long prompts past the engine page cap', async () => {
    await product.switchyard.ensure();
    // 4,000 three-byte characters: about 12 KB each, so the 1 MiB page cap leaves some without their payload.
    const prompt = '日'.repeat(4000);
    const rule = { kind: 'once', day: 1, time: '09:00' } as const;
    const post = (i: number) => {
      const id = randomUUID();
      return emit('agent.scheduled.trigger', 'agent:Switchyard', a, {
        kind: 'once', scheduleId: id, text: `Scheduled run · Once · Tuesday 09:00 · set up by owner\n\n${prompt}`, targetAgentName: 'Pip',
        nest: { v: 1, rule, setBy: 'owner', timezone: 'UTC' }, nestSwitchyard: { kind: 'run', setBy: ownerId, scheduleId: id },
      }, { deliverAt: MON_0900 + 24 * 60 * MIN + i, idempotencyKey: `nest:once:${id}:${MON_0900 + 24 * 60 * MIN + i}` });
    };
    for (let i = 0; i < 95; i++) await post(i);
    const page = (await (await call(owner, 'GET', '/api/events?scheduled=1&limit=200')).json()) as EngineEvent[];
    expect(page.filter(e => e.payloadTruncated).length).toBeGreaterThan(0);
    expect(page.filter(e => e.payloadTruncated).length).toBeLessThanOrEqual(20);
    const shown = (await list(owner)).schedules;
    expect(shown).toHaveLength(95);
    expect(shown.every(v => v.prompt === prompt)).toBe(true);
    expect(logs).toEqual([]);
    // Delivered without a turn, every one is a missed item for a day.
    at(MON_0900 + 24 * 60 * MIN + 11 * MIN);
    await relogin();
    expect((await needs(owner)).filter(n => n.kind === 'missed')).toHaveLength(95);
    // Past the bound of 20 fetches each read says so once (one line, no prompt), and leaves the rest out.
    at(MON_0800);
    await relogin();
    for (let i = 0; i < 40; i++) await post(100 + i);
    await list(owner);
    expect(logs.length).toBeGreaterThan(0);
    expect(new Set(logs)).toEqual(new Set(['[flows] more than 20 events came back without their payload; the rest are left out']));
  }, 60_000);

  it('edits a pending one-off only when it can post it again', async () => {
    const id = randomUUID();
    const once = await create(owner, { id, rule: { kind: 'once', day: 0, time: '09:00' } });
    const [original] = await triggers(a);
    // The agent left: refused before anything is cancelled.
    expect((await unsubscribe('AGENT', 'Pip')).status).toBe(200);
    const refused = await patch(owner, id, { prompt: 'Recap the month', version: once.version });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'Add Pip to the chat first' });
    expect((await triggers(a)).map(t => t.id)).toEqual([original.id]);
    expect((await call(owner, 'POST', `/api/channels/${a}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'Pip' })).status).toBe(200);
    // The new post fails after the cancel: the original is posted again under its key, and the error is answered.
    before = { when: (m, u) => m === 'POST' && u.endsWith('/api/events'), answer: () => new Response('{}', { status: 500, headers: json }) };
    const failed = await patch(owner, id, { prompt: 'Recap the month', rule: { kind: 'once', day: 1, time: '09:00' }, version: once.version });
    expect(failed.status).toBeGreaterThanOrEqual(500);
    const [back, ...rest] = await triggers(a);
    expect(rest).toEqual([]);
    expect(back).toMatchObject({ deliverAt: original.deliverAt, idempotencyKey: original.idempotencyKey, payload: { scheduleId: id, text: original.payload.text } });
    expect((await list(owner)).schedules).toEqual([expect.objectContaining({ id, prompt: 'Recap the week', nextAt: MON_0900 })]);
  });

  it('drops a stale pause mark on a canvas pause and in the tick', async () => {
    const s = await create(owner, {});
    // Nest paused it once and someone resumed it on the engine's own page: ACTIVE, with the old mark left behind.
    const mark = async () => {
      const r = (await row(s.id))!;
      engine.db.prepare('UPDATE recurring_schedules SET payload_json=? WHERE id=?').run(JSON.stringify({ ...r.payload, nest: { ...(r.payload.nest as object), paused: 'access' } }), s.id);
    };
    await mark();
    const off = await patch(owner, s.id, { on: false, version: 0 });
    expect(off.status, await off.clone().text()).toBe(200);
    expect(await off.json()).toMatchObject({ on: false, pausedReason: null });
    expect((await row(s.id))?.payload.nest).not.toHaveProperty('paused');
    expect((await patch(owner, s.id, { on: true, version: 0 })).status).toBe(200);
    // The tick, when the schedule's checks pass.
    await mark();
    await product.schedules.tick();
    expect(await row(s.id)).toMatchObject({ status: 'ACTIVE' });
    expect((await row(s.id))?.payload.nest).not.toHaveProperty('paused');
    expect(logs).toEqual([]);
  });

  it("answers an edit with the tick's flag, as the list shows it", async () => {
    const s = await create(owner, {});
    product.schedules.flags.set(s.id, 'access');
    const edited = await patch(owner, s.id, { prompt: 'Recap the month', version: s.version });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await edited.json()).toMatchObject({ on: true, pausedReason: 'access' });
    expect((await list(owner)).schedules[0]).toMatchObject({ on: true, pausedReason: 'access' });
  });

  it('logs a cancel the engine keeps refusing once', async () => {
    product.store.db.prepare('INSERT INTO product_schedule_cancels(event_id) VALUES (?)').run('e-refused');
    const refuse = { when: (m: string, u: string) => m === 'DELETE' && u.includes('/api/events/'), answer: () => new Response('{}', { status: 403, headers: json }) };
    before = refuse; await product.schedules.tick();
    before = refuse; await product.schedules.tick();
    expect(logs.filter(l => l.includes('e-refused'))).toEqual(['[flows] event e-refused could not be cancelled: EngineError']);
    expect(product.store.schedules.pendingCancels()).toEqual(['e-refused']);
  });
  it('refuses a creator who can read but not post any edit that posts as Switchyard', async () => {
    // T: a private chat mate reached through a team; once out of the team, a viewer share leaves mate read access only.
    const team = (await (await call(owner, 'POST', '/api/teams', { name: 'Crew' })).json()).id as string;
    expect((await call(owner, 'POST', `/api/teams/${team}/members`, { memberType: 'HUMAN', memberId: 'mate' })).status).toBeLessThan(300);
    const crew = await chat('T', [{ type: 'AGENT', id: 'Pip' }, { type: 'TEAM', id: team }]);
    const onceId = randomUUID();
    const once = await create(mate, { id: onceId, channelId: crew, rule: { kind: 'once', day: 2, time: '09:00' } });
    const weekly = await create(mate, { channelId: crew });
    expect((await call(owner, 'POST', `/api/channels/${crew}/share`, { viewerType: 'HUMAN', viewerId: 'mate' })).status).toBe(200);
    expect((await call(owner, 'DELETE', `/api/teams/${team}/members/HUMAN/mate`)).status).toBeLessThan(300);
    const seen = new Map((await list(mate)).schedules.map(v => [v.id, v]));
    expect(seen.get(onceId)).toMatchObject({ canEdit: true });
    const [event] = await triggers(crew);
    requested.length = 0;

    const edited = await patch(mate, onceId, { prompt: 'Recap the month', version: once.version });
    expect(edited.status).toBe(403);
    expect(await edited.json()).toEqual({ error: 'You need to be able to post in this chat' });
    const switched = await patch(mate, weekly.id, { rule: { kind: 'once', day: 1, time: '09:00' }, version: weekly.version });
    expect(switched.status).toBe(403);
    expect(await switched.json()).toEqual({ error: 'You need to be able to post in this chat' });

    // Nothing was cancelled, posted or removed.
    expect(requested.filter(r => !r.startsWith('GET'))).toEqual([]);
    expect(await triggers(crew)).toEqual([event]);
    expect((await rows()).map(r => r.id)).toEqual([weekly.id]);
  });
});
