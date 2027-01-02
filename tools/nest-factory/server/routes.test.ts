import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createFactoryApp} from './routes';
import type {Snapshot} from './protocol';
import {project, validateDispatch} from './fixtures';

const origin = 'http://127.0.0.1:4890';
const headers = {host: '127.0.0.1:4890', origin, 'content-type': 'application/json'};
const snapshot: Snapshot = {
  revision: 'r1',
  catalog: [{action: 'gate'}],
  definition: {
    schemaVersion: 2,
    workflows: [
      {
        id: 'audit-7',
        kind: 'measure',
        schedule: {enabled: false, days: [1], time: '09:00', timezone: 'Europe/Sofia', source: 'local'},
      },
      {id: 'repair', kind: 'draft'},
    ],
  },
  runs: [
    {id: 'run', workflow: 'removed-flow', kind: 'draft', version: 'v1', status: 'waiting'},
    {id: 'legacy', workflow: 'measure', version: 'v1', status: 'failed'},
    {id: 'unknown-kind', workflow: 'missing', version: 'v1', status: 'waiting'},
  ],
};
const queue = vi.fn().mockResolvedValue({requestId: 'local', queued: true});
const saveDefinition = vi.fn().mockReturnValue(snapshot);
const factory = {
  getState: vi.fn(() => snapshot),
  validateDefinition: vi.fn(),
  saveDefinition,
  cancel: vi.fn(),
  dispatch: vi.fn(),
  resume: vi.fn(),
  approve: vi.fn(),
  close: vi.fn(),
};
const engine = {
  queue,
  receipt: vi.fn(),
  status: async () => ({online: true, agents: [], schedules: [], nextFireAt: null}),
  sync: vi.fn(),
};
const asset = vi.fn(async (path: string) => Response.json({path}));
const local = {id: 'local', submit: 'Start run'};
const offline = {id: 'remote', submit: 'Read', missing: 'Reader unavailable'};
function scheduled(source: string, enabled = true, needsReader = true, id = 'audit-7') {
  const schedule = {...snapshot.definition.workflows[0].schedule!, source, enabled};
  const flow = {id, kind: 'measure', schedule, needsReader};
  return {...snapshot.definition, workflows: [flow]};
}
const app = createFactoryApp({
  repo: '/repo',
  asset,
  project,
  validateDispatch,
  port: 4890,
  present: state => ({
    ...state,
    project,
    connections: [],
    reports: [{id:'digest',current:true,dispatchable:false,records:[{id:'k1'}]}],
    dispatch: state.definition.workflows.map(flow => ({
      workflow: flow.id,
      sources: [local, 'needsReader' in flow && flow.needsReader ? offline : {id: 'remote', submit: 'Read'}],
    })),
  }),
  factory,
  engine,
});
const post = (path: string, data: unknown, extra = {}) =>
  app.request(origin + '/api/factory/' + path, {
    method: 'POST',
    headers: {...headers, ...extra},
    body: JSON.stringify(data),
  });

