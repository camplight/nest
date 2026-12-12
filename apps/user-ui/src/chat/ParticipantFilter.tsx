import {useEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import {Check,Funnel} from 'lucide-react';
import {AgentAvatar} from '../components/AgentAvatar';
import type {Participant} from './filter-participant';

type Choice={participants:Participant[];selected:Participant|null;hasLines?(who:Participant):boolean;onSelect(who:Participant|null):void};
export const FILTER_LABEL='Filter messages';
const same=(a:Participant|null,b:Participant)=>a!==null&&a.type===b.type&&a.name===b.name;

/**
 * The chat header's Filter (a funnel): the filter is not used often, so its options only show once it is pressed.
 * `onOpen`: a passive window's header, where a press makes the window active and opens the filter there instead.
 */
export function ParticipantFilterButton({onOpen,...choice}:Choice&{onOpen?():void}):JSX.Element{
 const [open,setOpen]=useState(false);
 const wrap=useRef<HTMLDivElement>(null);
 const button=useRef<HTMLButtonElement>(null);
 // Escape and a choice hand focus back to the button; a press elsewhere leaves it where it went.
 const close=(refocus:boolean)=>{setOpen(false);if(refocus)button.current?.focus({preventScroll:true});};
 return <div ref={wrap} className="participant-filter">
  <button ref={button} type="button" className="canvas-chat-icon canvas-chat-filter" aria-label={FILTER_LABEL} title={FILTER_LABEL}
   aria-haspopup="true" aria-expanded={open} data-active={choice.selected?'true':undefined}
   onClick={()=>onOpen?onOpen():setOpen(shown=>!shown)}><Funnel size={15} aria-hidden="true"/></button>
  {open&&<FilterPop wrap={wrap} onClose={close}><ParticipantFilterMenu {...choice} onSelect={who=>{choice.onSelect(who);close(true);}}/></FilterPop>}
 </div>;
}

/** Mounted only while open: Escape (refocusing the button) and a press outside the filter close it. */
function FilterPop({wrap,onClose,children}:{wrap:RefObject<HTMLDivElement>;onClose(refocus:boolean):void;children:ReactNode}):JSX.Element{
 const closeRef=useRef(onClose);closeRef.current=onClose;
 useEffect(()=>{
  const key=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented)return;event.preventDefault();event.stopPropagation();closeRef.current(true);};
  const outside=(event:PointerEvent)=>{if(!wrap.current?.contains(event.target as Node|null))closeRef.current(false);};
  window.addEventListener('keydown',key,true);
  window.addEventListener('pointerdown',outside,true);
  return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('pointerdown',outside,true);};
 },[wrap]);
 return <>{children}</>;
}

/** The Filter's options: Everyone, then one row per person or agent in the chat; the chosen one is ticked. */
export function ParticipantFilterMenu({participants,selected,hasLines=()=>true,onSelect}:Choice):JSX.Element{
 return <div className="canvas-chat-menu participant-filter-menu" role="group" aria-label="Show messages from">
  <p className="participant-filter-title" aria-hidden="true">Show messages from</p>
  <button type="button" className="canvas-chat-menu-item participant-option is-text" aria-pressed={selected===null} autoFocus={selected===null} onClick={()=>onSelect(null)}>
   <span className="participant-option-name">Everyone</span>{selected===null&&<Check size={14} aria-hidden="true"/>}
  </button>
  {participants.map(who=>{
   const on=same(selected,who);
   return <button key={`${who.type}:${who.name}`} type="button" className="canvas-chat-menu-item participant-option" aria-pressed={on} autoFocus={on}
    disabled={!on&&!hasLines(who)} onClick={()=>onSelect(on?null:who)}>
    {who.type==='AGENT'
     ?<AgentAvatar name={who.name} size={18}/>
     :<span className="participant-chip-initials" aria-hidden="true">{who.name.trim().slice(0,2).toUpperCase()}</span>}
    <span className="participant-option-name">{who.name}</span>{on&&<Check size={14} aria-hidden="true"/>}
   </button>;
  })}
 </div>;
}

/** While a filter is on, one thin line above the messages says so, so a short thread never looks like lost messages. */
export function ParticipantFilterLine({selected,onClear}:{selected:Participant|null;onClear():void}):JSX.Element|null{
 if(!selected)return null;
 return <p className="participant-filter-line" role="status">
  <span>Only {selected.name}</span><span aria-hidden="true">·</span>
  <button type="button" className="participant-filter-clear" onClick={onClear}>Show everyone</button>
 </p>;
}
