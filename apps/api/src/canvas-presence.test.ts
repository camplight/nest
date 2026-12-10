import { describe, expect, it } from 'vitest';
import type { PresenceRole, PresenceServerMessage } from '@nest/schemas';
import { createCanvasPresence, type PresenceSocket } from './canvas-presence';

type Fake = PresenceSocket & { sent: PresenceServerMessage[]; closed: { code: number; reason: string } | null };
const socket = (): Fake => {
  const fake: Fake = { sent: [], closed: null, send: text => { fake.sent.push(JSON.parse(text)); }, close: (code, reason) => { fake.closed = { code, reason }; } };
  return fake;
};
const person = (humanId: string, role: PresenceRole = 'edit') => ({ humanId, name: humanId, role });
const last = (fake: Fake) => fake.sent.at(-1);
const send = (connection: { receive(raw: string): void }, message: unknown) => connection.receive(JSON.stringify(message));

function setup(access: (canvasId: string, humanId: string) => PresenceRole | null = (_c, h) => h === 'viewer' ? 'view' : 'edit') {
  let time = 1_000;
  const presence = createCanvasPresence({ canAccess: async (c, h) => access(c, h), now: () => time, auditInterval: 0 });
  return { presence, tick: (ms: number) => { time += ms; } };
}

describe('canvas presence hub', () => {
  it('says hello with the others and announces a join to them', () => {
    const { presence } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    expect(last(a)).toEqual({ t: 'hello', you: ca.id, peers: [] });
    const cb = presence.join('c1', person('ben'), b)!;
    const hello = last(b) as Extract<PresenceServerMessage, { t: 'hello' }>;
    expect(hello.you).toBe(cb.id);
    expect(hello.peers.map(p => p.humanId)).toEqual(['ana']);
    expect(hello.peers[0]).toMatchObject({ name: 'ana', role: 'edit', cursor: null, view: null, hold: null });
    expect(last(a)).toMatchObject({ t: 'join', peer: { id: cb.id, humanId: 'ben' } });
    // Other canvases hear nothing.
    const c = socket();
    presence.join('c2', person('cat'), c);
    expect(a.sent).toHaveLength(2);
  });

  it('relays cursor, view and hold to the others, not back to the sender', () => {
    const { presence } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    presence.join('c1', person('ben'), b);
    const before = a.sent.length;
    send(ca, { t: 'cursor', x: 10, y: 20 });
    expect(last(b)).toEqual({ t: 'cursor', id: ca.id, x: 10, y: 20 });
    send(ca, { t: 'cursor', x: null });
    expect(last(b)).toEqual({ t: 'cursor', id: ca.id, x: null });
    send(ca, { t: 'view', cx: 1, cy: 2, zoom: 0.5 });
    expect(last(b)).toEqual({ t: 'view', id: ca.id, cx: 1, cy: 2, zoom: 0.5 });
    const hold = { target: { kind: 'card', id: 'ch1' }, dx: 5, dy: 6 };
    send(ca, { t: 'hold', hold });
    expect(last(b)).toEqual({ t: 'hold', id: ca.id, hold });
    expect(a.sent).toHaveLength(before);
    // A newcomer sees the current state.
    const c = socket();
    presence.join('c1', person('cat'), c);
    const hello = last(c) as Extract<PresenceServerMessage, { t: 'hello' }>;
    expect(hello.peers.find(p => p.id === ca.id)).toMatchObject({ cursor: null, view: { cx: 1, cy: 2, zoom: 0.5 }, hold });
  });

  it('denies a hold on an item someone else holds, and relays it once they let go', () => {
    const { presence } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    const cb = presence.join('c1', person('ben'), b)!;
    const target = { kind: 'area', id: 'ar1' };
    send(ca, { t: 'hold', hold: { target, dx: 1, dy: 1 } });
    const seen = a.sent.length;
    send(cb, { t: 'hold', hold: { target, dx: 9, dy: 9 } });
    expect(last(b)).toEqual({ t: 'denied', target });
    expect(a.sent).toHaveLength(seen);
    // The holder keeps moving it.
    send(ca, { t: 'hold', hold: { target, dx: 2, dy: 2 } });
    expect(last(b)).toEqual({ t: 'hold', id: ca.id, hold: { target, dx: 2, dy: 2 } });
    send(ca, { t: 'hold', hold: null });
    send(cb, { t: 'hold', hold: { target, dx: 3, dy: 3 } });
    expect(last(a)).toEqual({ t: 'hold', id: cb.id, hold: { target, dx: 3, dy: 3 } });
  });

  it('ignores a viewer\'s hold', () => {
    const { presence } = setup();
    const a = socket(), v = socket();
    presence.join('c1', person('ana'), a);
    const cv = presence.join('c1', person('viewer', 'view'), v)!;
    const seenA = a.sent.length, seenV = v.sent.length;
    send(cv, { t: 'hold', hold: { target: { kind: 'card', id: 'ch1' }, dx: 1, dy: 1 } });
    expect(a.sent).toHaveLength(seenA);
    expect(v.sent).toHaveLength(seenV);
    // Their cursor still shows.
    send(cv, { t: 'cursor', x: 1, y: 1 });
    expect(last(a)).toMatchObject({ t: 'cursor', id: cv.id });
  });

  it('ends a closed connection\'s hold and tells the others it left', () => {
    const { presence } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    const cb = presence.join('c1', person('ben'), b)!;
    const target = { kind: 'card', id: 'ch1' };
    send(ca, { t: 'hold', hold: { target, dx: 1, dy: 1 } });
    ca.close();
    expect(last(b)).toEqual({ t: 'leave', id: ca.id });
    send(cb, { t: 'hold', hold: { target, dx: 4, dy: 4 } });
    expect(last(b)).toEqual({ t: 'leave', id: ca.id });
    // Closing twice is harmless.
    ca.close();
    expect(b.sent.filter(m => m.t === 'leave')).toHaveLength(1);
  });

  it('drops messages past 40 a second per connection', () => {
    const { presence, tick } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    presence.join('c1', person('ben'), b);
    const cursors = () => b.sent.filter(m => m.t === 'cursor').length;
    for (let n = 0; n < 45; n++) send(ca, { t: 'cursor', x: n, y: n });
    expect(cursors()).toBe(40);
    tick(1_001);
    send(ca, { t: 'cursor', x: 1, y: 1 });
    expect(cursors()).toBe(41);
  });

  it('always lets a release through, even past the limit, so no item stays locked', () => {
    const { presence } = setup();
    const a = socket(), b = socket(), c = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    const cb = presence.join('c1', person('ben'), b)!;
    presence.join('c1', person('cat'), c);
    const target = { kind: 'card', id: 'ch1' };
    send(ca, { t: 'hold', hold: { target, dx: 1, dy: 1 } });
    for (let n = 0; n < 45; n++) send(ca, { t: 'cursor', x: n, y: n });
    send(ca, { t: 'hold', hold: null });
    send(ca, { t: 'cursor', x: null });
    expect(c.sent.filter(m => m.t === 'hold' && m.hold === null)).toHaveLength(1);
    expect(c.sent.filter(m => m.t === 'cursor' && m.x === null)).toHaveLength(1);
    send(cb, { t: 'hold', hold: { target, dx: 2, dy: 2 } });
    expect(last(a)).toEqual({ t: 'hold', id: cb.id, hold: { target, dx: 2, dy: 2 } });
  });

  it('here lists each person on a canvas once', () => {
    const { presence } = setup();
    presence.join('c1', person('ben'), socket());
    presence.join('c1', person('ana'), socket());
    const again = presence.join('c1', person('ana'), socket())!;
    presence.join('c2', person('cat'), socket());
    expect(presence.here('c1')).toEqual(['ana', 'ben']);
    again.close();
    expect(presence.here('c1')).toEqual(['ana', 'ben']);
    expect(presence.here('nope')).toEqual([]);
  });

  it('ignores invalid JSON, invalid messages and payloads over 2 KB without closing', () => {
    const { presence } = setup();
    const a = socket(), b = socket();
    const ca = presence.join('c1', person('ana'), a)!;
    presence.join('c1', person('ben'), b);
    const seen = b.sent.length;
    ca.receive('{nope');
    ca.receive(JSON.stringify({ t: 'cursor', x: 'left' }));
    ca.receive(JSON.stringify({ t: 'cursor', x: 1, y: 2, pad: 'x'.repeat(2100) }));
    ca.receive(Buffer.from(JSON.stringify({ t: 'view', cx: 1, cy: 1, zoom: 1 })));
    expect(b.sent).toHaveLength(seen + 1);
    expect(a.closed).toBeNull();
  });

  it('refuses the 51st connection to a canvas', () => {
    const { presence } = setup();
    for (let n = 0; n < 50; n++) expect(presence.join('c1', person(`p${n}`), socket())).not.toBeNull();
    expect(presence.join('c1', person('p50'), socket())).toBeNull();
    expect(presence.join('c2', person('p50'), socket())).not.toBeNull();
  });

  it('broadcasts changed and closes connections that lost access', async () => {
    let allowed = true;
    const { presence } = setup((_c, h) => h === 'ben' && !allowed ? null : 'edit');
    const a = socket(), b = socket();
    presence.join('c1', person('ana'), a);
    const cb = presence.join('c1', person('ben'), b)!;
    allowed = false;
    await presence.changed('c1');
    expect(a.sent.some(m => m.t === 'changed')).toBe(true);
    expect(b.closed?.code).toBe(4403);
    expect(last(a)).toEqual({ t: 'leave', id: cb.id });
  });

  it('closes connections that lost access on an audit', async () => {
    const lost = new Set<string>();
    const { presence } = setup((_c, h) => lost.has(h) ? null : 'edit');
    const a = socket(), b = socket();
    presence.join('c1', person('ana'), a);
    presence.join('c9', person('ben'), b);
    lost.add('ben');
    await presence.audit();
    expect(b.closed?.code).toBe(4403);
    expect(a.closed).toBeNull();
  });

  it('applies a role change found by a check: an editor turned viewer loses their hold', async () => {
    let role: PresenceRole = 'edit';
    const { presence } = setup((_c, h) => h === 'ben' ? role : 'edit');
    const a = socket(), b = socket();
    presence.join('c1', person('ana'), a);
    const cb = presence.join('c1', person('ben'), b)!;
    send(cb, { t: 'hold', hold: { target: { kind: 'card', id: 'ch1' }, dx: 1, dy: 1 } });
    role = 'view';
    await presence.audit();
    expect(a.sent.some(m => m.t === 'hold' && m.id === cb.id && m.hold === null)).toBe(true);
    const seen = a.sent.length;
    send(cb, { t: 'hold', hold: { target: { kind: 'card', id: 'ch1' }, dx: 2, dy: 2 } });
    expect(a.sent).toHaveLength(seen);
  });
});
