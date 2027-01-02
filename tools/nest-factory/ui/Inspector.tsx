import { ArrowDown, ArrowUp, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react';
import { portNames, StepIcon, type EditFlow } from './Graph';
import { AgentField } from './AgentField';
import { assign, connect, moveStep, nodeConfig, positions, remove, target, time, workflowAgent,
  type CatalogItem, type Field, type Schedule, type Slot, type Source, type Stage, type State, type Workflow } from './model';

type Props = {
  flow:Workflow; edit:EditFlow; workflows:Workflow[]; state:State;
  add:(at?:Slot)=>void; select:(id:string)=>void;
};

type ScheduleProps = {sources?:Source[];checking:boolean};

function ScheduleFields({flow,state,edit,sources,checking}:Props & ScheduleProps) {
  const s = flow.schedule!;
  const sched = state.engine.schedules?.find(t=>t.workflow===flow.id);
  const selected = sources?.find(o=>o.id===s.source);
  // Role defaults allow correcting an invalid source but never authorize a timer.
  const choices = sources ?? (checking?[]:state.project.roles.find(r=>r.id===flow.kind)?.sources ?? []);
  const change = (patch:Partial<Schedule>)=>edit(w=>Object.assign(w.schedule!,patch));
  return <section className="section-rule">
    <label className="toggle"><input type="checkbox" checked={s.enabled} disabled={!s.enabled && (!selected || !!selected.missing)}
      onChange={e=>change({enabled:e.target.checked})}/><span/>Enable schedule</label>
    <div className="field"><span>Repeat on</span>
      <div className="days">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,index)=>{
        const id=(index+1)%7, active=s.days.includes(id);
        return <button key={day} aria-label={day} title={day} aria-pressed={active} disabled={active && s.days.length===1}
          onClick={()=>change({days:active?s.days.filter(d=>d!==id):[...s.days,id]})}>{day[0]}</button>;
      })}</div>
    </div>
    <label className="field"><span>Run at</span><input type="time" value={s.time}
      onChange={e=>change({time:e.target.value})}/></label>
    <label className="field"><span>Time zone</span><input list="zones" type="text" value={s.timezone} maxLength={81}
      onChange={e=>change({timezone:e.target.value})}/></label>
    <datalist id="zones">{Intl.supportedValuesOf('timeZone').map(t=><option key={t} value={t}/>)}</datalist>
    <label className="field"><span>Scheduled source</span>
      <select value={s.source} disabled={checking || !choices.length} onChange={e=>change({source:e.target.value})}>
        {!choices.some(o=>o.id===s.source) && <option value={s.source} disabled>{checking?'Checking sources…':s.source+' · unavailable'}</option>}
        {choices.map(o=><option key={o.id} value={o.id} disabled={!!o.missing}>{o.title}</option>)}
      </select>
    </label>
    {selected && <p>{selected.missing || selected.description}</p>}
    {!checking && !selected && <p>Check this workflow and select an available source before enabling its schedule.</p>}
    <p>Runs while the local engine is available.</p>
    {sched?.nextFireAt && <p>Next saved run · {time(sched.nextFireAt)}</p>}
    {sched?.error && <p className="failed">{sched.error}</p>}
  </section>;
}

export function WorkflowSettings(props:Props & ScheduleProps & {copy:()=>void;erase:()=>void}) {
  const {flow,edit,select,copy,erase,workflows} = props;
  const role = props.state.project.roles.find(r=>r.id===flow.kind);
  return <>
    <h2>{role?.title || flow.kind}</h2>
    <p>{role?.description}</p>
    <label className="field"><span>Workflow name</span><input value={flow.title} maxLength={72}
      onChange={e=>edit(w=>{w.title=e.target.value})}/><code>{flow.id}</code></label>
    {role && <AgentField project={props.state.project} label="Workflow agent" value={flow.assignee}
      fallback={'Role default · '+role.agent} change={name=>edit(w=>assign(w,name))}
      hint="Runs this workflow and any steps without their own agent."/>}
    {flow.nodes.length>0 && <label className="field"><span>Start at</span>
      <select value={flow.entry} onChange={e=>edit(w=>{w.entry=e.target.value})}>
        {flow.nodes.map(n=><option key={n.id} value={n.id}>{n.title} · {n.id}</option>)}
      </select>
    </label>}
    <div className="inline">
      <button className="btn small" onClick={copy}><Copy size={14}/>Duplicate</button>
      <button className="btn small danger" onClick={erase} disabled={workflows.length===1}><Trash2 size={14}/>Delete</button>
    </div>
    {flow.schedule && <ScheduleFields {...props}/>}
    <div className="section-rule"><strong>Steps</strong>
      {flow.nodes.map(n=><button key={n.id} className="row-btn" onClick={()=>select(n.id)}>
        <StepIcon icon={props.state.catalog.find(c=>c.action===n.action)?.icon}/>{n.title || n.id}<ChevronRight size={14} className="push"/>
      </button>)}
      <button className="text-btn" onClick={()=>props.add()}><Plus size={14}/>Add a step</button>
    </div>
  </>;
}

