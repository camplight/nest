import { useState } from 'react';
import { AlertCircle, ArrowRight, Ban, Check, CheckCircle2, ChevronRight, Circle, CirclePause,
  ExternalLink, FileDiff, History, Inbox, LoaderCircle, RotateCw, SkipForward } from 'lucide-react';
import { itemLink, runName, short, time,
  type Item, type Panel, type Report, type Run, type State, type Step } from './model';
import type { Action } from './useFactory';
import { Media } from './Media';
import { attentionRuns } from './panel';

const statusText = {completed:'Completed', running:'Running', waiting:'Needs approval', failed:'Failed', cancelled:'Cancelled', queued:'Queued', skipped:'Skipped'};
export function StatusIcon({status}: {status: Step['status']}) {
  const Icon = {completed:CheckCircle2, running:LoaderCircle, waiting:CirclePause, failed:AlertCircle, cancelled:Ban, queued:Circle, skipped:SkipForward}[status];
  return <Icon size={16} className={'status-icon '+status} aria-label={statusText[status]}/>;
}

function Badge({run}:{run:Run}) {
  return <span className={'badge '+run.status}><StatusIcon status={run.status}/>{statusText[run.status]}</span>;
}

const trigger = (run:Run)=>run.trigger==='automatic'?'Automatic':run.trigger==='schedule'?'Scheduled':'Manual';
const childRun = (run:Run|undefined,runs:Run[])=>run?.childId ?
  runs.find(child=>child.id===run.childId && child.trigger==='automatic') : undefined;

function ChildLink({child,open}:{child:Run;open:(id:string)=>void}) {
  return <button className="btn child-link" onClick={()=>open(child.id)}>
    View automatic run <code>{short(child.id)}</code><Badge run={child}/><ArrowRight size={15}/>
  </button>;
}

export function RunList({runs,open,selected}: {runs: Run[]; open:(id:string)=>void; selected?:string}) {
  return <div className="run-list">{runs.map(run=>
    <button className="run-row" key={run.id} aria-current={selected===run.id} onClick={()=>open(run.id)}>
      <span className="row-title"><strong>{runName(run)}</strong>
        <small>{run.trigger==='automatic' && <b>Automatic · </b>}{run.sourceTitle} · {time(run.startedAt)} · <code>{short(run.id)}</code></small>
      </span>
      <Badge run={run}/><ChevronRight size={16}/>
    </button>)}</div>;
}

function RecordInfo({item}:{item:Item}) {
  const url = itemLink(item.url);
  return <div className="record">
    <div className="inline">
      {url ? <a href={url} target="_blank" rel="noopener noreferrer"><code>{item.id}</code><ExternalLink size={13}/></a> : <code>{item.id}</code>}
      {item.meta?.map((text,index)=><span key={index}>{text}</span>)}
    </div>
    <h3>{item.title}</h3>
    {item.description && <p>{item.description}</p>}
    {item.reason && <p>{item.reason}</p>}
  </div>;
}

function Listing({label,items}:{label:string;items:Item[]}) {
  if (!items.length) return null;
  return <details className="listing"><summary>{label} ({items.length})</summary>
    {items.map((item,i)=><RecordInfo key={item.id+i} item={item}/>)}
  </details>;
}

export function ReportPicker({reports,id,pick}:{reports:Report[];id?:string;pick:(id:string)=>void}) {
  return <label className="field"><span>Report</span>
    <select value={id} onChange={e=>pick(e.target.value)}>
      {reports.map(r=><option key={r.id} value={r.id}>
        {!r.current ? 'Archived · ' : r.attention ? 'Needs attention · ' : ''}{r.title} · {r.sourceTitle} · {time(r.startedAt)} · {short(r.id)}
      </option>)}
    </select>
  </label>;
}

