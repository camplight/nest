import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {AccountMenu, Sidebar, recentRowsThatFit} from './Sidebar';
import type {ChatItem} from '../chat-index';

const chat = (channelId: string, over: Partial<ChatItem> = {}): ChatItem => ({
  channelId, projectId: null, kind: 'group', name: `Chat ${channelId}`, description: '', agent: null, participants: [], participantNames: [],
  archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null, activityAt: 1000, unread: 0, tag: null, joined: true, visited: false, canManage: true, ...over,
});
const noop = () => undefined;
type Props = Parameters<typeof Sidebar>[0];
const props = (over: Partial<Props> = {}): Props => ({
  brand: <span>Brand</span>, collapsed: false, phone: false, chats: [chat('a'), chat('b')], selection: {kind: 'link', link: 'dashboard'},
  counts: {chats: 36, agents: 5}, canvas: true, personalAgent: {name: 'NikIPA'}, user: {name: 'Nikolay', email: 'nikolay@example.com'},
  tourSeen: true, setupEntry: null, newChatBusy: false,
  actions: {onOpen: noop, onStar: noop, onRename: noop, onArchive: noop},
  onLink: noop, onAllChats: noop, onSearch: noop, onNewChat: noop, onPicker: noop, onProject: noop, onCanvas: noop, onTour: noop,
  onSettings: noop, onSetup: noop, onSignOut: noop, onMention: noop, onProjectAccessChanged: noop, channelLabel: (_id, fallback) => fallback,
  ...over,
});
const render = (over: Partial<Props> = {}) => renderToStaticMarkup(<Sidebar {...props(over)}/>);
const count = (html: string, text: string) => html.split(text).length - 1;

