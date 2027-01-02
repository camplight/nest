import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock, Check, ChevronDown, CircleCheck, FileJson,
  GitBranch, Layers, LoaderCircle, Play, Plus, Redo2, RotateCcw, Save, SlidersHorizontal, Undo2, X } from 'lucide-react';
import { Graph, StepIcon, portNames, type EditFlow } from './Graph';
import { NodeSettings, WorkflowSettings } from './Inspector';
import { Modal } from './Modal';
import { RunList } from './Runs';
import { copyFlow, insert, nodeConfig, referencesTo, scheduleLabel, short, target, uniqueId, workflowAgent, type CatalogItem, type Definition,
  type Role, type Slot, type Stage, type State, type Workflow } from './model';
import type { useFactory } from './useFactory';

type Api = ReturnType<typeof useFactory>;
type EditorProps = {
  state:State; definition:Definition; api:Api; disabled:boolean;
  flowId:string; switchFlow:(id:string)=>void; run:(workflow:Workflow)=>void;
};

function Create({create,roles}:{create:(title:string,role:Role)=>void;roles:Role[]}) {
  const [role,pick] = useState(roles[0]);
  const [title,setTitle] = useState('');
  return <>
    <label className="field"><span>Workflow name</span><input value={title} maxLength={72} autoFocus
      placeholder="Name your workflow" onChange={e=>setTitle(e.target.value)}/></label>
    <strong>Trigger</strong>
    {roles.map(r=><button key={r.id} className="choice" aria-pressed={role.id===r.id} onClick={()=>pick(r)}>
      {r.schedule?<CalendarClock size={20}/>:<GitBranch size={20}/>}
      <span><strong>{r.title}</strong><small>{r.description}</small></span>
      {role.id===r.id && <Check size={18}/>}
    </button>)}
    <button className="btn primary" disabled={!title.trim()} onClick={()=>create(title.trim(),role)}>Create workflow</button>
  </>;
}

function Palette({flow,catalog,at,choose}:{
  flow:Workflow; catalog:CatalogItem[]; at?:Slot; choose:(item:CatalogItem,slot?:Slot)=>void;
}) {
  const [slot,setSlot] = useState(at);
  const items = catalog.filter(c=>c.kinds.includes(flow.kind));
  const between = slot && target(flow,slot);
  const outlets = flow.nodes.flatMap(n=>items.find(c=>c.action===n.action)?.ports.map(port=>({from:n.id,port})) ?? []);
  return <>
    {outlets.length>0 && <label className="field"><span>Insert after</span>
      <select value={slot?outlets.findIndex(s=>s.from===slot.from && s.port===slot.port):-1}
        onChange={e=>setSlot(outlets[Number(e.target.value)])}>
        <option value="-1">Unconnected step</option>
        {outlets.map((s,i)=><option key={i} value={i}>
          {flow.nodes.find(n=>n.id===s.from)?.title} · {portNames[s.port]}{target(flow,s)?' → '+flow.nodes.find(n=>n.id===target(flow,s))?.title:''}
        </option>)}
      </select>
    </label>}
    <div className="palette">{items.map(item=><button className="choice" key={item.action}
      aria-label={'Add '+item.title} onClick={()=>choose(item,slot)}
      disabled={!!between && !item.ports.length}>
      <StepIcon icon={item.icon}/>
      <span><strong>{item.title}</strong><small>{between && !item.ports.length?'Only available at the end of a path.':item.description}</small></span>
      <Plus size={16}/>
    </button>)}</div>
  </>;
}