describe('local run media', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const webm = Buffer.from('1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810242858102', 'hex');
  const media = vi.fn((_id: string, name: string) => name === 'capture.png' ? png : webm);
  const viewer = createFactoryApp({
    repo:'/repo',asset,project,validateDispatch,port:4890,engine,factory:{...factory,media},
    present: () => ({dispatch:[],runs:[
      {id:'run',panels:[{type:'media',value:[{name:'capture.png'}]}],
        steps:[{panels:[{type:'media',value:[{name:'clip.webm'}]}]}]},
      {id:'legacy',panels:[{type:'text',value:'capture.png'}]},
    ]}),
  });
  const read = (file:string, extra={})=>viewer.request(origin+'/api/factory/media/'+file,{headers:{...headers,...extra}});
  beforeEach(()=>vi.clearAllMocks());
  it('only serves a declared file from the exact selected run, with private media headers',async()=>{
    const image = await read('run/capture.png');
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toBe('no-store');
    expect(image.headers.get('x-content-type-options')).toBe('nosniff');
    expect(image.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
    expect(media).toHaveBeenCalledWith('run','capture.png');
    const video = await read('run/clip.webm',{range:'bytes=3-9'});
    expect(video.status).toBe(206);
    expect(video.headers.get('content-type')).toBe('video/webm');
    expect(video.headers.get('content-range')).toBe('bytes 3-9/'+webm.length);
    expect(Buffer.from(await video.arrayBuffer())).toEqual(webm.subarray(3,10));
    for (const range of ['bytes=9999-','bytes=2-1','bytes=-','bytes=0-1,4-5'])
      expect((await read('run/clip.webm',{range})).status).toBe(416);
    const tail = await read('run/clip.webm',{range:'bytes=-5'});
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(webm.subarray(-5));
    expect((await read('run/clip.webm',{range:'bytes=0-'})).status).toBe(206);
  });
  it('ignores path aliases, unknown runs, private files and foreign origins before reading bytes',async()=>{
    for (const path of ['missing/capture.png','legacy/capture.png','run/other.png','run/clip.mp4','run/x.png/extra',
      'run/capture.png?other','run/capture%2epng','run/%2fprivate.png','run/%252e%252e%252fcapture.png','r%75n/capture.png']) {
      expect((await read(path)).status,path).toBe(404);
    }
    expect((await read('run/capture.png',{origin:'http://localhost:4891'})).status).toBe(403);
    expect((await read('run/capture.png',{'sec-fetch-site':'cross-site'})).status).toBe(403);
    expect((await app.request(origin+'/api/factory/media/run/capture.png',{headers})).status).toBe(404);
    expect(media).not.toHaveBeenCalled();
  });
  it('rejects type mismatches, oversized buffers and unavailable media without leaking paths',async()=>{
    const huge = Buffer.from(png);
    huge.writeUInt32BE(100_000_000,16);
    for (const bytes of [webm,Buffer.from('<html>'),huge,Buffer.concat([png,Buffer.alloc(8*1024*1024)])]) {
      media.mockReturnValueOnce(bytes);
      expect((await read('run/capture.png')).status).toBe(404);
    }
    media.mockReturnValueOnce(Buffer.from('1a45dfa38242','hex'));
    expect((await read('run/clip.webm')).status).toBe(404);
    media.mockImplementationOnce(()=>{throw Object.assign(new Error('/private/path'),{status:404})});
    const missing = await read('run/capture.png');
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain('private');
  });
});

