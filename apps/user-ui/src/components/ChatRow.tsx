import {useEffect, useRef, useState, type FormEvent, type MouseEvent} from 'react';
import {ago} from '../canvas/canvases-page';
import {normalizedSubscriberType} from '../channel-labels';
import type {ChatItem} from '../chat-index';
import {AgentAvatar, AgentAvatarChoices} from './AgentAvatar';
import './chat-row.css';

export type ChatRowActions = {
  onOpen(item: ChatItem, newTab: boolean): void; onStar(item: ChatItem, starred: boolean): void;
  onRename(item: ChatItem): void; onArchive(item: ChatItem): void; onMembers?(item: ChatItem): void;
};

/** A pointerdown closes the menu unless it lands inside the menu or on the button that toggles it. */
export function closesMenu(target: Node | null, ...inside: Array<{contains(node: Node | null): boolean} | null>): boolean {
  return !inside.some(area => area?.contains(target));
}

export function ChatRowMenu({item, onClose, anchor, ...actions}: {item: ChatItem} & ChatRowActions & {onClose(): void; anchor?: {contains(node: Node | null): boolean} | null}) {
  const ref = useRef<HTMLUListElement>(null);
  const latest = useRef({onClose, anchor});
  latest.current = {onClose, anchor};
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); latest.current.onClose(); } };
    const away = (event: Event) => { if (closesMenu(event.target as Node, ref.current, latest.current.anchor ?? null)) latest.current.onClose(); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', away); };
  }, []);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('button')?.focus(); }, []);
  const run = (act: () => void) => () => { onClose(); act(); };
  // Rename and Archive only where the server would allow them (it answers 403 otherwise).
  const entries: Array<[string, () => void]> = [
    [item.starred ? 'Unstar' : 'Star', () => actions.onStar(item, !item.starred)],
    ...(item.canManage ? [['Rename', () => actions.onRename(item)] as [string, () => void]] : []),
    ...(item.kind === 'project' && actions.onMembers ? [['Members', () => actions.onMembers?.(item)] as [string, () => void]] : []),
    ...(item.canManage ? [[item.archived ? 'Unarchive' : 'Archive', () => actions.onArchive(item)] as [string, () => void]] : []),
  ];
  return <ul className="chat-row-menu" role="menu" ref={ref} aria-label={`Actions for ${item.name}`}>
    {entries.map(([label, act]) => <li key={label} role="none"><button type="button" role="menuitem" onClick={run(act)}>{label}</button></li>)}
  </ul>;
}

const initials = (name: string) => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?';

/** A list row's second line: who archived it and when, when known; otherwise its description. */
export function chatSubline(item: ChatItem, now: number): string {
  if (item.archived && item.archivedBy) return `Archived by ${item.archivedBy}${item.archivedAt ? ` · ${ago(item.archivedAt, now)}` : ''}`;
  if (item.archived && item.archivedAt) return `Archived · ${ago(item.archivedAt, now)}`;
  return item.description;
}

/** Up to three stacked participant faces (agents by portrait, people by initials), then +n. */
function ChatPeople({item, agentIcon}: {item: ChatItem; agentIcon?(name: string): string | undefined}) {
  const shown = item.participants.slice(0, 3);
  const icons = Object.fromEntries(shown.flatMap(p => normalizedSubscriberType(p) === 'AGENT' && agentIcon?.(p.subscriberId) ? [[p.subscriberId, agentIcon(p.subscriberId) as string]] : []));
  return <span className="chat-row-people" aria-hidden="true" title={item.participantNames.join(', ')}>
    <AgentAvatarChoices value={icons}>
      {shown.map((p, index) => <span className="chat-row-person" key={`${p.subscriberType}:${p.subscriberId}`}>
        {normalizedSubscriberType(p) === 'AGENT' ? <AgentAvatar name={p.subscriberId} size={24}/> : initials(item.participantNames[index] ?? p.subscriberId)}
      </span>)}
    </AgentAvatarChoices>
    {item.participants.length > 3 ? <span className="chat-row-person is-more">+{item.participants.length - 3}</span> : null}
  </span>;
}

