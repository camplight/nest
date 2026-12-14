import type {PickerShared} from './components/NewChatMenu';
import {AgentAvatar} from './components/AgentAvatar';

/**
 * Teammates' personal agents the person may use (the shared-agent directory, loaded with the New chat picker's list).
 * `Chat` reopens the person's one chat with that agent. Nothing renders when the list is empty or failed to load; the
 * loader logs a failure.
 */
export function SharedPersonalAgents({agents, onChat}: {agents: PickerShared[]; onChat(name: string): void}) {
  if (!agents.length) return null;
  return <section aria-label="Teammates' agents">
    <div className="agents-section-label"><h2>Teammates' agents</h2><span>Personal agents your teammates let you use</span></div>
    <div className="agents-shared">{agents.map(agent => <article className="agents-card agents-shared-card" key={agent.name}>
      <span className="agents-card-open"><AgentAvatar name={agent.name} size={44}/><span><b>{agent.name}</b><small>Owned by {agent.owner}</small></span></span>
      <button type="button" className="dashboard-action" aria-label={`Chat with ${agent.name}`} onClick={() => onChat(agent.name)}>Chat</button>
    </article>)}</div>
  </section>;
}
