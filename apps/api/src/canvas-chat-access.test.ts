import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp as createEngine } from '../../../vendor/orgops/apps/api/src/app';
import { createOrgOpsClient } from '@nest/orgops-client';
import { createApp } from './app';

// Canvas access opens its chats: people who can open a canvas join every chat on it (user decision, 2026-12-10).
describe('canvas access opens its chats, against the unchanged engine', () => {
  let dir: string, engine: ReturnType<typeof createEngine>, product: ReturnType<typeof createApp>;
  const people: Record<string, { headers: Record<string, string>; id: string }> = {};
  /** Paths of every request Nest made to the engine. */
  const engineCalls: string[] = [];
  const json = { 'content-type': 'application/json' };
  const call = (who: string, method: string, path: string, body?: unknown) =>
    product.app.request(path, { method, headers: people[who].headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const read = async <T>(who: string, method: string, path: string, body?: unknown) => {
    const response = await call(who, method, path, body);
    expect(response.status, `${method} ${path} ${response.status < 300 ? '' : await response.clone().text()}`).toBeLessThan(300);
    return response.status === 204 ? undefined as T : await response.json() as T;
  };
  /** The chats the engine lets the person read (their own view, straight from the engine). */
  const chatsOf = async (who: string) => (await read<{ id: string }[]>(who, 'GET', '/api/channels')).map(c => c.id);

  async function start(token: string) {
    dir = mkdtempSync(join(tmpdir(), 'nest-canvas-chats-test-'));
    engine = createEngine({ dbPath: join(dir, 'engine.sqlite'), dataDir: dir, adminUser: 'owner', adminPass: 'password', runnerToken: 'runner-secret' });
    engineCalls.length = 0;
    const client = createOrgOpsClient('http://engine', (async (url, init) => {
      engineCalls.push(new URL(String(url)).pathname);
      return engine.app.fetch(new Request(url, init));
    }) as typeof fetch);
    product = createApp({ orgops: client, dbPath: join(dir, 'product.sqlite'), canvasEnabled: true, connectionEngineToken: token });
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
  }
  afterEach(() => { product.store.close(); engine.db.close(); rmSync(dir, { recursive: true, force: true }); });

  const chat = async (who: string, name: string, members: string[] = []) => {
    const created = await read<{ id: string }>(who, 'POST', '/api/channels', { name, visibility: 'PRIVATE' });
    for (const member of members) await read(who, 'POST', `/api/channels/${created.id}/subscribe`, { subscriberType: 'HUMAN', subscriberId: member });
    return created.id;
  };
  const version = async (canvasId: string) => (await read<{ id: string; version: number }[]>('owner', 'GET', '/api/canvases')).find(c => c.id === canvasId)!.version;
  const share = async (canvasId: string, body: Record<string, unknown>) =>
    read<{ joined: string[] }>('owner', 'PUT', `/api/canvases/${canvasId}/members`, { ...body, version: await version(canvasId) });

  it('sharing joins chosen people to every chat on the canvas, whoever owns it, and records only new joins', async () => {
    await start('runner-secret');
    const ownChat = await chat('owner', 'Owner plan');
    const already = await chat('owner', 'Already shared', ['mate']);
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Forum' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: ownChat, x: 0, y: 0 }, { channelId: already, x: 400, y: 0 }] });
    // Ben can edit and places a private chat of his own.
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.ben.id, role: 'edit' }] });
    expect(await chatsOf('ben')).toEqual(expect.arrayContaining([ownChat, already]));
    const bens = await chat('ben', 'Ben notes');
    await read('ben', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: bens, x: 800, y: 0 }] });

    const shared = await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.ben.id, role: 'edit' }, { humanId: people.mate.id, role: 'view' }] });
    expect(await chatsOf('mate')).toEqual(expect.arrayContaining([ownChat, already, bens]));
    // The owner joined Ben's chat too: everyone who can open the canvas is in its chats.
    expect(shared.joined.sort()).toEqual([people.ben.id, people.mate.id, people.owner.id].sort());
    const grants = product.store.db.prepare('SELECT channel_id AS channelId FROM product_canvas_chat_grants WHERE human_id=? AND added=1 ORDER BY channel_id').all(people.mate.id);
    expect(grants).toEqual([ownChat, bens].sort().map(channelId => ({ channelId })));
  });

  it('a workspace canvas joins people when they open it, and a chat placed later joins the chosen people', async () => {
    await start('runner-secret');
    const first = await chat('owner', 'First');
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Open plan' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: first, x: 0, y: 0 }] });
    await share(canvas.id, { visibility: 'workspace', workspaceRole: 'view', members: [{ humanId: people.mate.id, role: 'view' }] });
    expect(await chatsOf('mate')).toContain(first);
    expect(await chatsOf('cat')).not.toContain(first);
    await read('cat', 'POST', `/api/canvases/${canvas.id}/opened`);
    expect(await chatsOf('cat')).toContain(first);

    const later = await chat('owner', 'Later');
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: later, x: 400, y: 0 }] });
    expect(await chatsOf('mate')).toContain(later);

    // Someone taken out of a chat is not added back when they open the canvas again.
    await read('owner', 'POST', `/api/channels/${first}/unsubscribe`, { subscriberType: 'HUMAN', subscriberId: 'cat' });
    await read('cat', 'POST', `/api/canvases/${canvas.id}/opened`);
    expect(await chatsOf('cat')).not.toContain(first);
  });

  it('losing access removes people only from the chats they joined through the canvas, when asked', async () => {
    await start('runner-secret');
    const granted = await chat('owner', 'Granted');
    const already = await chat('owner', 'Already', ['mate']);
    const mates = await chat('mate', 'Mate own');
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Forum' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: granted, x: 0, y: 0 }, { channelId: already, x: 400, y: 0 }] });
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.mate.id, role: 'edit' }, { humanId: people.ben.id, role: 'view' }] });
    await read('mate', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: mates, x: 800, y: 0 }] });
    expect(await chatsOf('ben')).toEqual(expect.arrayContaining([granted, already, mates]));

    // Ben loses access and is kept in the chats; mate loses access and is removed from the granted one only.
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.mate.id, role: 'edit' }], removeFromChats: false });
    expect(await chatsOf('ben')).toEqual(expect.arrayContaining([granted, already, mates]));
    const after = await share(canvas.id, { visibility: 'private', members: [], removeFromChats: true });
    expect(after.joined).toEqual([people.owner.id]);
    const left = await chatsOf('mate');
    expect(left).not.toContain(granted);
    expect(left).toEqual(expect.arrayContaining([already, mates]));
    expect(await chatsOf('owner')).toEqual(expect.arrayContaining([granted, already, mates]));
  });

  it('opens only chats whose placer is still in them: never one they only see, or were taken out of', async () => {
    await start('runner-secret');
    const removed = await chat('owner', 'Ben was here', ['ben']);
    const open = await read<{ id: string }>('owner', 'POST', '/api/channels', { name: 'Open to all', visibility: 'PUBLIC' });
    const kept = await chat('ben', 'Ben notes');
    const canvas = await read<{ id: string }>('ben', 'POST', '/api/canvases', { id: randomUUID(), name: 'Bens' });
    await read('ben', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: removed, x: 0, y: 0 }, { channelId: open.id, x: 400, y: 0 }, { channelId: kept, x: 800, y: 0 }] });
    // The chat's owner takes Ben out; Ben's card stays on his canvas.
    await read('owner', 'POST', `/api/channels/${removed}/unsubscribe`, { subscriberType: 'HUMAN', subscriberId: 'ben' });
    const version = (await read<{ id: string; version: number }[]>('ben', 'GET', '/api/canvases')).find(c => c.id === canvas.id)!.version;
    await read('ben', 'PUT', `/api/canvases/${canvas.id}/members`, { visibility: 'shared', members: [{ humanId: people.mate.id, role: 'edit' }], version });
    const mates = await chatsOf('mate');
    expect(mates).toContain(kept);
    expect(mates).not.toContain(removed);
    const members = (await read<{ id: string; participants: { subscriberType: string; subscriberId: string }[] }[]>('owner', 'GET', '/api/channels'))
      .find(c => c.id === open.id)!.participants.filter(p => p.subscriberType === 'HUMAN').map(p => p.subscriberId);
    expect(members).not.toContain('mate');
  });

  it('reaches the engine on a canvas open or a requests poll only when someone still needs adding', async () => {
    await start('runner-secret');
    const first = await chat('owner', 'First');
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Quiet' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: first, x: 0, y: 0 }] });
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.mate.id, role: 'view' }] });
    expect(await chatsOf('mate')).toContain(first);
    engineCalls.length = 0;
    await read('mate', 'POST', `/api/canvases/${canvas.id}/opened`);
    await read('mate', 'GET', '/api/canvases/access-requests');
    await read('mate', 'GET', '/api/canvases/overview');
    expect(engineCalls.filter(path => path === '/api/channels' || path === '/api/humans')).toEqual([]);
  });

  it('lets a canvas editor in a chat add an agent they can use, which the engine alone refuses', async () => {
    await start('runner-secret');
    const owned = await chat('owner', 'Owner plan');
    const elsewhere = await chat('owner', 'Not on the canvas', ['mate']);
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Forum' });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: owned, x: 0, y: 0 }] });
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.mate.id, role: 'edit' }, { humanId: people.ben.id, role: 'view' }, { humanId: people.cat.id, role: 'edit' }] });
    const made = await call('mate', 'POST', '/api/agents', { name: 'MateBot', modelId: 'test', workspacePath: join(dir, 'MateBot'), desiredState: 'STOPPED' });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    const hidden = await call('owner', 'POST', '/api/agents', { name: 'OwnerOnly', modelId: 'test', workspacePath: join(dir, 'OwnerOnly'), desiredState: 'STOPPED', visibility: 'PRIVATE' });
    expect(hidden.status, await hidden.clone().text()).toBeLessThan(300);
    const agentsIn = async (id: string) => (await read<{ id: string; participants: { subscriberType: string; subscriberId: string }[] }[]>('owner', 'GET', '/api/channels'))
      .find(c => c.id === id)!.participants.filter(p => p.subscriberType === 'AGENT').map(p => p.subscriberId);
    const addAgent = (who: string, channelId: string, agentName: string) => call(who, 'POST', `/api/canvases/${canvas.id}/cards/${channelId}/agents`, { agentName });

    // The engine lets only the chat's owner add members.
    expect((await call('mate', 'POST', `/api/channels/${owned}/subscribe`, { subscriberType: 'AGENT', subscriberId: 'MateBot' })).status).toBe(403);
    expect((await addAgent('mate', owned, 'MateBot')).status).toBe(200);
    expect(await agentsIn(owned)).toContain('MateBot');
    // Not for an agent they cannot see, a viewer, an editor who left the chat, or a chat that is not a card here.
    expect((await addAgent('mate', owned, 'OwnerOnly')).status).toBe(404);
    expect((await addAgent('ben', owned, 'MateBot')).status).toBe(403);
    await read('owner', 'POST', `/api/channels/${owned}/unsubscribe`, { subscriberType: 'HUMAN', subscriberId: 'cat' });
    expect((await addAgent('cat', owned, 'MateBot')).status).toBe(404);
    expect((await addAgent('mate', elsewhere, 'MateBot')).status).toBe(404);
    expect(await agentsIn(owned)).toEqual(['MateBot']);
  });

  it('without a service token joins people only to the chats the sharer manages', async () => {
    await start('');
    const ownChat = await chat('owner', 'Owner plan');
    const canvas = await read<{ id: string }>('owner', 'POST', '/api/canvases', { id: randomUUID(), name: 'Forum' });
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.ben.id, role: 'edit' }] });
    const bens = await chat('ben', 'Ben notes');
    await read('ben', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: bens, x: 800, y: 0 }] });
    await read('owner', 'POST', `/api/canvases/${canvas.id}/cards`, { cards: [{ channelId: ownChat, x: 0, y: 0 }] });
    await share(canvas.id, { visibility: 'shared', members: [{ humanId: people.ben.id, role: 'edit' }, { humanId: people.mate.id, role: 'view' }] });
    const mates = await chatsOf('mate');
    expect(mates).toContain(ownChat);
    expect(mates).not.toContain(bens);
  });
});
