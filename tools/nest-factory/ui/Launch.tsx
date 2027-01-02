import { useState } from 'react';
import { Check, Play } from 'lucide-react';
import { ReportPicker } from './Runs';
import { AgentField } from './AgentField';
import { dispatchInput, type DispatchOptions, type Role, type State } from './model';
import type { Dispatch } from './useFactory';

export type LaunchRequest = {
  kind:'launch'; role:string; revision:string; workflow?:string; reportId?:string; recordId?:string;
};

function SourceChoice({state,options,disabled,dispatch}:{
  state:State;options:DispatchOptions;disabled:boolean;dispatch:Dispatch;
}) {
  const {workflow,sources} = options;
  const [picked,pick] = useState(sources[0]?.id);
  const source = sources.find(s=>s.id===picked);
  const running = state.runs.some(run=>run.workflow===workflow && run.source===source?.id && ['running','waiting'].includes(run.status));
  const input = dispatchInput({workflow,source});
  return <>
    {sources.map(s=><button key={s.id} className="choice" aria-pressed={picked===s.id} disabled={!!s.missing} onClick={()=>pick(s.id)}>
      <span><strong>{s.title}</strong><small>{s.missing || s.description}</small></span>
      {picked===s.id && <Check size={18}/>}
    </button>)}
    {running && <p>This source has an active run. Check Runs for progress.</p>}
    <button className="btn primary block" disabled={disabled || running || !input} onClick={()=>input && dispatch(input)}>
      <Play size={16}/>{source?.submit || 'Start run'}
    </button>
  </>;
}

function RecordChoice({state,options,role,request,dispatch,disabled,chooseRecord}:{
  state:State;options:DispatchOptions;role:Role;request:LaunchRequest;disabled:boolean;dispatch:Dispatch;chooseRecord?:boolean;
}) {
  const {workflow,sources} = options;
  const reports = state.reports.filter(r=>r.dispatchable!==false);
  const [reportId,setReport] = useState(request.reportId ?? reports[0]?.id);
  const report = reportId ? reports.find(r=>r.id===reportId) : reports[0];
  const [recordId,setRecord] = useState(request.recordId ?? (chooseRecord?'':report?.records[0]?.id));
  const [external,toggle] = useState(!!role.external && !report?.records.length);
  const [url,setUrl] = useState('');
  const source = sources.find(s=>s.id===(external ? options.external?.source : report?.source));
  const missing = (external && options.external?.missing) || source?.missing;
  const selected = report?.records.find(r=>r.id===recordId);
  const input = external ? dispatchInput({workflow,source,url}) :
    selected && !selected.activeRunId && dispatchInput({workflow,source,report,recordId});
  const label = state.project.reports?.recordTitle || 'Record';
  return <>
    {role.external && <div className="switcher">
      <button aria-pressed={!external} onClick={()=>toggle(false)}>{label}</button>
      <button aria-pressed={external} onClick={()=>toggle(true)}>{role.external.title}</button>
    </div>}
    {external && role.external ? <>
      <label className="field"><span>{role.external.label}</span>
        <input type="url" maxLength={900} placeholder={role.external.placeholder} value={url} onChange={e=>setUrl(e.target.value)}/>
      </label>
      {url && !input && !missing && <p>Enter a valid HTTPS link.</p>}
    </> : <>
      {reports.length>0 && <ReportPicker reports={reports} id={reportId} pick={id=>{
        setReport(id);setRecord(chooseRecord?'':reports.find(r=>r.id===id)?.records[0]?.id);
      }}/>}
      {report && !report.current && <p role="alert">This report has been superseded. Choose the latest completed report for this workflow and source.</p>}
      {report?.records.length ? <label className="field"><span>{label}</span>
        <select value={recordId} onChange={e=>setRecord(e.target.value)}>
          {chooseRecord && <option value="" disabled>Choose a {label.toLowerCase()}</option>}
          {report.records.map(item=><option key={item.id} value={item.id}>{item.id} · {item.title}</option>)}
        </select>
      </label> : <p>No results available for dispatch.</p>}
      {selected?.activeRunId && <p>This input has an active run.</p>}
    </>}
    {source && <p className="callout">{source.description}</p>}
    {missing && <p>{missing}</p>}
    <button className="btn primary block" disabled={disabled || !!missing || !input} onClick={()=>input && dispatch(input)}>
      <Play size={16}/>{source?.submit || 'Start run'}
    </button>
  </>;
}

export function Launch({state,request,dispatch,disabled,onChoose,chooseRecord}:{
  state:State;request:LaunchRequest;dispatch:Dispatch;disabled:boolean;onChoose?:(id:string)=>void;chooseRecord?:boolean;
}) {
  const role = state.project.roles.find(r=>r.id===request.role);
  const flows = state.definition.workflows.filter(w=>w.kind===role?.id);
  const suggested = state.reports.find(r=>r.id===request.reportId)?.target;
  const [id,pick] = useState(request.workflow ?? suggested);
  const [agent,setAgent] = useState('');
  const flow = flows.find(w=>w.id===id) ?? flows[0];
  const options = state.dispatch.find(d=>d.workflow===flow?.id);
  if (!role || !flow || !options) return <p>First create a workflow for {role?.title || request.role} on the canvas.</p>;
  const run:Dispatch = data=>dispatch(agent?{...data,assignee:agent}:data);
  return <>
    <label className="field"><span>Workflow</span>
      <select value={flow.id} onChange={e=>{pick(e.target.value);setAgent('');onChoose?.(e.target.value)}}>
        {flows.map(w=><option key={w.id} value={w.id}>{w.title} · {w.id}</option>)}
      </select>
    </label>
    <AgentField project={state.project} label="Agent for this run" value={agent} change={setAgent}
      fallback={'Workflow · '+(flow.assignee ?? role.agent)} allowed={options.allowedAgents}
      hint="Steps with a separate agent keep their assignment."/>
    {role.dispatch==='source' ?
      <SourceChoice key={flow.id} state={state} options={options} disabled={disabled} dispatch={run}/> :
      <RecordChoice chooseRecord={chooseRecord} state={state} options={options} role={role} request={request} disabled={disabled} dispatch={run}/>}
  </>;
}
