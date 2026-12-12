import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { engineHeaders } from '@nest/orgops-client';
import type { CanvasPresenceGateway } from './canvas-presence-socket';

/** `/ws` and runner sockets go to the engine; `/ws/canvases/:id` is Nest's own live canvas presence. */
export function attachEngineWebSocket(server: Server, baseUrl: string, options: { canvasPresence?: CanvasPresenceGateway } = {}) {
  const sockets = new WebSocketServer({noServer: true, maxPayload: 1024 * 1024});
  server.on('upgrade', (request, socket, head) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const canvas = /^\/ws\/canvases\/([^/]+)$/.exec(path);
    if (canvas) {
      if (options.canvasPresence) void options.canvasPresence.handleUpgrade(request, socket, head, canvas[1]).catch(() => socket.destroy());
      else socket.destroy();
      return;
    }
    if (path !== '/ws' && !/^\/api\/runners\/[^/]+\/ws$/.test(path)) { socket.destroy(); return; }
    const headers = new Headers();
    for (const name of ['cookie', 'x-nest-runner-token', 'x-orgops-runner-token', 'origin']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const target = new URL(path, baseUrl); target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
    const upstream = new WebSocket(target, {headers: Object.fromEntries(engineHeaders(headers)), handshakeTimeout: 10_000, maxPayload: 1024 * 1024});
    let browser: WebSocket | undefined;
    let rejected = false;
    socket.on('close', () => { if (upstream.readyState === WebSocket.CONNECTING || upstream.readyState === WebSocket.OPEN) upstream.terminate(); });
    upstream.on('unexpected-response', (_request, response) => {
      rejected = true;
      const status = response.statusCode;
      const rejection = status && status >= 400 && status <= 599 ? status : 502;
      response.resume();
      socket.end(`HTTP/1.1 ${rejection} WebSocket upgrade rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      upstream.terminate();
    });
    upstream.on('error', () => { browser?.close(1011, 'Engine connection failed'); if (!browser && !rejected) socket.destroy(); });
    upstream.on('open', () => sockets.handleUpgrade(request, socket, head, ws => {
      browser = ws;
      ws.on('message', (data, binary) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(data, {binary}); });
      upstream.on('message', (data, binary) => { if (ws.readyState === WebSocket.OPEN) ws.send(data, {binary}); });
      ws.on('error', () => upstream.terminate());
      ws.on('close', () => upstream.close());
      upstream.on('close', () => ws.close(1001, 'Engine disconnected'));
    }));
  });
  return sockets;
}
