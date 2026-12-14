import {describe, expect, it} from 'vitest';
import {sidebarSelection} from './sidebar-selection';
import type {ChatItem} from './chat-index';

const chat = (channelId: string, over: Partial<ChatItem> = {}): ChatItem => ({
  channelId, projectId: null, kind: 'agent', name: channelId, description: '', agent: 'Moss', participants: [], participantNames: [],
  archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null, activityAt: 1, unread: 0, tag: null, joined: true, visited: false, canManage: true, ...over,
});
const chats = [chat('a'), chat('b'), chat('p', {kind: 'project', projectId: 'proj', agent: null})];

describe('sidebarSelection', () => {
  it('open chat in Recent highlights only the row', () => {
    expect(sidebarSelection({view: 'workspace', activeChannelId: 'a', selectedProject: null, chats, shownChannelIds: ['a', 'b']}))
      .toEqual({kind: 'chat', channelId: 'a'});
  });
  it('agent chat not in the sidebar highlights Chats', () => {
    // Today both Projects and Agents light up for an agent chat; now only one item does.
    expect(sidebarSelection({view: 'workspace', activeChannelId: 'a', selectedProject: null, chats, shownChannelIds: ['b']}))
      .toEqual({kind: 'link', link: 'chats'});
  });
  it('project workspace not shown highlights Chats', () => {
    expect(sidebarSelection({view: 'projects', activeChannelId: 'p', selectedProject: 'proj', chats, shownChannelIds: ['a']}))
      .toEqual({kind: 'link', link: 'chats'});
    // The project's channel is not resolved yet: the project id still finds its row.
    expect(sidebarSelection({view: 'projects', activeChannelId: null, selectedProject: 'proj', chats, shownChannelIds: ['p']}))
      .toEqual({kind: 'chat', channelId: 'p'});
    expect(sidebarSelection({view: 'projects', activeChannelId: null, selectedProject: null, chats, shownChannelIds: ['p']}))
      .toEqual({kind: 'link', link: 'chats'});
    expect(sidebarSelection({view: 'chats', activeChannelId: null, selectedProject: null, chats, shownChannelIds: []}))
      .toEqual({kind: 'link', link: 'chats'});
  });
  it('agent page highlights Agents', () => {
    expect(sidebarSelection({view: 'agents', activeChannelId: null, selectedProject: null, chats, shownChannelIds: ['a']}))
      .toEqual({kind: 'link', link: 'agents'});
  });
  it('canvases highlight Canvas', () => {
    for (const view of ['canvas', 'canvases']) {
      expect(sidebarSelection({view, activeChannelId: null, selectedProject: null, chats, shownChannelIds: ['a']}))
        .toEqual({kind: 'link', link: 'canvas'});
    }
  });
  it('canvas view highlights Canvas even with its chat in Recent', () => {
    for (const view of ['canvas', 'canvases']) {
      expect(sidebarSelection({view, activeChannelId: 'a', selectedProject: null, chats, shownChannelIds: ['a']}))
        .toEqual({kind: 'link', link: 'canvas'});
    }
  });
  it('dashboard and community highlight their links; an unknown view highlights nothing', () => {
    expect(sidebarSelection({view: 'dashboard', activeChannelId: null, selectedProject: null, chats, shownChannelIds: []})).toEqual({kind: 'link', link: 'dashboard'});
    expect(sidebarSelection({view: 'community', activeChannelId: null, selectedProject: null, chats, shownChannelIds: []})).toEqual({kind: 'link', link: 'community'});
    expect(sidebarSelection({view: 'elsewhere', activeChannelId: null, selectedProject: null, chats, shownChannelIds: []})).toEqual({kind: 'none'});
  });
});
