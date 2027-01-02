import type { CatalogItem, Definition, DispatchOptions, Draft, Point, Port, Project, Report, Run, Schedule, Slot, Stage, Workflow } from './contract';
export type * from './contract';
export type View = 'Canvas'|'Reports'|'Runs'|'Files';

export type Change = (definition:Definition)=>void;
export function edit({definition,revision}: Draft, change: Change): Draft {
  const d = structuredClone(definition);
  change(d);
  return {definition:d,revision};
}

export function uniqueId(existing:{id:string}[], name:string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^[^a-z]+/,'').slice(0,57).replace(/-+$/,'') || 'flow';
  let id = slug;
  for (let n=2;existing.some(x=>x.id===id);n++) id = slug+'-'+n;
  return id;
}

export function copyFlow(existing:Workflow[], flow:Workflow) {
  const copy = structuredClone(flow);
  copy.id = uniqueId(existing,flow.id+'-copy');
  copy.title = flow.title.slice(0,65)+' (copy)';
  if (copy.schedule) copy.schedule.enabled = false;
  return copy;
}

export function workflowAgent(project:Project,flow:Workflow) {
  return flow.assignee ?? project.roles.find(role=>role.id===flow.kind)?.agent;
}

export function assign(target:Workflow|Stage,name:string) {
  if (name) target.assignee=name;
  else delete target.assignee;
}

export const target = (flow:Workflow, at:Slot) => flow.edges.find(e=>e.from===at.from && e.port===at.port)?.to;
export function connect(flow:Workflow, at:Slot, to:string) {
  flow.edges = flow.edges.filter(e=>e.from!==at.from || e.port!==at.port);
  if (to) flow.edges.push({from:at.from,port:at.port,to});
}

// Insert on an edge, at an empty outlet or as a separate node. Branches keep the old path on Yes.
export function insert(flow:Workflow, node:Stage, ports:Port[], at?:Slot) {
  flow.nodes.push(node);
  if (!flow.entry) flow.entry = node.id;
  if (!at) return;
  const next = target(flow,at);
  connect(flow,at,node.id);
  if (next && ports.length) connect(flow,{from:node.id,port:ports[0]},next);
}

export function remove(flow:Workflow, id:string) {
  const next = target(flow,{from:id,port:'next'});
  flow.edges = flow.edges.filter(e=>e.from!==id && (e.to!==id || next))
    .map(e=>e.to===id && next?{...e,to:next}:e);
  flow.nodes = flow.nodes.filter(n=>n.id!==id);
  if (flow.entry===id) flow.entry = next ?? flow.nodes[0]?.id ?? '';
}

// Swapping adjacent unbranched steps keeps the links and positions attached to their slots.
export function moveStep(flow:Workflow, first:string, second:string) {
  const a = flow.nodes.findIndex(n=>n.id===first), b = flow.nodes.findIndex(n=>n.id===second);
  if (a<0 || b<0) return;
  const swap = (id:string)=>id===first?second:id===second?first:id;
  flow.entry = swap(flow.entry);
  flow.edges = flow.edges.map(e=>({...e,from:swap(e.from),to:swap(e.to)}));
  [flow.nodes[a].position, flow.nodes[b].position] = [flow.nodes[b].position, flow.nodes[a].position];
  [flow.nodes[a],flow.nodes[b]] = [flow.nodes[b],flow.nodes[a]];
}

export const width = 196, height = 126;
const dx = width+82, dy = height+78;

