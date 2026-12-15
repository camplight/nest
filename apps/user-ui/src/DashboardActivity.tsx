import {useEffect,useState} from 'react';
import type {DashboardActivity as Activity} from '@nest/schemas';
import {apiJson} from './api';
import {AgentAvatar} from './components/AgentAvatar';
import './dashboard-activity.css';
import {createRefreshGate} from './refresh-gate';

const ACTIVITY_REFRESH_MS=15_000;

/**
 * The runs in chats the member can see (`channelNames` holds the visible chats by id), matching `query`. A run in a
 * hidden chat, such as onboarding's first-look working chat, never shows: opening it would expose raw requests.
 */
export function visibleRuns(runs:Activity['runs'],channelNames:Record<string,string>,query:string){
  const wanted=query.toLowerCase();
  return runs.filter(run=>Object.hasOwn(channelNames,run.channelId)&&`${run.agent} ${channelNames[run.channelId]||'Conversation'}`.toLowerCase().includes(wanted));
}

export function DashboardActivity({onSelect,query,refreshKey,channelNames}:{onSelect:(id:string)=>void;query:string;refreshKey:number;channelNames:Record<string,string>}){
  const [activity,setActivity]=useState<Activity|null>(null);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let stopped=false,pending=false;
    const controller=new AbortController();
    async function refresh(){
      if(pending||stopped||document.visibilityState==='hidden')return;
      pending=true;
      try {
        const next=await apiJson<Activity>('/api/dashboard/activity',{signal:controller.signal});
        if(!next||!Array.isArray(next.runs))throw Error('Invalid activity');
        if(!stopped){setActivity(next);setError(false);}
      }catch{if(!stopped){setError(true);setActivity(null);}}
      finally{pending=false;}
    }
    // Focus and visibility only reload runs older than one poll interval.
    // A hidden tab skips the request, so it doesn't count as fresh data.
    const gate=createRefreshGate(()=>{if(document.visibilityState==='hidden')return false;void refresh();},ACTIVITY_REFRESH_MS);
    gate.load();
    const timer=window.setInterval(gate.load,ACTIVITY_REFRESH_MS);
    const visible=gate.loadIfStale;
    window.addEventListener('focus',visible);document.addEventListener('visibilitychange',visible);
    return ()=>{stopped=true;controller.abort();clearInterval(timer);window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible);};
  },[attempt,refreshKey]);
  const conversation=(id:string)=>channelNames[id] || 'Conversation';
  const runs=activity?visibleRuns(activity.runs,channelNames,query):[];
  const shown=activity?visibleRuns(activity.runs,channelNames,'').length:0;
  return <section className="dashboard-live" aria-label="Active runs">
    <div className="dashboard-section-title"><h2>Active runs {activity&&<span className="dashboard-pill">{shown}{activity.limited?'+':''}</span>}</h2><button className="dashboard-action" onClick={()=>setAttempt(n=>n+1)}>Refresh runs</button></div>
    {error?<p role="alert">Live activity is unavailable. <button onClick={()=>setAttempt(n=>n+1)}>Retry activity</button></p>:!activity?<p role="status">Loading active runs…</p>:<>
      {runs.length>0?<div className="dashboard-live-list">{runs.map(run=><article className="dashboard-card dashboard-live-run" key={run.id}>
        <AgentAvatar name={run.agent}/><div><strong>{run.agent}</strong><p>{conversation(run.channelId)}</p><small>Started {new Date(run.startedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small></div><span className="dashboard-live-state" data-state={run.state}>{run.state==='unconfirmed'?'Status unconfirmed':'Working'}</span><button className="dashboard-action" onClick={()=>onSelect(run.channelId)} aria-label={`Open ${run.agent} run`}>Open chat →</button>
      </article>)}</div>:<p className="dashboard-live-empty">{query?'No matching active runs.':'No active runs reported.'}</p>}
      <small className="dashboard-live-note">Updates every 15 seconds.{activity.limited?' Showing recent activity; older runs may be outside the available history.':''}</small>
    </>}
  </section>;
}
