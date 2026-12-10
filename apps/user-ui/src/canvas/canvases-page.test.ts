import {describe, expect, it} from 'vitest';
import type {Canvas} from '@nest/schemas';
import {ago, badgeFor, inSection, sortCanvases, thumbBox} from './canvases-page';

const canvas = (over: Partial<Canvas> = {}): Canvas => ({
  id: 'c', ownerId: 'owner', name: 'Board', visibility: 'private', version: 1, createdAt: 0, updatedAt: 0, role: 'owner',
  workspaceRole: null, source: 'owner', openedAt: null, ...over,
});

describe('inSection', () => {
  it('recent holds the canvases the person opened', () => {
    expect(inSection(canvas({openedAt: 5}), 'recent')).toBe(true);
    expect(inSection(canvas({openedAt: null}), 'recent')).toBe(false);
  });
  it('yours holds owned canvases, shared holds member canvases, workspace holds workspace canvases', () => {
    expect(inSection(canvas(), 'yours')).toBe(true);
    expect(inSection(canvas({role: 'edit', source: 'member'}), 'yours')).toBe(false);
    expect(inSection(canvas({role: 'edit', source: 'member'}), 'shared')).toBe(true);
    expect(inSection(canvas({role: 'view', source: 'workspace', visibility: 'workspace'}), 'shared')).toBe(false);
    expect(inSection(canvas({role: 'edit', source: 'member', visibility: 'workspace'}), 'workspace')).toBe(true);
    expect(inSection(canvas({visibility: 'shared'}), 'workspace')).toBe(false);
  });
});

describe('sortCanvases', () => {
  const list = [canvas({id: 'a', name: 'beta', openedAt: null, updatedAt: 30}), canvas({id: 'b', name: 'Alpha', openedAt: 10, updatedAt: 10}), canvas({id: 'c', name: 'gamma', openedAt: 20, updatedAt: 20})];
  it('last opened puts the newest first and never-opened last', () => {
    expect(sortCanvases(list, 'opened').map(c => c.id)).toEqual(['c', 'b', 'a']);
  });
  it('last edited puts the newest edit first', () => {
    expect(sortCanvases(list, 'edited').map(c => c.id)).toEqual(['a', 'c', 'b']);
  });
  it('name sorts alphabetically, ignoring case, and never changes the input', () => {
    expect(sortCanvases(list, 'name').map(c => c.id)).toEqual(['b', 'a', 'c']);
    expect(list.map(c => c.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('thumbBox', () => {
  it('frames an empty canvas at a default size', () => {
    expect(thumbBox({areas: [], cards: []})).toEqual({x: 0, y: 0, w: 1200, h: 800});
  });
  it('frames every area and card with 60 units of padding', () => {
    expect(thumbBox({areas: [{x: 0, y: 0, w: 500, h: 300, tint: 'moss'}], cards: [{x: 600, y: 400, w: 280, h: 100}]}))
      .toEqual({x: -60, y: -60, w: 1000, h: 620});
  });
});

describe('labels', () => {
  it('names the access a tile shows', () => {
    expect(badgeFor(canvas())).toBe('Private');
    expect(badgeFor(canvas({visibility: 'shared'}))).toBe('Shared');
    expect(badgeFor(canvas({visibility: 'shared', role: 'edit', source: 'member'}))).toBe('Can edit');
    expect(badgeFor(canvas({visibility: 'shared', role: 'view', source: 'member'}))).toBe('Can view');
    expect(badgeFor(canvas({visibility: 'workspace', workspaceRole: 'view', role: 'view', source: 'workspace'}))).toBe('Workspace');
  });
  it('says how long ago', () => {
    const now = 100 * 86_400_000;
    expect(ago(null, now)).toBe('never');
    expect(ago(now - 20_000, now)).toBe('just now');
    expect(ago(now - 5 * 60_000, now)).toBe('5m ago');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(ago(now - 2 * 86_400_000, now)).toBe('2d ago');
  });
});
