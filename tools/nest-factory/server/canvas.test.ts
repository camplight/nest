import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, it, vi} from 'vitest';
import {createApp as createEngine} from '@orgops/api/src/app';
import {createApp as createNest} from '@nest/api/src/app';
import {createOrgOpsClient} from '@nest/orgops-client';
import {connectEngine} from './engine';
import {type Project, type Snapshot, decodeTurn} from './protocol';
import {project as example} from './fixtures';
import {provisionCanvas, canvasTools, runSummary} from './canvas';

const project = {
  ...example,
  reports: {producer: 'measure'},
  roles: [
    {
      ...example.roles[0],
      dispatch: 'source' as const,
      canvas: {
        title: 'Collect',
        action: 'Run collection',
        output: 'Triage',
        outputAction: 'Review items',
        link: 'Items',
      },
    },
    {...example.roles[1], dispatch: 'record' as const},
  ],
};
const snapshot: Snapshot = {
  catalog: [],
  revision: 'r1',
  definition: {
    schemaVersion: 2,
    workflows: [
      {id: 'one', kind: 'measure'},
      {id: 'two', kind: 'draft'},
    ],
  },
  runs: [{id: 'abcdef12-0000', workflow: 'two', kind: 'draft', status: 'waiting', version: 'private-version'}],
};