export function Editor({state,definition,api,disabled,flowId,switchFlow,run}:EditorProps) {
  const {changed,conflict,validationError,validationPending} = api;
  const {workflows} = definition;
  const flow = workflows.find(w=>w.id===flowId) ?? workflows[0];
  const [selected,setSelected] = useState<string>();
  const [mobile,setMobile] = useState(false);
  const [dialog,setDialog] = useState<{type:'create'|'delete'|'add';at?:Slot}>();
  const inspector = useRef<HTMLElement>(null);
  const node = flow.nodes.find(n=>n.id===selected);
  const item = state.catalog.find(c=>c.action===node?.action);
  const edit:EditFlow = fn=>api.update(d=>fn(d.workflows.find(w=>w.id===flow.id)!));
  const select = (id:string)=>{setSelected(id);setMobile(true);};
  const add = (at?:Slot)=>setDialog({type:'add',at});
  const close = ()=>setDialog(undefined);
  const viewFlow = (id:string)=>{switchFlow(id);setSelected(undefined);setMobile(false);close()};
  useEffect(()=>{inspector.current?.scrollTo(0,0)},[flow.id,node?.id]);

  function append() {
    const open = flow.nodes.flatMap(n=>state.catalog.find(c=>c.action===n.action)?.ports
      .map(port=>({from:n.id,port})).filter(at=>!target(flow,at)) ?? []);
    add(open.find(at=>at.from===node?.id) ?? open.at(-1));
  }
  function choose(action:CatalogItem,at?:Slot) {
    const step:Stage = {
      id:uniqueId(flow.nodes,action.action),title:action.title,action:action.action,approval:!!action.approval,
      config:nodeConfig(action),
    };
    edit(w=>insert(w,step,action.ports,at));
    close(); select(step.id);
  }
  function addFlow(w:Workflow) {
    api.update(d=>{d.workflows.push(w)});
    viewFlow(w.id);
  }
  function create(title:string,role:Role) {
    addFlow({
      id:uniqueId(workflows,title),title,kind:role.id,entry:'',nodes:[],edges:[],
      ...(role.schedule?{schedule:{...role.schedule,enabled:false}}:{}),
    });
  }
  const referencing = [...new Set(referencesTo(workflows,state.catalog,flow.id).map(ref=>ref.flow))];
  function erase() {
    api.update(d=>{
      d.workflows = d.workflows.filter(w=>w.id!==flow.id);
      for (const {node,key} of referencesTo(d.workflows,state.catalog,flow.id)) node.config[key]='';
    });
    viewFlow(workflows.find(w=>w.id!==flow.id)!.id);
  }

  const recent = state.runs.filter(r=>r.workflow===flow.id);
  const indicator = !changed && recent[0]?.revision===state.revision ? recent[0] : undefined;
  const canSave = !disabled && changed && !conflict && !validationPending && !validationError;
  const message = conflict?'The definition changed on disk. Discard your draft to load the latest version.':validationError;
  const save = <button className="btn" aria-label="Save changes" disabled={!canSave} onClick={api.save}><Save size={15}/>Save</button>;
  const settings = {flow,edit,workflows,state,add,select};
  return <div className="editor">
    <main className="editor-left">
      <div className="toolbar">
        <label className="flow-select"><Layers size={17}/>
          <select aria-label="Choose workflow" value={flow.id} onChange={e=>viewFlow(e.target.value)}>
            {workflows.map(w=><option key={w.id} value={w.id}>{w.title||'Untitled workflow'}</option>)}
          </select><ChevronDown size={16}/>
        </label>
        <button className="btn small new-flow" aria-label="New workflow" title="New workflow" onClick={()=>setDialog({type:'create'})}>
          <Plus size={16}/><span>New</span>
        </button>
        <div className="inline push draft-tools">
          <button className="icon-btn" title="Undo" aria-label="Undo" disabled={!api.undo || disabled} onClick={api.undo}><Undo2 size={17}/></button>
          <button className="icon-btn" title="Redo" aria-label="Redo" disabled={!api.redo || disabled} onClick={api.redo}><Redo2 size={17}/></button>
          {changed && <button className="icon-btn" title="Discard changes" aria-label="Discard changes" disabled={disabled}
            onClick={()=>{api.discard();setSelected(undefined)}}><RotateCcw size={16}/></button>}
        </div>
        {save}
        <button className="btn primary" title={changed?'Save changes before running':flow.title}
          disabled={changed || disabled || !state.engine.online} onClick={()=>run(flow)}>
          <Play size={15}/>Run<span>workflow</span>
        </button>
      </div>
      <div className="canvas">
        <div className="canvas-actions">
          <button className="btn small" aria-pressed={!node} onClick={()=>select('')} aria-label="Workflow settings">
            <SlidersHorizontal size={15}/>Settings
          </button>
          {flow.schedule?<button className="text-btn" onClick={()=>select('')} title="Edit schedule">
            <CalendarClock size={15}/>{scheduleLabel(flow.schedule)}</button>:
            <span className="inline"><GitBranch size={15}/>{state.project.roles.find(r=>r.id===flow.kind)?.title || flow.kind}</span>}
          <button className="btn small push" onClick={append}><Plus size={16}/>Add step</button>
        </div>
        <Graph key={flow.id} flow={flow} catalog={state.catalog} edit={edit} selected={node?.id}
          owner={state.project.agents?.length?workflowAgent(state.project,flow):undefined}
          latest={indicator} select={select} add={add}/>
      </div>
      <div className={'draft-status inline'+(message?' invalid':'')} role="status">
        {message?<><AlertTriangle size={15}/>{message}</>:validationPending?
          <><LoaderCircle size={15} className="running"/>Checking workflow…</>:
          <><CircleCheck size={15} className="success"/>{changed?'Valid · Unsaved changes':flow.nodes.length+(flow.nodes.length===1?' step':' steps')+' · '+flow.edges.length+(flow.edges.length===1?' connection':' connections')}</>}
        <span className="file push"><FileJson size={14}/>.factory/workflows.json <span className="rev">{short(state.revision)}</span></span>
      </div>
      <section className="recent">
        <div className="inline"><strong>Recent runs</strong>
          <button className="text-btn push" onClick={()=>api.setView('Runs')}>All runs</button></div>
        {recent.length?<RunList runs={recent.slice(0,2)} open={api.openRun}/>:
          <p>Run this workflow to see its history here.</p>}
      </section>
    </main>
    {mobile && <button className="backdrop" onClick={()=>setMobile(false)} aria-label="Close settings"/>}
    <aside ref={inspector} className={'inspector'+(mobile?' open':'')}>
      <div className="inspector-header"><SlidersHorizontal size={16}/>{node?'Step settings':'Workflow settings'}
        {node && <button className="text-btn push" onClick={()=>select('')}>Workflow</button>}
        <button className="icon-btn push mobile-close" onClick={()=>setMobile(false)} aria-label="Done editing"><X size={19}/></button>
      </div>
      <div className="settings">
        {node && item ? <NodeSettings key={node.id} node={node} item={item} {...settings}/>:
          <WorkflowSettings {...settings} sources={api.scheduleDispatch?.find(d=>d.workflow===flow.id)?.sources}
            checking={validationPending} copy={()=>addFlow(copyFlow(workflows,flow))} erase={()=>setDialog({type:'delete'})}/>}
      </div>
      <div className="mobile-save">
        {message && <small className="failed">{message}</small>}
        <button className="btn" onClick={()=>setMobile(false)}>Done</button>{save}
      </div>
    </aside>
    {dialog && <Modal title={({create:'New workflow',add:'Add step',delete:'Delete workflow?'})[dialog.type]} close={close}>
      {dialog.type==='create' && <Create create={create} roles={state.project.roles}/>}
      {dialog.type==='add' && <Palette flow={flow} catalog={state.catalog} at={dialog.at} choose={choose}/>}
      {dialog.type==='delete' && <>
        <p>Remove “{flow.title}” and its schedule from this definition. Previous runs stay in history.</p>
        {referencing.length>0 && <p>Workflow references will be cleared in {referencing.map(w=>w.title).join(', ')}. Choose new targets for required references before saving.</p>}
        <button className="btn danger" onClick={erase}>Delete workflow</button>
      </>}
    </Modal>}
  </div>;
}
