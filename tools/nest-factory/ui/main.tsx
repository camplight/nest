import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle, ChevronDown, ChevronRight, CircleCheck, ExternalLink, Files, History, Play,
  Inbox, LoaderCircle, RefreshCw, Workflow, X } from 'lucide-react';
import { PublishedArtifacts } from '@nest-files';
import mark from '@nest-assets/brand/nest-mark.svg';
import wordmark from '@nest-assets/design/nest-wordmark.svg';
import { Modal } from './Modal';
import { attentionRuns, panelEntry, panelReports, panelRun } from './panel';
import { Editor } from './Editor';
import { Reports, Runs } from './Runs';
import { Launch, type LaunchRequest } from './Launch';
import { short, time, workflowAgent, type Run, type State, type View } from './model';
import { useFactory, type Dispatch } from './useFactory';
import './factory.css';

type Panel = LaunchRequest | {kind:'runtime'} | {kind:'cancel'|'resume';run:Run};
const panel = panelEntry(location.search);
const tabs = {Canvas:Workflow,Reports:Inbox,Runs:History,Files};

function Runtime({state}:{state:State}) {
  const {engine,connections,project} = state;
  return <>
    <p>OrgOps runs the local agents. Connections show configured access, verified when used.</p>
    <ul className="runtime">
      {[{title:'OrgOps engine',ready:engine.online},...connections].map(({title,ready})=>
        <li key={title}>{title}<span className={ready?'success':''}>{ready?'Configured':'Unavailable'}</span></li>)}
    </ul>
    {project.agents?.length ? <>
      <div className="path"><small>Workflow agents</small>
        {state.definition.workflows.map(flow=><p key={flow.id}>{flow.title} · <code>{workflowAgent(project,flow)}</code></p>)}
      </div>
      <div className="path"><small>Nest agents</small>
        <ul className="runtime">{project.agents.map(name=><li key={name}>
          <code>{name}</code>{engine.agents.includes(name)?<span className="success">Online</span>:<span>Offline</span>}
        </li>)}</ul>
      </div>
    </> : <div className="path"><small>Workflow agents</small>
      {project.roles.map(role=><p key={role.id}>{role.title} · <code>{role.agent}</code></p>)}
    </div>}
    {engine.nextFireAt && <p>Next scheduled run · {time(engine.nextFireAt)}</p>}
    <div className="path"><small>Repository</small><code>{state.repo}</code></div>
    <p>{project.notice}</p>
  </>;
}

