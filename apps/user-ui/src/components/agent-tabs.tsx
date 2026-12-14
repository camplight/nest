import type {Agent} from '../types';
import './agent-tabs.css';

export type AgentTab = 'chats' | 'settings' | 'connections';
/** An agent page opens on Chats; `?tab=settings` (the old "Manage →" links) and `?tab=connections` keep their tab. */
export const readAgentTab = (params: URLSearchParams): AgentTab => {
  const tab = params.get('tab');
  return tab === 'settings' || tab === 'connections' ? tab : 'chats';
};
/** Only the owner of a private agent Nest runs itself can connect apps; for anyone else the tab would offer nothing. */
export const canConnectApps=(agent:Pick<Agent,'mode'|'visibility'|'ownerHumanId'>|undefined,userId:string|null|undefined)=>
  Boolean(agent&&userId&&agent.mode!=='WRAPPED'&&agent.visibility==='PRIVATE'&&agent.ownerHumanId===userId);
/**
 * The agent's tabs. On its page the first tab is Chats (with a count); in a chat with the agent it is that Chat, and the
 * other tabs lead to the agent's page. `chats: null` leaves Chats out (an agent the person has no chats with and cannot see).
 */
export function AgentWorkspaceTabs({name,tab,connections,chats,onChat,onTab}:{name:string;tab:AgentTab|'chat';connections:boolean;chats?:number|null;onChat?:()=>void;onTab:(tab:AgentTab)=>void}) {
  return <nav className="agent-workspace-tabs" aria-label={`${name} workspace`}>
    {tab==='chat'
      ?<button aria-current="page" onClick={onChat}>Chat</button>
      :chats!==null&&<button aria-current={tab==='chats'?'page':undefined} onClick={()=>onTab('chats')}>Chats{chats!==undefined&&<em>{chats}</em>}</button>}
    <button aria-current={tab==='settings'?'page':undefined} onClick={()=>onTab('settings')}>Settings</button>
    {connections&&<button aria-current={tab==='connections'?'page':undefined} onClick={()=>onTab('connections')}>Connected apps</button>}
  </nav>;
}