describe('loopback API', () => {
  beforeEach(() => vi.clearAllMocks());
  it('routes the root to the stock demo and never exposes other assets or auth endpoints', async () => {
    const read = (path: string) => app.request(origin + path, {headers});
    expect((await read('/')).headers.get('location')).toBe('/demo/software-factory');
    for (const path of ['/demo/software-factory', '/demo/software-factory/assets/abc.js', '/api/artifacts']) {
      const response = await read(path);
      expect(response.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({path});
    }
    for (const path of [
      '/demo/private',
      '/demo/software-factory/secret',
      '/demo/software-factory/assets/a%2fb.js',
      '/api/auth/me',
      '/api/auth/login',
    ]) {
      expect((await read(path)).status).toBe(404);
    }
    expect(asset).toHaveBeenCalledTimes(3);
  });
  it('only serves loopback requests and rejects cross-origin dispatches', async () => {
    for (const extra of [
      {origin: 'https://example.com'},
      {origin: ''},
      {host: 'example.com:4890'},
      {'sec-fetch-site': 'cross-site'},
    ]) {
      expect((await post('dispatch', {workflow: 'measure', source: 'local'}, extra)).status).toBe(403);
    }
    expect((await post('dispatch', {}, {'content-type': 'text/plain'})).status).toBe(415);
    expect(queue).not.toHaveBeenCalled();
    expect((await app.request(origin + '/api/factory/state', {headers: {host: 'example.com:4890'}})).status).toBe(403);
    expect((await app.request(origin + '/api/agents', {headers})).status).toBe(404);
  });
  it('only queues known workflow inputs for the displayed revision', async () => {
    expect((await post('dispatch', {workflow: 'audit-7', source: 'local', revision: 'stale'})).status).toBe(409);
    expect((await post('dispatch', {workflow: 'audit-7', source: 'local', command: 'x'})).status).toBe(400);
    expect((await post('approve', {id: 'unknown', version: '1'})).status).toBe(404);
    expect((await post('dispatch', {workflow: 'measure', source: 'local'})).status).toBe(404);
    expect((await post('dispatch', {workflow: 'repair', source: 'live'})).status).toBe(400);
    expect((await post('dispatch', {workflow: 'audit-7', reportId: 'run', recordId: 'a'})).status).toBe(400);
    expect((await post('dispatch', {workflow: 'repair', reportId: 'digest', recordId: 'k1'})).status).toBe(400);
    expect((await post('dispatch', {workflow: 'audit-7', source: 'local'})).status).toBe(202);
    expect(queue).toHaveBeenCalledTimes(1);
    expect(queue.mock.calls[0]).toMatchObject([
      'measure',
      {action: 'dispatch', input: {workflow: 'audit-7', revision: 'r1', source: 'local'}},
    ]);
    expect((await post('dispatch', {workflow: 'repair', reportId: 'r1', recordId: 'k1'})).status).toBe(202);
    expect(queue.mock.calls[1][0]).toBe('draft');
  });
  it('uses the pinned role on old runs, including legacy jobs which had fixed IDs', async () => {
    expect((await post('approve', {id: 'run', version: 'v1'})).status).toBe(202);
    expect((await post('resume', {id: 'legacy', version: 'v1'})).status).toBe(202);
    expect((await post('approve', {id: 'unknown-kind', version: 'v1'})).status).toBe(400);
    expect(queue.mock.calls.map(args => args[0])).toEqual(['draft', 'measure']);
  });
  it('lets a queued request poll its own role for a delayed rejection without dispatching again', async () => {
    const queued = await post('dispatch', {workflow: 'audit-7', source: 'local'});
    expect(await queued.json()).toEqual({requestId: 'local', queued: true, role: 'measure'});
    const lookup = (path: string, extra = {}) =>
      app.request(origin + '/api/factory/receipts/' + path, {headers: {...headers, ...extra}});
    for (const path of ['local/repair', 'fake%20id/measure', 'schedule:job:123/measure', 'x'.repeat(129) + '/draft']) {
      expect((await lookup(path)).status).toBe(400);
    }
    expect((await lookup('local/measure', {'sec-fetch-site': 'cross-site'})).status).toBe(403);
    expect(engine.receipt).not.toHaveBeenCalled();
    engine.receipt
      .mockResolvedValueOnce({pending: true})
      .mockResolvedValueOnce({runId: 'abc'})
      .mockRejectedValueOnce(Object.assign(Error('Definition changed'), {status: 409}));
    expect(await (await lookup('local/measure')).json()).toEqual({pending: true});
    expect(engine.receipt).toHaveBeenCalledWith('measure', 'local');
    expect(await (await lookup('accepted/draft')).json()).toEqual({runId: 'abc'});
    const expired = await lookup('local/measure');
    expect(expired.status).toBe(409);
    expect(await expired.json()).toEqual({error: 'Definition changed'});
    expect(queue).toHaveBeenCalledTimes(1);
  });
  it('exposes the catalog and validates a draft without saving it or touching the engine', async () => {
    const state = await app.request(origin + '/api/factory/state', {headers});
    expect(await state.json()).toMatchObject({catalog: snapshot.catalog, project, connections: []});
    const draft = {definition: scheduled('remote', true, true, 'duplicate')};
    const valid = await post('validate', draft);
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({valid: true, dispatch: [{workflow: 'duplicate', sources: [local, offline]}]});
    expect(factory.validateDefinition).toHaveBeenCalledWith(draft.definition);
    expect(snapshot.definition.workflows[0].id).toBe('audit-7');
    factory.validateDefinition.mockImplementationOnce(() => {
      throw Object.assign(Error('Missing route'), {status: 400});
    });
    const invalid = await post('validate', draft);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({error: 'Missing route'});
    expect((await post('validate', null)).status).toBe(400);
    expect((await post('validate', draft, {origin: 'https://example.com'})).status).toBe(403);
    expect(saveDefinition).not.toHaveBeenCalled();
    expect(engine.sync).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
  });
  it('admits larger definitions only up to the draft size limit', async () => {
    const draft = (n: number) => ({definition: {...snapshot.definition, value: 'x'.repeat(n)}});
    expect((await post('validate', draft(70_000))).status).toBe(200);
    expect((await post('validate', draft(1_048_576 + 4096))).status).toBe(413);
    expect((await post('dispatch', draft(70_000))).status).toBe(413);
  });
  it('rejects new unavailable schedules, including changed readers and duplicates, before saving', async () => {
    const changedRole = scheduled('remote');
    changedRole.workflows[0].kind = 'other-reader';
    for (const [before, definition] of [
      [scheduled('remote', false), scheduled('remote')],
      [scheduled('local'), scheduled('remote')],
      [scheduled('local'), scheduled('unknown')],
      [scheduled('remote', true, false), scheduled('remote')],
      [scheduled('remote'), scheduled('remote', true, true, 'duplicate')],
      [scheduled('remote'), changedRole],
    ]) {
      factory.getState.mockReturnValueOnce({...snapshot, definition: before});
      const response = await post('definition', {revision: snapshot.revision, definition});
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({error: expect.stringMatching(/unavailable|choose an available/i)});
    }
    expect(saveDefinition).not.toHaveBeenCalled();
    expect(engine.sync).not.toHaveBeenCalled();
  });
  it('only compares schedule availability with the revision the user edited', async () => {
    const response = await post('definition', {revision: 'stale', definition: scheduled('remote')});
    expect(response.status).toBe(409);
    expect(saveDefinition).not.toHaveBeenCalled();
  });
  it('allows editing, disabling, and fixing a schedule while the old reader is offline', async () => {
    for (const definition of [scheduled('remote'), scheduled('remote', false), scheduled('local')]) {
      const before = scheduled('remote');
      before.workflows[0].schedule.time = '15:30';
      factory.getState.mockReturnValueOnce({...snapshot, definition: before});
      expect((await post('definition', {revision: snapshot.revision, definition})).status).toBe(200);
    }
    expect(saveDefinition).toHaveBeenCalledTimes(3);
  });
  it('uses the repository validator and updates the actual schedule', async () => {
    const draft = {revision: snapshot.revision, definition: snapshot.definition};
    const response = await post('definition', draft);
    expect(response.status).toBe(200);
    expect(saveDefinition).toHaveBeenCalledWith(draft);
    expect(engine.sync).toHaveBeenCalled();
  });
});

it('allows embedding only a bound panel on the local native canvas', async () => {
  const canvas = {
    id: 'private',
    cards: [{channelId: 'ch', panel: 'source' as const, role: 'measure', label: 'Quick start'}],
  };
  const api = createFactoryApp({
    repo: '/repo',
    asset,
    project,
    validateDispatch,
    port: 4890,
    present: state => ({...state, dispatch: []}),
    factory,
    engine,
    canvas,
  });
  const read = (path: string) => api.request(origin + path, {headers});
  const tools = await (await read('/api/canvas-tools/private')).json();
  expect(tools.cards[0].action.label).toBe('Quick start');
  expect((await read('/api/canvas-tools/other')).status).toBe(404);
  const path = tools.cards[0].action.path;
  expect((await read(path)).headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
  for (const unsafe of [
    '/demo/software-factory',
    path + '&url=secret',
    path.replace('source', 'bad'),
    path.replace('measure', 'draft'),
    '/api/factory/state',
  ]) {
    expect((await read(unsafe)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  }
  expect((await app.request(origin + path, {headers})).headers.get('content-security-policy')).toContain(
    "frame-ancestors 'none'"
  );
  const bodyless = (url: string, method = 'POST', from = origin) =>
    api.request(origin + url, {method, headers: {host: headers.host, origin: from}});
  expect((await bodyless('/api/chat-preferences/room/visit')).status).toBe(404);
  expect((await bodyless('/api/flows/links/link', 'DELETE')).status).toBe(404);
  expect((await bodyless('/api/flows/links/link', 'DELETE', 'https://outside.invalid')).status).toBe(403);
  expect((await bodyless('/api/factory/dispatch')).status).toBe(415);
  expect((await bodyless('/api/flows/links')).status).toBe(415);
});
it('does not expose agent-to-agent continuation over the public API', async () => {
  expect((await post('continueRun', {id: 'run', version: 'v1'})).status).toBe(404);
  expect((await post('resume', {id: 'run', version: 'v1', assignee: 'Writer'})).status).toBe(400);
  expect((await post('dispatch', {workflow: 'audit-7', source: 'local', assignee: 'unknown'})).status).toBe(400);
});
