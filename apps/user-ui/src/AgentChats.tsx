import {useState} from 'react';
import {filterChats, sortChats, yourChatsWithAgent, type ChatItem} from './chat-index';
import {ChatRow, type ChatRowActions} from './components/ChatRow';
import {useHoverFreeze} from './components/use-hover-freeze';
import {DesignIcon} from './Dashboard';
import './chats.css';

type Shown = 'active' | 'archived';

/**
 * An agent page's Chats tab (spec §5): every chat you've joined that includes the agent (its own chats, and the projects and
 * group chats it is a member of), with a filter field and Active · Archived. Rows are the Chats page's.
 */
export function AgentChats({agent, chats, actions, agentIcon, now, selectedChannelId = null, initial = 'active', initialQuery = ''}: {
  agent: string; chats: ChatItem[]; actions: ChatRowActions; agentIcon?(name: string): string | undefined; now?: number;
  selectedChannelId?: string | null; initial?: Shown; initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [shown, setShown] = useState<Shown>(initial);
  const mine = yourChatsWithAgent(chats, agent);
  const counts = {active: filterChats(mine, 'all', '').length, archived: filterChats(mine, 'archived', '').length};
  const q = query.trim();
  // The filter reads each chat's own description; projects show the member line in its place.
  // Rows never move under the pointer: new activity reorders them once it leaves the table.
  const {items: rows, bind} = useHoverFreeze(sortChats(filterChats(mine, shown === 'archived' ? 'archived' : 'all', q), 'activity')
    .map(item => item.kind === 'project' ? {...item, description: `Project · ${agent} is a member`} : item), item => item.channelId, `${shown}|${q}`);
  return <div className="agent-chats">
    <div className="chats-toolbar">
      <label className="dashboard-search chats-find"><DesignIcon name="search"/>
        <input type="search" aria-label={`Find a chat with ${agent}`} placeholder={`Find a chat with ${agent}`} value={query} onChange={event => setQuery(event.target.value)}/>
      </label>
      <div className="chats-segments" role="group" aria-label="Show">
        {([['active', 'Active'], ['archived', 'Archived']] as const).map(([value, label]) =>
          <button key={value} type="button" aria-pressed={shown === value} onClick={() => setShown(value)}>{label}<em>{counts[value]}</em></button>)}
      </div>
    </div>
    {rows.length
      ? <div className="chats-table" {...bind}><ul className="chats-rows" aria-label={`Chats with ${agent}`}>
        {rows.map(item => <ChatRow key={item.channelId} item={item} selected={item.channelId === selectedChannelId} variant="list" agentIcon={agentIcon} now={now} {...actions}/>)}
      </ul></div>
      : <div className="chats-table chats-empty" {...bind}><p>{q ? `No chats match "${q}"` : shown === 'archived' ? 'No archived chats.' : `No chats with ${agent} yet.`}</p></div>}
  </div>;
}
