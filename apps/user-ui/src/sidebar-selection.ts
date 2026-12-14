import type {ChatItem} from './chat-index';

export type SidebarLink = 'dashboard' | 'canvas' | 'chats' | 'agents' | 'community';
export type SidebarSelection = {kind: 'chat'; channelId: string} | {kind: 'link'; link: SidebarLink} | {kind: 'none'};

const LINK_FOR_VIEW: Record<string, SidebarLink> = {
  dashboard: 'dashboard', canvas: 'canvas', canvases: 'canvas',
  projects: 'chats', workspace: 'chats', chats: 'chats', agents: 'agents', community: 'community',
};

/**
 * Exactly one sidebar item is highlighted: the open chat's row when Starred or Recent shows it, otherwise the
 * link for the current page (a chat or project not on screen highlights Chats). A canvas page always highlights
 * Canvas, even with a canvas chat open in its drawer.
 */
export function sidebarSelection(input: {
  view: string; activeChannelId: string | null; selectedProject: string | null; chats: ChatItem[]; shownChannelIds: string[];
}): SidebarSelection {
  const {view, activeChannelId, selectedProject, chats, shownChannelIds} = input;
  if (LINK_FOR_VIEW[view] === 'canvas') return {kind: 'link', link: 'canvas'};
  // A project page can render before its channel is resolved; its project id still names the row.
  const projectChannel = view === 'projects' && selectedProject ? chats.find(chat => chat.projectId === selectedProject)?.channelId ?? null : null;
  const channelId = activeChannelId ?? projectChannel;
  if (channelId && shownChannelIds.includes(channelId)) return {kind: 'chat', channelId};
  const link = LINK_FOR_VIEW[view];
  return link ? {kind: 'link', link} : {kind: 'none'};
}
