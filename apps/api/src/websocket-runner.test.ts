import {createServer, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {once} from 'node:events';
import {it, expect} from 'vitest';
import {WebSocket, WebSocketServer} from 'ws';
import {attachEngineWebSocket} from './websocket';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function close(server: Server) {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

it('forwards the runner route and translated token, and relays wakeups', async () => {
  const engine = createServer();
  const sockets = new WebSocketServer({noServer:true});
  let receivedPath: string | undefined;
  let receivedToken: string | string[] | undefined;
  engine.on('upgrade', (request, socket, head) => {
    receivedPath = request.url;
    receivedToken = request.headers['x-orgops-runner-token'];
    sockets.handleUpgrade(request, socket, head, ws => {
      ws.on('message', () => ws.send(JSON.stringify({type:'event.available'})));
    });
  });
  const upstream = await listen(engine);
  const proxy = createServer();
  attachEngineWebSocket(proxy, upstream);
  const url = await listen(proxy);
  const client = new WebSocket(url.replace('http:', 'ws:')+'/api/runners/runner-123/ws', {
    headers:{'x-nest-runner-token':'test-only-token'}, handshakeTimeout:2000,
  });
  try {
    await once(client, 'open');
    const reply = once(client, 'message');
    client.send(JSON.stringify({type:'ping'}));
    expect(JSON.parse(String((await reply)[0]))).toEqual({type:'event.available'});
    expect(receivedPath).toBe('/api/runners/runner-123/ws');
    expect(receivedToken).toBe('test-only-token');
  } finally {
    client.terminate();
    for (const ws of sockets.clients) ws.terminate();
    await close(proxy); await close(engine); sockets.close();
  }
});

it('preserves an engine authentication rejection instead of resetting the socket', async () => {
  const engine = createServer();
  engine.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
  const upstream = await listen(engine);
  const proxy = createServer();
  attachEngineWebSocket(proxy, upstream);
  const url = await listen(proxy);
  const client = new WebSocket(url.replace('http:', 'ws:')+'/api/runners/runner-123/ws', {handshakeTimeout:2000});
  client.on('error', () => {});
  try {
    const status = await new Promise<number|undefined>((resolve, reject) => {
      client.once('unexpected-response', (_req, response) => {response.resume(); resolve(response.statusCode);});
      client.once('error', reject);
    });
    expect(status).toBe(401);
  } finally {
    client.terminate(); await close(proxy); await close(engine);
  }
});
