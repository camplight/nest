import {describe, expect, it, vi} from 'vitest';
import type {ChatItem} from '../chat-index';
import {pickerAgents} from '../components/NewChatMenu';
import type {SearchItem} from '../canvas/search';
import {heldActivity, matchRanges, searchGroups, type SearchHandlers, type SearchTab} from './search-model';

const chat = (over: Partial<ChatItem> & {channelId: string; name: string}): ChatItem => ({
  projectId: null, kind: 'agent', description: '', agent: 'Moss', participants: [], archived: false, archivedAt: null, archivedBy: null,
  starred: false, starredAt: null, activityAt: 0, unread: 0, tag: null, joined: true, visited: false, canManage: true, participantNames: [], ...over,
});
const handlers = (): SearchHandlers => ({
  openChat: vi.fn(), openAgent: vi.fn(), newChatWith: vi.fn(), agentSettings: vi.fn(), connectedApps: vi.fn(), canConnectApps: () => true,
  openCanvas: vi.fn(), openCommunity: vi.fn(), chooseCanvasItem: vi.fn(), newChatAbout: vi.fn(), newProject: vi.fn(), workspaceSettings: vi.fn(),
  archivedChats: vi.fn(),
});
const chats = [
  chat({channelId: 'c1', name: 'Pricing review', kind: 'project', projectId: 'p1', activityAt: 50}),
  chat({channelId: 'c2', name: 'Invoice follow-ups', description: 'Pricing questions from Maria', activityAt: 40}),
  chat({channelId: 'c3', name: 'Old pricing', archived: true, archivedAt: 1, activityAt: 30}),
];
const agents = pickerAgents([{name: 'Moss', ownerHumanId: 'u1'}, {name: 'Pricer', description: 'Leads'}, {name: 'Switchyard', description: 'pricing hand-offs'}], 'u1', null);
const canvases = [{id: 'k1', name: 'Pricing launch board', updatedAt: 45}, {id: 'k2', name: 'Roadmap', updatedAt: 10}];
const community = [{name: 'pricing-analyst', description: 'Prices things'}];
const input = (over: Partial<Parameters<typeof searchGroups>[0]> = {}) => ({
  query: '', tab: 'all' as SearchTab, chats, agents, canvases, community, personalAgent: 'Moss', serviceAgent: 'Switchyard', handlers: handlers(), ...over,
});
const groups = (hits: ReturnType<typeof searchGroups>) => [...new Set(hits.map(hit => hit.group))];

