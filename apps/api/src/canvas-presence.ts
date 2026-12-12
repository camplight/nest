// Live presence on shared canvases: an in-memory hub per canvas that relays cursors, views and holds between the people on
// it. Nothing is stored; a restart forgets it and clients reconnect. See docs/superpowers/specs/2026-12-10-canvas-live-presence-design.md.
import { randomUUID } from 'node:crypto';
import { holdKey, presenceColour, PresenceClientMessageSchema, type PresenceHold, type PresencePeer, type PresenceRole, type PresenceServerMessage } from '@nest/schemas';

export const PRESENCE_MAX_PAYLOAD = 2048;
export const PRESENCE_MAX_PER_SECOND = 40;
export const PRESENCE_MAX_PER_CANVAS = 50;
export const PRESENCE_AUDIT_MS = 30_000;
/** The close code for a connection whose person can no longer read the canvas. */
export const PRESENCE_LOST_ACCESS = 4403;

export type PresenceSocket = { send(text: string): void; close(code: number, reason: string): void };
export type PresenceConnection = { id: string; receive(raw: string | Buffer): void; close(): void };
export type CanvasPresence = {
  /** Null when the canvas already has the most connections it takes. */
  join(canvasId: string, person: { humanId: string; name: string; role: PresenceRole }, socket: PresenceSocket): PresenceConnection | null;
  /** A saved change: every connection on the canvas refreshes, then access is checked again. */
  /** The people connected to a canvas now, each once, sorted. */
  here(canvasId: string): string[];
  changed(canvasId: string): Promise<void>;
  /** Checks every connection's access (also run every 30 s). */
  audit(): Promise<void>;
  stop(): void;
};
type Peer = PresencePeer & { canvasId: string; socket: PresenceSocket; windowStart: number; count: number };

export function createCanvasPresence({ canAccess, now = Date.now, auditInterval = PRESENCE_AUDIT_MS }: {
  canAccess(canvasId: string, humanId: string): Promise<PresenceRole | null>;
  now?: () => number;
  /** 0 turns the timer off (tests call audit() themselves). */
  auditInterval?: number;
}): CanvasPresence {
  const canvases = new Map<string, Map<string, Peer>>();

  const public_ = ({ canvasId: _c, socket: _s, windowStart: _w, count: _n, ...peer }: Peer): PresencePeer => peer;
  const deliver = (peer: Peer, message: PresenceServerMessage) => { try { peer.socket.send(JSON.stringify(message)); } catch {} };
  const others = (peer: Peer, message: PresenceServerMessage) => {
    for (const other of canvases.get(peer.canvasId)?.values() ?? []) if (other.id !== peer.id) deliver(other, message);
  };
  const holder = (canvasId: string, key: string) =>
    [...canvases.get(canvasId)?.values() ?? []].find(peer => peer.hold && holdKey(peer.hold.target) === key);

  function leave(peer: Peer) {
    const room = canvases.get(peer.canvasId);
    if (!room?.delete(peer.id)) return;
    if (!room.size) canvases.delete(peer.canvasId);
    others(peer, { t: 'leave', id: peer.id });
  }
  function release(peer: Peer) {
    if (!peer.hold) return;
    peer.hold = null;
    others(peer, { t: 'hold', id: peer.id, hold: null });
  }

  function receive(peer: Peer, raw: string | Buffer) {
    const time = now();
    if (time - peer.windowStart >= 1000) { peer.windowStart = time; peer.count = 0; }
    const over = ++peer.count > PRESENCE_MAX_PER_SECOND;
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    if (text.length > PRESENCE_MAX_PAYLOAD) return;
    let json: unknown;
    try { json = JSON.parse(text); } catch { return; }
    const parsed = PresenceClientMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;
    // Past the limit only a release goes through, and only when there is something to release: a dropped
    // release would leave an item locked and drawn moved for everyone else.
    if (over && !(message.t === 'hold' && message.hold === null && peer.hold) && !(message.t === 'cursor' && message.x === null && peer.cursor)) return;
    if (message.t === 'cursor') {
      peer.cursor = message.x === null ? null : { x: message.x, y: message.y };
      others(peer, message.x === null ? { t: 'cursor', id: peer.id, x: null } : { t: 'cursor', id: peer.id, x: message.x, y: message.y });
    } else if (message.t === 'view') {
      peer.view = { cx: message.cx, cy: message.cy, zoom: message.zoom };
      others(peer, { t: 'view', id: peer.id, ...peer.view });
    } else {
      if (peer.role === 'view') return;
      const hold: PresenceHold | null = message.hold;
      if (hold) {
        const current = holder(peer.canvasId, holdKey(hold.target));
        if (current && current.id !== peer.id) { deliver(peer, { t: 'denied', target: hold.target }); return; }
      }
      peer.hold = hold;
      others(peer, { t: 'hold', id: peer.id, hold });
    }
  }

  async function check(peers: Peer[]) {
    await Promise.all(peers.map(async peer => {
      let role: PresenceRole | null;
      try { role = await canAccess(peer.canvasId, peer.humanId); } catch { return; }
      if (!canvases.get(peer.canvasId)?.has(peer.id)) return;
      if (!role) {
        leave(peer);
        try { peer.socket.close(PRESENCE_LOST_ACCESS, 'No access to this canvas'); } catch {}
        return;
      }
      if (role !== peer.role) {
        peer.role = role;
        if (role === 'view') release(peer);
      }
    }));
  }

  const timer = auditInterval ? setInterval(() => { void audit(); }, auditInterval) : null;
  timer?.unref?.();
  function audit() { return check([...canvases.values()].flatMap(room => [...room.values()])); }

  return {
    join(canvasId, person, socket) {
      const room = canvases.get(canvasId) ?? new Map<string, Peer>();
      if (room.size >= PRESENCE_MAX_PER_CANVAS) return null;
      const peer: Peer = {
        id: randomUUID(), humanId: person.humanId, name: person.name, colour: presenceColour(person.humanId), role: person.role,
        cursor: null, view: null, hold: null, canvasId, socket, windowStart: now(), count: 0,
      };
      deliver(peer, { t: 'hello', you: peer.id, peers: [...room.values()].map(public_) });
      room.set(peer.id, peer);
      canvases.set(canvasId, room);
      others(peer, { t: 'join', peer: public_(peer) });
      return { id: peer.id, receive: raw => receive(peer, raw), close: () => leave(peer) };
    },
    here(canvasId) {
      return [...new Set([...canvases.get(canvasId)?.values() ?? []].map(peer => peer.humanId))].sort();
    },
    async changed(canvasId) {
      const room = [...canvases.get(canvasId)?.values() ?? []];
      for (const peer of room) deliver(peer, { t: 'changed' });
      await check(room);
    },
    audit,
    stop() { if (timer) clearInterval(timer); },
  };
}
