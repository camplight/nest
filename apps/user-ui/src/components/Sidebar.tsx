import {useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode} from 'react';
import {ThemeToggle} from '../../../nest-brand/Brand';
import {recentChats, starredChats, type ChatItem} from '../chat-index';
import type {SidebarLink, SidebarSelection} from '../sidebar-selection';
import {ChatRow, closesMenu, type ChatRowActions} from './ChatRow';
import {MentionInbox} from './MentionInbox';
import {NewChatButton} from './NewChatMenu';
import {useHoverFreeze} from './use-hover-freeze';
import './sidebar.css';

export type SetupEntry = 'finish-setup' | 'connect-apps' | null;

const asset = (path: string) => `${import.meta.env.BASE_URL}design/${path}`;
/** A design icon drawn in the text colour, so it follows the instance's on-primary colour in the sidebar. */
const Icon = ({name, small}: {name: string; small?: boolean}) =>
  <span className={`sidebar-icon${small ? ' is-small' : ''}${PADDED.has(name) ? ' is-padded' : ''}`} aria-hidden="true" style={{'--icon': `url(${asset(`${name}.svg`)})`} as CSSProperties}/>;
/** The top bar's icons carry their own padding inside a 40 px box. */
const PADDED = new Set(['dashboard/notifications', 'dashboard/settings', 'dashboard/theme']);

const LINKS: Array<{link: SidebarLink; label: string; icon: string}> = [
  {link: 'dashboard', label: 'Dashboard', icon: 'dashboard'},
  {link: 'canvas', label: 'Canvas', icon: 'canvas'},
  {link: 'chats', label: 'Chats', icon: 'conversations'},
  {link: 'agents', label: 'Agents', icon: 'agents'},
  {link: 'community', label: 'Community', icon: 'community'},
];
const TOUR_TARGETS: Partial<Record<SidebarLink, string>> = {chats: 'chats', agents: 'agents', community: 'community'};

/**
 * How many Recent rows to show: the whole rows that fit in `room` (the scroll region's height left below the Recent
 * heading), at most `max`, so no row is cut by the bottom card. When not even one fits (a short screen, or a long
 * Starred), the region scrolls anyway and shows all `max`. Unmeasured (a zero row height) shows `max`.
 */
export function recentRowsThatFit({room, row, gap, max}: {room: number; row: number; gap: number; max: number}): number {
  if (row <= 0) return max;
  const fit = Math.floor((room + gap) / (row + gap));
  return fit >= 1 ? Math.min(max, fit) : max;
}
// Layout effects warn when rendered on the server (unit tests render markup).
const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const searchHint = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
const initials = (name: string) => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?';