export function ChatRow({item, selected, variant, agentIcon, now = Date.now(), ...actions}: {
  item: ChatItem; selected: boolean; variant: 'sidebar' | 'list' | 'icon'; agentIcon?(name: string): string | undefined; now?: number;
} & ChatRowActions) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const close = () => { setMenu(false); more.current?.focus(); };
  const open = (event: MouseEvent) => {
    // Ctrl or Command click follows the chat link in a new tab, like any link.
    if (event.ctrlKey || event.metaKey) { event.preventDefault(); actions.onOpen(item, true); return; }
    actions.onOpen(item, false);
  };
  const list = variant === 'list';
  const icon = item.agent ? agentIcon?.(item.agent) : undefined;
  const avatar = item.kind === 'agent' && item.agent
    ? <span className="agent-avatar"><AgentAvatarChoices value={icon ? {[item.agent]: icon} : {}}><AgentAvatar name={item.agent} size={22}/></AgentAvatarChoices></span>
    : <span className={`chat-row-tile${item.starred ? ' is-starred' : ''}`} aria-hidden="true">{list && item.starred ? '★' : '#'}</span>;
  const sub = list ? chatSubline(item, now) : '';
  return <li className="chat-row" data-variant={variant} data-kind={item.kind}>
    <button type="button" className="chat-row-main" aria-current={selected ? 'page' : undefined} title={item.name} onClick={open}>
      {avatar}
      <span className="chat-row-text">
        <span className="chat-row-name">{item.name}</span>
        {sub ? <span className="chat-row-sub">{sub}</span> : null}
      </span>
      {item.tag ? <span className="chat-row-tag">{item.tag}</span> : null}
      {list && item.archived ? <span className="chat-row-tag is-archived">Archived</span> : null}
      {list ? <>
        <ChatPeople item={item} agentIcon={agentIcon}/>
        <span className={`chat-row-time${item.unread > 0 ? ' is-unread' : ''}`}>{item.activityAt > 0 ? ago(item.activityAt, now) : ''}</span>
        {item.unread > 0 ? <span className="chat-row-unread" aria-label={`${item.unread} unread`}>{item.unread}</span> : null}
      </>
        : item.unread > 0 ? <span className="chat-row-unread" aria-label={`${item.unread} unread`}>{item.unread}</span>
        : item.activityAt > 0 ? <span className="chat-row-meta">{ago(item.activityAt, now)}</span> : null}
    </button>
    <div className={`chat-row-actions${menu ? ' is-open' : ''}`}>
      <button type="button" aria-label={`${item.starred ? 'Unstar' : 'Star'} ${item.name}`} aria-pressed={item.starred} onClick={() => actions.onStar(item, !item.starred)}>{item.starred ? '★' : '☆'}</button>
      <button type="button" ref={more} aria-label={`More actions for ${item.name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(value => !value)}>⋯</button>
    </div>
    {menu ? <ChatRowMenu item={item} {...actions} anchor={more.current} onClose={close}/> : null}
  </li>;
}

/** One-input rename dialog; the host renders it when a row's Rename is chosen. */
export function RenameChatDialog({item, onSubmit, onClose}: {item: ChatItem; onSubmit(name: string): void; onClose(): void}) {
  const [name, setName] = useState(item.name);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  const submit = (event: FormEvent) => { event.preventDefault(); const next = name.trim(); if (next && next !== item.name) onSubmit(next); else onClose(); };
  return <div className="chat-rename" role="dialog" aria-modal="true" aria-label={`Rename ${item.name}`}>
    <form onSubmit={submit}>
      <input aria-label="Chat name" autoFocus required maxLength={120} value={name} onChange={event => setName(event.target.value)}/>
      <div className="chat-rename-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit">Save</button></div>
    </form>
  </div>;
}
