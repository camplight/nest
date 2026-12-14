// Ctrl K search everywhere (spec §3): a centred dialog over a scrim, a full-screen sheet on phones.
import {useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode} from 'react';
import type {ChatItem} from '../chat-index';
import type {PickerAgent} from '../components/NewChatMenu';
import {AgentAvatar} from '../components/AgentAvatar';
import type {SearchItem} from '../canvas/search';
import {useHovered} from '../components/use-hover-freeze';
import {heldActivity, searchGroups, type SearchCanvas, type SearchCommunity, type SearchHandlers, type SearchHit, type SearchIcon, type SearchTab} from './search-model';
import './search.css';

export type SearchSource = {
  chats: ChatItem[]; agents: PickerAgent[];
  /** Null while not loaded, or when the load failed: the Canvases group is left out. */
  canvases: SearchCanvas[] | null;
  personalAgent: string | null; serviceAgent: string | null;
  handlers: SearchHandlers;
  /** The Community catalog's server search. */
  community(query: string, signal: AbortSignal): Promise<SearchCommunity[]>;
  /** This canvas's cards, areas and chats, while a canvas is open. */
  canvasItems?(): SearchItem[];
};

const TAB_LABEL: Record<SearchTab, string> = {'this-canvas': 'This canvas', all: 'All', chats: 'Chats', agents: 'Agents', canvases: 'Canvases', community: 'Community'};
export const COMMUNITY_DEBOUNCE_MS = 200;
const mac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const asset = (path: string) => `${import.meta.env.BASE_URL}design/${path}`;

/** Another modal dialog is open (not the palette, and not the canvas's focus chat, whose composer may open search). */
export function anotherModalOpen(): boolean {
  if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.search-palette):not(.canvas-chat)')) return true;
  return [...document.querySelectorAll('dialog[open]')].some(dialog => { try { return dialog.matches(':modal'); } catch { return true; } });
}

/**
 * Ctrl K or ⌘K: the K letter, or on a non-Latin layout (Cyrillic reports `к`) the key where K sits. A Latin layout's own
 * letter decides there, so Dvorak's T on that key is not search.
 */
export function isSearchShortcut(event: Pick<globalThis.KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  const letter = event.key.toLowerCase();
  return letter === 'k' || (event.code === 'KeyK' && !/^[a-z]$/.test(letter));
}

/**
 * Ctrl K and ⌘K open search from anywhere, inputs and composers included, unless `blocked()`: another modal is open, or
 * search cannot open at all (signed out). A blocked shortcut is left to the browser.
 */
export function useSearchShortcut(open: () => void, blocked: () => boolean): void {
  const latest = useRef({open, blocked});
  latest.current = {open, blocked};
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (!isSearchShortcut(event) || event.defaultPrevented) return;
      if (latest.current.blocked()) return;
      event.preventDefault();
      latest.current.open();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}

export function SearchPalette({open, ...props}: {open: boolean; onClose(): void; tabs: SearchTab[]; initialTab: SearchTab; initialQuery?: string; source: SearchSource}) {
  return open ? <Palette {...props}/> : null;
}

const highlighted = (text: string, match: [number, number][]) => {
  const parts: ReactNode[] = [];
  let at = 0;
  match.forEach(([start, end], index) => { parts.push(text.slice(at, start), <mark key={index}>{text.slice(start, end)}</mark>); at = end; });
  parts.push(text.slice(at));
  return parts;
};

function Tile({icon}: {icon?: SearchIcon}) {
  if (icon?.kind === 'agent' && icon.agent) return <span className="search-tile is-face" aria-hidden="true"><AgentAvatar name={icon.agent} size={28}/></span>;
  if (icon?.kind === 'action') return <span className="search-tile is-action" aria-hidden="true">{icon.symbol}</span>;
  if (icon?.kind === 'project') return <span className="search-tile" aria-hidden="true">#</span>;
  if (icon?.kind === 'area') return <span className="search-tile" aria-hidden="true">▢</span>;
  const glyph = icon?.kind === 'canvas' ? 'canvas' : icon?.kind === 'community' ? 'community' : 'conversations';
  return <span className="search-tile" aria-hidden="true"><span className="search-glyph" style={{'--icon': `url(${asset(`${glyph}.svg`)})`} as CSSProperties}/></span>;
}