function App() {
  const api = useFactory(panel?.view);
  const [modal,setModal] = useState<Panel>();
  const {state,definition,view,setView} = api;
  const [flowId,setFlowId] = useState(()=>location.hash.slice(1));
  const [reportId,setReportId] = useState<string>();
  const switchFlow = (id:string)=>{setFlowId(id);window.history.replaceState(null,'','#'+id)};
  useEffect(()=>{
    document.title = [state?.project.title,'Software factory','Nest'].filter(Boolean).join(' · ');
  },[state?.project.title]);
  // A source can own a waiting checkpoint. Navigate there once when the card opens,
  // never from a later poll while someone is filling in the launch form.
  const opened = useRef(false);
  useLayoutEffect(()=>{
    if (opened.current || !state || panel?.kind!=='source') return;
    opened.current = true;
    const own = state.runs.filter(run=>(run.kind ?? run.workflow)===panel.role);
    const run = attentionRuns(own,state.definition.workflows)[0];
    if (run) api.openRun(run.id);
  },[state]);
  const current = panel && state && view==='Runs' ? panelRun(state.runs,panel.role,api.selectedId,state.definition.workflows) : undefined;
  // A new run arriving during review must not replace the patch under the approval button.
  useEffect(()=>{
    if (current && !api.selectedId && !api.queued) api.openRun(current.id);
  },[current?.id,api.selectedId,api.queued]);
  if (!state || !definition) return <div className="empty">
    {api.offline ? <><AlertTriangle/><h2>Cannot load the local factory</h2><p>{api.offline}</p>
      <button className="btn" onClick={api.refresh}>Retry</button></> : <><LoaderCircle className="running"/><h2>Opening the factory</h2></>}
  </div>;
  const waiting = attentionRuns(state.runs,state.definition.workflows).length;
  const disabled = !!(api.busy || api.queued || api.offline);
  const noRuns = disabled || api.changed || !state.engine.online;
  const reports = state.project.reports;
  const role = panel && state.project.roles.find(r=>r.id===panel.role);
  const producer = role?.dispatch==='source' ? role.id : role && reports?.producer;
  const visibleReports = producer ? panelReports(state.reports,state.runs,producer) : state.reports;
  const reportTab = producer && producer!==reports?.producer ? 'Reports' : reports?.title;
  if (panel && !role) return <div className="empty"><p>This role is unavailable. Reopen the card on the canvas.</p></div>;
  const flows = role ? definition.workflows.filter(w=>w.kind===role.id) : [];
  const flow = flows.find(w=>w.id===flowId) ?? flows[0];
  const editorId = current?.workflow ?? flow?.id;
  function showReport(id:string) { setReportId(id);setView('Reports'); }
  const launch = (role:string,options:Partial<Pick<LaunchRequest,'workflow'|'reportId'|'recordId'>>={})=>
    setModal({kind:'launch',revision:state.revision,role,...options});
  const close = ()=>setModal(undefined);
  const dispatch:Dispatch = data=>{
    if (typeof data.workflow==='string') switchFlow(data.workflow);
    api.dispatch(data);close();
  };
  const alert = api.error || api.offline || state.engine.error || (!state.engine.online && 'Local OrgOps runner is offline. Waiting for the agents to reconnect.');
  const note = alert || (api.busy ? 'Sending to the local factory…' : api.queued ? 'Queued in OrgOps. You can stop waiting without cancelling the request.' : api.notice);
  return <div className={panel?'app tool-panel':'app'}>
    {panel && role ? <div className="panel-bar">
      <button aria-pressed={view==='Canvas'} onClick={()=>setView('Canvas')}><Play size={15}/>Start</button>
      {reports && <button aria-pressed={view==='Reports'} onClick={()=>setView('Reports')}><Inbox size={15}/>{reportTab}</button>}
      <button aria-pressed={view==='Runs'} onClick={()=>setView('Runs')}><History size={15}/>Runs</button>
      <a className="inline push" href={location.pathname+(editorId?'#'+editorId:'')} target="_blank" rel="noopener noreferrer">
        Edit workflow<ExternalLink size={14}/>
      </a>
    </div> : <header>
      <div className="brand"><img src={mark} alt=""/><img src={wordmark} alt="Nest"/></div>
      <div className="crumb"><ChevronRight/><strong>{state.project.title}</strong><span>Software factory</span></div>
      <nav aria-label="Workspace">
        {(Object.keys(tabs) as View[]).map(name=>{
          const Icon = tabs[name];
          if (name==='Reports' && !reports) return null;
          const count = name==='Reports'?state.reports[0]?.records.length ?? 0:name==='Runs'?waiting:0;
          return <button key={name} onClick={()=>setView(name)} aria-current={view===name?'page':undefined}>
            <Icon size={16}/>{name==='Reports'?reports?.title:name}{count>0 && <span>{count}</span>}
          </button>;
        })}
      </nav>
      <button className="engine" onClick={()=>setModal({kind:'runtime'})}>
        <i className={state.engine.online && !api.offline?'':'off'}/>Local OrgOps<ChevronDown size={14}/>
      </button>
    </header>}
    {note && <div role={alert?'alert':'status'} className={'banner '+(alert?'warning':'')}>
      {alert?<AlertTriangle size={17}/>:api.busy || api.queued?<LoaderCircle className="running" size={16}/>:<CircleCheck size={17}/>}
      {note}
      {api.queued && <button className="btn small" onClick={api.stopWaiting}>Stop waiting</button>}
      {api.offline ? <button className="icon-btn" onClick={api.refresh} aria-label="Refresh"><RefreshCw size={15}/></button> :
        (api.error || api.notice) && <button className="icon-btn" onClick={api.dismiss} aria-label="Dismiss"><X size={16}/></button>}
    </div>}
    {view!=='Canvas' && api.changed && <button className="banner warning" onClick={()=>setView('Canvas')}>Unsaved changes · Return to canvas</button>}
    {view==='Canvas' && role && <main className="dialog-content panel-launch">
      <h2>{role.canvas?.action ?? (role.dispatch==='record' && reports ? reports.dispatchTitle : reports?.producer===role.id ? reports.runTitle : 'Run workflow')}</h2>
      <p>{role.description}</p>
      <Launch key={state.revision} request={{kind:'launch',role:role.id,revision:state.revision,workflow:flow?.id}}
        state={state} dispatch={dispatch} disabled={noRuns} onChoose={switchFlow} chooseRecord/>
      <p>{state.project.notice}</p>
    </main>}
    {!panel && view==='Canvas' && <Editor api={api} state={state} definition={definition} disabled={disabled}
      flowId={flowId} switchFlow={switchFlow} run={flow=>launch(flow.kind,{workflow:flow.id})}/>}
    {view==='Files' && <div className="page stock-files"><PublishedArtifacts/></div>}
    {view==='Reports' && reports && <Reports state={{...state,reports:visibleReports}} id={reportId} pick={setReportId} role={producer}
      generate={source=>launch(source)} dispatch={(report,item)=>launch(reports.consumer,{reportId:report.id,recordId:item.id})}
      openRun={api.openRun} disabled={noRuns}/>}
    {view==='Runs' && <Runs state={state} role={role?.id} compact={!!panel} id={current?.id ?? api.selectedId} openRun={api.openRun} control={(kind,run)=>{
      if (kind==='approve') api.control(kind,run);
      else setModal({kind,run});
    }} showReport={showReport} disabled={disabled}/>}
    {modal && <Modal title={({runtime:'Local runtime', launch:modal.kind==='launch' && reports && modal.role===reports.consumer?reports.dispatchTitle:'Run workflow',
      cancel:'Cancel run?',resume:'Retry this step?'})[modal.kind]} close={close}>
      {modal.kind==='runtime' && <Runtime state={state}/>}
      {'revision' in modal && modal.revision!==state.revision && <p role="alert">The workflow definition changed. Close this dialog and reopen it to run the new version.</p>}
      {modal.kind==='launch' && modal.revision===state.revision && <Launch state={state} request={modal} disabled={noRuns} dispatch={dispatch}/>}
      {(modal.kind==='cancel' || modal.kind==='resume') && <>
        <p>Run {short(modal.run.id)} · {modal.run.steps.find(s=>s.id===modal.run.stage)?.title}</p>
        <p>{modal.kind==='cancel'?'Stop this run and keep its existing local records.':
          'Resume from the failed step with this run’s original definition and input.'}</p>
        <button className="btn primary block" disabled={disabled} onClick={()=>{api.control(modal.kind,modal.run);close()}}>
          {modal.kind==='cancel'?'Confirm cancellation':'Retry step'}
        </button>
      </>}
    </Modal>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
