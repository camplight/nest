import {describe, expect, it} from 'vitest';
import {effectiveRole, losingChats, losingEdit} from './share';

describe('share roles', () => {
  it('a person gets the higher of their own role and everyone\'s', () => {
    expect(effectiveRole('view', 'edit')).toBe('edit');
    expect(effectiveRole('edit', 'view')).toBe('edit');
    expect(effectiveRole('view', null)).toBe('view');
  });
  it('lists who would lose edit when everyone could edit and that ends', () => {
    const stored = new Map([['a', 'view' as const], ['b', 'edit' as const], ['c', 'view' as const]]);
    expect(losingEdit(stored, 'edit')).toEqual(['a', 'c']);
    expect(losingEdit(stored, 'view')).toEqual([]);
    expect(losingEdit(stored, null)).toEqual([]);
  });
  it('lists who the canvas added to chats and would no longer open it after the change', () => {
    const joined = ['owner', 'mate', 'ben', 'cat'];
    expect(losingChats(joined, 'owner', 'private', [])).toEqual(['mate', 'ben', 'cat']);
    expect(losingChats(joined, 'owner', 'shared', ['mate'])).toEqual(['ben', 'cat']);
    expect(losingChats(joined, 'owner', 'workspace', [])).toEqual([]);
  });
});
