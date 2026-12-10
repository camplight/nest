// "Apps here": which outside apps this chat's agents used, and how many calls read or changed something there.
// Works from the chat's engine tool.* events in the browser; Nest keeps no copy. Only app names and counts are shown.
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {serverClock,type ServerClock} from '../server-clock';
import {countOf,foldCalls,summarise,type AppCall} from '../app-activity';
import {IntegrationLogo} from '../components/IntegrationLogo';
import type {EventRow} from '../types';
import {upsertEvents} from './timeline';

const count=countOf;
export const WRAPPED_LIMIT="Codex and Claude Code agents only report their messages, so their app use isn't shown here.";
/** How often a still-running call is checked against the 10 minute limit. */
const TICK_MS=30_000;

/** `onSelect` makes the chips toggles that filter the chat to one app; without it they only label. */
export function AppsHere({calls,wrappedAgents,selected=null,onSelect}:{calls:AppCall[];wrappedAgents:string[];selected?:string|null;onSelect?:(app:string|null)=>void}):JSX.Element|null{
 if(!calls.length&&!wrappedAgents.length)return null;
 const summary=summarise(calls);
 return <section className="apps-here" aria-label="Apps here">
  <strong className="apps-here-title">Apps here</strong>
  {calls.length>0&&<>
   <ul className="apps-here-chips">{summary.apps.map(app=>{
    const text=`${app.appName}: ${count(app.reads,'read')} · ${count(app.changes,'change')}`;
    const inner=<><IntegrationLogo toolkit={app.app}/><span className="apps-here-name">{app.appName}</span><span className="apps-here-count">{app.reads+app.changes}</span></>;
    return onSelect
     ?<li key={app.app} className={`apps-here-chip${app.running?' is-live':''}`}>
       <button type="button" className="apps-here-toggle" title={text} aria-label={text} aria-pressed={selected===app.app} onClick={()=>onSelect(selected===app.app?null:app.app)}>{inner}</button>
      </li>
     :<li key={app.app} className={`apps-here-chip${app.running?' is-live':''}`} title={text} aria-label={text}>{inner}</li>;
   })}</ul>
   <span className="apps-here-total">{count(summary.reads,'read')}{summary.changes?<> · <b>{count(summary.changes,'change')}</b> outside Nest</>:' · nothing changed outside Nest'}</span>
   {onSelect&&selected!==null&&<p className="apps-here-filter" role="status">
    <span>Showing only {summary.apps.find(app=>app.app===selected)?.appName??selected}</span><span aria-hidden="true">·</span>
    <button type="button" className="apps-here-clear" onClick={()=>onSelect(null)}>Show all</button>
   </p>}
  </>}
  {wrappedAgents.length>0&&<p className="apps-here-limit">{WRAPPED_LIMIT}</p>}
 </section>;
}

/**
 * The Setup summary's chip (the mock's cfgBlock apps chip): up to three app logos and, when any, the changes outside
 * Nest; `only {app}` while the chat is filtered to one, so a closed Setup line still says why messages are missing.
 * It brings its own leading separator, since it lands after the summary's other chips.
 */
export function AppsChip({calls,selected}:{calls:AppCall[];selected:string|null}):JSX.Element|null{
 if(!calls.length)return null;
 const summary=summarise(calls);
 const only=selected===null?null:summary.apps.find(app=>app.app===selected)?.appName??selected;
 return <><span className="dotsep" aria-hidden="true">·</span><span className="sm-chip apps-chip" title={`Apps here: ${summary.apps.map(app=>app.appName).join(', ')}`}>
  {summary.apps.slice(0,3).map(app=><IntegrationLogo key={app.app} toolkit={app.app}/>)}
  {summary.changes?<b className="warn">{count(summary.changes,'change')}</b>:null}
  {only?<span className="apps-chip-only">only {only}</span>:null}
 </span></>;
}

/** The tool events "Apps here" counts: the chat's app history plus what the thread has loaded since (the newer copy wins). */
export function withAppHistory(history:EventRow[],loaded:EventRow[]):EventRow[]{
 const tools=loaded.filter(event=>event.type.startsWith('tool.'));
 return history.length?upsertEvents(history,tools):tools;
}

/**
 * The chat's app history (`core.appHistory`), read once per chat while `load` is given; empty until it arrives or if it
 * fails, so "Apps here" falls back to the loaded pages.
 */
export function useAppHistory(load:((channelId:string)=>Promise<EventRow[]>)|null,channelId:string|null):EventRow[]{
 const [rows,setRows]=useState<{channelId:string;events:EventRow[]}|null>(null);
 const loadRef=useRef(load);loadRef.current=load;
 const on=Boolean(load);
 useEffect(()=>{
  if(!on||!channelId||!loadRef.current)return;
  let live=true;
  loadRef.current(channelId).then(events=>{if(live)setRows({channelId,events});},()=>{});
  return()=>{live=false;};
 },[on,channelId]);
 return rows&&rows.channelId===channelId?rows.events:NO_EVENTS;
}
const NO_EVENTS:EventRow[]=[];

/** Re-reads the server clock every 30 seconds while `active`, so a call stuck running turns failed in a quiet chat. */
export function useServerTick(active:boolean,clock:ServerClock,setNow:(now:number)=>void):void{
 useEffect(()=>{
  if(!active)return;
  const timer=setInterval(()=>setNow(clock.serverNow()),TICK_MS);
  return()=>clearInterval(timer);
 },[active,clock,setNow]);
}

/** What the loaded tool events teach the clock: history can only raise the offset. */
export function noteToolTimes(tools:EventRow[],clock:ServerClock):void{
 const newest=tools.reduce((latest,event)=>Math.max(latest,event.createdAt??0),0);
 if(newest)clock.noteServerTime(newest);
}
/** The calls at server time `now`: a call still running 10 minutes on turns failed, even with no new events. */
export function chatCalls(tools:EventRow[],now:number):AppCall[]{
 return foldCalls(tools,now);
}

/**
 * The bar for a chat's loaded events (history pages plus live ones). Time is the shared server clock; a timer
 * re-reads it while any call is running, so a call that never finished turns failed after 10 minutes in a quiet chat.
 */
export function ChatAppsHere({events,wrappedAgents,clock=serverClock,selected,onSelect,slots}:{events:EventRow[];wrappedAgents:string[];clock?:ServerClock;selected?:string|null;onSelect?:(app:string|null)=>void;
 /** A host's Setup line: the bar goes into its body and a chip into its summary (nothing until both are mounted). */
 slots?:{apps:HTMLElement|null;chip:HTMLElement|null}|null}):JSX.Element|null{
 const tools=useMemo(()=>events.filter(event=>event.type.startsWith('tool.')),[events]);
 const [now,setNow]=useState(()=>clock.serverNow());
 useEffect(()=>{noteToolTimes(tools,clock);setNow(clock.serverNow());},[tools,clock]);
 const calls=useMemo(()=>chatCalls(tools,now),[tools,now]);
 const running=calls.some(call=>call.state==='running');
 useServerTick(running,clock,setNow);
 const bar=<AppsHere calls={calls} wrappedAgents={wrappedAgents} selected={selected} onSelect={onSelect}/>;
 if(!slots)return bar;
 return <>{slots.apps&&createPortal(bar,slots.apps)}{slots.chip&&createPortal(<AppsChip calls={calls} selected={selected??null}/>,slots.chip)}</>;
}