function Palette({onClose, tabs, initialTab, initialQuery = '', source}: {onClose(): void; tabs: SearchTab[]; initialTab: SearchTab; initialQuery?: string; source: SearchSource}) {
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState(initialTab);
  const [active, setActive] = useState(0);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  // Community results, with the query they answer: a reply for an older query is never shown.
  const [community, setCommunity] = useState<{query: string; skills: SearchCommunity[]}>({query: '', skills: []});
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // Read while rendering, before the field takes focus (a Strict Mode re-run of an effect would see the field).
  const [opener] = useState(() => typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const fetchCommunity = useRef(source.community);
  fetchCommunity.current = source.community;
  const base = useId();

  useEffect(() => { field.current?.focus(); }, []);

  const q = query.trim();
  const wantsCommunity = tabs.includes('community') && (tab === 'community' || (tab === 'all' && q !== ''));
  useEffect(() => {
    if (!wantsCommunity) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchCommunity.current(q, controller.signal)
        .then(skills => { if (!controller.signal.aborted) setCommunity({query: q, skills}); })
        // A failed search hides the group for this query.
        .catch(() => { if (!controller.signal.aborted) setCommunity({query: q, skills: []}); });
    }, COMMUNITY_DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [q, wantsCommunity]);
  const communityPending = wantsCommunity && community.query !== q;

  // Results never move under the pointer: chats keep the activity they had when it arrived over the list.
  const [hovered, hoverBind] = useHovered();
  const heldAt = useRef<ReadonlyMap<string, number> | null>(null);
  heldAt.current = hovered ? heldAt.current ?? new Map(source.chats.map(item => [item.channelId, item.activityAt])) : null;
  const hits = searchGroups({
    query, tab, chats: heldAt.current ? heldActivity(source.chats, heldAt.current) : source.chats, agents: source.agents, canvases: tabs.includes('canvases') ? source.canvases ?? [] : [],
    community: wantsCommunity && community.query === q ? community.skills : [], canvasItems: tabs.includes('this-canvas') ? source.canvasItems?.() ?? [] : undefined,
    personalAgent: source.personalAgent, serviceAgent: source.serviceAgent, handlers: source.handlers,
  });
  const owner = actionsFor ? hits.find(hit => hit.id === actionsFor) : undefined;
  const extra: SearchHit[] = owner?.actions?.map((item, index) => ({
    id: `${owner.id}:action:${index}`, group: 'Actions', label: item.label, match: [], run: item.run,
    icon: {kind: 'action', symbol: index === 0 ? '＋' : index === 1 ? '⚙' : '↗'},
  })) ?? [];
  const flat = [...hits, ...extra];
  const current = flat.length ? Math.min(active, flat.length - 1) : -1;
  const optionId = (index: number) => `${base}-option-${index}`;
  useEffect(() => { if (current >= 0) document.getElementById(optionId(current))?.scrollIntoView({block: 'nearest'}); }, [current, actionsFor]);

  const empty = q !== '' && !communityPending && hits.every(hit => hit.group === 'Actions');
  // Consecutive hits under one heading form a group; on a canvas, All puts the other groups under Everywhere else.
  const sections: {heading: string; hits: {hit: SearchHit; index: number}[]}[] = [];
  flat.forEach((hit, index) => {
    const heading = index >= hits.length ? `Actions on ${owner!.label}` : hit.section ?? hit.group;
    const last = sections[sections.length - 1];
    if (last?.heading === heading) last.hits.push({hit, index}); else sections.push({heading, hits: [{hit, index}]});
  });

  const restore = () => { if (opener?.isConnected) opener.focus({preventScroll: true}); };
  const dismiss = () => { restore(); onClose(); };
  // Focus goes back first, so whatever the result opens (a composer, a dialog) can take it.
  const choose = (hit: SearchHit) => { restore(); onClose(); hit.run(); };
  const newTab = (hit: SearchHit) => { if (!hit.href) return; window.open(hit.href, '_blank', 'noopener'); dismiss(); };
  const reset = () => { setActive(0); setActionsFor(null); };
  const changeTab = (next: SearchTab) => { setTab(next); reset(); };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    // An IME uses Enter and the arrows to compose; they never move or choose a result then.
    if (event.nativeEvent.isComposing) return;
    const inField = event.target === field.current;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (owner) { setActive(hits.indexOf(owner)); setActionsFor(null); } else dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length) setActive((current + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      // In the field the arrows move the caret until it reaches that end of the text.
      const input = field.current;
      if (inField && input && (event.key === 'ArrowLeft' ? input.selectionStart !== 0 || input.selectionEnd !== 0 : input.selectionStart !== input.value.length)) return;
      event.preventDefault();
      const at = tabs.indexOf(tab);
      changeTab(tabs[(at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]);
    } else if (event.key === 'Enter' && inField) {
      event.preventDefault();
      const hit = flat[current];
      if (!hit) return;
      if (event.altKey) { if (hit.actions?.length) { setActionsFor(hit.id); setActive(hits.length); } }
      else if (event.ctrlKey || event.metaKey) newTab(hit);
      else choose(hit);
    } else if (event.key === 'Tab' && root.current) {
      // The tabs are one stop (the selected one); the others take tabindex -1, so they are never the first or last.
      const items = [...root.current.querySelectorAll<HTMLElement>('input:not([tabindex="-1"]),button:not(:disabled):not([tabindex="-1"])')];
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  const click = (hit: SearchHit) => (event: MouseEvent) => { if (event.ctrlKey || event.metaKey) newTab(hit); else choose(hit); };
  const modKey = mac() ? '⌘' : 'Ctrl';

  return <div className="search-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div ref={root} className="search-palette" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={key}>
      <div className="search-query">
        <span className="search-glyph is-query" aria-hidden="true" style={{'--icon': `url(${asset('search.svg')})`} as CSSProperties}/>
        <input ref={field} type="text" role="combobox" aria-label="Search" aria-expanded={flat.length > 0} aria-controls={`${base}-results`}
          aria-activedescendant={current >= 0 ? optionId(current) : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          placeholder="Search chats, agents, canvases…" value={query} onChange={event => { setQuery(event.target.value); reset(); }}/>
        <button type="button" className="search-close" aria-label="Close search" onClick={dismiss}>✕</button>
      </div>
      <div className="search-tabs" role="tablist" aria-label="Search in">
        {tabs.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} aria-controls={`${base}-results`}
          className={item === 'this-canvas' ? 'is-scope' : undefined} tabIndex={tab === item ? 0 : -1}
          onClick={() => { changeTab(item); field.current?.focus(); }}>{TAB_LABEL[item]}</button>)}
      </div>
      <div id={`${base}-results`} className="search-results" role="listbox" aria-label="Results" {...hoverBind}>
        {empty ? <div className="search-none" role="status"><b>Nothing matches "{q}"</b><span>Try fewer words, or look in Archived chats.</span>
          <button type="button" className="search-archived" onClick={() => { restore(); onClose(); source.handlers.archivedChats(); }}>Archived chats</button></div> : null}
        {sections.map(section => <div key={section.heading} role="group" aria-label={section.heading} className="search-group">
          <p className="search-heading" aria-hidden="true"><span>{section.heading}</span>
            {section.heading === 'Everywhere else' ? <span>→ All</span> : section.heading.startsWith('Actions on ') ? <span>Alt ↵</span> : null}</p>
          {section.hits.map(({hit, index}) => <div key={hit.id} id={optionId(index)} role="option" aria-selected={index === current}
            className="search-option" onMouseMove={() => { if (index !== current) setActive(index); }}
            onMouseDown={event => event.preventDefault()} onClick={click(hit)}>
            <Tile icon={hit.icon}/>
            <span className="search-text"><span className="search-label">{highlighted(hit.label, hit.match)}</span>
              {hit.detail ? <span className="search-detail"> · {hit.detail}</span> : null}</span>
            {index === current ? <span className="search-keys" aria-hidden="true">{hit.actions?.length ? <span className="search-more">⋯</span> : null}<span className="search-enter">↵</span></span> : null}
          </div>)}
        </div>)}
      </div>
      <div className="search-foot" aria-hidden="true">
        <span>Close<kbd>Esc</kbd></span><span>Change type<kbd>←</kbd><kbd>→</kbd></span><span>Open<kbd>↵</kbd></span>
        <span>Actions<kbd>Alt</kbd><kbd>↵</kbd></span><span className="search-foot-end">Open in new tab<kbd>{modKey}</kbd><kbd>↵</kbd></span>
      </div>
    </div>
  </div>;
}
