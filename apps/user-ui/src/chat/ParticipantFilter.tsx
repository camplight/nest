import {AgentAvatar} from '../components/AgentAvatar';
import type {Participant} from './filter-participant';

/** The mock's `.filters` row: Everyone, then one chip per person or agent in the chat; the chosen one is on. */
export function ParticipantFilter({participants,selected,hasLines=()=>true,onSelect}:{participants:Participant[];selected:Participant|null;hasLines?(who:Participant):boolean;onSelect(who:Participant|null):void}):JSX.Element{
 return <div className="participant-filters" role="group" aria-label="Show messages from">
  <button type="button" className={`participant-chip is-text${selected===null?' is-on':''}`} aria-pressed={selected===null} onClick={()=>onSelect(null)}>Everyone</button>
  {participants.map(who=>{
   const on=selected!==null&&selected.type===who.type&&selected.name===who.name;
   return <button key={`${who.type}:${who.name}`} type="button" className={`participant-chip${on?' is-on':''}`} aria-pressed={on} disabled={!on&&!hasLines(who)} onClick={()=>onSelect(on?null:who)}>
    {who.type==='AGENT'
     ?<AgentAvatar name={who.name} size={18}/>
     :<span className="participant-chip-initials" aria-hidden="true">{who.name.trim().slice(0,2).toUpperCase()}</span>}
    {who.name}
   </button>;
  })}
 </div>;
}
