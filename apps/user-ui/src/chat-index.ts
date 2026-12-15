import type {ChatPreference, Project} from '@nest/schemas';
import {conversationAgent} from './agent-conversations';
import {channelHasHumanParticipant, channelHasHumanShare, channelLabel, channelVisibleToUserUi, isHumanAgentDirectChannel, normalizedSubscriberType} from './channel-labels';
import type {Channel, ChannelParticipant} from './types';

export type ChatKind = 'project' | 'agent' | 'group';
export type ChatTag = 'Public' | 'Shared with you' | null;
export type ChatItem = {
  channelId: string; projectId: string | null; kind: ChatKind; name: string; description: string;
  agent: string | null; participants: ChannelParticipant[]; archived: boolean; archivedAt: number | null; archivedBy: string | null;
  starred: boolean; starredAt: number | null; activityAt: number; unread: number; tag: ChatTag; joined: boolean;
  /** The person has opened it at least once: a public or shared chat they have not joined shows in Recent only then. */
  visited: boolean;
  /** May rename and archive it: the engine's canManage, and for a project also being its owner. */
  canManage: boolean;
  /** Display names matched by the search query; not shown directly. */
  participantNames: string[];
};
export type ChatFilter = 'all' | 'projects' | 'agents' | 'archived';

export type ChatIndexInput = {
  projects: Project[]; channels: Channel[]; preferences: ChatPreference[];
  latestMessageAt: ReadonlyMap<string, number>; unread: ReadonlyMap<string, number> | Record<string, number>;
  userId: string; username: string; viewerTeamIds: string[]; serviceAgent: string | null;
  /** Human id to display name; an unknown id is shown as itself. */
  names?: ReadonlyMap<string, string>;
  /** The member's own personal agent, which names their personal agent chat when other agents joined it. */
  personalAgent?: string | null;
};

