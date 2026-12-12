// Ctrl K search (spec §3): what each tab lists for a query, in which groups and order. Pure; no DOM.
import {chatHref, recentChats, type ChatItem} from '../chat-index';
import type {PickerAgent} from '../components/NewChatMenu';
import {rank, type SearchItem, type searchIndex} from '../canvas/search';

export type SearchTab = 'this-canvas' | 'all' | 'chats' | 'agents' | 'canvases' | 'community';
export type SearchGroupName = 'Recent' | 'This canvas' | 'Chats' | 'Agents' | 'Canvases' | 'Community' | 'Actions';
/** What a row's tile shows. */
export type SearchIcon = {kind: 'project' | 'chat' | 'agent' | 'canvas' | 'community' | 'card' | 'area' | 'action'; agent?: string; symbol?: string};
export type SearchHit = {
  id: string; group: SearchGroupName; label: string; detail?: string; match: [number, number][]; href?: string; run(): void;
  actions?: {label: string; run(): void}[];
  /** On a canvas, All lists the other groups after This canvas under one `Everywhere else` heading. */
  section?: 'Everywhere else';
  icon?: SearchIcon;
};
export type SearchHandlers = {
  openChat(item: ChatItem): void;
  openAgent(name: string): void; newChatWith(name: string): void; agentSettings(name: string): void; connectedApps(name: string): void;
  canConnectApps(name: string): boolean;
  openCanvas(id: string): void; openCommunity(name: string): void;
  chooseCanvasItem(item: SearchItem): void;
  newChatAbout(query: string): void; newProject(): void; workspaceSettings(): void;
  /** Opens the Chats page with the Archived filter: archived chats are not searched here. */
  archivedChats(): void;
};
export type SearchCanvas = {id: string; name: string; updatedAt: number};
export type SearchCommunity = {name: string; description: string};
export type SearchInput = {
  query: string; tab: SearchTab; chats: ChatItem[]; agents: PickerAgent[]; canvases: SearchCanvas[]; community: SearchCommunity[];
  canvasItems?: ReturnType<typeof searchIndex>; personalAgent: string | null;
  /** Never listed or offered, even when the caller's agent list has it. */
  serviceAgent?: string | null;
  handlers: SearchHandlers;
};

/** Rows per group in All; a tab of its own lists up to TAB_LIMIT. */
export const ALL_LIMIT = 5;
export const TAB_LIMIT = 50;
export const RECENT_LIMIT = 8;
const RECENT_CHATS = 6;

export const agentHref = (name: string) => `?view=agents&agent=${encodeURIComponent(name)}`;
export const canvasHref = (id: string) => `?view=canvas&canvas=${encodeURIComponent(id)}`;
export const communityHref = (name: string) => `?view=community&skill=${encodeURIComponent(name)}`;

/** Every case-insensitive occurrence of the trimmed query, left to right, not overlapping. */
export function matchRanges(text: string, query: string): [number, number][] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (let at = lower.indexOf(q); at >= 0; at = lower.indexOf(q, at + q.length)) ranges.push([at, at + q.length]);
  return ranges;
}

const isWordChar = (char: string) => /[\p{L}\p{N}]/u.test(char);
/** 0: the name starts with the query, 1: a word of it does, 2: it appears in the name, 3: only in another field, null: no match. */
function tier(name: string, others: string[], q: string): number | null {
  const lower = name.toLowerCase();
  let best: number | null = null;
  for (let at = lower.indexOf(q); at >= 0; at = lower.indexOf(q, at + 1)) {
    const found = at === 0 ? 0 : !isWordChar(lower[at - 1]) ? 1 : 2;
    if (best === null || found < best) best = found;
  }
  if (best !== null) return best;
  return others.some(text => text.toLowerCase().includes(q)) ? 3 : null;
}
/** Name matches first, then the rest; ties keep the given order. */
function ranked<T>(items: T[], q: string, fields: (item: T) => [string, string[]], limit: number): T[] {
  return items.map((item, index) => ({item, index, tier: tier(...fields(item), q)}))
    .filter((entry): entry is {item: T; index: number; tier: number} => entry.tier !== null)
    .sort((a, b) => a.tier - b.tier || a.index - b.index).slice(0, limit).map(entry => entry.item);
}