// Rank by the longest path from a root. Disconnected and cyclic edits must stay reachable on canvas.
export function positions(flow:Workflow, arrange=false) {
  const points = new Map<string,Point>();
  const incoming = new Map(flow.nodes.map(n=>[n.id,flow.edges.filter(e=>e.to===n.id).length]));
  const rank = new Map<string,number>();
  const layers = new Map<number,string[]>();
  const queue = flow.nodes.filter(n=>!incoming.get(n.id)).map(n=>n.id);
  for (const id of queue) {
    const level = rank.get(id) ?? 0;
    for (const e of flow.edges.filter(e=>e.from===id).sort((a,b)=>b.port.localeCompare(a.port))) {
      rank.set(e.to,Math.max(rank.get(e.to)??0,level+1));
      const remaining = (incoming.get(e.to)??0)-1;
      incoming.set(e.to,remaining);
      if (!remaining) queue.push(e.to);
    }
  }
  for (const n of flow.nodes) {
    if (!arrange && n.position) points.set(n.id,n.position);
    if (!queue.includes(n.id)) queue.push(n.id);
  }
  for (const id of queue) {
    const level = rank.get(id) ?? 0;
    if (!layers.has(level)) layers.set(level,[]);
    layers.get(level)!.push(id);
  }
  const maxRows = Math.max(1,...Array.from(layers.values(),ids=>ids.length));
  for (const [level,ids] of layers) ids.forEach((id,index)=>{
    if (points.has(id)) return;
    const x = 56+level*dx;
    let y = 52+(index+(maxRows-ids.length)/2)*dy;
    while ([...points.values()].some(p=>Math.abs(p.x-x)<width+24 && Math.abs(p.y-y)<height+24)) y+=dy;
    points.set(id,{x,y});
  });
  return points;
}

export const hasConflict = (draft: Draft, saved: Draft) => draft.revision !== saved.revision;
export const isDirty = (draft: Draft, saved: Draft) => JSON.stringify(draft.definition) !== JSON.stringify(saved.definition);

// An older saved node may predate some fields. Materialize defaults only on a configuration edit.
export function nodeConfig(item:CatalogItem,config:Stage['config']={}) {
  return {...Object.fromEntries(item.fields.map(f=>[f.key,f.default])),...config};
}

export function nodeHint(node:Stage, item?:CatalogItem) {
  if (!item) return node.action;
  return item.hint?.replace(/\{([\w-]+)\}/g, (_,key:string)=>{
    const field = item.fields.find(f=>f.key===key);
    const value = Object.hasOwn(node.config,key) ? node.config[key] : field?.default ?? '';
    return field?.options?.find(o=>o.value===value)?.label ?? String(value);
  }).trim() || item.description;
}

// Only fields explicitly declared as workflow selectors may be cleared when a workflow is deleted.
export function referencesTo(workflows:Workflow[],catalog:CatalogItem[],id:string) {
  return workflows.flatMap(flow=>flow.nodes.flatMap(node=>
    catalog.find(c=>c.action===node.action)?.fields
      .filter(f=>f.type==='workflow' && (node.config[f.key]??f.default)===id)
      .map(({key})=>({flow,node,key})) ?? []));
}

export function itemLink(value?:string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol==='https:' && !url.username && !url.password) return url.href;
  } catch { /* Invalid project data is rendered as plain text. */ }
}

type Selection = {
  workflow:string; source?:DispatchOptions['sources'][number]; url?:string; report?:Report; recordId?:string;
};
export function dispatchInput({workflow,source,url,report,recordId}:Selection) {
  if (!source || source.missing) return;
  if (url!==undefined) return itemLink(url.trim()) ? {workflow,url:url.trim()} : undefined;
  if (report || recordId) {
    if (!report?.current || report.dispatchable===false || source.id!==report.source || !report.records.some(r=>r.id===recordId)) return;
    return {workflow,reportId:report.id,recordId};
  }
  return {workflow,source:source.id};
}

export const short = (id:string)=>id.slice(0,8);
export const runName = (run:Run)=>run.input?.title || run.title || run.workflow;
export const time = (at?: string | number | null) => at ? new Date(at).toLocaleString('en-GB',{
  day:'numeric', month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'
}) : '—';

export function scheduleLabel(schedule: Schedule) {
  if (!schedule.enabled) return 'Manual only';
  const days = [...schedule.days].sort().join('');
  const when = days === '12345' ? 'Weekdays' : days === '0123456' ? 'Daily' : schedule.days.length+' days/week';
  return when+' · '+schedule.time;
}
