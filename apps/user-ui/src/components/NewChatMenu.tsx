import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import type {Agent} from '../types';
import {AgentAvatar, AgentAvatarChoices} from './AgentAvatar';
import './new-chat.css';

export type PickerAgent = {name: string; icon?: string; description?: string; mine: boolean};
export type PickerShared = {name: string; owner: string; icon?: string};

/** Agents offered for a new chat: never the service agent, the person's own first, the rest in their given order. */
export function pickerAgents(agents: Agent[], userId: string | null, serviceAgent: string | null): PickerAgent[] {
  const all = agents.filter(agent => agent.name !== serviceAgent).map((agent): PickerAgent => ({
    name: agent.name, icon: agent.icon ?? undefined, description: agent.description ?? undefined,
    mine: Boolean(userId && agent.ownerHumanId === userId),
  }));
  return [...all.filter(agent => agent.mine), ...all.filter(agent => !agent.mine)];
}

export function NewChatButton({personalAgent, busy, canvas, collapsed, defaultOpen = false, onNewChat, onPicker, onProject, onCanvas}: {
  personalAgent: string | null; busy: boolean; canvas: boolean; collapsed?: boolean; defaultOpen?: boolean;
  onNewChat(): void; onPicker(returnFocus?: HTMLElement | null): void; onProject(): void; onCanvas(): void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); caret.current?.focus(); } };
    const away = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away);
    root.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', away); };
  }, [open]);
  const run = (act: () => void) => () => { setOpen(false); act(); };
  return <div className={`new-chat${collapsed ? ' is-collapsed' : ''}`} ref={root}>
    <button type="button" className="new-chat-main" ref={main} aria-busy={busy || undefined} disabled={busy}
      title={collapsed ? 'New chat' : undefined} onClick={personalAgent ? onNewChat : () => onPicker(main.current)}>
      <span aria-hidden="true">＋</span><span className="new-chat-label">New chat</span>
    </button>
    {!collapsed && <button type="button" className={`new-chat-caret${open ? ' is-open' : ''}`} ref={caret} aria-label="More ways to start"
      aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen(value => !value)}>▾</button>}
    {open && <ul className="new-chat-menu" role="menu" aria-label="New chat">
      {personalAgent && <li role="none"><button type="button" role="menuitem" onClick={run(onNewChat)}>
        <span>New chat with {personalAgent}</span><small>Your agent joins. Same as clicking the button.</small></button></li>}
      <li role="none"><button type="button" role="menuitem" onClick={run(() => onPicker(caret.current ?? main.current))}><span>New chat with…</span><small>Pick agents and people first</small></button></li>
      <li role="separator" className="new-chat-sep"/>
      <li role="none"><button type="button" role="menuitem" onClick={run(onProject)}><span>New project</span><small>A shared chat with files and members</small></button></li>
      {canvas && <li role="none"><button type="button" role="menuitem" onClick={run(onCanvas)}><span>New canvas</span></button></li>}
    </ul>}
  </div>;
}

/** What a key does in the picker: Escape closes, Enter starts (unless on another button), and nothing while an IME composes. */
export function pickerKeyAction(event: {key: string; isComposing: boolean}, onOtherButton: boolean): 'close' | 'start' | null {
  if (event.isComposing) return null;
  if (event.key === 'Escape') return 'close';
  if (event.key === 'Enter' && !onOtherButton) return 'start';
  return null;
}

