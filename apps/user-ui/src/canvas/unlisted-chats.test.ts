import {describe,expect,it} from 'vitest';
import {REOPEN_MS,unlistedChats,type Asked} from './unlisted-chats';

const who = (...ids: string[]) => ids.map(subscriberId => ({subscriberType: 'HUMAN', subscriberId}));
const open = (channelId: string, ...people: string[]) => ({access: 'open' as const, channelId, participants: who(...people)});
const locked = (channelId: string) => ({access: 'locked' as const, channelId});
const base = {cards: [], channelIds: new Set<string>(), opened: null, asked: new Map<string, Asked>(), now: 10_000};
const ids = (r: {id: string}[]) => r.map(x => x.id);

describe('unlistedChats', () => {
  it('asks for a new open card that is not in the chat list, batched', () => {
    expect(ids(unlistedChats({...base, cards: [open('a'), open('b')], channelIds: new Set(['a'])}))).toEqual(['b']);
    expect(ids(unlistedChats({...base, cards: [open('a'), open('b')]}))).toEqual(['a', 'b']);
  });
  it('does nothing for an id already listed', () => {
    expect(unlistedChats({...base, cards: [open('a')], channelIds: new Set(['a']), opened: 'a'})).toEqual([]);
  });
  it('ignores locked cards', () => {
    expect(unlistedChats({...base, cards: [locked('b')]})).toEqual([]);
  });
  it('does not ask again while the card signature is unchanged', () => {
    const first = unlistedChats({...base, cards: [open('b', 'x')]});
    const asked = new Map([['b', {sig: first[0]!.sig, at: base.now}]]);
    expect(unlistedChats({...base, cards: [open('b', 'x')], asked, now: base.now + 60_000})).toEqual([]);
  });
  it('asks again when the participants change (the person was added), in any order', () => {
    const first = unlistedChats({...base, cards: [open('b', 'x')]});
    const asked = new Map([['b', {sig: first[0]!.sig, at: base.now}]]);
    expect(ids(unlistedChats({...base, cards: [open('b', 'x', 'me')], asked}))).toEqual(['b']);
    const two = unlistedChats({...base, cards: [open('b', 'x', 'me')]});
    expect(unlistedChats({...base, cards: [open('b', 'me', 'x')], asked: new Map([['b', {sig: two[0]!.sig, at: 0}]])})).toEqual([]);
  });
  it('asks for an unknown requested chat, then again on reopen only after 3 s', () => {
    expect(unlistedChats({...base, opened: 'c'})).toEqual([{id: 'c', sig: null}]);
    const asked = new Map([['c', {sig: null, at: base.now}]]);
    expect(unlistedChats({...base, opened: 'c', asked, now: base.now + REOPEN_MS - 1})).toEqual([]);
    expect(ids(unlistedChats({...base, opened: 'c', asked, now: base.now + REOPEN_MS}))).toEqual(['c']);
  });
  it('reopening an unchanged open card re-asks after 3 s but not within', () => {
    const cards = [open('b', 'x')];
    const asked = new Map([['b', {sig: unlistedChats({...base, cards})[0]!.sig, at: base.now}]]);
    expect(unlistedChats({...base, cards, opened: 'b', asked, now: base.now + 1000})).toEqual([]);
    expect(ids(unlistedChats({...base, cards, opened: 'b', asked, now: base.now + REOPEN_MS}))).toEqual(['b']);
  });
  it('a chat that is only a locked card is not asked for unless it was opened', () => {
    expect(ids(unlistedChats({...base, cards: [locked('b')], opened: 'b'}))).toEqual(['b']);
  });
});
