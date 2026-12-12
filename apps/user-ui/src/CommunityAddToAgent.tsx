// "Add to agent" on a Community skill (spec: Private Community catalog). The owner of a private native agent
// installs the package into that agent's workspace and turns it on through the same route as the Skills card's
// Community switch; there is no separate install API.
import {useState} from 'react';
import {apiJson,getApiHeaders} from './api';
import type {Agent} from './types';

/** Agents whose skills this person can switch: private, native and owned by them. */
export const ownedNativeAgents=(agents:Agent[],userId:string|null|undefined)=>
  agents.filter(agent=>Boolean(userId)&&agent.visibility==='PRIVATE'&&agent.mode!=='WRAPPED'&&agent.ownerHumanId===userId).sort((a,b)=>a.name.localeCompare(b.name));

export type AddResult={status:'added'}|{status:'failed';message:string};
type Fetcher=(path:string,init:RequestInit)=>Promise<unknown>;
const reason=(error:unknown)=>{
  if(!(error instanceof Error))return 'Could not add the skill. Please retry.';
  try{const parsed=JSON.parse(error.message) as {error?:unknown};return typeof parsed.error==='string'?parsed.error:'Could not add the skill. Please retry.';}
  catch{return 'Could not add the skill. Please retry.';}
};
/** Turns the skill on for the agent; the API installs the latest version first when the agent does not have it. */
export const createSkillAdder=(fetcher:Fetcher=apiJson)=>async(agent:string,skill:string):Promise<AddResult>=>{
  try{
    await fetcher(`/api/agents/${encodeURIComponent(agent)}/skills/${encodeURIComponent(skill)}`,{method:'PUT',headers:getApiHeaders(),body:JSON.stringify({enabled:true})});
    return {status:'added'};
  }catch(error){return {status:'failed',message:reason(error)};}
};

export function AddToAgent({skill,latestVersion,viewedVersion,agents,onHostInstall,add=createSkillAdder()}:{
  skill:string;latestVersion:string;viewedVersion:string;agents:Agent[];onHostInstall():void;add?:(agent:string,skill:string)=>Promise<AddResult>;
}):JSX.Element{
  const [agent,setAgent]=useState(agents[0]?.name??'');
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState<{tone:'success'|'error';text:string}|null>(null);
  async function submit(){
    if(!agent||busy)return;
    setBusy(true);setStatus(null);
    const result=await add(agent,skill);
    setBusy(false);
    setStatus(result.status==='added'?{tone:'success',text:`Added to ${agent} and turned on. Manage it in ${agent}’s Settings, under Skills → Community.`}:{tone:'error',text:result.message});
  }
  return <section className="community-install community-add" aria-label="Add to an agent">
    <h2>Add to an agent</h2>
    {agents.length?<>
      <p>Installs v{latestVersion} into the agent’s workspace and turns it on. Only you can change your private agents’ skills.{viewedVersion!==latestVersion&&<> You are viewing v{viewedVersion}; agents always get the latest version.</>}</p>
      <div className="community-add-row">
        <label>Agent<select value={agent} disabled={busy} onChange={event=>{setAgent(event.target.value);setStatus(null);}}>{agents.map(item=><option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
        <button type="button" className="dashboard-action community-primary" disabled={busy||!agent} onClick={()=>void submit()}>{busy?'Adding…':'Add and turn on'}</button>
      </div>
    </>:<p>You don’t own a private Nest agent to add this skill to. Create one in Agents, or install the package on another agent’s host.</p>}
    {status&&<p role={status.tone==='error'?'alert':'status'} className={status.tone==='error'?'community-add-error':undefined}>{status.text}</p>}
    <button type="button" className="community-add-host" onClick={onHostInstall}>Install on another host instead</button>
  </section>;
}
