import { it, expect } from 'vitest';
import { serve } from '@hono/node-server';
import { createApp as createEngine } from '../../../vendor/orgops/apps/api/src/app';
import { createOrgOpsClient } from '@nest/orgops-client';
import { openProductDb } from '@nest/db';
import type { PresenceServerMessage } from '@nest/schemas';
import { createApp } from './app';
import { attachEngineWebSocket } from './websocket';
import { WebSocket } from 'ws';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

/** Collects a socket's messages so a test can wait for one that matches. */
function inbox(ws: WebSocket) {
  const seen: PresenceServerMessage[] = [];
  const waiters: { match(m: PresenceServerMessage): boolean; resolve(m: PresenceServerMessage): void }[] = [];
  ws.on('message', data => {
    const message = JSON.parse(String(data)) as PresenceServerMessage;
    seen.push(message);
    for (const waiter of waiters.splice(0)) { if (waiter.match(message)) waiter.resolve(message); else waiters.push(waiter); }
  });
  return {
    seen,
    next(match: (m: PresenceServerMessage) => boolean) {
      const found = seen.find(match);
      if (found) { seen.splice(seen.indexOf(found), 1); return Promise.resolve(found); }
      return new Promise<PresenceServerMessage>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no matching message')), 4000);
        waiters.push({ match, resolve: m => { clearTimeout(timer); seen.splice(seen.indexOf(m), 1); resolve(m); } });
      });
    },
  };
}
const rejected = (ws: WebSocket) => new Promise<number>((resolve, reject) => {
  ws.on('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode ?? 0); });
  ws.on('open', () => reject(new Error('upgrade was accepted')));
  ws.on('error', () => {});
});

it('admits canvas members to live presence, relays between them and follows saved changes', async () => {
  const engine = createEngine({dbPath:':memory:',adminUser:'owner',adminPass:'password'});
  const upstream = serve({fetch:engine.app.fetch, port:0}); engine.injectWebSocket(upstream);
  await once(upstream,'listening');
  const store = openProductDb(':memory:');
  const client = createOrgOpsClient(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
  const product = createApp({store,orgops:client,canvasEnabled:true});
  const server = serve({fetch:product.app.fetch,port:0}); attachEngineWebSocket(server as Server,client.baseUrl,{canvasPresence:product.canvasPresence});
  await once(server,'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const wsBase = url.replace('http:','ws:');
  const sockets: WebSocket[] = [];
  const open = (path: string, headers: Record<string,string> = {}) => { const ws = new WebSocket(wsBase+path,{headers}); sockets.push(ws); return ws; };
  try {
    const login = async (username: string) => {
      const response = await fetch(url+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'password'})});
      expect(response.ok).toBe(true);
      return response.headers.get('set-cookie')!.split(';')[0];
    };
    const owner = await login('owner');
    const call = async <T>(cookie: string, method: string, path: string, body?: unknown) => {
      const response = await fetch(url+path,{method,headers:{cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true);
      return await response.json() as T;
    };
    for (const username of ['mate','stranger']) {
      expect((await fetch(url+'/api/humans/invite',{method:'POST',headers:{cookie:owner,'content-type':'application/json'},body:JSON.stringify({username,tempPassword:'password'})})).ok).toBe(true);
      engine.db.prepare('UPDATE humans SET must_change_password=0 WHERE username=?').run(username);
    }
    const mate = await login('mate'), stranger = await login('stranger');
    const humans = await call<{id:string;username:string}[]>(owner,'GET','/api/humans');
    const mateId = humans.find(h => h.username === 'mate')!.id;
    const canvas = await call<{id:string;version:number}>(owner,'POST','/api/canvases',{id:crypto.randomUUID(),name:'Live'});
    await call(owner,'PUT',`/api/canvases/${canvas.id}/members`,{visibility:'shared',members:[{humanId:mateId,role:'edit'}],version:canvas.version});
    const path = `/ws/canvases/${canvas.id}`;

    expect(await rejected(open(path))).toBe(401);
    expect(await rejected(open(path,{cookie:owner,origin:'http://evil.example'}))).toBe(403);
    // The same host on another port (a UI whose wsBaseUrl points at the API's port) is the same site.
    const port = open(path,{cookie:owner,origin:'http://127.0.0.1:5173'}), inPort = inbox(port);
    await once(port,'open');
    await inPort.next(m => m.t === 'hello');
    port.close(); await once(port,'close');
    expect(await rejected(open(path,{cookie:stranger}))).toBe(404);
    expect(await rejected(open('/ws/canvases/not-a-canvas',{cookie:owner}))).toBe(404);

    const a = open(path,{cookie:owner,origin:url}), inA = inbox(a);
    await once(a,'open');
    expect(await inA.next(m => m.t === 'hello')).toMatchObject({t:'hello',peers:[]});
    const b = open(path,{cookie:mate}), inB = inbox(b);
    await once(b,'open');
    const hello = await inB.next(m => m.t === 'hello') as Extract<PresenceServerMessage,{t:'hello'}>;
    expect(hello.peers.map(p => p.name)).toEqual(['owner']);
    expect(await inA.next(m => m.t === 'join')).toMatchObject({peer:{name:'mate',role:'edit',id:hello.you}});
    // The overview counts who is here, never the viewer.
    const overview = await call<{id:string;here:{humanIds:string[];count:number}}[]>(owner,'GET','/api/canvases/overview');
    expect(overview.find(o => o.id === canvas.id)?.here).toEqual({humanIds:[mateId],count:1});
    a.send(JSON.stringify({t:'cursor',x:12,y:34}));
    expect(await inB.next(m => m.t === 'cursor')).toMatchObject({x:12,y:34});

    const current = (await call<{id:string;version:number}[]>(owner,'GET','/api/canvases')).find(c => c.id === canvas.id)!;
    await call(owner,'PATCH',`/api/canvases/${canvas.id}`,{name:'Live 2',version:current.version});
    await inA.next(m => m.t === 'changed');
    await inB.next(m => m.t === 'changed');

    const shared = (await call<{id:string;version:number}[]>(owner,'GET','/api/canvases')).find(c => c.id === canvas.id)!;
    const closed = once(b,'close');
    await call(owner,'PUT',`/api/canvases/${canvas.id}/members`,{visibility:'private',members:[],version:shared.version});
    const [code] = await closed;
    expect(code).toBe(4403);
    expect(await inA.next(m => m.t === 'leave')).toEqual({t:'leave',id:hello.you});
  } finally {
    for (const ws of sockets) ws.terminate();
    product.canvasPresence.stop();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await new Promise<void>(resolve=>upstream.close(()=>resolve()));
    store.close(); engine.db.close();
  }
}, 20000);
