import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {PresencePeer, PresenceServerMessage} from '@nest/schemas';
import {createPresenceClient, presenceUrl, type WebSocketLike} from './presenceClient';

class FakeSocket implements WebSocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: {data: unknown}) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  push(message: PresenceServerMessage) { this.onmessage?.({data: JSON.stringify(message)}); }
  drop() { this.readyState = 3; this.onclose?.(); }
}
const peer = (id: string, humanId: string, extra: Partial<PresencePeer> = {}): PresencePeer =>
  ({id, humanId, name: humanId, colour: '#123456', role: 'edit', cursor: null, view: null, hold: null, ...extra});

function setup() {
  const onChanged = vi.fn(), onDenied = vi.fn();
  const client = createPresenceClient({url: 'ws://x/ws/canvases/c1', humanId: 'me', socket: url => new FakeSocket(url), onChanged, onDenied});
  const ws = FakeSocket.all.at(-1)!;
  ws.open();
  return {client, ws, onChanged, onDenied};
}

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; });
afterEach(() => { vi.useRealTimers(); });

describe('presence client', () => {
  it('fills peers from hello and join, leaving out the viewer\'s own tabs', () => {
    const {client, ws} = setup();
    const listener = vi.fn();
    client.subscribe(listener);
    ws.push({t: 'hello', you: 'p0', peers: [peer('p1', 'ana'), peer('p2', 'me')]});
    ws.push({t: 'join', peer: peer('p3', 'ben', {cursor: {x: 1, y: 2}})});
    expect(client.snapshot().peers.map(p => p.id)).toEqual(['p1', 'p3']);
    expect(client.snapshot().peers[1].cursor).toEqual({x: 1, y: 2});
    expect(listener).toHaveBeenCalled();
    // An unchanged snapshot stays the same object.
    expect(client.snapshot()).toBe(client.snapshot());
  });

  it('applies cursor and view updates to the right peer', () => {
    const {client, ws} = setup();
    ws.push({t: 'hello', you: 'p0', peers: [peer('p1', 'ana')]});
    ws.push({t: 'cursor', id: 'p1', x: 5, y: 6});
    expect(client.snapshot().peers[0].cursor).toEqual({x: 5, y: 6});
    ws.push({t: 'cursor', id: 'p1', x: null});
    expect(client.snapshot().peers[0].cursor).toBeNull();
    ws.push({t: 'view', id: 'p1', cx: 1, cy: 2, zoom: 0.5});
    expect(client.snapshot().peers[0].view).toEqual({cx: 1, cy: 2, zoom: 0.5});
  });

  it('sends the cursor at most every 50 ms and always sends the last one', () => {
    const {client, ws} = setup();
    client.cursor({x: 1, y: 1});
    client.cursor({x: 2, y: 2});
    client.cursor({x: 3, y: 3});
    expect(ws.sent).toEqual([{t: 'cursor', x: 1, y: 1}]);
    vi.advanceTimersByTime(49);
    expect(ws.sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(ws.sent).toEqual([{t: 'cursor', x: 1, y: 1}, {t: 'cursor', x: 3, y: 3}]);
    client.cursor(null);
    vi.advanceTimersByTime(50);
    expect(ws.sent.at(-1)).toEqual({t: 'cursor', x: null});
  });

  it('sends letting go at once, dropping a pending move', () => {
    const {client, ws} = setup();
    const target = {kind: 'card' as const, id: 'ch1'};
    client.hold({target, dx: 1, dy: 1});
    client.hold({target, dx: 2, dy: 2});
    client.hold(null);
    expect(ws.sent).toEqual([{t: 'hold', hold: {target, dx: 1, dy: 1}}, {t: 'hold', hold: null}]);
    vi.advanceTimersByTime(100);
    expect(ws.sent).toHaveLength(2);
  });

  it('sends the view 250 ms after it settles', () => {
    const {client, ws} = setup();
    client.view({cx: 1, cy: 1, zoom: 1});
    vi.advanceTimersByTime(200);
    client.view({cx: 2, cy: 2, zoom: 1});
    vi.advanceTimersByTime(249);
    expect(ws.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ws.sent).toEqual([{t: 'view', cx: 2, cy: 2, zoom: 1}]);
  });

  it('keeps others\' holds by item and forgets a peer\'s hold when it leaves', () => {
    const {client, ws} = setup();
    ws.push({t: 'hello', you: 'p0', peers: [peer('p1', 'ana')]});
    const hold = {target: {kind: 'area' as const, id: 'a1'}, dx: 4, dy: 5};
    ws.push({t: 'hold', id: 'p1', hold});
    expect(client.snapshot().holds.get('area:a1')).toMatchObject({hold, peer: {id: 'p1', name: 'ana'}});
    ws.push({t: 'hold', id: 'p1', hold: null});
    expect(client.snapshot().holds.size).toBe(0);
    ws.push({t: 'hold', id: 'p1', hold});
    ws.push({t: 'leave', id: 'p1'});
    expect(client.snapshot().peers).toEqual([]);
    expect(client.snapshot().holds.size).toBe(0);
  });

  it('calls onChanged and onDenied', () => {
    const {ws, onChanged, onDenied} = setup();
    ws.push({t: 'changed'});
    expect(onChanged).toHaveBeenCalledTimes(1);
    ws.push({t: 'denied', target: {kind: 'card', id: 'ch1'}});
    expect(onDenied).toHaveBeenCalledWith({kind: 'card', id: 'ch1'});
  });

  it('reports when canvas changes are pushed, and a hello after a drop counts as a change missed meanwhile', () => {
    const onChanged = vi.fn(), onConnection = vi.fn();
    createPresenceClient({url: 'ws://x/ws/canvases/c1', humanId: 'me', socket: url => new FakeSocket(url), onChanged, onDenied: vi.fn(), onConnection});
    const ws = FakeSocket.all.at(-1)!;
    ws.open();
    expect(onConnection).not.toHaveBeenCalled();
    ws.push({t: 'hello', you: 'p0', peers: []});
    expect(onConnection).toHaveBeenLastCalledWith(true);
    expect(onChanged).not.toHaveBeenCalled();
    ws.drop();
    expect(onConnection).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(1000);
    const next = FakeSocket.all.at(-1)!;
    next.open();
    next.push({t: 'hello', you: 'p1', peers: []});
    expect(onConnection).toHaveBeenLastCalledWith(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('reconnects after 1 s, then 2 s, up to 30 s, starting over after a hello; forgets everyone meanwhile', () => {
    const {client, ws} = setup();
    ws.push({t: 'hello', you: 'p0', peers: [peer('p1', 'ana')]});
    ws.drop();
    expect(client.snapshot().peers).toEqual([]);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].drop();
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    for (let n = 3; n < 9; n++) { FakeSocket.all.at(-1)!.drop(); vi.advanceTimersByTime(30_000); }
    FakeSocket.all.at(-1)!.drop();
    vi.advanceTimersByTime(29_999);
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(count + 1);
    const next = FakeSocket.all.at(-1)!;
    next.open();
    next.push({t: 'hello', you: 'p9', peers: []});
    next.drop();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(count + 2);
  });

  it('sends its view again after reconnecting', () => {
    const {client, ws} = setup();
    client.view({cx: 7, cy: 8, zoom: 1});
    vi.advanceTimersByTime(250);
    ws.drop();
    vi.advanceTimersByTime(1000);
    const next = FakeSocket.all.at(-1)!;
    next.open();
    expect(next.sent).toEqual([{t: 'view', cx: 7, cy: 8, zoom: 1}]);
  });

  it('stops after close: no reconnect and nothing more sent', () => {
    const {client, ws} = setup();
    client.close();
    expect(ws.readyState).toBe(3);
    client.cursor({x: 1, y: 1});
    ws.onclose?.();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(ws.sent).toEqual([]);
  });
});

describe('presenceUrl', () => {
  it('adds the canvas path to the WebSocket base', () => {
    expect(presenceUrl('wss://nest.example.com/ws', 'abc')).toBe('wss://nest.example.com/ws/canvases/abc');
    expect(presenceUrl('ws://localhost:5173/ws/', 'a b')).toBe('ws://localhost:5173/ws/canvases/a%20b');
  });
});

describe('presence client snapshots', () => {
  it('keeps the same holds object while only cursors move', () => {
    const {client, ws} = setup();
    ws.push({t: 'hello', you: 'p0', peers: [peer('p1', 'ana'), peer('p2', 'ben')]});
    ws.push({t: 'hold', id: 'p1', hold: {target: {kind: 'card', id: 'c1'}, dx: 1, dy: 1}});
    const holds = client.snapshot().holds;
    ws.push({t: 'cursor', id: 'p1', x: 4, y: 4});
    ws.push({t: 'cursor', id: 'p2', x: 5, y: 5});
    expect(client.snapshot().holds).toBe(holds);
    ws.push({t: 'hold', id: 'p1', hold: {target: {kind: 'card', id: 'c1'}, dx: 2, dy: 2}});
    expect(client.snapshot().holds).not.toBe(holds);
  });
});
