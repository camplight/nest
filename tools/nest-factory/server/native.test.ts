import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Hono} from 'hono';
import {afterEach, expect, it, vi} from 'vitest';
import {localSession} from './artifacts';
import {prepareFlows, registerNative, isCanvasUpgrade} from './native';

afterEach(() => vi.unstubAllGlobals());

it('reserves the two stopped Nest service identities before provisioning workflow agents', async () => {
  const request = vi.fn(async () => Response.json([]));
  for (const name of ['CanvasSystem', 'switchYard']) {
    await expect(prepareFlows(request, '/unused', [name])).rejects.toThrow('reserved');
  }
  expect(request).not.toHaveBeenCalled();
});

it('serves the real workspace on its selected canvas, forwards only local canvas requests and strips credentials', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nest-native-'));
  try {
    writeFileSync(join(root, 'index.html'), 'Nest workspace');
    const request = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({ok: true}, {headers: {'set-cookie': 'sensitive', 'x-orgops-runner-token': 'sensitive'}})
    );
    const app = new Hono();
    registerNative(app, root, 'my-board', request, ['Inspector']);
    expect((await app.request('/')).headers.get('location')).toBe('/?view=canvas&canvas=my-board');
    expect(await (await app.request('/?view=canvas&canvas=my-board')).text()).toBe('Nest workspace');
    const init = {
      method: 'PATCH',
      body: '{"version":1}',
      headers: {cookie: 'other', 'x-orgops-runner-token': 'attacker', 'content-type': 'application/json'},
    };
    const res = await app.request('/api/canvases/my-board/cards/a1?version=1', init);
    expect(res.status).toBe(200);
    expect(res.headers.has('set-cookie')).toBe(false);
    expect(res.headers.has('x-orgops-runner-token')).toBe(false);
    const [path, sent] = request.mock.calls[0];
    expect(path).toBe('/api/canvases/my-board/cards/a1?version=1');
    expect(new Headers(sent?.headers).has('cookie')).toBe(false);
    expect(new Headers(sent?.headers).has('x-orgops-runner-token')).toBe(false);
    for (const [method, path] of [
      ['GET', '/api/secrets'],
      ['GET', '/api/agents/name/env'],
      ['POST', '/api/agents'],
      ['POST', '/api/events'],
      ['POST', '/api/auth/logout'],
      ['GET', '/api/canvases/%2F..%2Fsecrets'],
      ['GET', '/assets/../server/start.ts'],
      ['GET', '/ws'],
      ['GET', '/api/runners/a/ws'],
    ])
      expect((await app.request(path, {method})).status, path).toBe(404);
    for (const [method, path] of [
      ['POST', '/api/flows/schedules'],
      ['PATCH', '/api/flows/schedules/f1'],
      ['POST', '/api/flows/schedules/f1/run'],
    ]) {
      const refusal = await app.request(path, {method});
      expect(refusal.status).toBe(403);
      expect(await refusal.json()).toMatchObject({error: expect.stringContaining('workflow editor')});
    }
    expect(request).toHaveBeenCalledTimes(1);
    for (const [method, path] of [
      ['POST', '/api/flows/links'],
      ['PATCH', '/api/flows/links/id'],
      ['DELETE', '/api/flows/links/id'],
      ['POST', '/api/flows/deliveries/id/decision'],
      ['POST', '/api/projects'],
      ['POST', '/api/messages'],
      ['GET', '/api/canvases/my-board/board'],
      ['GET', '/api/flows/overview'],
      ['GET', '/api/auth/me'],
    ])
      expect((await app.request(path, {method})).ok, path).toBe(true);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

it('keeps stopped service identities and agent launch configuration out of the tray and invitations', async () => {
  const app = new Hono();
  const request = vi.fn(async () =>
    Response.json([{name: 'CanvasSystem'}, {name: 'Switchyard'}, {name: 'Inspector', wrappedConfig: {}}])
  );
  registerNative(app, '.', 'my-board', request, ['Inspector']);
  expect(await (await app.request('/api/agents')).json()).toEqual([{name: 'Inspector'}]);
  const invite = (path: string, body: unknown) => app.request(path, {method: 'POST', body: JSON.stringify(body)});
  expect((await invite('/api/canvases/my-board/cards/c/agents', {agentName: 'CanvasSystem'})).status).toBe(403);
  expect(
    (await invite('/api/projects', {members: [{subscriberType: 'AGENT', subscriberId: 'Switchyard'}]})).status
  ).toBe(403);
  expect(request).toHaveBeenCalledTimes(1);
  expect((await invite('/api/canvases/my-board/cards/c/agents', {agentName: 'Inspector'})).ok).toBe(true);
});

it('keeps the local owner cookie on the fixed loopback origin and refreshes the session on 401', async () => {
  const api = 'http://127.0.0.1:4933';
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, {headers: {'set-cookie': 'nest_session=test1; HttpOnly'}}))
    .mockResolvedValueOnce(new Response(null, {status: 401}))
    .mockResolvedValueOnce(new Response(null, {headers: {'set-cookie': 'nest_session=test2; HttpOnly'}}))
    .mockResolvedValueOnce(new Response('ok'));
  vi.stubGlobal('fetch', fetcher);
  const session = localSession(api, 'local-pass');
  for (const path of ['//other/api/canvases', 'https://other/api', '/\\other/api']) {
    await expect(session.request(path)).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(await (await session.request('/api/auth/me')).text()).toBe('ok');
  expect(fetcher.mock.calls.map(([url]) => url.pathname)).toEqual([
    '/api/auth/login',
    '/api/auth/me',
    '/api/auth/login',
    '/api/auth/me',
  ]);
  expect(new Headers(fetcher.mock.calls[3][1].headers).get('cookie')).toBe('nest_session=test2');
});

it('allows only exact same-origin workspace and presence WebSockets', () => {
  const host = '127.0.0.1:4931',
    origin = 'http://' + host;
  expect(isCanvasUpgrade(4931, host, origin, '/ws')).toBe(true);
  expect(isCanvasUpgrade(4931, host, origin, '/ws/canvases/ab-cd')).toBe(true);
  expect(isCanvasUpgrade(4931, host, undefined, '/ws')).toBe(false);
  expect(isCanvasUpgrade(4931, host, 'http://127.0.0.1:4932', '/ws')).toBe(false);
  expect(isCanvasUpgrade(4931, 'other:4931', 'http://other:4931', '/ws')).toBe(false);
  expect(isCanvasUpgrade(4931, host, origin, '/api/runners/key/ws')).toBe(false);
  expect(isCanvasUpgrade(4931, host, origin, '//other/ws')).toBe(false);
});
