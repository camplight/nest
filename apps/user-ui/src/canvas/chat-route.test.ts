import {describe, expect, it} from 'vitest';
import type {CanvasLocation} from '@nest/schemas';
import {chatRoute} from './chat-route';

const open = (id: string, openedAt: number | null) => ({id, name: id, role: 'view' as const, openedAt});
const closed = (id: string, ownerId: string) => ({id, name: id, ownerId});

describe('chatRoute', () => {
  it('stays when the chat is on the current canvas', () => {
    expect(chatRoute({open: [open('here', 1), open('other', 9)], closed: []}, 'here')).toEqual({kind: 'here'});
  });
  it('switches to the most recently opened canvas that holds the chat, before any closed one', () => {
    const location: CanvasLocation = {open: [open('never', null), open('older', 5), open('newer', 9)], closed: [closed('locked', 'o')]};
    expect(chatRoute(location, 'current')).toEqual({kind: 'switch', canvasId: 'newer'});
  });
  it('asks for access to a closed canvas, preferring the one owned by whoever mentioned the person', () => {
    const location: CanvasLocation = {open: [], closed: [closed('first', 'ivo'), closed('theirs', 'admin')]};
    expect(chatRoute(location, 'current', {ownerId: 'admin'})).toEqual({kind: 'gate', canvas: closed('theirs', 'admin')});
    expect(chatRoute(location, 'current', {ownerId: 'nobody'})).toEqual({kind: 'gate', canvas: closed('first', 'ivo')});
    expect(chatRoute(location, 'current')).toEqual({kind: 'gate', canvas: closed('first', 'ivo')});
  });
  it('opens a chat on no canvas as a loose chat', () => {
    expect(chatRoute({open: [], closed: []}, 'current')).toEqual({kind: 'loose'});
  });
});