describe('search model', () => {
  it('empty query shows Recent then Actions', () => {
    const hits = searchGroups(input());
    expect(groups(hits)).toEqual(['Recent', 'Actions']);
    // The sidebar's Recent (never archived) merged with canvases by time, newest first.
    expect(hits.filter(hit => hit.group === 'Recent').map(hit => hit.label)).toEqual(['Pricing review', 'Pricing launch board', 'Invoice follow-ups', 'Roadmap']);
    expect(hits.filter(hit => hit.group === 'Actions').map(hit => hit.label)).toEqual(['New chat with Moss', 'New project', 'Workspace settings']);
    expect(searchGroups(input({personalAgent: null})).filter(hit => hit.group === 'Actions').map(hit => hit.label)).toEqual(['New project', 'Workspace settings']);
  });

  it('Recent holds its order while the pointer is over the results', () => {
    const recent = (list: ChatItem[]) => searchGroups(input({chats: list})).filter(hit => hit.group === 'Recent').map(hit => hit.label);
    const snapshot = new Map(chats.map(item => [item.channelId, item.activityAt]));
    // New activity in Invoice follow-ups, and a chat that appeared, while hovered: nothing moves; it all applies on leave.
    const live = [...chats.map(item => item.channelId === 'c2' ? {...item, activityAt: 99} : item), chat({channelId: 'c4', name: 'Fresh chat', activityAt: 100})];
    expect(recent(heldActivity(live, snapshot))).toEqual(['Pricing review', 'Pricing launch board', 'Invoice follow-ups', 'Roadmap', 'Fresh chat']);
    expect(recent(live)).toEqual(['Fresh chat', 'Invoice follow-ups', 'Pricing review', 'Pricing launch board', 'Roadmap']);
    // Other values (an unread count, a rename) still show at once.
    expect(heldActivity([{...chats[1], name: 'Renamed', unread: 2}], snapshot)[0]).toMatchObject({name: 'Renamed', unread: 2, activityAt: 40});
  });

  it('query groups in order with Actions last', () => {
    const hits = searchGroups(input({query: 'pric'}));
    expect(groups(hits)).toEqual(['Chats', 'Agents', 'Canvases', 'Community', 'Actions']);
    expect(hits.at(-1)!.label).toBe('New chat about "pric"');
    // Archived chats are not searched: they are one link away.
    expect(hits.some(hit => hit.label === 'Old pricing')).toBe(false);
    const hit = hits.find(item => item.label === 'Pricing launch board')!;
    expect(hit.href).toBe('?view=canvas&canvas=k1');
  });

  it('service agent never appears', () => {
    const withService = [...agents, {name: 'Switchyard', mine: false, description: 'pricing hand-offs'}];
    for (const query of ['', 'switch', 'pric']) {
      for (const tab of ['all', 'agents'] as SearchTab[]) {
        const hits = searchGroups(input({query, tab, agents: withService, personalAgent: 'Switchyard'}));
        expect(JSON.stringify(hits.map(hit => [hit.label, hit.detail, hit.actions?.map(action => action.label)]))).not.toContain('Switchyard');
      }
    }
  });

  it('name match ranks above description match', () => {
    const hits = searchGroups(input({query: 'pricing', tab: 'chats'})).filter(hit => hit.group === 'Chats');
    expect(hits.map(hit => hit.label)).toEqual(['Pricing review', 'Invoice follow-ups']);
    // The first is a name match, highlighted; the description match has nothing to highlight in its name.
    expect(hits[0].match).toEqual([[0, 7]]);
    expect(hits[1].match).toEqual([]);
  });

  it('matchRanges finds case-insensitive ranges', () => {
    expect(matchRanges('Pricing and PRICES', 'pric')).toEqual([[0, 4], [12, 16]]);
    expect(matchRanges('Roadmap', 'pric')).toEqual([]);
    expect(matchRanges('Roadmap', '  ')).toEqual([]);
    expect(matchRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]]);
  });

  it('tab filters to its group plus Actions', () => {
    expect(groups(searchGroups(input({query: 'pric', tab: 'agents'})))).toEqual(['Agents', 'Actions']);
    expect(groups(searchGroups(input({query: 'pric', tab: 'canvases'})))).toEqual(['Canvases', 'Actions']);
    expect(groups(searchGroups(input({query: 'pric', tab: 'community'})))).toEqual(['Community', 'Actions']);
    // Before typing, a tab lists its whole group.
    expect(searchGroups(input({tab: 'agents'})).filter(hit => hit.group === 'Agents').map(hit => hit.label)).toEqual(['Moss', 'Pricer']);
    const moss = searchGroups(input({tab: 'agents'})).find(hit => hit.label === 'Moss')!;
    expect(moss.actions!.map(action => action.label)).toEqual(['New chat with Moss', 'Open Moss settings', 'Connected apps']);
    const plain = searchGroups(input({tab: 'agents', handlers: {...handlers(), canConnectApps: () => false}})).find(hit => hit.label === 'Moss')!;
    expect(plain.actions!.map(action => action.label)).toEqual(['New chat with Moss', 'Open Moss settings']);
  });

  it('canvas tab first and Everywhere else after on a canvas', () => {
    const canvasItems: SearchItem[] = [
      {kind: 'card', id: 'c1', label: 'Pricing review', detail: 'Moss'},
      {kind: 'area', id: 'a1', label: 'Pricing area', detail: 'Area'},
      {kind: 'canvas', id: 'k2', label: 'Pricing other', detail: 'Yours'},
    ];
    const own = searchGroups(input({query: 'pric', tab: 'this-canvas', canvasItems}));
    expect(groups(own)).toEqual(['This canvas', 'Actions']);
    // Canvases are their own group everywhere, so the canvas list is not repeated here.
    expect(own.filter(hit => hit.group === 'This canvas').map(hit => hit.label)).toEqual(['Pricing review', 'Pricing area']);
    const all = searchGroups(input({query: 'pric', tab: 'all', canvasItems}));
    expect(groups(all)).toEqual(['This canvas', 'Chats', 'Agents', 'Canvases', 'Community', 'Actions']);
    expect(all.filter(hit => hit.group !== 'This canvas' && hit.group !== 'Actions').every(hit => hit.section === 'Everywhere else')).toBe(true);
    expect(all.filter(hit => hit.group === 'This canvas' || hit.group === 'Actions').some(hit => hit.section)).toBe(false);
    // Off a canvas there is no Everywhere else.
    expect(searchGroups(input({query: 'pric'})).some(hit => hit.section)).toBe(false);
  });

  it('no-result query returns only the New chat about action', () => {
    const run = handlers();
    // The server's Community search found nothing for it either.
    const hits = searchGroups(input({query: 'zebra invoice', community: [], handlers: run}));
    expect(hits.map(hit => [hit.group, hit.label, hit.detail])).toEqual([['Actions', 'New chat about "zebra invoice"', 'with Moss']]);
    hits[0].run();
    expect(run.newChatAbout).toHaveBeenCalledWith('zebra invoice');
  });
});
