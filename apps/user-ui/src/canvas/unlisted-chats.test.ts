import {describe,expect,it} from 'vitest';
import {unlistedChatIds} from './unlisted-chats';

const open = (channelId: string) => ({access: 'open' as const, channelId});
const locked = (channelId: string) => ({access: 'locked' as const, channelId});
const base = {cards: [], channelIds: new Set<string>(), chatChannelId: null, asked: new Set<string>()};

describe('unlistedChatIds', () => {
  it('asks for a new open card that is not in the chat list', () => {
    expect(unlistedChatIds({...base, cards: [open('a'), open('b')], channelIds: new Set(['a'])})).toEqual(['b']);
  });
  it('batches several new cards into one result', () => {
    expect(unlistedChatIds({...base, cards: [open('a'), open('b')]})).toEqual(['a', 'b']);
  });
  it('does not ask twice for the same id', () => {
    expect(unlistedChatIds({...base, cards: [open('b')], asked: new Set(['b'])})).toEqual([]);
  });
  it('ignores locked cards', () => {
    expect(unlistedChatIds({...base, cards: [locked('b')]})).toEqual([]);
  });
  it('does nothing for an id already listed', () => {
    expect(unlistedChatIds({...base, cards: [open('a')], channelIds: new Set(['a']), chatChannelId: 'a'})).toEqual([]);
  });
  it('asks for an unknown requested chat, once, without duplicating a card id', () => {
    expect(unlistedChatIds({...base, chatChannelId: 'c'})).toEqual(['c']);
    expect(unlistedChatIds({...base, cards: [open('c')], chatChannelId: 'c'})).toEqual(['c']);
    expect(unlistedChatIds({...base, chatChannelId: 'c', asked: new Set(['c'])})).toEqual([]);
  });
});
