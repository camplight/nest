import {describe,expect,it} from 'vitest';
import type {BoardCard} from '@nest/schemas';
import {besideCard,canLinkLoose,looseCue,draggedChats,looseDropAction,looseLabel,setDraggedChats} from './loose-drop';

const card = (access: string, title = 'Blog post') => ({channelId: 'c1', title, access, x: 0, y: 0, w: 280}) as unknown as BoardCard;

describe('looseDropAction', () => {
  it('links one chat dropped on an open card', () => {
    expect(looseDropAction(['x'], card('open'), true)).toEqual({kind: 'placeAndLink', from: 'c1'});
  });
  it('only places several chats, a closed card, a viewer or empty canvas', () => {
    expect(looseDropAction(['x', 'y'], card('open'), true)).toEqual({kind: 'place'});
    expect(looseDropAction(['x'], card('locked'), true)).toEqual({kind: 'place'});
    expect(looseDropAction(['x'], card('open'), false)).toEqual({kind: 'place'});
    expect(looseDropAction(['x'], undefined, true)).toEqual({kind: 'place'});
  });
});

describe('besideCard', () => {
  it('uses the mock offsets', () => expect(besideCard({x: 100, y: 200, w: 280, h: 120})).toEqual({x: 148, y: 390}));
});

describe('looseLabel', () => {
  it('names the card while one chat is over an open card', () => {
    expect(looseLabel(1, card('open'), true)).toBe('Place and link to "Blog post"');
    expect(looseLabel(2, card('open'), true)).toBeNull();
    expect(looseLabel(1, card('locked'), true)).toBeNull();
    expect(looseLabel(1, undefined, true)).toBeNull();
  });
  it('remembers how many chats are dragged', () => {
    setDraggedChats(3);
    expect(draggedChats()).toBe(3);
    setDraggedChats(0);
  });
});

describe('looseCue', () => {
  it('lights the card, not the area, while the drop links', () => {
    expect(looseCue('Place and link to "A"', 'c1', 'a1')).toEqual({card: 'c1', area: null, label: 'Place and link to "A"'});
  });
  it('keeps the area cue when the drop will not link', () => {
    expect(looseCue(null, 'c1', 'a1')).toEqual({card: null, area: 'a1', label: null});
  });
});

describe('canLinkLoose', () => {
  it('links a dropped chat only with flows on and a role that can edit', () => {
    expect(canLinkLoose(true, 'edit')).toBe(true);
    expect(canLinkLoose(false, 'edit')).toBe(false);
    expect(canLinkLoose(true, 'view')).toBe(false);
  });
  it('places without a link or label when flows are off', () => {
    const canLink = canLinkLoose(false, 'edit');
    expect(looseDropAction(['x'], card('open'), canLink)).toEqual({kind: 'place'});
    expect(looseLabel(1, card('open'), canLink)).toBeNull();
  });
});
