// The participant filter of an open canvas chat: whose lines the timeline shows while one person or agent is chosen. Pure.
import type {TimelineItem} from './timeline';

export type Participant={type:'HUMAN'|'AGENT';name:string};

const sourceOf=(who:Participant)=>`${who.type==='HUMAN'?'human':'agent'}:${who.name}`;

/**
 * With a participant: their messages, and for an agent also its activity lines (its own events only). Switchyard lines
 * and everyone else are left out. Without one the items come back untouched.
 */
export function filterTimelineByParticipant(items:TimelineItem[],who:Participant|null):TimelineItem[]{
 if(who===null)return items;
 const source=sourceOf(who);
 const out:TimelineItem[]=[];
 for(const item of items){
  if(item.kind==='message'){
   if(item.switchyard===undefined&&item.event.source===source)out.push(item);
   continue;
  }
  if(who.type!=='AGENT')continue;
  const events=item.events.filter(event=>event.source===source);
  if(events.length)out.push({...item,events});
 }
 return out;
}

/** Whether the participant has a message (or, for an agent, an activity line) among the loaded timeline items. */
export function participantHasLines(items:TimelineItem[],who:Participant):boolean{
 return filterTimelineByParticipant(items,who).length>0;
}

/**
 * Whether the chosen participant stays chosen: still in the chat, and with something loaded to show. Otherwise the
 * filter falls back to Everyone (a blank thread would have no notice).
 */
export function participantFilterStays(who:Participant|null,participants:Participant[],items:TimelineItem[]):boolean{
 return who===null||(participants.some(person=>person.type===who.type&&person.name===who.name)&&participantHasLines(items,who));
}

/** Whether the participant filter survives my sending a message: it would hide the message unless the chosen one is me. */
export function keepsParticipantAfterOwnMessage(who:Participant|null,me:string):boolean{
 return who===null||(who.type==='HUMAN'&&who.name.toLowerCase()===me.toLowerCase());
}

/** A chat's participants as the filter sees them: people and agents only (teams and the like are dropped), the service agent left out. */
export function toFilterParticipants(raw:{subscriberType:string;subscriberId:string}[],serviceAgent:string|null):Participant[]{
 const out:Participant[]=[];
 for(const person of raw){
  const type=person.subscriberType.toUpperCase();
  if((type!=='HUMAN'&&type!=='AGENT')||(type==='AGENT'&&serviceAgent!==null&&person.subscriberId===serviceAgent))continue;
  out.push({type,name:person.subscriberId});
 }
 return out;
}

/** The chips show only with more than two participants (the caller leaves the service agent out). */
export function showsParticipantFilter(participants:Participant[]):boolean{
 return participants.length>2;
}