export function Reports({state,generate,dispatch,disabled,openRun,id,pick,role}: {
  id?:string;pick:(id:string)=>void;
  state:State;generate:(role:string)=>void;dispatch:(report:Report,item:Item)=>void;disabled:boolean;openRun:(id:string)=>void;
  role?:string;
}) {
  const labels = state.project.reports;
  if (!labels) return null;
  const report = state.reports.find(r=>r.id===id) ?? state.reports[0];
  const run = report && state.runs.find(r=>r.id===report.id);
  const child = childRun(run,state.runs);
  const producer = role ?? run?.kind ?? labels.producer;
  const card = producer===labels.producer ? undefined : state.project.roles.find(r=>r.id===producer)?.canvas;
  return <div className="page">
    <div className="page-head"><h1>{card?.output ?? labels.title}</h1>
      <button className="btn primary" disabled={disabled} onClick={()=>generate(producer)}>{card?.action ?? labels.runTitle}</button>
    </div>
    {report ? <>
      <ReportPicker reports={state.reports} id={report.id} pick={pick}/>
      <button className="text-btn" onClick={()=>openRun(report.id)}>
        {report.sourceTitle} · {time(report.startedAt)} · {short(report.id)}<ChevronRight size={14}/>
      </button>
      {report.description && <p>{report.description}</p>}
      {child && <ChildLink child={child} open={openRun}/>}
      {!report.current && <p>Archived report.</p>}
      {report.dispatchable===false && <p className="callout">
        {report.current && report.attention ? <strong>{report.attention} {report.attention===1?'item needs':'items need'} attention. </strong> : null}
        Read-only report.
      </p>}
      {report.records.length===0 && <p>No results met the saved criteria.</p>}
      {report.records.map(item=><article className="record-row" key={item.id}><RecordInfo item={item}/>
        {report.dispatchable===false ? null : item.activeRunId ? <button className="btn" onClick={()=>openRun(item.activeRunId!)}>View active run<ArrowRight size={15}/></button> :
          <button className="btn primary" disabled={disabled || !report.current} onClick={()=>dispatch(report,item)}>
            {labels.dispatchTitle}<ArrowRight size={15}/>
          </button>}
      </article>)}
      <Listing label="Filtered out" items={report.skipped}/>
    </> : <div className="empty"><Inbox size={30}/><h2>No reports yet</h2>
      <p>Run a workflow that generates a report to review its results here.</p></div>}
  </div>;
}

function Patch({diff,title}:{diff:string;title:string}) {
  return <details open className="patch listing">
    <summary><FileDiff size={15}/> {title}</summary>
    <pre>{diff.split('\n').map((line,i)=><span key={i}
      className={line.startsWith('+')?'add':line.startsWith('-')?'remove':line.startsWith('@@')?'line':''}>
      {line}{'\n'}</span>)}</pre>
  </details>;
}

function Evidence({panel,id}:{panel:Panel;id:string}) {
  const {type,title,value} = panel;
  switch (type) {
    case 'media': return <Media title={title} files={value} id={id}/>;
    case 'records': return <Listing label={title} items={value}/>;
    case 'path': return <div className="path"><small>{title}</small><code>{value}</code></div>;
    case 'text': return <details className="listing"><summary>{title}</summary><pre>{value}</pre></details>;
    case 'diff': return <Patch title={title} diff={value}/>;
    case 'checks': return <section aria-label={title}>
      {value.map((check,i)=><details key={i} className="check-result">
        <summary><StatusIcon status={check.passed?'completed':'failed'}/>{check.name}</summary>
        <pre>{check.detail || (check.passed?'Passed':'Failed')}</pre>
      </details>)}
    </section>;
  }
}

type Control = (action: Exclude<Action,'dispatch'>, run: Run) => void;

