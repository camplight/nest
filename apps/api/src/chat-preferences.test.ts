import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp as createEngine } from '../../../vendor/orgops/apps/api/src/app';
import { createOrgOpsClient } from '@nest/orgops-client';
import { createApp } from './app';

describe('chat preference and service-agent endpoints against the unchanged engine', () => {
  let dir: string, engine: ReturnType<typeof createEngine>, product: ReturnType<typeof createApp>;
  let owner: Record<string, string>, mate: Record<string, string>, ownerId: string;
  const json = { 'content-type': 'application/json' };
  const call = (h: Record<string, string>, method: string, path: string, body?: unknown) =>
    product.app.request(path, { method, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  async function start(canvasEnabled?: boolean) {
    dir = mkdtempSync(join(tmpdir(), 'nest-chat-prefs-test-'));
    engine = createEngine({ dbPath: join(dir, 'engine.sqlite'), dataDir: dir, adminUser: 'owner', adminPass: 'password', runnerToken: 'runner-secret' });
    const client = createOrgOpsClient('http://engine', (async (url, init) => engine.app.fetch(new Request(url, init))) as typeof fetch);
    product = createApp({ orgops: client, dbPath: join(dir, 'product.sqlite'), ...(canvasEnabled === undefined ? {} : { canvasEnabled }) });
    const login = async (username: string) => {
      const r = await product.app.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ username, password: 'password' }) });
      return { ...json, cookie: r.headers.get('set-cookie')!.split(';')[0] };
    };
    owner = await login('owner');
    expect((await call(owner, 'POST', '/api/humans/invite', { username: 'mate', tempPassword: 'password' })).status).toBeLessThan(300);
    engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run('mate');
    mate = await login('mate');
    ownerId = (await (await call(owner, 'GET', '/api/humans')).json()).find((h: any) => h.username === 'owner').id;
  }
  const channel = async (h: Record<string, string>, name: string) => (await (await call(h, 'POST', '/api/channels', { name, visibility: 'PRIVATE' })).json()).id as string;
  afterEach(() => { product.store.close(); engine.db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('star then list returns the starred channel', async () => {
    await start();
    const id = await channel(owner, 'Plans');
    const starred = await call(owner, 'PUT', `/api/chat-preferences/${id}/star`, { starred: true });
    expect(starred.status).toBe(200);
    expect(await starred.json()).toMatchObject({ channelId: id, starred: true });
    const list = await (await call(owner, 'GET', '/api/chat-preferences')).json();
    expect(list).toEqual(expect.arrayContaining([expect.objectContaining({ channelId: id, starred: true })]));
    expect((await call(owner, 'PUT', `/api/chat-preferences/${id}/star`, { starred: 'yes' })).status).toBe(400);
  });

  it('visit records lastVisitedAt', async () => {
    await start();
    const id = await channel(owner, 'Plans');
    const before = Date.now();
    expect((await call(owner, 'POST', `/api/chat-preferences/${id}/visit`)).status).toBe(204);
    const list = await (await call(owner, 'GET', '/api/chat-preferences')).json();
    expect(list.find((p: any) => p.channelId === id).lastVisitedAt).toBeGreaterThanOrEqual(before);
  });

  it('star on a channel the human is not in returns 404 and stores nothing', async () => {
    await start();
    const id = await channel(mate, 'Private to mate');
    expect((await call(owner, 'PUT', `/api/chat-preferences/${id}/star`, { starred: true })).status).toBe(404);
    expect((await call(owner, 'POST', `/api/chat-preferences/${id}/visit`)).status).toBe(404);
    expect(product.store.chatPreferences.list(ownerId, [id])).toEqual([]);
  });

  it('service agent name comes from the switchyard.agent setting with canvas off', async () => {
    await start(false);
    product.store.db.prepare('INSERT INTO product_settings VALUES(?,?)').run('switchyard.agent', JSON.stringify({ id: 'a1', name: 'Switchyard' }));
    const r = await call(owner, 'GET', '/api/service-agent');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ name: 'Switchyard' });
  });

  it('service agent is null when the setting is unset', async () => {
    await start();
    expect(await (await call(owner, 'GET', '/api/service-agent')).json()).toEqual({ name: null });
  });

  it('project star still works through PUT /api/projects/:id/star', async () => {
    await start();
    const channelId = await channel(owner, 'Project room');
    const projectId = randomUUID();
    expect((await call(owner, 'POST', '/api/projects', { id: projectId, name: 'Launch', description: 'Ship it', channelId })).status).toBe(201);
    expect((await call(owner, 'PUT', `/api/projects/${projectId}/star`, { starred: true })).status).toBe(200);
    const list = await (await call(owner, 'GET', '/api/chat-preferences')).json();
    expect(list.find((p: any) => p.channelId === channelId)).toMatchObject({ starred: true });
  });
});
