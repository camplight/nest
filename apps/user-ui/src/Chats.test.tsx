import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {Chats, ChatsList} from './Chats';
import type {ChatFilter, ChatItem} from './chat-index';

const item = (channelId: string, over: Partial<ChatItem> = {}): ChatItem => ({
  channelId, projectId: null, kind: 'group', name: `Chat ${channelId}`, description: '', agent: null, participants: [], participantNames: [],
  archived: false, archivedAt: null, archivedBy: null, starred: false, starredAt: null, activityAt: 1000, unread: 0, tag: null, joined: true, visited: false, canManage: true, ...over,
});
const noop = () => {};
const actions = {onOpen: noop, onStar: noop, onRename: noop, onArchive: noop, onMembers: noop};
const NOW = 10_000_000;
const page = (chats: ChatItem[], state: {loading?: boolean; error?: string | null; loadFailed?: boolean; initialFilter?: ChatFilter} = {}) => renderToStaticMarkup(<Chats chats={chats} selectedChannelId={null} actions={actions}
  newChat={<button type="button">New chat</button>} onMenu={noop} onNewChatAbout={noop} now={NOW} onRetry={noop} onDismiss={noop} {...state}/>);
const list = (chats: ChatItem[], filter: ChatFilter = 'all', query = '') => renderToStaticMarkup(<ChatsList chats={chats} filter={filter} query={query}
  sort="activity" limit={30} selectedChannelId={null} actions={actions} newChat={<button type="button">New chat</button>}
  onFilter={noop} onShowMore={noop} onNewChatAbout={noop} now={NOW}/>);
const rows = (html: string) => html.split('class="chat-row"').length - 1;