it('seeds real private chats + context links, delivers completed turns and preserves manual canvas edits', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-canvas-'));
  const password = randomUUID(),
    token = randomUUID(),
    runnerId = randomUUID(),
    origin = 'http://127.0.0.1:4936';
  vi.stubEnv('ORGOPS_MASTER_KEY', Buffer.alloc(32, 23).toString('base64'));
  const ops = createEngine({
    dbPath: join(directory, 'ops.sqlite'),
    dataDir: directory,
    projectRoot: directory,
    adminUser: 'test',
    adminPass: password,
    runnerToken: token,
  });
  const orgops = createOrgOpsClient('http://127.0.0.1:4937', async (url, init) =>
    ops.app.fetch(new Request(url, init))
  );
  const nest = createNest({
    canvasEnabled: true,
    connections: null,
    dbPath: join(directory, 'nest.sqlite'),
    contextFilesDir: join(directory, 'context'),
    orgops,
    connectionEngineToken: token,
    switchyardCreator: 'LocalSystem',
    switchyardWorkspaceRoot: join(directory, 'managed'),
  });
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => nest.app.request(url.pathname + url.search, init));
  try {
    const response = await nest.app.request('/api/auth/login', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({username: 'test', password}),
    });
    const cookie = response.headers.get('set-cookie')!.split(';')[0];
    const request = (path: string, init?: RequestInit) =>
      Promise.resolve(nest.app.request(path, {...init, headers: {'content-type': 'application/json', cookie}}));
    const service = orgops.service(token);
    const system = await request('/api/agents', {
      method: 'POST',
      body: JSON.stringify({
        name: 'LocalSystem',
        agentRole: 'SYSTEM',
        modelId: 'test',
        workspacePath: join(directory, 'system'),
        desiredState: 'STOPPED',
      }),
    });
    expect(system.status).toBe(201);
    const factory = {
      getState: () => snapshot,
      validateDefinition: vi.fn(),
      saveDefinition: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
      dispatch: vi.fn(),
      resume: vi.fn(),
      approve: vi.fn(),
    };
    const boot = async (lostReply?: string, manifest: Project = project) => {
      const call = async (path: string, init?: RequestInit) => {
        const reply = await request(path, init);
        if (init?.method === 'POST' && path === lostReply && reply.ok) throw Error('Lost reply');
        return reply;
      };
      const engine = await connectEngine({
        origin,
        token,
        runnerId,
        workspaces: join(directory, 'workspaces'),
        factory,
        project: manifest,
        canvas: call,
      });
      return provisionCanvas({request: call, engine, directory, project: manifest});
    };
    for (const endpoint of ['/api/channels', '/api/canvases', '/api/flows/links'])
      await expect(boot(endpoint)).rejects.toThrow('Lost reply');
    const board = await boot();
    expect(await (await request('/api/canvases')).json()).toHaveLength(1);
    const [source, inbox, record, review] = board.cards;
    const fetchBoard = async () => await (await request('/api/canvases/' + board.id + '/board')).json();
    const first = await fetchBoard();
    expect(first.canvas.visibility).toBe('private');
    expect(first.cards).toHaveLength(4);
    expect(first.links).toHaveLength(2);
    expect(first.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: source.channelId,
          to: inbox.channelId,
          what: 'results',
          when: 'done',
          who: null,
          label: 'Items',
        }),
        expect.objectContaining({
          from: record.channelId,
          to: review.channelId,
          what: 'results',
          when: 'done',
          who: null,
        }),
      ])
    );
    expect(
      (await service.channels()).every(
        c =>
          c.visibility === 'PRIVATE' &&
          c.participants.some(p => p.subscriberType === 'HUMAN' && p.subscriberId === 'test')
      )
    ).toBe(true);
    const report = {id: 'abcdefgh-1234', current: true, records: [{title: 'sensitive'}]};
    const summary = runSummary({id: report.id, status: 'completed'}, [report]);
    expect(summary).toContain('1 item');
    const triggerEventId = randomUUID();
    for (const [type, payload] of [
      ['agent.turn.started', {triggerEventId, eventCount: 1}],
      ['message.created', {text: summary}],
      ['agent.turn.completed', {triggerEventId, eventCount: 1}],
    ] as const) {
      await service.post({
        type,
        payload,
        source: 'agent:Meter',
        channelId: source.channelId,
        idempotencyKey: randomUUID(),
      });
    }
    await nest.handoff.tick();
    const events = await service.events({
      type: 'message.created',
      source: 'agent:Switchyard',
      channelId: inbox.channelId,
    });
    expect(events).toHaveLength(1);
    expect(events[0].payload.text).toContain(summary);
    expect(decodeTurn(JSON.stringify({type: 'orgops.pending.events', events}), 'Meter', inbox.channelId)).toEqual([]);
    const tools = canvasTools(board, snapshot, [report]);
    expect(tools.cards.map(c => c.action.path)).toEqual([
      '/demo/software-factory?panel=source&role=measure',
      '/demo/software-factory?panel=inbox&role=measure',
      '/demo/software-factory?panel=record&role=draft',
      '/demo/software-factory?panel=review&role=draft',
    ]);
    expect(tools.cards[3].status).toBe('waiting');
    expect(JSON.stringify({summary, tools})).not.toMatch(/sensitive|private-version/);
    const edit = async (path: string, data: unknown) =>
      expect((await request(path, {method: 'PATCH', body: JSON.stringify(data)})).ok).toBe(true);
    const moved = first.cards[0];
    await edit('/api/canvases/' + board.id + '/cards/' + moved.channelId, {x: 401, y: 704, version: moved.version});
    await edit('/api/channels/' + source.channelId, {name: 'Edited'});
    const link = first.links[0];
    const links = (await (await request('/api/flows/links?channelId=' + link.from)).json()).links;
    expect((await request('/api/flows/links/' + link.id + '?version=' + links[0].version, {method: 'DELETE'})).ok).toBe(
      true
    );
    expect(await boot()).toEqual(board);
    const again = await fetchBoard();
    expect(again.links).toHaveLength(1);
    expect(again.cards).toContainEqual(expect.objectContaining({channelId: moved.channelId, x: 401, y: 704}));
    expect(again.cards).toContainEqual(expect.objectContaining({channelId: source.channelId, title: 'Edited'}));
    const removed = again.cards.find((c: {channelId: string}) => c.channelId === record.channelId);
    expect(
      (
        await request('/api/canvases/' + board.id + '/cards/' + record.channelId + '?version=' + removed.version, {
          method: 'DELETE',
        })
      ).ok
    ).toBe(true);
    await boot();
    const before = await fetchBoard();
    expect(before.cards).toHaveLength(3);
    expect(await service.channels()).toHaveLength(4);
    // Add two independent read-only roles. Keep all existing edits and leave a removed card removed.
    const expanded: Project = {
      ...project, roles: [
        ...project.roles,
        {id:'audit', agent:'Inspector', dispatch:'source'},
        {id:'trend', agent:'Analyst', dispatch:'source'},
      ],
    };
    const expandedBoard = await boot(undefined, expanded);
    expect(expandedBoard.cards.slice(4).map(c=>c.panel)).toEqual(['source','inbox','source','inbox']);
    const refreshed = await fetchBoard();
    expect(refreshed.cards).toHaveLength(7);
    expect(refreshed.links).toHaveLength(before.links.length + 2);
    expect(refreshed.links).toEqual(expect.arrayContaining(before.links));
    expect(refreshed.cards).toContainEqual(expect.objectContaining({channelId:moved.channelId,x:401,y:704}));
    expect(refreshed.cards.filter((card:{x:number})=>card.x>1028)).toHaveLength(4);
    expect(await boot(undefined,expanded)).toEqual(expandedBoard);
    expect((await fetchBoard()).links).toHaveLength(refreshed.links.length);
    expect(factory.dispatch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    nest.canvasPresence.stop();
    nest.store.db.close();
    ops.db.close();
    rmSync(directory, {recursive: true, force: true});
  }
});

