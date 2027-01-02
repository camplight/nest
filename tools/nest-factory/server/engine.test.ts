import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, it, vi} from 'vitest';
import {createApp as createEngine} from '@orgops/api/src/app';
import {createApp as createNest} from '@nest/api/src/app';
import {createOrgOpsClient} from '@nest/orgops-client';
import {connectEngine} from './engine';
import {type Snapshot} from './protocol';
import {project} from './fixtures';
import {artifactReader, localSession} from './artifacts';
const agents = {measure: 'Meter', draft: 'Writer'};

it('requires running agents and reuses the same isolated schedule across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nest-factory-test-'));
  const demoRoot = join(dir, 'demos'),
    password = randomUUID();
  for (const slug of ['software-factory', 'unrelated']) {
    mkdirSync(join(demoRoot, slug), {recursive: true});
    writeFileSync(join(demoRoot, slug, 'index.html'), '<title>' + slug + '</title>');
  }
  const token = randomUUID(),
    runnerId = randomUUID(),
    origin = 'http://127.0.0.1:4899';
  vi.stubEnv('ORGOPS_MASTER_KEY', Buffer.alloc(32, 99).toString('base64'));
  const engine = createEngine({
    dbPath: join(dir, 'engine.sqlite'),
    dataDir: dir,
    projectRoot: dir,
    adminUser: 'local',
    adminPass: password,
    runnerToken: token,
  });
  const nest = createNest({
    demoRoot,
    connections: null,
    canvasEnabled: false,
    dbPath: join(dir, 'product.sqlite'),
    contextFilesDir: join(dir, 'context'),
    orgops: createOrgOpsClient('http://127.0.0.1:4898', async (url, init) => engine.app.fetch(new Request(url, init))),
  });
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => nest.app.request(url.pathname + url.search, init));
  try {
    expect((await nest.app.request('/demo/software-factory')).status).toBe(401);
    const asset = artifactReader(localSession(origin, password));
    const html = await asset('/demo/software-factory');
    expect(html.headers.has('set-cookie')).toBe(false);
    expect(await html.text()).toContain('<title>software-factory</title>');
    expect(await (await asset('/api/artifacts')).json()).toMatchObject({items: [{url: '/demo/software-factory'}]});
    expect((await asset('/api/agents')).status).toBe(404);
    expect((await asset('/demo/unrelated')).status).toBe(404);
    expect((await asset('/demo/software-factory/assets/../secrets')).status).toBe(404);
    const client = createOrgOpsClient(origin),
      service = client.service(token);
    const headers = {'x-orgops-runner-token': token, 'content-type': 'application/json'};
    const daily = {
      id: 'measure',
      kind: 'measure' as const,
      schedule: {enabled: false, days: [4], time: '09:45', timezone: 'UTC', source: 'local' as const},
    };
    const state: Snapshot = {
      catalog: [],
      definition: {schemaVersion: 2, workflows: [daily, {id: 'repair', kind: 'draft'}]},
      revision: 'v1',
      runs: [],
    };
    const factory = {
      getState: vi.fn(() => state),
      validateDefinition: vi.fn(),
      saveDefinition: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
      dispatch: vi.fn(),
      approve: vi.fn(),
      resume: vi.fn(),
    };
    const options = {origin, token, runnerId, workspaces: dir, project, factory};
    await expect(connectEngine({...options, origin: 'https://remote.invalid'})).rejects.toThrow('loopback');
    const adapter = await connectEngine(options);
    const [schedule] = await service.schedules();
    expect(schedule).toMatchObject({status: 'PAUSED', targetAgentName: agents.measure, cronExpression: '45 9 * * 4'});
    expect(
      (
        await client.request('/api/runners/register', {
          headers,
          method: 'POST',
          body: JSON.stringify({existingRunnerId: runnerId}),
        })
      ).ok
    ).toBe(true);
    expect((await adapter.status()).online).toBe(false);
    await expect(adapter.queue('measure', {action: 'dispatch', input: {requestId: 'one'}})).rejects.toMatchObject({
      status: 503,
    });
    for (const name of Object.values(agents)) {
      expect(
        (
          await client.request('/api/agents/' + name, {
            headers,
            method: 'PATCH',
            body: JSON.stringify({runtimeState: 'RUNNING'}),
          })
        ).ok
      ).toBe(true);
    }
    expect(await adapter.status()).toMatchObject({online: true, agents: Object.values(agents)});
    // A worker can reject a queued command after the HTTP request has ended.
    const requestId = 'delayed';
    expect(await adapter.receipt('measure', requestId)).toEqual({pending: true});
    const reply = async (source: string) =>
      service.post({
        type: 'message.created',
        source,
        channelId: schedule.channelId,
        idempotencyKey: randomUUID(),
        payload: {
          text: JSON.stringify({receipts: [{requestId, status: 409, error: 'Definition changed'}], raw: 'private'}),
        },
      });
    await reply('system:other');
    expect(await adapter.receipt('measure', requestId)).toEqual({pending: true});
    await reply('agent:' + agents.measure);
    await expect(adapter.receipt('measure', requestId)).rejects.toMatchObject({
      status: 409,
      message: 'Definition changed',
    });
    expect(await adapter.receipt('draft', requestId)).toEqual({pending: true});
    state.runs.push({
      workflow: 'repair',
      kind: 'draft',
      id: 'run',
      version: '2',
      status: 'running',
      requestIds: ['accepted'],
    });
    expect(await adapter.receipt('draft', 'accepted')).toEqual({runId: 'run'});
    expect(await adapter.receipt('measure', 'accepted')).toEqual({pending: true});
    factory.getState.mockImplementationOnce(() => {
      throw Error('Temporary invalid definition');
    });
    await adapter.sync();
    expect((await adapter.status()).error).toMatch(/Schedule sync pending/);
    await adapter.sync();
    expect((await adapter.status()).error).toBeUndefined();
    daily.schedule.enabled = true;
    state.revision = 'v2';
    await adapter.sync();
    const restarted = await connectEngine(options);
    expect((await restarted.status()).nextFireAt).toBeGreaterThan(Date.now());
    const firstFire = (await restarted.status()).nextFireAt;
    expect(await service.schedules()).toMatchObject([
      {
        id: schedule.id,
        status: 'ACTIVE',
        version: 2,
        payload: {factory: {workflow: 'measure', source: 'local', revision: 'v2'}},
      },
    ]);
    const unrelated = await client.request('/api/schedules', {
      headers,
      method: 'POST',
      body: JSON.stringify({
        channelId: schedule.channelId,
        targetAgentName: agents.measure,
        cronExpression: '1 4 * * *',
        text: 'Unrelated',
        status: 'PAUSED',
        payload: {other: true},
      }),
    });
    expect(unrelated.ok).toBe(true);
    state.definition.workflows.push({
      id: 'monday',
      kind: 'measure',
      schedule: {...daily.schedule, days: [1], time: '08:30', enabled: false},
    });
    state.revision = 'v3';
    await restarted.sync();
    const owned = (await service.schedules()).filter((s) => s.payload.factory);
    expect(owned).toHaveLength(2);
    expect(owned).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: schedule.id,
          payload: {factory: {workflow: 'measure', source: 'local', revision: 'v3'}},
        }),
        expect.objectContaining({
          cronExpression: '30 8 * * 1',
          status: 'PAUSED',
          payload: {factory: {workflow: 'monday', source: 'local', revision: 'v3'}},
        }),
      ])
    );
    const status = await restarted.status();
    // A project-side edit of a different workflow updates the sealed event revision only.
    expect(status.nextFireAt).toBe(firstFire);
    const reloaded = await connectEngine(options);
    expect((await reloaded.status()).nextFireAt).toBe(firstFire);
    expect(status.schedules).toEqual(
      expect.arrayContaining([
        {workflow: 'measure', nextFireAt: status.nextFireAt},
        {workflow: 'monday', nextFireAt: null},
      ])
    );
    state.definition.workflows = state.definition.workflows.filter((w) => w.id === 'repair');
    state.revision = 'v4';
    await restarted.sync();
    expect(await service.schedules()).toMatchObject([{payload: {other: true}}]);
    expect(await restarted.status()).toMatchObject({nextFireAt: null, schedules: []});
    expect(await service.channels()).toHaveLength(2);
    // Opting in registers an additional task agent without changing the existing role channels.
    const routed = {
      ...options,
      project: {...project, agents: ['Meter', 'Writer', 'Reader']},
      factory: {...factory, continueRun: vi.fn()},
    };
    state.definition.workflows.push({...daily, assignee: 'Reader'});
    state.revision = 'r5';
    const extra = await connectEngine(routed);
    const originalRoom = restarted.channel('measure');
    expect(extra.channel('measure')).toBe(originalRoom);
    const [job] = (await service.schedules()).filter((s) => s.payload.factory);
    expect(job.targetAgentName).toBe('Reader');
    expect(job.channelId).not.toBe(originalRoom);
    for (const name of routed.project.agents) {
      expect(
        (
          await client.request('/api/agents/' + name, {
            headers,
            method: 'PATCH',
            body: JSON.stringify({runtimeState: 'RUNNING'}),
          })
        ).ok
      ).toBe(true);
    }
    expect(await extra.status()).toMatchObject({online: true, agents: routed.project.agents});
    state.runs.push({
      id: 'queued',
      workflow: 'measure',
      kind: 'measure',
      requestIds: ['dispatch-default', 'dispatch-override', 'control'],
      assignee: 'Reader',
      version: 'a',
      status: 'waiting',
    });
    const dispatch = {workflow: 'measure', source: 'local', revision: 'r5'};
    await extra.queue('measure', {action: 'dispatch', input: {...dispatch, requestId: 'dispatch-default'}});
    await extra.queue('measure', {
      action: 'dispatch',
      input: {...dispatch, requestId: 'dispatch-override', assignee: 'Writer'},
    });
    const deliveries = async (room: string) =>
      (await service.events({channelId: room, source: 'system:nest-factory', type: 'message.created'})).map(
        (row) => row.idempotencyKey
      );
    expect(await deliveries(job.channelId)).toEqual(['factory:dispatch-default']);
    expect(await deliveries(extra.channel('draft'))).toEqual(['factory:dispatch-override']);
    await service.post({
      type: 'message.created',
      source: 'agent:Reader',
      channelId: job.channelId,
      idempotencyKey: randomUUID(),
      payload: {
        text: JSON.stringify({receipts: [{role: 'measure', requestId: 'denied', status: 409, error: 'Stale graph'}]}),
      },
    });
    await expect(extra.receipt('measure', 'denied')).rejects.toMatchObject({status: 409, message: 'Stale graph'});
    expect(await extra.receipt('draft', 'denied')).toEqual({pending: true});
    state.definition.workflows[1].assignee = 'Writer';
    state.revision = 'r6';
    await extra.sync();
    expect((await service.schedules()).filter((s) => s.payload.factory)).toMatchObject([
      {targetAgentName: 'Writer', channelId: extra.channel('draft')},
    ]);
    await extra.queue('measure', {action: 'approve', input: {id: 'queued', version: 'a', requestId: 'control'}});
    expect(await deliveries(job.channelId)).toContain('factory:control');
    expect((await service.schedules()).find((s) => s.payload.factory)?.id).toBe(job.id);
    const pending = {
      id: 'step',
      workflow: 'repair',
      kind: 'draft',
      status: 'running',
      version: 'p1',
      pendingAgent: 'Reader',
    };
    state.runs.push(pending);
    await extra.sync();
    await extra.sync();
    await connectEngine(routed);
    const delegated = async () =>
      (await service.events({channelId: job.channelId, type: 'message.created', source: 'system:nest-factory'})).filter(
        (e) => e.idempotencyKey?.startsWith('factory-task:')
      );
    expect(await delegated()).toMatchObject([
      {payload: {targetAgentNames: ['Reader'], factory: {action: 'continueRun', input: {id: 'step', version: 'p1'}}}},
    ]);
    pending.version = 'p2';
    await extra.sync();
    expect(await delegated()).toHaveLength(2);
    pending.status = 'cancelled';
    pending.version = 'p3';
    await extra.sync();
    expect(await delegated()).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    nest.canvasPresence.stop();
    nest.store.db.close();
    engine.db.close();
    rmSync(dir, {recursive: true, force: true});
  }
});
