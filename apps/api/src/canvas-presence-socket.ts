// The live presence endpoint, GET /ws/canvases/:id: who may connect, and the WebSocket around the in-memory hub.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { ProductDb } from '@nest/db';
import type { OrgOpsClient } from '@nest/orgops-client';
import { createCanvasPresence, PRESENCE_MAX_PAYLOAD, type CanvasPresence } from './canvas-presence';

export type CanvasPresenceGateway = {
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, canvasId: string): Promise<void>;
  /** After a saved change to the canvas (any successful non-GET canvas route). */
  changed(canvasId: string): void;
  /** The people connected to a canvas now, each once. */
  here(canvasId: string): string[];
  stop(): void;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS: Record<number, string> = { 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' };
/** Dead connections (a closed laptop) would leave their cursor behind; a missed pong ends them. */
const HEARTBEAT_MS = 30_000;

function refuse(socket: Duplex, status: number) {
  if (socket.writable) socket.end(`HTTP/1.1 ${status} ${STATUS[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  else socket.destroy();
}
/**
 * Browsers always send Origin on a WebSocket. The session cookie is SameSite=Strict (as for the engine's /ws), and a page on
 * another host is refused here too. Ports may differ: a UI can point `wsBaseUrl` at the API's own port on the same host.
 */
function sameOrigin(request: IncomingMessage) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).hostname === new URL(`http://${request.headers.host ?? ''}`).hostname; } catch { return false; }
}

export function createCanvasPresenceGateway({ orgops, store, enabled, presence }: {
  orgops: Pick<OrgOpsClient, 'currentHuman'>; store: ProductDb; enabled: boolean; presence?: CanvasPresence;
}): CanvasPresenceGateway {
  const hub = presence ?? createCanvasPresence({ canAccess: async (canvasId, humanId) => store.canvases.get(canvasId, humanId)?.role ?? null });
  // Bigger frames than the hub reads close the connection; up to it they are dropped by the hub.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: PRESENCE_MAX_PAYLOAD * 2 });
  const alive = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      try { ws.ping(); } catch {}
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    async handleUpgrade(request, socket, head, canvasId) {
      socket.on('error', () => {});
      if (!enabled || !UUID.test(canvasId)) return refuse(socket, 404);
      if (!sameOrigin(request)) return refuse(socket, 403);
      const headers = new Headers();
      if (typeof request.headers.cookie === 'string') headers.set('cookie', request.headers.cookie);
      let human;
      try { human = await orgops.currentHuman(headers); } catch { return refuse(socket, 503); }
      if (!human) return refuse(socket, 401);
      if (human.mustChangePassword) return refuse(socket, 403);
      const canvas = store.canvases.get(canvasId, human.id);
      if (!canvas) return refuse(socket, 404);
      if (socket.destroyed) return;
      sockets.handleUpgrade(request, socket, head, ws => {
        alive.add(ws);
        ws.on('pong', () => alive.add(ws));
        const connection = hub.join(canvasId, { humanId: human.id, name: human.username, role: canvas.role }, {
          send: text => { if (ws.readyState === WebSocket.OPEN) ws.send(text); },
          close: (code, reason) => ws.close(code, reason),
        });
        if (!connection) { ws.close(4429, 'Too many people on this canvas'); return; }
        ws.on('message', (data, binary) => { if (!binary) connection.receive(Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)); });
        ws.on('close', () => connection.close());
        ws.on('error', () => connection.close());
      });
    },
    changed(canvasId) { void hub.changed(canvasId).catch(() => {}); },
    here: canvasId => hub.here(canvasId),
    stop() {
      clearInterval(heartbeat);
      hub.stop();
      for (const ws of sockets.clients) ws.terminate();
    },
  };
}