describe('Chats page', () => {
  it('counts in the segmented filter', () => {
    const html = page([
      item('p1', {kind: 'project', projectId: 'p1'}), item('p2', {kind: 'project', projectId: 'p2'}),
      item('a1', {kind: 'agent', agent: 'Moss'}), item('g1'), item('a2', {kind: 'agent', agent: 'Moss', archived: true}),
    ]);
    for (const [label, count] of [['All', 4], ['Projects', 2], ['With agents', 1], ['Archived', 1]] as const)
      expect(html).toMatch(new RegExp(`aria-pressed="(true|false)"[^>]*>${label}<em>${count}</em>`));
    expect(html).toContain('placeholder="Find a chat by name, person or agent"');
    expect(html).toContain("Every chat you&#x27;re in, newest activity first. Projects are chats with files and members. Star the ones you want in the sidebar.");
    expect(html).toContain('>Latest activity</option>');
  });
  it('opens on the initial filter (Archived from search)', () => {
    const chats = [item('live', {name: 'Live chat'}), item('old', {name: 'Old chat', archived: true})];
    const html = page(chats, {initialFilter: 'archived'});
    expect(html).toMatch(/aria-pressed="true"[^>]*>Archived</);
    expect(html).toContain('Old chat');
    expect(html).not.toContain('Live chat');
    expect(page(chats)).toMatch(/aria-pressed="true"[^>]*>All</);
  });
  it('starred group first', () => {
    const html = list([item('new', {name: 'Newest', activityAt: 9000}), item('st', {name: 'Pinned', starred: true, starredAt: 1, activityAt: 10})]);
    const at = (text: string) => html.indexOf(text);
    expect(at('>Starred<')).toBeGreaterThan(-1);
    expect(at('>Starred<')).toBeLessThan(at('>Pinned<'));
    expect(at('>Pinned<')).toBeLessThan(at('Everything else · latest activity first'));
    expect(at('Everything else · latest activity first')).toBeLessThan(at('>Newest<'));
    // Other filters have no Starred group.
    expect(list([item('st', {name: 'Pinned', kind: 'agent', agent: 'Moss', starred: true})], 'agents')).not.toContain('>Starred<');
  });
  it('shows 30 then Show n more', () => {
    const html = list(Array.from({length: 35}, (_, i) => item(`c${i}`, {activityAt: i})));
    expect(rows(html)).toBe(30);
    expect(html).toContain('>Show 5 more</button>');
    expect(list([item('one')])).not.toContain('Show ');
  });
  it('empty state copy', () => {
    const html = page([]);
    expect(html).toContain('Your next chat starts here');
    expect(html.split('>New chat</button>').length - 1).toBe(2);
  });
  it('no-match copy with the query', () => {
    const html = list([item('c1')], 'all', 'zebra');
    expect(html).toContain('No chats match &quot;zebra&quot;');
    expect(html).toContain('>Search Archived</button>');
    expect(html).toContain('＋ New chat &quot;zebra&quot;');
    expect(html).not.toContain('Your next chat starts here');
  });
  it('archived filter lists archived of any kind', () => {
    const html = list([
      item('p', {name: 'Old project', kind: 'project', projectId: 'p', archived: true, archivedAt: NOW - 3 * 86_400_000, archivedBy: 'Maria'}),
      item('a', {name: 'Old agent chat', kind: 'agent', agent: 'Moss', archived: true, archivedAt: NOW - 86_400_000}),
      item('g', {name: 'Old group', archived: true}),
      item('live', {name: 'Live chat'}),
    ], 'archived');
    for (const name of ['Old project', 'Old agent chat', 'Old group']) expect(html).toContain(`>${name}<`);
    expect(html).not.toContain('Live chat');
    expect(html).toContain('Archived by Maria · 3d ago');
    expect(html).toContain('Archived · 1d ago');
    expect(html.split('class="chat-row-tag is-archived">Archived<').length - 1).toBe(3);
  });
  it('Public and Shared with you tags render', () => {
    const html = list([item('pub', {tag: 'Public', joined: false}), item('sh', {tag: 'Shared with you', joined: false})]);
    expect(html).toContain('>Public<');
    expect(html).toContain('>Shared with you<');
  });
  it('loading shows a status instead of the empty state', () => {
    const html = page([], {loading: true});
    expect(html).toContain('role="status"');
    expect(html).toContain('Loading chats…');
    expect(html).not.toContain('Your next chat starts here');
    // Chats already listed stay on screen during a refresh.
    expect(page([item('c1', {name: 'Kept'})], {loading: true})).toContain('>Kept<');
  });
  it('an error shows above the table with Try again', () => {
    const html = page([item('c1', {name: 'Kept'})], {error: 'Unable to star the chat'});
    expect(html).toMatch(/<div class="notice error chats-error" role="alert">Unable to star the chat <button type="button">Try again<\/button>/);
    expect(html).toContain('aria-label="Dismiss"');
    expect(html.indexOf('role="alert"')).toBeLessThan(html.indexOf('>Kept<'));
    expect(page([item('c1')])).not.toContain('role="alert"');
  });
  it('a failed load shows the error, not the empty state', () => {
    const html = page([], {error: 'Unable to load workspace', loadFailed: true});
    expect(html).toContain('Unable to load workspace');
    expect(html).not.toContain('Your next chat starts here');
  });
  it('a failed load cannot be dismissed into a false empty state', () => {
    const failed = page([], {error: 'Unable to load workspace', loadFailed: true});
    expect(failed).toContain('>Try again<');
    expect(failed).not.toContain('aria-label="Dismiss"');
    // Dismissed (error cleared) while the load is still failed: still no empty state, still a way to retry.
    const dismissed = page([], {error: null, loadFailed: true});
    expect(dismissed).toContain('role="alert"');
    expect(dismissed).toContain('>Try again<');
    expect(dismissed).not.toContain('Your next chat starts here');
    // An action error with no chats yet (say a failed New chat) is dismissable and does not hide the empty state.
    const action = page([], {error: 'Unable to start the chat'});
    expect(action).toContain('aria-label="Dismiss"');
    expect(action).toContain('Your next chat starts here');
  });
  it('list rows show participants, the time and the unread badge', () => {
    const html = list([item('c1', {kind: 'agent', agent: 'Moss', unread: 2, activityAt: NOW - 120_000,
      participants: [{subscriberType: 'HUMAN', subscriberId: 'u1'}, {subscriberType: 'AGENT', subscriberId: 'Moss'}], participantNames: ['Maria K', 'Moss']})]);
    expect(html).toContain('class="chat-row-people"');
    expect(html).toContain('>MK<');
    expect(html).toContain('class="chat-row-time is-unread">2m ago<');
    expect(html).toContain('aria-label="2 unread"');
  });
});
