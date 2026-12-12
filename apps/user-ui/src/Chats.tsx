import {useState, type ReactNode} from 'react';
import {chatCounts, filterChats, sortChats, type ChatFilter, type ChatItem} from './chat-index';
import {ChatRow, type ChatRowActions} from './components/ChatRow';
import {useHoverFreeze} from './components/use-hover-freeze';
import {WorkspaceTopbar} from './components/WorkspaceTopbar';
import {DesignIcon} from './Dashboard';
import './chats.css';

type Sort = 'activity' | 'name';
const PAGE = 30;
const FILTERS: Array<[ChatFilter, string]> = [['all', 'All'], ['projects', 'Projects'], ['agents', 'With agents'], ['archived', 'Archived']];

type Shared = {
  selectedChannelId: string | null; actions: ChatRowActions; newChat: ReactNode;
  /** Starts a new chat with the query as its unsent first message (personal agent, or the picker without one). */
  onNewChatAbout(query: string): void;
  agentIcon?(name: string): string | undefined; now?: number;
};

/**
 * The Chats page (spec §4): every chat the person can open, filtered, sorted and paged 30 at a time. `loading` and
 * `error` are the workspace's: a load or a row action (star, rename, archive) that failed shows above the table.
 */
export function Chats({chats, onMenu, loading = false, error = null, loadFailed = false, onRetry, onDismiss, initialFilter = 'all', ...shared}: Shared & {
  chats: ChatItem[]; onMenu(): void; loading?: boolean; error?: string | null; onRetry?(): void; onDismiss?(): void;
  /** The filter the page opens on (search's "look in Archived chats" opens Archived). */
  initialFilter?: ChatFilter;
  /** The workspace load failed. Unlike an action's error it cannot be dismissed while nothing is listed. */
  loadFailed?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ChatFilter>(initialFilter);
  const [sort, setSort] = useState<Sort>('activity');
  const [limit, setLimit] = useState(PAGE);
  // Any change to what is listed starts again from the first page.
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); setLimit(PAGE); };
  const counts = chatCounts(chats);
  const unloaded = loadFailed && !chats.length && !loading;
  const alert = error ?? (unloaded ? 'Could not load your chats.' : null);
  return <section className="dashboard chats-page" aria-label="Chats">
    <WorkspaceTopbar onMenu={onMenu}/>
    <div className="dashboard-content chats-content">
      <div className="chats-head">
        <div className="dashboard-title"><h1>Chats</h1><div className="chats-new">{shared.newChat}</div></div>
        <p className="chats-lead">Every chat you're in, newest activity first. Projects are chats with files and members. Star the ones you want in the sidebar.</p>
      </div>
      <div className="chats-toolbar">
        <label className="dashboard-search chats-find"><DesignIcon name="search"/>
          <input type="search" aria-label="Find a chat" placeholder="Find a chat by name, person or agent" value={query} onChange={event => change(setQuery)(event.target.value)}/>
        </label>
        <div className="chats-segments" role="group" aria-label="Show">
          {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => change(setFilter)(value)}>{label}<em>{counts[value]}</em></button>)}
        </div>
        <label className="chats-sort">Sort:
          <select value={sort} onChange={event => change(setSort)(event.target.value as Sort)}>
            <option value="activity">Latest activity</option><option value="name">Name</option>
          </select>
        </label>
      </div>
      {alert ? <div className="notice error chats-error" role="alert">{alert} {onRetry ? <button type="button" onClick={onRetry}>Try again</button> : null}
        {onDismiss && !unloaded ? <button type="button" className="chats-dismiss" aria-label="Dismiss" onClick={onDismiss}>×</button> : null}</div> : null}
      <ChatsList {...shared} chats={chats} filter={filter} query={query} sort={sort} limit={limit} loading={loading} failed={loadFailed}
        onFilter={change(setFilter)} onShowMore={() => setLimit(Infinity)}/>
    </div>
  </section>;
}

/** The table under the toolbar: Starred then everything else (All only), the first `limit` rows, and the empty states. */
export function ChatsList({chats, filter, query, sort, limit, loading = false, failed = false, selectedChannelId, actions, newChat, agentIcon, now, onFilter, onShowMore, onNewChatAbout}: Shared & {
  chats: ChatItem[]; filter: ChatFilter; query: string; sort: Sort; limit: number; onFilter(filter: ChatFilter): void; onShowMore(): void;
  /** Nothing is known yet (still loading, or the load failed): no empty state, which would claim there are no chats. */
  loading?: boolean; failed?: boolean;
}) {
  const q = query.trim();
  const shown = sortChats(filterChats(chats, filter, q), sort);
  const grouped = filter === 'all' && shown.some(item => item.starred);
  // Rows never move under the pointer: new activity reorders them once it leaves the table. A new filter, query or sort
  // still answers at once.
  const {items: ordered, bind} = useHoverFreeze(grouped ? [...shown.filter(item => item.starred), ...shown.filter(item => !item.starred)] : shown,
    item => item.channelId, `${filter}|${q}|${sort}`);
  if (!chats.length && loading) return <div className="chats-table chats-empty" {...bind}><p role="status">Loading chats…</p></div>;
  if (!chats.length && failed) return null;
  if (!shown.length) {
    if (q) return <div className="chats-table chats-empty" {...bind}>
      <h2>No chats match "{q}"</h2><p>Try another word, or look in Archived.</p>
      <div className="chats-empty-actions">
        {filter !== 'archived' ? <button type="button" className="dashboard-action" onClick={() => onFilter('archived')}>Search Archived</button> : null}
        <button type="button" className="dashboard-action chats-primary" onClick={() => onNewChatAbout(q)}>＋ New chat "{q}"</button>
      </div>
    </div>;
    if (filter === 'all') return <div className="chats-table chats-empty" {...bind}><h2>Your next chat starts here</h2>
      <div className="chats-empty-actions">{newChat}</div></div>;
    return <div className="chats-table chats-empty" {...bind}><p>{filter === 'archived' ? 'No archived chats.' : filter === 'projects' ? 'No projects yet.' : 'No chats with agents yet.'}</p></div>;
  }
  const visible = ordered.slice(0, limit);
  const row = (item: ChatItem) => <ChatRow key={item.channelId} item={item} selected={item.channelId === selectedChannelId} variant="list"
    agentIcon={agentIcon} now={now} {...actions}/>;
  const starred = grouped ? visible.filter(item => item.starred) : [];
  const rest = grouped ? visible.filter(item => !item.starred) : visible;
  return <div className="chats-table" {...bind}>
    {starred.length ? <><h2 className="chats-group">Starred</h2><ul className="chats-rows" aria-label="Starred">{starred.map(row)}</ul></> : null}
    {grouped && rest.length ? <h2 className="chats-group">Everything else · {sort === 'name' ? 'by name' : 'latest activity first'}</h2> : null}
    {rest.length ? <ul className="chats-rows" aria-label="Chats">{rest.map(row)}</ul> : null}
    {ordered.length > visible.length ? <button type="button" className="chats-more" onClick={onShowMore}>Show {ordered.length - visible.length} more</button> : null}
  </div>;
}
