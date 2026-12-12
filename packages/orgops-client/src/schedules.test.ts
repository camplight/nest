import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspect} from 'node:util';
import {createApp as createEngine} from '../../../vendor/orgops/apps/api/src/app';
import {createOrgOpsClient, EngineError} from './index';

const RUNNER = 'runner-secret';
const json = {'content-type': 'application/json'};

let dir: string, engine: ReturnType<typeof createEngine>, client: ReturnType<typeof createOrgOpsClient>;
let human: Record<string, string>, channelId: string;

beforeEach(async () => {
  vi.stubEnv('ORGOPS_MASTER_KEY', Buffer.alloc(32, 99).toString('base64'));
  dir = mkdtempSync(join(tmpdir(), 'nest-client-schedules-'));
  engine = createEngine({dbPath: join(dir, 'engine.sqlite'), dataDir: dir, projectRoot: dir, adminUser: 'owner', adminPass: 'password', runnerToken: RUNNER});
  // The real engine behind the client's transport: no mocked schedule route.
  client = createOrgOpsClient('http://engine', (async (url: URL, init?: RequestInit) => engine.app.request(url.pathname + url.search, init)) as unknown as typeof fetch);
  const login = await engine.app.request('/api/auth/login', {method: 'POST', headers: json, body: JSON.stringify({username: 'owner', password: 'password'})});
  human = {cookie: login.headers.get('set-cookie')!.split(';')[0]};
  const asHuman = {...human, ...json};
  const agent = await engine.app.request('/api/agents', {method: 'POST', headers: asHuman, body: JSON.stringify({name: 'Pip', modelId: 'test', workspacePath: join(dir, 'Pip'), desiredState: 'STOPPED'})});
  expect(agent.status).toBe(201);
  const channel = await engine.app.request('/api/channels', {method: 'POST', headers: asHuman, body: JSON.stringify({name: 'A', visibility: 'PRIVATE'})});
  channelId = (await channel.json()).id;
  const sub = await engine.app.request(`/api/channels/${channelId}/subscribe`, {method: 'POST', headers: asHuman, body: JSON.stringify({subscriberType: 'AGENT', subscriberId: 'Pip'})});
  expect(sub.status).toBe(200);
});
afterEach(() => {
  vi.unstubAllEnvs();
  engine.db.close();
  rmSync(dir, {recursive: true, force: true});
});

it('creates, lists, patches and removes engine schedules', async () => {
  const input = {name: 'Weekly', channelId, targetAgentName: 'Pip', cronExpression: '*/15 * * * *', timezone: 'UTC', text: 'Recap', payload: {nest: {v: 1}}};
  const created = await client.schedules.create(human, input);
  expect(created).toMatchObject({name: 'Weekly', channelId, targetAgentName: 'Pip', status: 'ACTIVE', version: 1, createdByType: 'HUMAN', payload: {nest: {v: 1}}});

  expect(await client.schedules.list(human)).toHaveLength(1);
  expect(await client.schedules.list(human, channelId)).toHaveLength(1);
  expect(await client.schedules.list(human, 'other-channel')).toEqual([]);

  const service = client.service(RUNNER);
  expect((await service.schedules()).map(s => s.id)).toEqual([created.id]);

  const paused = await service.patchSchedule(created.id, {status: 'PAUSED'});
  expect(paused).toMatchObject({status: 'PAUSED', version: 2});
  const stale = await service.patchSchedule(created.id, {text: 'x', version: 1}).catch(e => e);
  expect(stale).toBeInstanceOf(EngineError);
  expect(stale.status).toBe(409);
  expect((await client.schedules.patch(human, created.id, {text: 'Changed', version: 2})).text).toBe('Changed');

  await client.schedules.remove(human, created.id);
  await client.schedules.remove(human, created.id);
  expect(await client.schedules.list(human)).toEqual([]);
});

it('throws EngineError for a refused create', async () => {
  const error = await client.schedules.create(human, {channelId, targetAgentName: 'Nobody', cronExpression: '*/15 * * * *', timezone: 'UTC', text: 'x'}).catch(e => e);
  expect(error).toBeInstanceOf(EngineError);
  expect(error.status).toBe(400);
  // The engine's own reason comes with a 400 (kept off the message, which reaches logs).
  expect(error.refusal).toContain('is not an AGENT participant');
  expect(error.message).not.toContain('Nobody');
  // Never printed: util.inspect (console.log of the error) shows enumerable fields only.
  expect(Object.keys(error)).not.toContain('refusal');
  expect(inspect(error)).not.toContain('is not an AGENT participant');
  const bad = await client.schedules.patch(human, (await client.schedules.create(human, {channelId, targetAgentName: 'Pip', cronExpression: '*/15 * * * *', timezone: 'UTC', text: 'x'})).id, {cronExpression: 'nope'}).catch(e => e);
  expect(bad).toMatchObject({status: 400, refusal: expect.stringContaining('Invalid cron')});
});
