import {useRef, useState, type ReactNode} from 'react';
import {ago} from './canvas/canvases-page';
import {sortChats, yourChatsWithAgent, type ChatItem} from './chat-index';
import {canConnectApps} from './components/agent-tabs';
import {AgentAvatar, AgentAvatarChoices} from './components/AgentAvatar';
import {AgentRuntimeStatus} from './components/AgentRuntimeStatus';
import type {PickerShared} from './components/NewChatMenu';
import type {SetupEntry} from './components/Sidebar';
import {DesignIcon} from './Dashboard';
import {SharedPersonalAgents} from './SharedPersonalAgents';
import type {Agent} from './types';

const SERVICE_COPY = "Works in the background. You don't chat with it.";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The Agents page (spec §5): your agent first, with its latest chats, then the team's agents as cards, teammates'
 * shared agents and the service agent, which never offers a chat.
 */
export function AgentsOverview({
  agents, userId, personalAgent, serviceAgent, chats, shared, setupEntry, add = 'add', loading = false, error = null, now = Date.now(),
  onNewChat, onPicker, onSettings, onConnectedApps, onOpenShared, onAdd, onOpenChat, onOpen, onRetry,
}: {
  agents: Agent[]; userId: string | null; personalAgent: string | null; serviceAgent: string | null; chats: ChatItem[];
  shared: PickerShared[]; setupEntry: SetupEntry;
  /** `＋ Add an agent` starts the personal agent setup, `resume` finishes one; null once the person has their agent. */
  add?: 'add' | 'resume' | null; loading?: boolean; error?: string | null; now?: number;
  onNewChat(agent: string): void; onPicker(returnFocus?: HTMLElement | null): void; onSettings(agent: string): void;
  onConnectedApps(agent: string): void; onOpenShared(name: string): void; onAdd(): void; onOpenChat(item: ChatItem): void;
  /** Opens the agent's page on its Chats tab. */
  onOpen(agent: string): void; onRetry?(): void;
}) {
  const [query, setQuery] = useState('');
  const picker = useRef<HTMLButtonElement>(null);
  const q = query.trim().toLowerCase();
  const match = (...texts: Array<string | null | undefined>) => !q || texts.some(text => text?.toLowerCase().includes(q));
  const service = serviceAgent ? agents.find(agent => agent.name === serviceAgent) ?? null : null;
  const mine = personalAgent && personalAgent !== serviceAgent ? agents.find(agent => agent.name === personalAgent) ?? null : null;
  const team = agents.filter(agent => agent !== service && agent !== mine);
  // Chats with you: joined and not archived.
  const activeWith = (name: string) => yourChatsWithAgent(chats, name).filter(item => !item.archived);
  const shownMine = mine && match(mine.name, mine.description) ? mine : null;
  const shownTeam = team.filter(agent => match(agent.name, agent.description));
  const shownShared = shared.filter(agent => agent.name !== serviceAgent && match(agent.name, agent.owner));
  const shownService = service && match(service.name, service.description) ? service : null;
  const nothing = !shownMine && !shownTeam.length && !shownShared.length && !shownService;
  const icons = Object.fromEntries([...agents.map(agent => [agent.name, agent.icon]), ...shared.map(agent => [agent.name, agent.icon])].filter(([, icon]) => icon));
  const card = (agent: Agent, foot: ReactNode, kind: string, open = true) => <article className="agents-card" key={agent.name}>
    <div className="agents-card-top">
      {open
        ? <button type="button" className="agents-card-open" onClick={() => onOpen(agent.name)}><AgentAvatar name={agent.name} size={44}/><span><b>{agent.name}</b><small>{kind}</small></span></button>
        : <span className="agents-card-open"><AgentAvatar name={agent.name} size={44}/><span><b>{agent.name}</b><small>{kind}</small></span></span>}
      <span className="agents-status"><AgentRuntimeStatus state={agent.runtimeState}/></span>
    </div>
    <p>{agent.description || 'No description yet.'}</p>
    <div className="agents-card-foot">{foot}</div>
  </article>;
  return <AgentAvatarChoices value={icons}>
    <div className="dashboard-title agents-head">
      <h1>Agents</h1>
      <div className="agents-head-actions">
        <label className="dashboard-search agents-find"><DesignIcon name="search"/>
          <input type="search" aria-label="Find an agent" placeholder="Find an agent" value={query} onChange={event => setQuery(event.target.value)}/>
        </label>
        {add ? <button type="button" className="dashboard-action" onClick={onAdd}>{add === 'add' ? '＋ Add an agent' : 'Resume agent setup'}</button> : null}
        <button type="button" ref={picker} className="dashboard-action agents-primary" aria-haspopup="dialog" onClick={() => onPicker(picker.current)}>＋ New chat with… ▾</button>
      </div>
    </div>
    <p className="agents-lead">Start a chat with any agent, or open one to see your chats with it and its settings.</p>
    {error ? <div className="notice error" role="alert">{error} {onRetry ? <button type="button" onClick={onRetry}>Try again</button> : null}</div> : null}
    {loading && !agents.length ? <p role="status">Loading agents…</p> : null}
    {shownMine ? <section className="agents-hero" aria-label="Your agent">
      <AgentAvatar name={shownMine.name} size={84}/>
      <div className="agents-hero-body">
        <h2><button type="button" className="agents-name" onClick={() => onOpen(shownMine.name)}>{shownMine.name}</button>
          <span className="agents-tag">Your agent</span><span className="agents-status"><AgentRuntimeStatus state={shownMine.runtimeState}/></span></h2>
        <p>{shownMine.description || 'No description yet.'}</p>
        <div className="agents-buttons">
          <button type="button" className="dashboard-action agents-primary" onClick={() => onNewChat(shownMine.name)}>＋ New chat with {shownMine.name}</button>
          <button type="button" className="dashboard-action" onClick={() => onSettings(shownMine.name)}>Settings</button>
          {setupEntry !== null || canConnectApps(shownMine, userId) ? <button type="button" className="dashboard-action" onClick={() => onConnectedApps(shownMine.name)}>Connected apps</button> : null}
        </div>
      </div>
      <HeroChats agent={shownMine.name} chats={activeWith(shownMine.name)} now={now} onOpen={onOpen} onOpenChat={onOpenChat}/>
    </section> : null}
    {shownTeam.length ? <section aria-label="Team agents">
      <div className="agents-section-label"><h2>Team agents</h2><span>Agents on your team</span></div>
      <div className="agents-grid">{shownTeam.map(agent => card(agent, <>
        <span className="agents-count">{plural(activeWith(agent.name).length, 'chat')} with you</span>
        <span className="agents-card-actions">
          <button type="button" className="dashboard-action" aria-label={`Settings for ${agent.name}`} onClick={() => onSettings(agent.name)}>Settings</button>
          <button type="button" className="dashboard-action agents-primary" aria-label={`Start a new chat with ${agent.name}`} onClick={() => onNewChat(agent.name)}>＋ Chat</button>
        </span>
      </>, userId && agent.ownerHumanId === userId ? 'Owned by you' : 'Team agent'))}</div>
    </section> : null}
    <SharedPersonalAgents agents={shownShared} onChat={onOpenShared}/>
    {shownService ? <section aria-label="System">
      <div className="agents-section-label"><h2>System</h2><span>Run in the background</span></div>
      <div className="agents-grid">{card(shownService, <span className="agents-note">{SERVICE_COPY}</span>, 'System agent', false)}</div>
    </section> : null}
    {!loading && !error && nothing ? <div className="dashboard-card dashboard-empty">
      <h3>{agents.length || shared.length ? 'No matching agents' : 'Your team starts here'}</h3>
      <p>{agents.length || shared.length ? 'Try a different name or description.' : 'Agents available to you will appear here.'}</p>
    </div> : null}
  </AgentAvatarChoices>;
}

function HeroChats({agent, chats, now, onOpen, onOpenChat}: {agent: string; chats: ChatItem[]; now: number; onOpen(agent: string): void; onOpenChat(item: ChatItem): void}) {
  const latest = sortChats(chats, 'activity').slice(0, 3);
  return <div className="agents-hero-chats">
    <h3>Your chats with {agent}{chats.length ? <button type="button" onClick={() => onOpen(agent)}>All {chats.length} →</button> : null}</h3>
    {latest.length ? <ul>{latest.map(item => <li key={item.channelId}><button type="button" onClick={() => onOpenChat(item)}>
      <AgentAvatar name={item.agent ?? agent} size={22}/><span>{item.name}</span><small>{item.activityAt > 0 ? ago(item.activityAt, now) : ''}</small>
    </button></li>)}</ul> : <p>No chats yet.</p>}
  </div>;
}