export function buildChatIndex(input: ChatIndexInput): ChatItem[] {
  const {projects, preferences, latestMessageAt, userId, username, serviceAgent} = input;
  const teams = new Set(input.viewerTeamIds);
  const names = input.names ?? new Map<string, string>();
  const projectByChannel = new Map(projects.map(project => [project.channelId, project]));
  const preferenceByChannel = new Map(preferences.map(preference => [preference.channelId, preference]));
  const unreadFor = (id: string) => (input.unread instanceof Map ? input.unread.get(id) : (input.unread as Record<string, number>)[id]) ?? 0;
  const items: ChatItem[] = [];
  for (const channel of input.channels) {
    if (!channelVisibleToUserUi(channel, userId, username, teams)) continue;
    const project = projectByChannel.get(channel.id);
    const preference = preferenceByChannel.get(channel.id);
    const participants = channel.participants ?? [];
    const face = project ? null : conversationAgent(channel, username, userId);
    const agent = face && face !== serviceAgent ? face : null;
    const humanName = (id: string) => names.get(id) ?? id;
    const others = participants
      .filter(p => normalizedSubscriberType(p) === 'HUMAN' && p.subscriberId !== username && p.subscriberId !== userId)
      .map(p => humanName(p.subscriberId));
    const participantNames = participants.map(p => normalizedSubscriberType(p) === 'HUMAN' ? humanName(p.subscriberId) : p.subscriberId);
    const kind: ChatKind = project ? 'project' : agent ? 'agent' : 'group';
    const shared = channelHasHumanShare(channel, username);
    const member = channelHasHumanParticipant(channel, username);
    const tag: ChatTag = shared ? 'Shared with you' : channel.visibility === 'PUBLIC' && !member ? 'Public' : null;
    // The engine lists channels with its row's snake_case created_at; camelCase is accepted too.
    const createdAt = channel.created_at ?? channel.createdAt ?? 0;
    const archivedAt = channel.archivedAt ?? null;
    items.push({
      channelId: channel.id, projectId: project?.id ?? null, kind,
      // Rows show a type tile or the agent's face, so a plain channel's "# " label prefix is dropped (and never
      // matched by search or sort).
      name: project ? project.name : agent && isHumanAgentDirectChannel(channel) ? 'First conversation' : channelLabel(channel, username, input.personalAgent).replace(/^# /, ''),
      description: project ? project.description : agent ? `With ${agent}${others.length ? ` · ${others.join(', ')}` : ''}` : channel.description ?? '',
      agent, participants, archived: Boolean(archivedAt) || Boolean(project?.archived), archivedAt, archivedBy: null,
      starred: preference ? preference.starred : Boolean(project?.starred),
      starredAt: preference?.starred ? preference.starredAt : null,
      activityAt: Math.max(preference?.lastVisitedAt ?? 0, preference?.lastOwnMessageAt ?? 0, latestMessageAt.get(channel.id) ?? 0, project?.lastActivityAt ?? 0, createdAt),
      unread: unreadFor(channel.id), tag, joined: tag === null, visited: (preference?.lastVisitedAt ?? 0) > 0,
      canManage: channel.canManage !== false && (!project || project.ownerId === userId), participantNames,
    });
  }
  return items;
}

const byActivity = (a: ChatItem, b: ChatItem) => b.activityAt - a.activityAt || a.channelId.localeCompare(b.channelId);

export function starredChats(items: ChatItem[]): ChatItem[] {
  return items.filter(i => i.starred && !i.archived)
    .sort((a, b) => (a.starredAt ?? Infinity) - (b.starredAt ?? Infinity) || a.channelId.localeCompare(b.channelId));
}

/** Your latest chats, starred and archived ones aside; a public or shared chat you have not joined only once you opened it. */
export function recentChats(items: ChatItem[], limit: number): ChatItem[] {
  return items.filter(i => !i.starred && !i.archived && (i.joined || i.visited)).sort(byActivity).slice(0, limit);
}

export function filterChats(items: ChatItem[], filter: ChatFilter, query: string): ChatItem[] {
  const q = query.trim().toLowerCase();
  const inFilter = (i: ChatItem) => filter === 'archived' ? i.archived : !i.archived && (filter === 'all' || (filter === 'projects' ? i.kind === 'project' : i.kind === 'agent'));
  const matches = (i: ChatItem) => !q || [i.name, i.description, i.agent ?? '', ...i.participantNames].some(text => text.toLowerCase().includes(q));
  return items.filter(i => inFilter(i) && matches(i));
}

export function sortChats(items: ChatItem[], by: 'activity' | 'name'): ChatItem[] {
  return [...items].sort(by === 'name' ? (a, b) => a.name.localeCompare(b.name) || a.channelId.localeCompare(b.channelId) : byActivity);
}

export function chatCounts(items: ChatItem[]): Record<ChatFilter, number> {
  return {
    all: filterChats(items, 'all', '').length, projects: filterChats(items, 'projects', '').length,
    agents: filterChats(items, 'agents', '').length, archived: filterChats(items, 'archived', '').length,
  };
}

export function chatsWithAgent(items: ChatItem[], agent: string): ChatItem[] {
  return items.filter(i => i.participants.some(p => normalizedSubscriberType(p) === 'AGENT' && p.subscriberId === agent));
}

/** "Your chats with" an agent: the chats that include it which the person has joined (not an unjoined public room). */
export function yourChatsWithAgent(items: ChatItem[], agent: string): ChatItem[] {
  return chatsWithAgent(items, agent).filter(i => i.joined);
}

export function chatHref(item: ChatItem): string {
  return item.projectId ? `?view=projects&project=${encodeURIComponent(item.projectId)}` : `?channel=${encodeURIComponent(item.channelId)}`;
}

/** A failed service-agent fetch (undefined) keeps the last known name, so Switchyard never shows up as a chat's agent. */
export function keepKnownServiceAgent(current: string | null, fetched: {name: string | null} | undefined): string | null {
  return fetched ? fetched.name : current;
}

/** A failed /api/chat-preferences fetch (undefined) keeps the stars and visits already shown instead of wiping them. */
export function keepKnownPreferences(current: ChatPreference[], fetched: ChatPreference[] | undefined): ChatPreference[] {
  return fetched ?? current;
}