it('surfaces only current exceptions and unresolved scheduled failures on the correct cards',()=>{
  const board = {
    id:'board',
    cards:[
      {channelId:'a',panel:'source' as const,role:'audit',label:'Run'},
      {channelId:'b',panel:'inbox' as const,role:'audit',label:'Read'},
      {channelId:'c',panel:'inbox' as const,role:'measure',label:'Review'},
    ],
  };
  const schedule = {enabled:true,days:[4],time:'09:45',timezone:'UTC',source:'remote'};
  const run = {id:'audit-1',kind:'audit',workflow:'nightly',version:'secret',status:'completed',source:'remote',trigger:'schedule'};
  const state = {
    ...snapshot,
    definition:{...snapshot.definition, workflows:[{id:'nightly',kind:'audit',schedule},{id:'daily',kind:'audit',schedule}]},
    runs:[
      {...run,id:'audit-5',source:'test'}, {...run,id:'audit-4',workflow:'daily'},
      {...run,id:'audit-3',status:'failed'}, {...run,id:'audit-2',workflow:'daily',status:'failed'},run,
    ],
  };
  const report = {id:run.id, current:true, records:[{id:'private'}], dispatchable:false, attention:1};
  const reports = [
    {...report,id:'audit-5',records:[],attention:0},
    {...report,id:'audit-0',current:false,attention:7},
    report,
  ];
  const tools=canvasTools(board,state,reports);
  expect(tools.cards.map(c=>c.status)).toEqual(['waiting','waiting','idle']);
  expect(tools.cards[0].subtitle).toContain('1 scheduled run failed');
  expect(tools.cards[1].subtitle).toContain('1 item needs attention');
  expect(runSummary(run,reports)).toContain('1 item needs attention');
  expect(JSON.stringify({tools,summary:runSummary(run,reports)})).not.toMatch(/secret|private/);
  state.runs.unshift({...run,id:'new'});
  const resolved=canvasTools(board,state,[reports[0]]);
  expect(resolved.cards.map(c=>c.status)).toEqual(['ready','idle','idle']);
  expect(resolved.cards[1].subtitle).toContain('1 current report');
});

it('routes automatic errors to review without requesting approval for completed work',()=>{
  const board={id:'board',cards:[
    {channelId:'a',panel:'record' as const,role:'draft',label:'Dispatch'},
    {channelId:'b',panel:'review' as const,role:'draft',label:'Review'},
  ]};
  const failed = {...snapshot.runs[0],source:'live',trigger:'automatic',status:'failed',input:{id:'one'}};
  const succeeded = {...failed,id:'newer',status:'completed',input:{id:'two'}};
  const state={...snapshot,runs:[succeeded,failed,{...failed,id:'older'}]};
  const tools=canvasTools(board,state);
  expect(tools.cards.map(card=>card.status)).toEqual(['ready','waiting']);
  expect(tools.cards[1].subtitle).toBe('1 automatic run failed');
  state.runs.unshift({...succeeded,id:'done',input:{id:'one'}});
  const review=canvasTools(board,state).cards[1];
  expect(review.status).toBe('completed');
  expect(review.subtitle).not.toMatch(/approval/);
});

it('offers one approval per role, including source checkpoints and projects without reports', () => {
  const canvas = {
    id: 'board',
    cards: [
      {channelId: 'a', panel: 'source' as const, role: 'measure', label: 'Run'},
      {channelId: 'b', panel: 'inbox' as const, role: 'measure', label: 'View'},
      {channelId: 'c', panel: 'record' as const, role: 'draft', label: 'Dispatch'},
      {channelId: 'd', panel: 'review' as const, role: 'draft', label: 'Review'},
    ],
  };
  const state = {...snapshot, runs: [...snapshot.runs, {...snapshot.runs[0], id: 'measure-run', kind: 'measure'}]};
  const tools = canvasTools(canvas, state);
  expect(tools.cards.map(c => c.status)).toEqual(['waiting', 'idle', 'ready', 'waiting']);
  expect(tools.cards[0].subtitle).toBe('1 run awaiting approval');
  expect(tools.cards[3].subtitle).toBe('1 run awaiting approval');
  canvas.cards[1] = {...canvas.cards[1], panel: 'review'};
  expect(canvasTools(canvas, state).cards.map(c => c.status)).toEqual(['ready', 'waiting', 'ready', 'waiting']);
});
