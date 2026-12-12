import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {SearchPalette, isSearchShortcut, type SearchSource} from './SearchPalette';
import type {SearchHandlers, SearchTab} from './search-model';

const noop = () => undefined;
const handlers: SearchHandlers = {
  openChat: noop, openAgent: noop, newChatWith: noop, agentSettings: noop, connectedApps: noop, canConnectApps: () => false,
  openCanvas: noop, openCommunity: noop, chooseCanvasItem: noop, newChatAbout: noop, newProject: noop, workspaceSettings: noop, archivedChats: noop,
};
const source: SearchSource = {
  chats: [], agents: [{name: 'Moss', mine: true}], canvases: [], personalAgent: 'Moss', serviceAgent: null, handlers,
  community: async () => [],
};
const render = (over: {tabs?: SearchTab[]; initialTab?: SearchTab; initialQuery?: string} = {}) => renderToStaticMarkup(
  <SearchPalette open onClose={noop} tabs={over.tabs ?? ['all', 'chats', 'agents', 'canvases', 'community']} initialTab={over.initialTab ?? 'all'}
    initialQuery={over.initialQuery} source={source}/>);

describe('SearchPalette', () => {
  it('renders the placeholder', () => {
    const html = render();
    expect(html).toContain('placeholder="Search chats, agents, canvases…"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Search"');
  });

  it('renders tabs All · Chats · Agents · Canvases · Community', () => {
    const tabs = [...render().matchAll(/role="tab"[^>]*>([^<]+)</g)].map(match => match[1]);
    expect(tabs).toEqual(['All', 'Chats', 'Agents', 'Canvases', 'Community']);
    const onCanvas = [...render({tabs: ['this-canvas', 'all', 'chats', 'agents', 'canvases', 'community'], initialTab: 'this-canvas'}).matchAll(/role="tab"[^>]*>([^<]+)</g)].map(match => match[1]);
    expect(onCanvas).toEqual(['This canvas', 'All', 'Chats', 'Agents', 'Canvases', 'Community']);
    expect(render()).toMatch(/aria-selected="true"[^>]*>All</);
  });

  it('no-results copy', () => {
    // On Chats nothing waits for the Community server search, so the empty state shows at once.
    const html = render({initialQuery: 'zebra invoice', initialTab: 'chats'});
    expect(html).toContain('Nothing matches &quot;zebra invoice&quot;');
    expect(html).toContain('Try fewer words, or look in Archived chats.');
    expect(html).toContain('Archived chats</button>');
    expect(html).toContain('New chat about &quot;zebra invoice&quot;');
    expect(render()).not.toContain('Nothing matches');
  });

  it('closed renders nothing', () => {
    expect(renderToStaticMarkup(<SearchPalette open={false} onClose={noop} tabs={['all']} initialTab="all" source={source}/>)).toBe('');
  });
});

describe('isSearchShortcut', () => {
  const key = (over: Partial<Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>>) =>
    ({key: 'k', code: 'KeyK', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over});
  it('Ctrl K and Command K, by letter or by key position', () => {
    expect(isSearchShortcut(key({ctrlKey: true}))).toBe(true);
    expect(isSearchShortcut(key({metaKey: true, key: 'K'}))).toBe(true);
    // A Cyrillic (or any non-Latin) layout reports the letter on that key, which is still the K key.
    expect(isSearchShortcut(key({ctrlKey: true, key: 'к'}))).toBe(true);
    // Dvorak's K sits elsewhere: its letter counts too.
    expect(isSearchShortcut(key({ctrlKey: true, key: 'k', code: 'KeyV'}))).toBe(true);
  });
  it('not without the modifier, nor with Alt or Shift', () => {
    expect(isSearchShortcut(key({}))).toBe(false);
    expect(isSearchShortcut(key({ctrlKey: true, altKey: true}))).toBe(false);
    expect(isSearchShortcut(key({ctrlKey: true, shiftKey: true}))).toBe(false);
    expect(isSearchShortcut(key({ctrlKey: true, key: 'j', code: 'KeyJ'}))).toBe(false);
    // On a Latin layout the letter decides: Dvorak's T sits on the K key.
    expect(isSearchShortcut(key({ctrlKey: true, key: 't', code: 'KeyK'}))).toBe(false);
  });
});
