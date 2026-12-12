import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentChats} from './AgentChats';
import type {ChatItem} from './chat-index';

const noop = () => {};
const actions = {onOpen: noop, onStar: noop, onRename: noop, onArchive: noop, onMembers: noop};
const item = (channelId: string, agents: string[], over: Partial<ChatItem> = {}): ChatItem => ({
  channelId, projectId: null, kind: 'agent', name: `Chat ${channelId}`, description: `Brief for ${channelId}`, agent: agents[0] ?? null,
  participants: [{subscriberType: 'HUMAN', subscriberId: 'me'}, ...agents.map(subscriberId => ({subscriberType: 'AGENT', subscriberId}))],
  participantNames: ['me', ...agents], archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null,
  activityAt: 1000, unread: 0, tag: null, joined: true, ...over,
});
const render = (chats: ChatItem[], initial?: 'active' | 'archived') => renderToStaticMarkup(<AgentChats agent="Moss" chats={chats} actions={actions} now={10_000} initial={initial}/>);

describe('Agent Chats tab', () => {
  it('lists project rows with the member description', () => {
    const html = render([
      item('plain', ['Moss'], {name: 'Invoice follow-ups'}),
      item('proj', ['Moss', 'Other'], {kind: 'project', projectId: 'p1', agent: null, name: 'Q4 pricing review', description: 'EU and US prices'}),
      item('other', ['Other'], {name: 'Not with Moss'}),
    ]);
    expect(html).toContain('Invoice follow-ups');
    expect(html).toContain('Q4 pricing review');
    expect(html).toContain('Project · Moss is a member');
    expect(html).not.toContain('EU and US prices');
    expect(html).not.toContain('Not with Moss');
    expect(html).toContain('placeholder="Find a chat with Moss"');
  });
  it('Archived toggle', () => {
    const chats = [item('a', ['Moss'], {name: 'Live one'}), item('b', ['Moss'], {name: 'Old one', archived: true})];
    const active = render(chats);
    expect(active).toMatch(/aria-pressed="true"[^>]*>Active<em>1<\/em>/);
    expect(active).toMatch(/aria-pressed="false"[^>]*>Archived<em>1<\/em>/);
    expect(active).toContain('Live one');
    expect(active).not.toContain('Old one');
    const archived = render(chats, 'archived');
    expect(archived).toContain('Old one');
    expect(archived).not.toContain('Live one');
  });
  it('empty state', () => {
    expect(render([])).toContain('No chats with Moss yet.');
  });
});
