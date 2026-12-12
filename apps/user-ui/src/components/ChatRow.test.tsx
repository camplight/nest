import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ChatRow, ChatRowMenu, RenameChatDialog, closesMenu} from './ChatRow';
import type {ChatItem} from '../chat-index';

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  channelId: 'c1', projectId: null, kind: 'group', name: 'Launch plan', description: '', agent: null, participants: [], participantNames: [],
  archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null, activityAt: 0, unread: 0, tag: null, joined: true, visited: false, canManage: true, ...over,
});
const noop = () => {};
const actions = {onOpen: noop, onStar: noop, onRename: noop, onArchive: noop, onMembers: noop};
const row = (over: Partial<ChatItem> = {}, selected = false, now = 10_000_000) =>
  renderToStaticMarkup(<ChatRow item={item(over)} selected={selected} variant="sidebar" now={now} {...actions}/>);

describe('ChatRow', () => {
  it('project row shows the # tile', () => {
    const html = row({kind: 'project', projectId: 'p1'});
    expect(html).toContain('chat-row-tile');
    expect(html).toContain('>#<');
  });
  it('agent row shows the agent avatar', () => {
    expect(row({kind: 'agent', agent: 'Moss'})).toContain('agent-avatar');
  });
  it('shows unread count instead of time when unread', () => {
    const html = row({unread: 3, activityAt: 9_000_000});
    expect(html).toContain('chat-row-unread');
    expect(html).not.toContain('chat-row-meta');
    expect(row({activityAt: 9_000_000})).toContain('chat-row-meta');
  });
  it('selected row has aria-current="page"', () => {
    expect(row({}, true)).toContain('aria-current="page"');
    expect(row({}, false)).not.toContain('aria-current');
  });
  it('the row tooltip is the chat name, never its address', () => {
    const html = row({channelId: '6f1c-uuid', name: 'Launch plan'});
    expect(html).toContain('title="Launch plan"');
    expect(html).not.toContain('?channel=');
  });
  it('row has Star and More buttons with labels', () => {
    const html = row();
    expect(html).toContain('aria-label="Star Launch plan"');
    expect(html).toContain('aria-label="More actions for Launch plan"');
    expect(row({starred: true})).toContain('aria-label="Unstar Launch plan"');
  });
});

describe('ChatRowMenu', () => {
  const menu = (over: Partial<ChatItem> = {}) => renderToStaticMarkup(<ChatRowMenu item={item(over)} {...actions} onClose={noop}/>);
  it('lists Star, Rename, Archive, and Members only for projects', () => {
    const chat = menu();
    expect(chat).toContain('role="menu"');
    for (const label of ['Star', 'Rename', 'Archive']) expect(chat).toContain(`>${label}<`);
    expect(chat).not.toContain('Members');
    expect(menu({kind: 'project', projectId: 'p1'})).toContain('>Members<');
  });
  it('offers Rename and Archive only on a chat the person can manage', () => {
    const viewer = menu({canManage: false, tag: 'Public', joined: false});
    expect(viewer).toContain('>Star<');
    for (const label of ['Rename', 'Archive', 'Unarchive']) expect(viewer).not.toContain(`>${label}<`);
    const project = menu({kind: 'project', projectId: 'p1', canManage: false});
    expect(project).toContain('>Members<');
    expect(project).not.toContain('>Rename<');
    expect(menu({archived: true, canManage: false})).not.toContain('Unarchive');
  });
  it('starred item shows Unstar', () => {
    expect(menu({starred: true})).toContain('>Unstar<');
  });
});

describe('menu dismissal', () => {
  const area = (...nodes: unknown[]) => ({contains: (n: unknown) => nodes.includes(n)});
  it('an outside pointerdown closes; one inside the menu or on the toggle does not', () => {
    const outside = {}, inMenu = {}, toggle = {};
    expect(closesMenu(outside as Node, area(inMenu), area(toggle))).toBe(true);
    expect(closesMenu(inMenu as Node, area(inMenu), area(toggle))).toBe(false);
    expect(closesMenu(toggle as Node, area(inMenu), area(toggle))).toBe(false);
  });
  it('shows Unarchive for an archived chat', () => {
    expect(renderToStaticMarkup(<ChatRowMenu item={item({archived: true})} {...actions} onClose={noop}/>)).toContain('>Unarchive<');
  });
});

describe('RenameChatDialog', () => {
  it('starts with the current name', () => {
    const html = renderToStaticMarkup(<RenameChatDialog item={item()} onSubmit={noop} onClose={noop}/>);
    expect(html).toContain('value="Launch plan"');
    expect(html).toContain('role="dialog"');
  });
});