function ConfigField({field,workflows,value,change}:{
  field:Field; workflows:Workflow[]; value:string|number; change:(value:string|number)=>void;
}) {
  const {type,label,min,max} = field;
  const choices = type==='workflow' ? workflows.filter(w=>!field.kind || w.kind===field.kind) : undefined;
  const selected = choices && !choices.some(w=>w.id===value)?'':value;
  return <label className="field"><span>{label}</span>
    {type==='select' || type==='workflow' ? <select required={field.required} value={selected} onChange={e=>change(e.target.value)}>
      {choices && <option value="" disabled={field.required}>{field.required?'Choose a workflow':'Choose at dispatch'}</option>}
      {choices?.map(w=>
        <option key={w.id} value={w.id}>{w.title} · {w.id}</option>)}
      {field.options?.map(opt=><option key={opt.value} value={opt.value}>{opt.label}</option>)}
    </select> : type==='textarea' ?
      <textarea rows={4} value={value} minLength={min} maxLength={max} onChange={e=>change(e.target.value)}/>
      : <input type={type} value={value} min={min} max={max} minLength={type==='text'?min:undefined} maxLength={type==='text'?max:undefined} onChange={e=>
        change(type==='number' && e.target.value!==''?Number(e.target.value):e.target.value)}/>}
  </label>;
}

export function NodeSettings({flow,workflows,edit,node,item,select,add,state}:Props & {node:Stage;item:CatalogItem}) {
  const patch = (change:Partial<Stage>)=>edit(w=>Object.assign(w.nodes.find(n=>n.id===node.id)!,change));
  const next = target(flow,{from:node.id,port:'next'});
  const incoming = flow.edges.filter(e=>e.to===node.id);
  const previous = incoming.length===1 && incoming[0].port==='next'?incoming[0].from:undefined;
  const forward = next && flow.edges.filter(e=>e.to===next).length===1 &&
    state.catalog.find(c=>c.action===flow.nodes.find(n=>n.id===next)?.action)?.ports.includes('next')?next:undefined;
  const point = positions(flow).get(node.id)!;
  return <>
    <div className="step-head"><StepIcon icon={item.icon}/><div><small>{item.agent} · {node.id}</small><h2>{item.title}</h2></div></div>
    <p>{item.description}</p>
    <label className="field"><span>Step name</span><input value={node.title} maxLength={72} onChange={e=>patch({title:e.target.value})}/></label>
    <AgentField project={state.project} label="Step agent" value={node.assignee}
      fallback={item.defaultAssignee?'Action default · '+item.defaultAssignee:'Workflow · '+workflowAgent(state.project,flow)}
      change={name=>edit(w=>assign(w.nodes.find(n=>n.id===node.id)!,name))}
      hint={node.approval?'The agent runs this step after human approval.':undefined}/>
    {item.fields.map(field=><ConfigField key={field.key} field={field} workflows={workflows}
      value={node.config[field.key]??field.default} change={value=>patch({config:{...nodeConfig(item,node.config),[field.key]:value}})}/>)}
    <label className="toggle">
      <input type="checkbox" checked={node.approval} disabled={item.approval}
        onChange={e=>patch({approval:e.target.checked})}/><span/>{item.approval?'Approval required':'Pause for approval'}
    </label>
    <section className="section-rule">
      <strong>Routes</strong>
      {item.ports.map(port=>{
        const at = {from:node.id,port};
        return <div key={port} className="route inline">
          <label className="field"><span>{portNames[port]}</span>
            <select value={target(flow,at)??''} onChange={e=>edit(w=>connect(w,at,e.target.value))}>
              <option value="">{port==='next'?'End workflow':'Choose step…'}</option>
              {flow.nodes.filter(n=>n.id!==node.id).map(n=><option key={n.id} value={n.id}>{n.title} · {n.id}</option>)}
            </select>
          </label>
          <button className="btn" aria-label={'Insert on '+portNames[port]} title="Insert step" onClick={()=>add(at)}><Plus size={16}/></button>
        </div>;
      })}
      <p>{item.ports.length?'Choose a destination or click an output on the canvas, then select a step. Use + to insert a step.':'This step ends the workflow.'}</p>
      {flow.entry===node.id?<p className="success">Starts this workflow</p>:
        <button className="text-btn" onClick={()=>edit(w=>{w.entry=node.id})}>Set as start</button>}
    </section>
    <div className="section-rule">
      {item.ports.includes('next') && <div className="inline">
        <button className="btn small" disabled={!previous} onClick={()=>previous && edit(w=>moveStep(w,previous,node.id))}>
          <ArrowUp size={14}/>Earlier</button>
        <button className="btn small" disabled={!forward} onClick={()=>forward && edit(w=>moveStep(w,node.id,forward))}>
          <ArrowDown size={14}/>Later</button>
      </div>}
      <details className="coordinates"><summary>Canvas position</summary><div className="pair">
        {(['x','y'] as const).map(key=><label key={key} className="field"><span>{key.toUpperCase()}</span>
          <input type="number" value={point[key]} onChange={e=>patch({position:{...point,[key]:Number(e.target.value)}})}/>
        </label>)}
      </div></details>
      <button className="btn small danger" onClick={()=>{
        edit(w=>remove(w,node.id));
        select(next ?? previous ?? '');
      }}><Trash2 size={14}/>Remove step</button>
    </div>
  </>;
}
