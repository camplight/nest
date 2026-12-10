import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp as createEngine } from '../../../vendor/orgops/apps/api/src/app';
import { createOrgOpsClient } from '@nest/orgops-client';
import { createApp } from './app';

describe('canvas access API against the unchanged engine', () => {
  let dir: string, engine: ReturnType<typeof createEngine>, product: ReturnType<typeof createApp>;
  const people: Record<string, { headers: Record<string, string>; id: string }> = {};
  const changed: string[] = [];
  const json = { 'content-type': 'application/json' };
  const call = (who: string, method: string, path: string, body?: unknown) =>
    product.app.request(path, { method, headers: people[who].headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const read = async <T>(who: string, method: string, path: string, body?: unknown) => {
    const response = await call(who, method, path, body);
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return await response.json() as T;
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'nest-canvas-access-test-'));
    engine = createEngine({ dbPath: join(dir, 'engine.sqlite'), dataDir: dir, adminUser: 'owner', adminPass: 'password', runnerToken: 'runner-secret' });
    const client = createOrgOpsClient('http://engine', (async (url, init) => engine.app.fetch(new Request(url, init))) as typeof fetch);
    product = createApp({ orgops: client, dbPath: join(dir, 'product.sqlite'), canvasEnabled: true });
    product.canvasPresence.changed = (id: string) => { changed.push(id); };
    const login = async (username: string) => {
      const r = await product.app.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ username, password: 'password' }) });
      return { ...json, cookie: r.headers.get('set-cookie')!.split(';')[0] };
    };
    people.owner = { headers: await login('owner'), id: '' };
    for (const username of ['mate', 'ben', 'cat']) {
      expect((await call('owner', 'POST', '/api/humans/invite', { username, tempPassword: 'password' })).status).toBeLessThan(300);
      engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run(username);
      people[username] = { headers: await login(username), id: '' };
    }
    for (const h of await read<{ id: string; username: string }[]>('owner', 'GET', '/api/humans')) if (people[h.username]) people[h.username].id = h.id;
    changed.length = 0;
  });
  afterEach(() => { product.store.close(); engine.db.close(); rmSync(dir, { recursive: true, force: true }); });

  /** A private chat of the owner's with the given people, placed on a new private canvas of the owner's. */
  async function setup(members: string[] = ['mate']) {
    const chat = await read<{ id: string }>('owner', 'POST', '/api/channels', { name: 'Payments', visibility: 'PRIVATE' });
    for (const who of members) {
      const joined = await call('owner', 'POST', `/api/channels/${chat.id}/subscribe`, { subscriberType: 'HUMAN', subscriberId: who });
      expect(joined.status, `${who} ${people[who].id} ${await joined.clone().text()}`).toBeLessThan(300);
    }
    const canvas = await read<{ id: string; version: number }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Forum' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: chat.id, x: 0, y: 0 }] });
    return { chatId: chat.id, canvasId: canvas.id };
  }

  it('locate lists the closed canvas to a chat member and is 404 for a chat the person cannot see', async () => {
    const { chatId, canvasId } = await setup();
    expect(await read('mate', 'GET', `/api/canvases/locate/${chatId}`)).toEqual({ open: [], closed: [{ id: canvasId, name: 'Forum', ownerId: people.owner.id }] });
    expect((await call('ben', 'GET', `/api/canvases/locate/${chatId}`)).status).toBe(404);
  });

  it('placed lists chats on open canvases, and on closed ones only to their members', async () => {
    const { chatId } = await setup(['mate']);
    const own = await read<{ id: string }>('ben', 'POST', '/api/channels', { name: 'Ben notes', visibility: 'PRIVATE' });
    const benCanvas = await read<{ id: string }>('ben', 'POST', '/api/canvases', { id: randomUUID(), name: 'Ben board' });
    await read('ben', 'POST', `/api/canvases/${benCanvas.id}/cards`, { cards: [{ channelId: own.id, x: 0, y: 0 }] });
    expect(await read('mate', 'GET', '/api/canvases/placed')).toEqual({ channelIds: [chatId] });
    expect(await read('ben', 'GET', '/api/canvases/placed')).toEqual({ channelIds: [own.id] });
    expect(await read('cat', 'GET', '/api/canvases/placed')).toEqual({ channelIds: [] });
  });

  it('accepts a request only from a chat member who cannot open the canvas, and caps them at 10 an hour', async () => {
    const { chatId, canvasId } = await setup(['mate', 'ben']);
    const path = `/api/canvases/${canvasId}/access-requests`;
    expect((await call('owner', 'POST', path, { role: 'view', channelId: chatId })).status).toBe(404);
    expect((await call('mate', 'POST', path, { role: 'view', channelId: randomUUID() })).status).toBe(404);
    expect((await call('cat', 'POST', path, { role: 'view', channelId: chatId })).status).toBe(404);
    expect((await call('mate', 'POST', path, { role: 'edit', humanId: people.ben.id, channelId: chatId })).status).toBe(404);
    expect((await call('mate', 'POST', path, { role: 'view', channelId: chatId, note: 'x'.repeat(501) })).status).toBe(400);
    const created = await call('mate', 'POST', path, { role: 'edit', note: 'on ops this week', channelId: chatId });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ humanId: people.mate.id, requestedBy: people.mate.id, role: 'edit', status: 'pending', canvasName: 'Forum' });
    for (let n = 1; n < 10; n++) expect((await call('mate', 'POST', path, { role: 'view', channelId: chatId })).status).toBe(201);
    expect((await call('mate', 'POST', path, { role: 'view', channelId: chatId })).status).toBe(429);
  });

  it('lets an editor ask on someone else\'s behalf', async () => {
    const { chatId, canvasId } = await setup(['mate', 'ben']);
    const canvas = (await read<{ id: string; version: number }[]>('owner', 'GET', '/api/canvases'))[0];
    await read('owner', 'PUT', `/api/canvases/${canvasId}/members`, { visibility: 'shared', members: [{ humanId: people.ben.id, role: 'edit' }], version: canvas.version });
    const asked = await read('ben', 'POST', `/api/canvases/${canvasId}/access-requests`, { role: 'view', humanId: people.mate.id, channelId: chatId });
    expect(asked).toMatchObject({ humanId: people.mate.id, requestedBy: people.ben.id });
  });

  it('reach returns only the people who cannot open the canvas', async () => {
    const { canvasId } = await setup();
    expect(await read('owner', 'POST', `/api/canvases/${canvasId}/reach`, { humanIds: [people.mate.id, people.owner.id] })).toEqual({ humanIds: [people.mate.id] });
    expect((await call('mate', 'POST', `/api/canvases/${canvasId}/reach`, { humanIds: [] })).status).toBe(404);
  });

  it('decide is owner-only, adds the member, tells live viewers, and the requester sees it once', async () => {
    const { chatId, canvasId } = await setup(['mate', 'ben']);
    const request = await read<{ id: string }>('mate', 'POST', `/api/canvases/${canvasId}/access-requests`, { role: 'edit', channelId: chatId });
    expect((await read<{ incoming: { id: string }[] }>('owner', 'GET', '/api/canvases/access-requests')).incoming.map(r => r.id)).toEqual([request.id]);
    expect((await call('ben', 'POST', `/api/canvases/access-requests/${request.id}/decide`, { decision: 'edit' })).status).toBe(403);
    expect(await read('owner', 'POST', `/api/canvases/access-requests/${request.id}/decide`, { decision: 'edit' })).toMatchObject({ status: 'approved' });
    expect(changed).toContain(canvasId);
    expect((await call('mate', 'GET', `/api/canvases/${canvasId}/board`)).status).toBe(200);
    expect((await call('owner', 'POST', `/api/canvases/access-requests/${request.id}/decide`, { decision: 'view' })).status).toBe(404);
    expect((await read<{ mine: unknown[] }>('mate', 'GET', '/api/canvases/access-requests')).mine).toHaveLength(1);
    expect((await call('mate', 'POST', `/api/canvases/access-requests/${request.id}/seen`)).status).toBe(204);
    expect((await read<{ mine: unknown[] }>('mate', 'GET', '/api/canvases/access-requests')).mine).toEqual([]);
  });
});