export function NewChatPicker({agents, people, shared, preselect = [], returnFocus, onStart, onOpenShared, onClose}: {
  agents: PickerAgent[]; people: {id: string; name: string}[]; shared: PickerShared[]; preselect?: string[]; returnFocus?: HTMLElement | null;
  onStart(agents: string[], humans: string[]): void; onOpenShared(name: string): void; onClose(): void;
}) {
  const [agentPicks, setAgentPicks] = useState<string[]>(() => preselect.filter(name => agents.some(agent => agent.name === name)));
  const [humanPicks, setHumanPicks] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    const before = returnFocus ?? document.activeElement as HTMLElement | null;
    search.current?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  const q = query.trim().toLowerCase();
  const match = (text: string) => !q || text.toLowerCase().includes(q);
  const shownAgents = agents.filter(agent => match(agent.name));
  const shownPeople = people.filter(person => match(person.name));
  const shownShared = shared.filter(agent => match(agent.name) || match(agent.owner));
  const canStart = agentPicks.length + humanPicks.length > 0;
  const start = () => { if (canStart) onStart(agentPicks, humanPicks); };
  const toggle = (list: string[], set: (next: string[]) => void, value: string) =>
    set(list.includes(value) ? list.filter(item => item !== value) : [...list, value]);
  const keydown = (event: KeyboardEvent) => {
    const action = pickerKeyAction({key: event.key, isComposing: event.nativeEvent.isComposing},
      event.target instanceof HTMLButtonElement && !(event.target as HTMLElement).dataset.pickerStart);
    if (action === 'close') { event.stopPropagation(); onClose(); return; }
    if (action === 'start') { event.preventDefault(); start(); return; }
    if (event.key === 'Tab') {
      const items = [...(root.current?.querySelectorAll<HTMLElement>('input,button:not(:disabled)') ?? [])];
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  };
  const summary = [...agentPicks, ...humanPicks.map(id => people.find(person => person.id === id)?.name ?? id)].join(', ');
  return <div className="new-chat-backdrop" role="presentation" onMouseDown={onClose}>
    <div className="new-chat-picker" role="dialog" aria-modal="true" aria-label="New chat with" ref={root}
      onMouseDown={event => event.stopPropagation()} onKeyDown={keydown}>
      <input ref={search} type="search" className="new-chat-search" placeholder="Find agents or people" aria-label="Find agents or people"
        value={query} onChange={event => setQuery(event.target.value)}/>
      <div className="new-chat-scroll">
        {shownAgents.length > 0 && <section aria-label="Agents"><h3>Agents</h3>
          <AgentAvatarChoices value={Object.fromEntries(agents.filter(agent => agent.icon).map(agent => [agent.name, agent.icon as string]))}>
            {shownAgents.map(agent => <label key={agent.name} className="new-chat-option">
              <input type="checkbox" checked={agentPicks.includes(agent.name)} onChange={() => toggle(agentPicks, setAgentPicks, agent.name)}/>
              <AgentAvatar name={agent.name} size={26}/>
              <span>{agent.name}<small>{agent.mine ? 'Your agent' : agent.description || 'Team agent'}</small></span>
            </label>)}
          </AgentAvatarChoices></section>}
        {shownPeople.length > 0 && <section aria-label="People"><h3>People</h3>
          {shownPeople.map(person => <label key={person.id} className="new-chat-option">
            <input type="checkbox" checked={humanPicks.includes(person.id)} onChange={() => toggle(humanPicks, setHumanPicks, person.id)}/>
            <span>{person.name}</span>
          </label>)}</section>}
        {shownShared.length > 0 && <section aria-label="Teammates' agents"><h3>Teammates' agents</h3>
          <AgentAvatarChoices value={Object.fromEntries(shared.filter(agent => agent.icon).map(agent => [agent.name, agent.icon as string]))}>
            {shownShared.map(agent => <button type="button" key={agent.name} className="new-chat-option new-chat-shared" onClick={() => onOpenShared(agent.name)}>
              <AgentAvatar name={agent.name} size={26}/>
              <span>{agent.name}<small>Owned by {agent.owner}</small></span>
            </button>)}
          </AgentAvatarChoices></section>}
        {!shownAgents.length && !shownPeople.length && !shownShared.length && <p className="new-chat-empty">Nothing matches.</p>}
      </div>
      <div className="new-chat-foot">
        <span className="new-chat-summary">{summary}</span>
        <button type="button" className="new-chat-start" data-picker-start="1" disabled={!canStart} onClick={start}>Start chat ↵</button>
      </div>
    </div>
  </div>;
}