describe('Sidebar', () => {
  it('links render in order Dashboard, Canvas, Chats, Agents, Community', () => {
    const html = render();
    const at = ['Dashboard', 'Canvas', 'Chats', 'Agents', 'Community'].map(label => html.indexOf(`>${label}<`));
    expect(at.every(index => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('data-tour="chats"');
    expect(html).toContain('data-tour="agents"');
    expect(html).toContain('data-tour="community"');
    expect(html).toMatch(/>Chats<\/span><span class="sidebar-count"[^>]*>36</);
    expect(html).toMatch(/>Agents<\/span><span class="sidebar-count"[^>]*>5</);
    // New chat and Search come before the links, Recent after them.
    expect(html.indexOf('New chat')).toBeLessThan(html.indexOf('>Search<'));
    expect(html.indexOf('>Search<')).toBeLessThan(at[0]);
    expect(html.indexOf('>Recent<')).toBeGreaterThan(at[4]);
  });
  it('Canvas link hidden without canvas', () => {
    expect(render({canvas: false})).not.toContain('>Canvas<');
  });
  it('Starred hidden when none starred', () => {
    expect(render()).not.toContain('>Starred<');
    const html = render({chats: [chat('a', {starred: true, starredAt: 5}), chat('b')]});
    expect(html).toContain('>Starred<');
    expect(html.indexOf('>Starred<')).toBeLessThan(html.indexOf('>Recent<'));
    expect(html.indexOf('Chat a')).toBeLessThan(html.indexOf('>Recent<'));
  });
  it('Recent shows up to 6 rows, 5 on phones, and an All chats link', () => {
    const many = Array.from({length: 9}, (_, index) => chat(`c${index}`, {activityAt: 100 - index}));
    expect(count(render({chats: many}), 'class="chat-row"')).toBe(6);
    expect(count(render({chats: many, phone: true}), 'class="chat-row"')).toBe(5);
    expect(render()).toContain('>All chats<');
  });
  it('links, Starred and Recent share one scroll region; the bottom card and account strip stay outside it', () => {
    const html = render({tourSeen: false, chats: [chat('a', {starred: true, starredAt: 1}), chat('b')]});
    const region = html.indexOf('class="sidebar-scroll"');
    expect(region).toBeGreaterThan(html.indexOf('>Search<'));
    expect(region).toBeLessThan(html.indexOf('>Dashboard<'));
    // The region closes after Recent and before the bottom slot and the account strip.
    const end = html.indexOf('<div class="sidebar-slot"');
    expect(html.indexOf('aria-label="Recent chats"')).toBeLessThan(end);
    expect(html.indexOf('aria-label="Starred chats"')).toBeGreaterThan(region);
    expect(end).toBeLessThan(html.indexOf('class="sidebar-account"'));
    expect(html.slice(region, end).match(/<div/g)?.length).toBe(html.slice(region, end).match(/<\/div>/g)?.length! - 1);
  });
  it('Recent shows only the rows that fit whole; when none fits, all of them in the scrolling region', () => {
    // 38 px rows with a 2 px gap.
    expect(recentRowsThatFit({room: 240, row: 38, gap: 2, max: 6})).toBe(6);
    expect(recentRowsThatFit({room: 160, row: 38, gap: 2, max: 6})).toBe(4);
    expect(recentRowsThatFit({room: 157, row: 38, gap: 2, max: 6})).toBe(3);
    expect(recentRowsThatFit({room: 78, row: 38, gap: 2, max: 6})).toBe(2);
    expect(recentRowsThatFit({room: 38, row: 38, gap: 2, max: 6})).toBe(1);
    expect(recentRowsThatFit({room: 1000, row: 38, gap: 2, max: 5})).toBe(5);
    // Short screens: the region scrolls, so the rows are reached by scrolling.
    expect(recentRowsThatFit({room: 30, row: 38, gap: 2, max: 6})).toBe(6);
    expect(recentRowsThatFit({room: -200, row: 38, gap: 2, max: 5})).toBe(5);
    // Not measured yet (no row, or a zero height): the full list.
    expect(recentRowsThatFit({room: 100, row: 0, gap: 2, max: 6})).toBe(6);
  });
  it('Recent shows first-use note naming the agent', () => {
    expect(render({chats: []})).toContain('Chats you open show up here, newest first. Start one with <b>New chat</b> — your agent NikIPA joins by default.');
  });
  it('first-use note omits the agent clause without a personal agent', () => {
    const html = render({chats: [], personalAgent: null});
    expect(html).toContain('Chats you open show up here, newest first. Start one with <b>New chat</b>.');
    expect(html).not.toContain('joins by default');
  });
  it('setup card replaces the tour card', () => {
    const html = render({tourSeen: false, setupEntry: 'finish-setup', setupCard: <div className="fixture-setup">Finish setting up NikIPA</div>});
    expect(html).toContain('fixture-setup');
    expect(html).not.toContain('Start here');
    // Without the card the tour card shows, compact while there are chats and large with a button when there are none.
    const tour = render({tourSeen: false});
    expect(tour).toContain('Start here');
    expect(tour).toContain('3 steps');
    expect(tour).not.toContain('Start the tour');
    expect(render({tourSeen: false, chats: []})).toContain('>Start the tour<');
  });
  it('tour card hidden once seen', () => {
    expect(render({tourSeen: true})).not.toContain('Start here');
  });
  it('exactly one aria-current="page"', () => {
    expect(count(render({selection: {kind: 'chat', channelId: 'a'}}), 'aria-current="page"')).toBe(1);
    expect(count(render({selection: {kind: 'link', link: 'chats'}}), 'aria-current="page"')).toBe(1);
    expect(count(render({selection: {kind: 'none'}}), 'aria-current="page"')).toBe(0);
  });
  it('account strip shows the name, email, bell and settings, with no menu until opened', () => {
    const html = render();
    expect(html).toContain('Nikolay');
    expect(html).toContain('nikolay@example.com');
    expect(html).toContain('aria-label="Notifications"');
    expect(html).toContain('aria-label="Workspace settings"');
    expect(html).not.toContain('role="menu" aria-label="Account menu"');
    expect(html).toContain('Powered by');
  });
  it('account menu lists Finish setup when setupEntry is finish-setup', () => {
    const menu = (setupEntry: Props['setupEntry']) => renderToStaticMarkup(<AccountMenu email="nikolay@example.com" setupEntry={setupEntry}
      onAgents={noop} onSettings={noop} onSetup={noop} onTour={noop} onSignOut={noop} onClose={noop}/>);
    const html = menu('finish-setup');
    const order = ['Signed in as', 'nikolay@example.com', 'Your agents', 'Workspace settings', 'Theme', 'Finish setup', 'Quick tour', 'Sign out'].map(text => html.indexOf(text));
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(menu('connect-apps')).toContain('Connect your apps');
    expect(menu('connect-apps')).not.toContain('Finish setup');
    expect(menu(null)).not.toContain('Finish setup');
    expect(menu(null)).not.toContain('Connect your apps');
  });
  it('collapsed renders icon rows with titles', () => {
    const html = render({collapsed: true, chats: [chat('a', {unread: 2}), chat('b')]});
    expect(count(html, 'data-variant="icon"')).toBe(2);
    expect(html).toContain('title="Chat a"');
    expect(html).toContain('title="Dashboard"');
    expect(html).toContain('is-collapsed');
  });
});
