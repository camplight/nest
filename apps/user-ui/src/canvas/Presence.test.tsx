import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {BoardCard, CanvasArea, PresenceHold, PresencePeer} from '@nest/schemas';
import {Cursors, Faces, SETTLE_MS, facePeople, holdFromPreview, remoteLayout, settleHolds} from './Presence';
import type {RemoteHold} from './presenceClient';

const peer = (id: string, humanId: string, extra: Partial<PresencePeer> = {}): PresencePeer =>
  ({id, humanId, name: humanId, colour: '#c2410c', role: 'edit', cursor: null, view: null, hold: null, ...extra});
const card = (channelId: string, x: number, y: number): BoardCard =>
  ({channelId, canvasId: 'c', x, y, w: 280, version: 0, placedBy: 'me', access: 'unavailable'} as unknown as BoardCard);
const area = (id: string, x: number, y: number, w: number, h: number): CanvasArea => ({id, canvasId: 'c', title: id, x, y, w, h, tint: 'moss', version: 0});
const held = (hold: PresenceHold, who = peer('p1', 'ana')): [string, RemoteHold] => [`${hold.target.kind}:${hold.target.id}`, {hold, peer: who}];

describe('remoteLayout', () => {
  const cards = [card('in', 120, 120), card('out', 2000, 2000)];
  const areas = [area('a1', 0, 0, 800, 600), area('inner', 50, 50, 300, 200)];
  it('moves a held card and sizes a resized one', () => {
    const layout = remoteLayout(new Map([held({target: {kind: 'card', id: 'out'}, dx: 10, dy: -5}), held({target: {kind: 'card', id: 'in'}, w: 360, h: 300}, peer('p2', 'ben'))]), cards, areas);
    expect(layout.cardShift.get('out')).toEqual({dx: 10, dy: -5});
    expect(layout.cardSize.get('in')).toEqual({w: 360, h: 300});
    expect(layout.cardShift.has('in')).toBe(false);
    expect(layout.held.map(h => [h.kind, h.id, h.name])).toEqual([['card', 'out', 'ana'], ['card', 'in', 'ben']]);
  });
  it('moves a held area with the cards and areas inside it, and sizes a resized one', () => {
    const moved = remoteLayout(new Map([held({target: {kind: 'area', id: 'a1'}, dx: 30, dy: 40})]), cards, areas);
    expect(moved.areaShift.get('a1')).toEqual({dx: 30, dy: 40});
    expect(moved.areaShift.get('inner')).toEqual({dx: 30, dy: 40});
    expect(moved.cardShift.get('in')).toEqual({dx: 30, dy: 40});
    expect(moved.cardShift.has('out')).toBe(false);
    const sized = remoteLayout(new Map([held({target: {kind: 'area', id: 'a1'}, w: 900, h: 700})]), cards, areas);
    expect(sized.areaSize.get('a1')).toEqual({w: 900, h: 700});
    expect(sized.areaShift.size).toBe(0);
  });
  it('ignores holds on items not on this board', () => {
    const layout = remoteLayout(new Map([held({target: {kind: 'card', id: 'gone'}, dx: 1, dy: 1}), held({target: {kind: 'area', id: 'gone'}, dx: 1, dy: 1})]), cards, areas);
    expect(layout.held).toEqual([]);
    expect(layout.cardShift.size + layout.areaShift.size).toBe(0);
  });
});

describe('holdFromPreview', () => {
  it('turns the surface\'s moves and resizes into holds, and anything else into none', () => {
    expect(holdFromPreview({kind: 'card', id: 'c1', dx: 1, dy: 2})).toEqual({target: {kind: 'card', id: 'c1'}, dx: 1, dy: 2});
    expect(holdFromPreview({kind: 'card-size', id: 'c1', w: 300, h: 200})).toEqual({target: {kind: 'card', id: 'c1'}, w: 300, h: 200});
    expect(holdFromPreview({kind: 'area', id: 'a1', dx: 3, dy: 4})).toEqual({target: {kind: 'area', id: 'a1'}, dx: 3, dy: 4});
    expect(holdFromPreview({kind: 'resize', id: 'a1', w: 500, h: 400})).toEqual({target: {kind: 'area', id: 'a1'}, w: 500, h: 400});
    expect(holdFromPreview({kind: 'draw'})).toBeNull();
    expect(holdFromPreview(null)).toBeNull();
  });
});