export function searchGroups({query, tab, chats, agents, canvases, community, canvasItems, personalAgent, serviceAgent = null, handlers}: SearchInput): SearchHit[] {
  const q = query.trim().toLowerCase();
  const typed = query.trim();
  const limit = tab === 'all' ? ALL_LIMIT : TAB_LIMIT;
  const mine = personalAgent && personalAgent !== serviceAgent ? personalAgent : null;
  const people = agents.filter(agent => agent.name !== serviceAgent);
  // Newest activity first, which also orders chats whose names match equally well.
  const open = chats.filter(item => !item.archived).sort((a, b) => b.activityAt - a.activityAt);
  const onCanvas = canvasItems !== undefined;

  const chatHit = (item: ChatItem, group: SearchGroupName): SearchHit => ({
    id: `chat:${item.channelId}`, group, label: item.name, match: matchRanges(item.name, q), href: chatHref(item), run: () => handlers.openChat(item),
    detail: item.kind === 'project' ? `Project${item.unread ? ` · ${item.unread} unread` : ''}` : item.agent ?? 'Chat',
    icon: item.kind === 'project' ? {kind: 'project'} : item.agent ? {kind: 'agent', agent: item.agent} : {kind: 'chat'},
  });
  const canvasHit = (canvas: SearchCanvas, group: SearchGroupName): SearchHit => ({
    id: `canvas:${canvas.id}`, group, label: canvas.name, detail: 'Canvas', match: matchRanges(canvas.name, q), href: canvasHref(canvas.id),
    run: () => handlers.openCanvas(canvas.id), icon: {kind: 'canvas'},
  });
  const agentHit = (agent: PickerAgent): SearchHit => ({
    id: `agent:${agent.name}`, group: 'Agents', label: agent.name, match: matchRanges(agent.name, q), href: agentHref(agent.name),
    detail: agent.description || (agent.mine ? 'Your agent' : 'Team agent'), run: () => handlers.openAgent(agent.name), icon: {kind: 'agent', agent: agent.name},
    actions: [
      {label: `New chat with ${agent.name}`, run: () => handlers.newChatWith(agent.name)},
      {label: `Open ${agent.name} settings`, run: () => handlers.agentSettings(agent.name)},
      ...(handlers.canConnectApps(agent.name) ? [{label: 'Connected apps', run: () => handlers.connectedApps(agent.name)}] : []),
    ],
  });
  const communityHit = (skill: SearchCommunity): SearchHit => ({
    id: `community:${skill.name}`, group: 'Community', label: skill.name, detail: skill.description || 'Skill', match: matchRanges(skill.name, q),
    href: communityHref(skill.name), run: () => handlers.openCommunity(skill.name), icon: {kind: 'community'},
  });
  const KIND_DETAIL: Record<SearchItem['kind'], string> = {card: 'Chat card', area: 'Area', loose: 'Loose chat', canvas: 'Canvas'};
  const canvasItemHit = (item: SearchItem): SearchHit => ({
    id: `here:${item.kind}:${item.id}`, group: 'This canvas', label: item.label, match: matchRanges(item.label, q), run: () => handlers.chooseCanvasItem(item),
    detail: [KIND_DETAIL[item.kind], item.kind === 'area' ? null : item.detail, item.archived ? 'Archived' : null].filter(Boolean).join(' · '),
    icon: {kind: item.kind === 'area' ? 'area' : 'card'},
  });
  const action = (id: string, label: string, symbol: string, run: () => void, detail?: string): SearchHit =>
    ({id: `action:${id}`, group: 'Actions', label, match: [], run, icon: {kind: 'action', symbol}, ...(detail ? {detail} : {})});

  const actions: SearchHit[] = typed
    ? [action('about', `New chat about "${typed}"`, '＋', () => handlers.newChatAbout(typed), mine ? `with ${mine}` : 'Pick who joins')]
    : [
      ...(mine ? [action('with', `New chat with ${mine}`, '＋', () => handlers.newChatWith(mine))] : []),
      action('project', 'New project', '#', handlers.newProject),
      action('settings', 'Workspace settings', '⚙', handlers.workspaceSettings),
    ];

  // Canvases are a group everywhere, so the canvas's own list leaves them out.
  const here = (canvasItems ?? []).filter(item => item.kind !== 'canvas');
  const hereHits = () => (q ? rank(here, q, limit) : here.filter(item => !item.archived).slice(0, limit)).map(canvasItemHit);
  const chatHits = () => (q ? ranked(open, q, item => [item.name, [item.description, item.agent ?? '', ...item.participantNames]], limit)
    : open.slice(0, limit)).map(item => chatHit(item, 'Chats'));
  const agentHits = () => (q ? ranked(people, q, agent => [agent.name, [agent.description ?? '']], limit) : people.slice(0, limit)).map(agentHit);
  const canvasHits = () => (q ? ranked(canvases, q, canvas => [canvas.name, []], limit)
    : [...canvases].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)).map(canvas => canvasHit(canvas, 'Canvases'));
  // The server already matched these (its `q`); name matches still come first.
  const communityHits = () => (q ? ranked(community, q, skill => [skill.name, [skill.description]], limit).concat(
    community.filter(skill => tier(skill.name, [skill.description], q) === null)).slice(0, limit) : community.slice(0, limit)).map(communityHit);

  if (tab === 'this-canvas') return [...hereHits(), ...actions];
  if (tab === 'chats') return [...chatHits(), ...actions];
  if (tab === 'agents') return [...agentHits(), ...actions];
  if (tab === 'canvases') return [...canvasHits(), ...actions];
  if (tab === 'community') return [...communityHits(), ...actions];
  if (!q) {
    const recent = [
      ...recentChats(chats, RECENT_CHATS).map(item => ({at: item.activityAt, hit: chatHit(item, 'Recent')})),
      ...canvases.map(canvas => ({at: canvas.updatedAt, hit: canvasHit(canvas, 'Recent')})),
    ].sort((a, b) => b.at - a.at).slice(0, RECENT_LIMIT).map(entry => entry.hit);
    return [...recent, ...actions];
  }
  const elsewhere = [...chatHits(), ...agentHits(), ...canvasHits(), ...communityHits()];
  return [...(onCanvas ? hereHits() : []), ...(onCanvas ? elsewhere.map(hit => ({...hit, section: 'Everywhere else' as const})) : elsewhere), ...actions];
}
