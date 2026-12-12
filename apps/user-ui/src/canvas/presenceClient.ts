// Live presence for one open canvas: the other people on it, their cursors, views and the items they are moving.
// The canvas works without it (5 s sync); a dropped connection retries with backoff.
import {holdKey, type PresenceHold, type PresencePeer, type PresenceServerMessage, type PresenceTarget, type PresenceView} from '@nest/schemas';

export type WebSocketLike = {
  readyState: number;
  send(text: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: {data: unknown}) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
};
export type RemoteHold = {hold: PresenceHold; peer: PresencePeer};
export type PresenceSnapshot = {peers: readonly PresencePeer[]; holds: ReadonlyMap<string, RemoteHold>};
export type PresenceClient = {
  snapshot(): PresenceSnapshot;
  subscribe(listener: () => void): () => void;
  /** The pointer in canvas units, or null when it left the canvas. */
  cursor(point: {x: number; y: number} | null): void;
  view(view: PresenceView): void;
  hold(hold: PresenceHold | null): void;
  close(): void;
};

export const PRESENCE_SEND_MS = 50;
export const PRESENCE_VIEW_MS = 250;
const RETRY_FIRST_MS = 1000, RETRY_MAX_MS = 30_000;
const OPEN = 1;
export const EMPTY_PRESENCE: PresenceSnapshot = {peers: [], holds: new Map()};

/** The canvas's live endpoint under the app's WebSocket base (`wsUrl()`), e.g. `wss://host/ws/canvases/<id>`. */
export const presenceUrl = (wsBase: string, canvasId: string) => `${wsBase.replace(/\/+$/, '')}/canvases/${encodeURIComponent(canvasId)}`;

/** Sends at most one value per interval; the latest value always goes out at the end. */
function throttle<T>(interval: number, send: (value: T) => void) {
  let last = -Infinity, timer: ReturnType<typeof setTimeout> | null = null, pending: {value: T} | null = null;
  const flush = () => { timer = null; if (pending) { const {value} = pending; pending = null; last = Date.now(); send(value); } };
  return {
    push(value: T) {
      const wait = last + interval - Date.now();
      if (wait <= 0 && !timer) { last = Date.now(); send(value); return; }
      pending = {value};
      timer ??= setTimeout(flush, Math.max(0, wait));
    },
    /** Sends now, dropping anything pending. */
    now(value: T) { if (timer) clearTimeout(timer); timer = null; pending = null; last = Date.now(); send(value); },
    cancel() { if (timer) clearTimeout(timer); timer = null; pending = null; },
  };
}

export function createPresenceClient({url, humanId, socket = target => new WebSocket(target) as unknown as WebSocketLike, onChanged, onDenied, onConnection}: {
  url: string; humanId: string; socket?: (url: string) => WebSocketLike;
  onChanged(): void; onDenied(target: PresenceTarget): void;
  /** True once the server welcomes this tab (saved changes are pushed from then on), false when the socket drops. */
  onConnection?(connected: boolean): void;
}): PresenceClient {
  const peers = new Map<string, PresencePeer>();
  const listeners = new Set<() => void>();
  let snapshot: PresenceSnapshot = EMPTY_PRESENCE;
  let ws: WebSocketLike | null = null, closed = false, attempt = 0, retry: ReturnType<typeof setTimeout> | null = null;
  let welcomed = false, dropped = false;
  let lastView: PresenceView | null = null, viewTimer: ReturnType<typeof setTimeout> | null = null;

  function publish() {
    const others = [...peers.values()].filter(peer => peer.humanId !== humanId);
    const holds = new Map<string, RemoteHold>();
    for (const peer of others) if (peer.hold) holds.set(holdKey(peer.hold.target), {hold: peer.hold, peer});
    // Cursor moves keep the holds object, so the surface (which reads only holds) does not re-render for them.
    const previous = snapshot.holds;
    const same = holds.size === previous.size && [...holds].every(([key, value]) => {
      const before = previous.get(key);
      return before?.hold === value.hold && before.peer.id === value.peer.id;
    });
    snapshot = {peers: others, holds: same ? previous : holds};
    for (const listener of listeners) listener();
  }
  const write = (message: unknown) => { if (!closed && ws?.readyState === OPEN) ws.send(JSON.stringify(message)); };
  const cursor = throttle<{x: number; y: number} | null>(PRESENCE_SEND_MS, point => write(point ? {t: 'cursor', ...point} : {t: 'cursor', x: null}));
  const hold = throttle<PresenceHold | null>(PRESENCE_SEND_MS, value => write({t: 'hold', hold: value}));

  function receive(message: PresenceServerMessage) {
    switch (message.t) {
      case 'hello':
        attempt = 0;
        peers.clear();
        for (const peer of message.peers) peers.set(peer.id, peer);
        welcomed = true;
        onConnection?.(true);
        // Back after a drop: changes saved meanwhile were never pushed to this tab.
        if (dropped) { dropped = false; onChanged(); }
        break;
      case 'join': peers.set(message.peer.id, message.peer); break;
      case 'leave': if (!peers.delete(message.id)) return; break;
      case 'cursor': case 'view': case 'hold': {
        const peer = peers.get(message.id);
        if (!peer) return;
        if (message.t === 'cursor') peers.set(peer.id, {...peer, cursor: message.x === null ? null : {x: message.x, y: message.y ?? 0}});
        else if (message.t === 'view') peers.set(peer.id, {...peer, view: {cx: message.cx, cy: message.cy, zoom: message.zoom}});
        else peers.set(peer.id, {...peer, hold: message.hold});
        break;
      }
      case 'changed': onChanged(); return;
      case 'denied': onDenied(message.target); return;
      default: return;
    }
    publish();
  }

  function connect() {
    retry = null;
    const current = ws = socket(url);
    current.onopen = () => { if (lastView) write({t: 'view', ...lastView}); };
    current.onmessage = event => {
      if (ws !== current) return;
      try { receive(JSON.parse(String(event.data)) as PresenceServerMessage); } catch {}
    };
    current.onerror = () => {};
    current.onclose = () => {
      if (ws !== current || closed) return;
      ws = null;
      if (welcomed) { welcomed = false; dropped = true; onConnection?.(false); }
      if (peers.size) { peers.clear(); publish(); }
      retry = setTimeout(connect, Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** attempt));
      attempt++;
    };
  }
  connect();

  return {
    snapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    cursor: point => { if (point) cursor.push(point); else cursor.now(null); },
    view(view) {
      lastView = view;
      if (viewTimer) clearTimeout(viewTimer);
      viewTimer = setTimeout(() => { viewTimer = null; write({t: 'view', ...view}); }, PRESENCE_VIEW_MS);
    },
    hold: value => { if (value) hold.push(value); else hold.now(null); },
    close() {
      closed = true;
      cursor.cancel(); hold.cancel();
      if (retry) clearTimeout(retry);
      if (viewTimer) clearTimeout(viewTimer);
      ws?.close();
      listeners.clear();
    },
  };
}