function RunDetails({run,control,disabled,showReport,reportTitle,compact,child,openRun}: {
  child?:Run;openRun:(id:string)=>void;
  run:Run;control:Control;disabled:boolean;showReport?:()=>void;reportTitle?:string;compact?:boolean;
}) {
  const current = run.steps.find(s=>s.id===run.stage);
  const active = run.status==='waiting' || run.status==='running';
  const reviewPatch = compact && run.status==='waiting' && run.panels.some(panel=>panel.type==='diff');
  const controls = (active || run.status==='failed') && <div className="actions">
      {run.status==='waiting' && <div>
        <strong>{current?.title} needs approval</strong>
        <p>{current?.approvalHint || 'Approve this step to continue the run.'}</p>
      </div>}
      <div className="inline">
        {run.status==='waiting' && <button className="btn primary" disabled={disabled} onClick={()=>control('approve',run)}>
          <Check size={16}/>{current?.approvalLabel || 'Approve and continue'}
        </button>}
        {run.status==='failed' && <button className="btn" disabled={disabled} onClick={()=>control('resume',run)}><RotateCw size={15}/>Retry step</button>}
        {active && <button className="btn danger" disabled={disabled} onClick={()=>control('cancel',run)}>Cancel run</button>}
      </div>
    </div>;
  return <article className="run-details">
    <div className="inline">
      <Badge run={run}/><small>{trigger(run)} · {run.sourceTitle} · {time(run.startedAt)}</small>
    </div>
    <h2>{run.title || runName(run)}</h2>
    <code>Run {short(run.id)} · Definition {short(run.revision)}</code>
    {run.assignee && <p className="run-agent">Run agent · {run.assignee}
      {run.pendingAgent && <strong>Waiting for {run.pendingAgent}</strong>}
    </p>}
    {run.notice && <p className="callout">{run.notice}</p>}
    {run.input && <RecordInfo item={run.input}/>}
    {run.error && <div className="alert">{run.error}</div>}
    {child && <ChildLink child={child} open={openRun}/>}
    {run.panels.map((panel,i)=>panel.type==='media' && <Evidence key={i} panel={panel} id={run.id}/>)}
    {!reviewPatch && controls}
    <ol className="timeline">
      {run.steps.map(s=><li key={s.id}>
        <StatusIcon status={s.status}/>
        <div>
          <div className="inline"><strong>{s.title}</strong><code>{s.agent}</code></div>
          {s.executedBy ? <small>{s.executedBy==='local'?'Executed locally':'Handled by '+s.executedBy}</small>
            : s.assignee && s.status!=='skipped' && <small>Assigned to {s.assignee}</small>}
          {s.status==='skipped' && <small>Skipped on this path</small>}
          {s.output?.port && <strong className="success">Followed {{yes:'Yes',no:'No',next:'Next'}[s.output.port]}
            {s.output.value!==undefined && ' · Value '+s.output.value}</strong>}
          {s.output?.summary && <p>{s.output.summary}</p>}
          {s.panels.map((panel,i)=><Evidence key={i} panel={panel} id={run.id}/>)}
        </div>
      </li>)}
    </ol>
    {showReport && <button className="btn primary" onClick={showReport}>View {reportTitle?.toLowerCase()} <ArrowRight size={15}/></button>}
    {run.panels.map((panel,i)=>panel.type!=='media' && <Evidence key={i} panel={panel} id={run.id}/>)}
    {reviewPatch && controls}
    <details className="listing"><summary>Run log</summary>{run.history.map((entry,i)=>
      <p key={i}><code>{time(entry.at)}</code> {entry.message}</p>)}</details>
  </article>;
}

export function Runs({state,id,openRun,control,showReport,disabled,compact,role}: {
  role?:string;
  state:State;id?:string;openRun:(id:string)=>void;control:Control;showReport:(id:string)=>void;disabled:boolean;compact?:boolean;
}) {
  const [filter,setFilter] = useState('all');
  const runs = role ? state.runs.filter(r=>(r.kind ?? r.workflow)===role || r.id===id) : state.runs;
  const automatic = runs.filter(r=>r.trigger==='automatic');
  const attention = attentionRuns(runs,state.definition.workflows);
  const list = (name:string)=>name==='automatic'?automatic:name==='attention'?attention:runs;
  const run = runs.find(r=>r.id===id) ?? (compact && id ? undefined : runs[0]);
  // A retry can leave the attention list while the user is still reviewing it.
  const active = run && list(filter).includes(run)?filter:'all';
  const report = state.reports.find(r=>r.id===run?.id);
  return run ? <div className="runs">
    {compact ? <label className="field panel-run"><span>Run</span>
      <select value={run.id} onChange={event=>openRun(event.target.value)}>
        {runs.map(r=><option key={r.id} value={r.id}>{short(r.id)} · {statusText[r.status]} · {trigger(r)} · {r.sourceTitle} · {runName(r)}</option>)}
      </select>
    </label> : <div className="run-sidebar">
      <div className="page-head"><h1>Runs</h1>
        {automatic.length || attention.length ? <select aria-label="Filter runs" value={active} onChange={e=>{
          const value = e.target.value;
          setFilter(value);
          openRun(list(value)[0].id);
        }}>
          <option value="all">All runs ({runs.length})</option>
          {!!attention.length && <option value="attention">Needs you ({attention.length})</option>}
          {!!automatic.length && <option value="automatic">Automatic ({automatic.length})</option>}
        </select> : <span>{runs.length}</span>}
      </div>
      <RunList runs={list(active)} selected={run.id} open={openRun}/>
    </div>}
    <RunDetails compact={compact} key={run.id} run={run} control={control} disabled={disabled}
      child={childRun(run,state.runs)} openRun={openRun}
      reportTitle={report?.dispatchable===false?'report':state.project.reports?.title} showReport={report?()=>showReport(run.id):undefined}/>
  </div> : <div className="empty"><History size={30}/><h2>No runs yet</h2><p>Start a workflow on the canvas.</p></div>;
}
