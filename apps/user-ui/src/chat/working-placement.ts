import type {WorkingTurn} from './working';

/**
 * The working rows to draw after one timeline item. A row follows the message that
 * triggered its turn (or the last item when that message is not loaded). A row whose
 * turn already posted a reply goes last: the next reply is the newest message, so it lands
 * at the end even when the turn was triggered further up (a message sent while the turn
 * ran is answered by the same turn). Rows of `hidden` agents are not drawn.
 */
export function workingTurnsAfter(turns:readonly WorkingTurn[],itemId:string,isLast:boolean,context:{
 redirects:ReadonlyMap<string,string>;loaded:{has(id:string):boolean};answered?:{has(agent:string):boolean};hidden?:{has(agent:string):boolean};
}):WorkingTurn[]{
 return turns.filter(turn=>{
  if(context.hidden?.has(turn.agent)&&!turn.interrupted&&!turn.stopping)return false;
  if(context.answered?.has(turn.agent)&&!turn.interrupted&&!turn.stopping)return isLast;
  const anchor=context.redirects.get(turn.triggerEventId)??turn.triggerEventId;
  return anchor===itemId||(isLast&&!context.loaded.has(turn.triggerEventId)&&!context.redirects.has(turn.triggerEventId));
 });
}

/** The latest message each agent's active turn has posted in this channel, by agent. */
export function repliesDuringTurn(turns:readonly WorkingTurn[],events:readonly {id:string;type:string;source:string;createdAt?:number;status?:string}[]):ReadonlyMap<string,string>{
 const since=new Map(turns.map(turn=>[turn.agent,turn.since]));
 const replies=new Map<string,string>();
 for(const event of events){
  if(event.type!=='message.created'||!event.source.startsWith('agent:'))continue;
  const agent=event.source.slice(6),start=since.get(agent);
  if(start!==undefined&&(event.createdAt??0)>=start)replies.set(agent,event.id);
 }
 return replies;
}

/**
 * Which agents' replies just arrived, given the replies last seen (null before the chat has loaded). The replies a
 * chat opens with are history: they are recorded as seen without being fresh, so opening a chat mid-turn does not
 * hide that turn's working row.
 */
export function freshReplies(seen:ReadonlyMap<string,string>|null,replies:ReadonlyMap<string,string>,loaded:boolean):{seen:ReadonlyMap<string,string>|null;fresh:string[]}{
 if(!loaded)return {seen,fresh:[]};
 if(seen===null)return {seen:new Map(replies),fresh:[]};
 return {seen:new Map(replies),fresh:[...replies].filter(([agent,id])=>seen.get(agent)!==id).map(([agent])=>agent)};
}
