import {describe, expect, it} from 'vitest';
import {freezeOrder, heldOrder} from './use-hover-freeze';

type Row = {id: string; v?: number};
const key = (row: Row) => row.id;
const rows = (...ids: string[]) => ids.map(id => ({id}));
const ids = (list: Row[]) => list.map(key);

describe('freezeOrder', () => {
  it('keeps previous order while hovered', () => {
    const next = [{id: 'c', v: 2}, {id: 'a'}, {id: 'b'}];
    const shown = freezeOrder(rows('a', 'b', 'c'), next, true, key);
    expect(ids(shown)).toEqual(['a', 'b', 'c']);
    // Rows keep their place but show the latest values (an unread count, a new name).
    expect(shown[2]).toBe(next[0]);
  });
  it('shows new items appended while hovered', () => {
    expect(ids(freezeOrder(rows('a', 'b'), rows('d', 'a', 'b'), true, key))).toEqual(['a', 'b', 'd']);
  });
  it('applies the new order after leave', () => {
    expect(ids(freezeOrder(rows('a', 'b', 'c'), rows('c', 'a', 'b'), false, key))).toEqual(['c', 'a', 'b']);
  });
  it('drops removed items immediately', () => {
    expect(ids(freezeOrder(rows('a', 'b', 'c'), rows('c', 'a'), true, key))).toEqual(['a', 'c']);
  });
});

describe('heldOrder', () => {
  const shown = {items: rows('a', 'b', 'c'), scope: 'all|'};
  it('holds the order while hovered over the same list', () => {
    expect(ids(heldOrder(shown, rows('c', 'a', 'b'), true, 'all|', key))).toEqual(['a', 'b', 'c']);
  });
  it('a new filter, query or sort answers at once, even under the pointer', () => {
    expect(ids(heldOrder(shown, rows('c', 'a', 'b'), true, 'all|launch', key))).toEqual(['c', 'a', 'b']);
  });
  it('applies the new order when not hovered', () => {
    expect(ids(heldOrder(shown, rows('c', 'a', 'b'), false, 'all|', key))).toEqual(['c', 'a', 'b']);
  });
});
