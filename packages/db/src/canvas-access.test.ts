import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { CanvasAccessNotFoundError, openProductDb } from './index';

let dir: string;
let store: ReturnType<typeof openProductDb>;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nest-canvas-access-')); store = openProductDb(join(dir, 'product.sqlite')); });
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

const mk = (owner = 'owner', name = 'Board') => store.canvases.create({ id: randomUUID(), name }, owner);
const place = (canvasId: string, channelId: string, actor = 'owner') =>
  store.canvases.placeCards(canvasId, [{ channelId, projectId: null, x: 0, y: 0, w: 280, ownerLabel: '' }], undefined, actor);
const ask = (canvasId: string, extra: Partial<{ humanId: string; requestedBy: string; role: 'view' | 'edit'; note: string; channelId: string }> = {}) =>
  store.canvasAccess.request({ canvasId, humanId: 'mate', requestedBy: 'mate', role: 'view', note: '', channelId: 'ch1', ...extra });

describe('canvas access store', () => {
  it('locate splits open and closed canvases and hides closed ones from non-members', () => {
    const a = mk('owner', 'Forum'); const b = mk('mate', 'Mine');
    place(a.id, 'ch1'); place(b.id, 'ch1', 'mate');
    store.canvases.markOpened(b.id, 'mate', 5_000);
    expect(store.canvasAccess.locate('ch1', 'mate', true)).toEqual({
      open: [{ id: b.id, name: 'Mine', role: 'owner', openedAt: 5_000 }],
      closed: [{ id: a.id, name: 'Forum', ownerId: 'owner' }],
    });
    expect(store.canvasAccess.locate('ch1', 'mate', false).closed).toEqual([]);
    expect(store.canvasAccess.locate('nowhere', 'mate', true)).toEqual({ open: [], closed: [] });
  });

  it('a repeat request updates the pending one', () => {
    const a = mk();
    const first = ask(a.id);
    const second = ask(a.id, { role: 'edit', note: 'on ops this week' });
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ role: 'edit', note: 'on ops this week', status: 'pending', canvasName: 'Board' });
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM product_canvas_access_requests WHERE status='pending'").get()).toEqual({ n: 1 });
  });

  it('decide edit adds a member, turns a private canvas shared and never lowers', () => {
    const a = mk();
    const request = ask(a.id, { role: 'edit' });
    const decided = store.canvasAccess.decide(request.id, 'edit', 'owner');
    expect(decided).toMatchObject({ status: 'approved', decidedBy: 'owner' });
    expect(store.canvases.get(a.id, 'mate')).toMatchObject({ role: 'edit', visibility: 'shared' });
    const again = ask(a.id, { role: 'view' });
    store.canvasAccess.decide(again.id, 'view', 'owner');
    expect(store.canvases.get(a.id, 'mate')?.role).toBe('edit');
    // A yes records the role granted, which the requester is told.
    expect(store.canvasAccess.decide(ask(a.id, { humanId: 'cat', requestedBy: 'cat', role: 'edit' }).id, 'view', 'owner')).toMatchObject({ status: 'approved', role: 'view' });
    const declined = store.canvasAccess.decide(ask(a.id, { humanId: 'ben', requestedBy: 'ben' }).id, 'decline', 'owner');
    expect(declined.status).toBe('declined');
    expect(store.canvases.get(a.id, 'ben')).toBeNull();
  });

  it('decide is owner-only and refuses a deleted canvas or a request already decided', () => {
    const a = mk();
    const request = ask(a.id);
    expect(() => store.canvasAccess.decide(request.id, 'view', 'mate')).toThrow();
    store.canvasAccess.decide(request.id, 'view', 'owner');
    expect(() => store.canvasAccess.decide(request.id, 'edit', 'owner')).toThrow(CanvasAccessNotFoundError);
    const b = mk();
    const gone = ask(b.id);
    store.canvases.remove(b.id, store.canvases.get(b.id, 'owner')!.version, 'owner');
    expect(() => store.canvasAccess.decide(gone.id, 'view', 'owner')).toThrow(CanvasAccessNotFoundError);
    expect(() => store.canvasAccess.decide('missing', 'view', 'owner')).toThrow(CanvasAccessNotFoundError);
  });

  it('list returns pending incoming for the owner and the requester\'s own until seen', () => {
    const a = mk();
    const request = ask(a.id);
    expect(store.canvasAccess.list('owner')).toEqual({ incoming: [expect.objectContaining({ id: request.id })], mine: [] });
    expect(store.canvasAccess.list('mate').mine).toEqual([expect.objectContaining({ id: request.id, status: 'pending' })]);
    store.canvasAccess.decide(request.id, 'view', 'owner');
    expect(store.canvasAccess.list('owner').incoming).toEqual([]);
    expect(store.canvasAccess.list('mate').mine).toEqual([expect.objectContaining({ status: 'approved', seenAt: null })]);
    store.canvasAccess.seen(request.id, 'mate');
    expect(store.canvasAccess.list('mate').mine).toEqual([]);
  });
});