describe('Cursors', () => {
  it('draws one cursor per person pointing at the canvas, at a constant size, named and coloured', () => {
    const html = renderToStaticMarkup(<Cursors zoom={0.5} peers={[peer('p1', 'ana', {cursor: {x: 10, y: 20}}), peer('p2', 'ben')]}/>);
    expect(html.match(/class="canvas-cursor"/g)).toHaveLength(1);
    expect(html).toContain('translate(10px, 20px) scale(2)');
    expect(html).toContain('--cursor:#c2410c');
    expect(html).toContain('>ana<');
    expect(html).toContain('aria-hidden="true"');
  });
});

describe('Faces', () => {
  it('shows nothing when nobody else is here', () => {
    expect(renderToStaticMarkup(<Faces peers={[]} onLookAt={() => {}}/>)).toBe('');
  });
  it('shows each person once, up to four, then +N', () => {
    const peers = ['ana', 'ben', 'cy', 'di', 'ed', 'fi'].map((name, n) => peer(`p${n}`, name));
    const html = renderToStaticMarkup(<Faces peers={[...peers, peer('p9', 'ana')]} onLookAt={() => {}}/>);
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html).toContain('aria-label="ana is here"');
    expect(html).toContain('title="ana is here. Show where"');
    expect(html).toContain('+2');
    expect(html).toContain('aria-label="Here now"');
  });
  it('facePeople prefers the tab whose cursor is on the canvas', () => {
    const people = facePeople([peer('p1', 'ana'), peer('p2', 'ana', {cursor: {x: 1, y: 1}})]);
    expect(people.shown.map(p => p.id)).toEqual(['p2']);
  });
});

describe('settleHolds', () => {
  const hold = {target: {kind: 'card' as const, id: 'c1'}, dx: 50, dy: 0};
  const live = new Map([held(hold)]);
  it('keeps a let-go hold where it was until the item\'s saved version changes', () => {
    let versions: Record<string, number> = {'card:c1': 3};
    const first = settleHolds(live, new Map(), new Map(), key => versions[key], 1000);
    expect(first.holds).toBe(live);
    const released = settleHolds(new Map(), first.ending, first.live, key => versions[key], 1100);
    expect(released.holds.get('card:c1')?.hold).toBe(hold);
    expect(released.nextExpiry).toBe(1100 + SETTLE_MS);
    versions = {'card:c1': 4};
    const saved = settleHolds(new Map(), released.ending, new Map(), key => versions[key], 1200);
    expect(saved.holds.size).toBe(0);
  });
  it('lets go after 3 s even without a save, and when the item is gone', () => {
    const versions: Record<string, number | undefined> = {'card:c1': 3};
    const released = settleHolds(new Map(), new Map(), live, key => versions[key], 1000);
    expect(released.holds.size).toBe(1);
    expect(settleHolds(new Map(), released.ending, new Map(), key => versions[key], 1000 + SETTLE_MS).holds.size).toBe(0);
    versions['card:c1'] = undefined;
    expect(settleHolds(new Map(), released.ending, new Map(), key => versions[key], 1001).holds.size).toBe(0);
  });
  it('drops a settling hold when someone holds the item again', () => {
    const released = settleHolds(new Map(), new Map(), live, () => 3, 1000);
    const again = new Map([held({target: {kind: 'card', id: 'c1'}, dx: 5, dy: 5}, peer('p2', 'ben'))]);
    const next = settleHolds(again, released.ending, new Map(), () => 3, 1100);
    expect(next.holds.get('card:c1')?.peer.name).toBe('ben');
    expect(next.ending.size).toBe(0);
  });
});