export function Sidebar({
  brand, collapsed, phone, chats, selection, counts, canvas, personalAgent, user, tourSeen, setupEntry, setupCard, newChatBusy, actions, agentIcon,
  onLink, onAllChats, onSearch, onNewChat, onPicker, onProject, onCanvas, onTour, onSettings, onSetup, onSignOut, onMention, onProjectAccessChanged, channelLabel,
}: {
  brand: ReactNode; collapsed: boolean; phone: boolean; chats: ChatItem[]; selection: SidebarSelection;
  counts: {chats: number; agents: number}; canvas: boolean; personalAgent: {name: string; icon?: string} | null;
  user: {name: string; email: string | null; avatar?: string}; tourSeen: boolean; setupEntry: SetupEntry; setupCard?: ReactNode;
  newChatBusy: boolean; actions: ChatRowActions;
  /** The chosen portrait for an agent's chats; without it rows fall back to the agent's default character. */
  agentIcon?(name: string): string | undefined;
  onLink(link: SidebarLink): void; onAllChats(): void; onSearch(): void;
  onNewChat(): void; onPicker(returnFocus?: HTMLElement | null): void; onProject(): void; onCanvas(): void; onTour(): void; onSettings(): void;
  onSetup(entry: Exclude<SetupEntry, null>): void; onSignOut(): void; onMention(channelId: string, eventId: string): void;
  onProjectAccessChanged(): void; channelLabel(id: string, fallback: string): string;
}) {
  const starred = starredChats(chats);
  const max = phone ? 5 : 6;
  // Recent shows whole rows only: as many as fit above the bottom card (spec: up to 6, 5 on phones).
  const region = useRef<HTMLDivElement>(null);
  const recentList = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(max);
  // The region holds more than it shows: its lower edge fades, so a row cut there reads as "scroll for more".
  const [overflows, setOverflows] = useState(false);
  // Rows never move under the pointer: a reorder from new activity waits until it leaves the sidebar.
  const {items: recent, bind} = useHoverFreeze(recentChats(chats, Math.min(fit, max)), item => item.channelId);
  const firstUse = starred.length === 0 && recent.length === 0;
  useClientLayoutEffect(() => {
    const scroller = region.current;
    if (!scroller) return;
    const measure = () => {
      setOverflows(scroller.scrollHeight > scroller.clientHeight + 1);
      const list = recentList.current;
      const row = list?.firstElementChild as HTMLElement | null;
      if (!list || !row) return;
      const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const room = scroller.clientHeight - top - (parseFloat(getComputedStyle(scroller).paddingBottom) || 0);
      setFit(recentRowsThatFit({room, row: row.getBoundingClientRect().height, gap: parseFloat(getComputedStyle(list).rowGap) || 0, max}));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // The region's own size (window, bottom card) and its content's (the Canvas link arriving, a star, a collapse).
    const observer = new ResizeObserver(measure);
    for (const element of [scroller, ...scroller.children]) observer.observe(element);
    return () => observer.disconnect();
  }, [max]);
  const selectedChat = selection.kind === 'chat' ? selection.channelId : null;
  const selectedLink = selection.kind === 'link' ? selection.link : null;
  const variant = collapsed ? 'icon' : 'sidebar';
  const row = (item: ChatItem) => <ChatRow key={item.channelId} item={item} selected={item.channelId === selectedChat} variant={variant} agentIcon={agentIcon} {...actions}/>;
  const hint = searchHint();
  const tourLarge = firstUse && !collapsed;
  const bottom = setupEntry === 'finish-setup' && setupCard ? setupCard
    : tourSeen ? null
    : tourLarge ? <div className="sidebar-tour is-large">
      <span><b>Start here</b><small>3 short steps: start a chat, meet your agents, add a skill.</small></span>
      <button type="button" className="sidebar-tour-go" onClick={onTour}>Start the tour</button>
    </div>
    : <button type="button" className="sidebar-tour" title={collapsed ? 'Start here' : undefined} onClick={onTour}>
      {collapsed ? <Icon name="dashboard/progress" small/> : null}<span className="sidebar-label">Start here<small> · 3 steps</small></span>
    </button>;
  return <nav className={`sidebar-nav${collapsed ? ' is-collapsed' : ''}`} aria-label="Main navigation" {...bind}>
    <div className="sidebar-head">{brand}</div>
    <NewChatButton personalAgent={personalAgent?.name ?? null} busy={newChatBusy} canvas={canvas} collapsed={collapsed}
      onNewChat={onNewChat} onPicker={onPicker} onProject={onProject} onCanvas={onCanvas}/>
    <button type="button" className="sidebar-search" title={collapsed ? `Search (${hint})` : undefined} onClick={onSearch}>
      <Icon name="search" small/><span className="sidebar-label">Search</span><kbd aria-hidden="true">{hint}</kbd>
    </button>
    <div className={`sidebar-scroll${overflows ? ' is-overflowing' : ''}`} ref={region}>
    <div className="sidebar-links">
      {LINKS.filter(link => canvas || link.link !== 'canvas').map(({link, label, icon}) => {
        const count = link === 'chats' ? counts.chats : link === 'agents' ? counts.agents : null;
        return <button key={link} type="button" className="sidebar-link" data-tour={TOUR_TARGETS[link]} aria-current={selectedLink === link ? 'page' : undefined}
          title={collapsed ? label : undefined} onClick={() => onLink(link)}>
          <Icon name={icon}/><span className="sidebar-label">{label}</span>{count !== null ? <span className="sidebar-count" aria-hidden="true">{count}</span> : null}
        </button>;
      })}
    </div>
    <div className="sidebar-lists">
      {collapsed ? <span className="sidebar-sep" aria-hidden="true"/> : null}
      {starred.length > 0 ? <>
        <h2 className="sidebar-heading">Starred</h2>
        <ul className="sidebar-rows" aria-label="Starred chats">{starred.map(row)}</ul>
      </> : null}
      <div className="sidebar-heading"><h2>Recent</h2><button type="button" className="sidebar-all" onClick={onAllChats}>All chats</button></div>
      {firstUse ? <p className="sidebar-empty">Chats you open show up here, newest first. Start one with <b>New chat</b>{personalAgent ? ` — your agent ${personalAgent.name} joins by default.` : '.'}</p>
        : <ul className="sidebar-rows" aria-label="Recent chats" ref={recentList}>{recent.map(row)}</ul>}
    </div>
    </div>
    {bottom ? <div className="sidebar-slot">{bottom}</div> : null}
    <AccountStrip user={user} collapsed={collapsed} setupEntry={setupEntry} onAgents={() => onLink('agents')} onSettings={onSettings} onSetup={onSetup}
      onTour={onTour} onSignOut={onSignOut} onMention={onMention} onProjectAccessChanged={onProjectAccessChanged} channelLabel={channelLabel}/>
    <div className="sidebar-powered"><span>Powered by</span><img src={asset('nest-mark.svg')} alt=""/><img className="sidebar-wordmark" src={asset('nest-wordmark.svg')} alt="Nest"/></div>
  </nav>;
}

function AccountStrip({user, collapsed, setupEntry, onAgents, onSettings, onSetup, onTour, onSignOut, onMention, onProjectAccessChanged, channelLabel}: {
  user: {name: string; email: string | null; avatar?: string}; collapsed: boolean; setupEntry: SetupEntry;
  onAgents(): void; onSettings(): void; onSetup(entry: Exclude<SetupEntry, null>): void; onTour(): void; onSignOut(): void;
  onMention(channelId: string, eventId: string): void; onProjectAccessChanged(): void; channelLabel(id: string, fallback: string): string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return <div className="sidebar-account">
    <button type="button" className="sidebar-account-trigger" ref={trigger} aria-haspopup="menu" aria-expanded={open}
      title={collapsed ? `Account: ${user.name}` : undefined} onClick={() => setOpen(value => !value)}>
      <span className="sidebar-avatar" aria-hidden="true">{user.avatar ? <img src={user.avatar} alt=""/> : initials(user.name)}</span>
      <span className="sidebar-who sidebar-label">{user.name}{user.email && user.email !== user.name ? <small>{user.email}</small> : null}</span>
    </button>
    <div className="sidebar-tools">
      <MentionInbox icon={<Icon name="dashboard/notifications" small/>} onOpen={onMention} onProjectAccessChanged={onProjectAccessChanged} channelLabel={channelLabel}/>
      <button type="button" className="sidebar-tool" aria-label="Workspace settings" title="Workspace settings" onClick={onSettings}><Icon name="dashboard/settings" small/></button>
    </div>
    {open ? <AccountMenu email={user.email ?? user.name} setupEntry={setupEntry} anchor={trigger.current} onClose={close}
      onAgents={onAgents} onSettings={onSettings} onSetup={onSetup} onTour={onTour} onSignOut={onSignOut}/> : null}
  </div>;
}

/** The account menu (spec §1.2), opening upwards from the account strip. */
export function AccountMenu({email, setupEntry, anchor, onClose, onAgents, onSettings, onSetup, onTour, onSignOut}: {
  email: string; setupEntry: SetupEntry; anchor?: {contains(node: Node | null): boolean} | null; onClose(): void;
  onAgents(): void; onSettings(): void; onSetup(entry: Exclude<SetupEntry, null>): void; onTour(): void; onSignOut(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({onClose, anchor});
  latest.current = {onClose, anchor};
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const away = (event: Event) => { if (closesMenu(event.target as Node, ref.current, latest.current.anchor ?? null)) latest.current.onClose(); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
    if (next !== null) { event.preventDefault(); items[next]?.focus(); }
  };
  const run = (act: () => void) => () => { onClose(); act(); };
  return <div className="sidebar-menu" role="menu" aria-label="Account menu" ref={ref} onKeyDown={key}>
    <p className="sidebar-menu-who" role="presentation"><small>Signed in as</small><b>{email}</b></p>
    <span className="sidebar-menu-sep" role="separator"/>
    <button type="button" role="menuitem" onClick={run(onAgents)}><Icon name="agents" small/>Your agents</button>
    <button type="button" role="menuitem" onClick={run(onSettings)}><Icon name="dashboard/settings" small/>Workspace settings</button>
    <div className="sidebar-menu-theme" role="none"><Icon name="dashboard/theme" small/><span aria-hidden="true">Theme</span><ThemeToggle role="menuitem"/></div>
    {setupEntry ? <button type="button" role="menuitem" onClick={run(() => onSetup(setupEntry))}>{setupEntry === 'finish-setup' ? 'Finish setup' : 'Connect your apps'}</button> : null}
    <button type="button" role="menuitem" onClick={run(onTour)}>Quick tour</button>
    <span className="sidebar-menu-sep" role="separator"/>
    <button type="button" role="menuitem" onClick={run(onSignOut)}>Sign out</button>
  </div>;
}
