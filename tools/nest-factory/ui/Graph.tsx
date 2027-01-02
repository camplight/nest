import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { BadgeCheck, Filter, GitBranch, GripVertical, Inbox, ListChecks, LockKeyhole,
  Maximize, Minus, Plus, ScanEye, SquareCode, StickyNote, UserCheck, WandSparkles, X, type LucideIcon } from 'lucide-react';
import { connect, height, nodeHint, positions, width, type CatalogItem, type Point, type Port, type Run,
  type Slot, type Workflow } from './model';
import { StatusIcon } from './Runs';

const steps:Record<string,[LucideIcon,string]> = {
  scan:[ScanEye,'purple'], filter:[Filter,'ocean'], inbox:[Inbox,'gold'],
  list:[ListChecks,'ocean'], code:[SquareCode,'purple'], check:[BadgeCheck,'mint'],
  user:[UserCheck,'gold'], note:[StickyNote,'ocean'], branch:[GitBranch,'mint'],
};

export function StepIcon({icon}: {icon?:string}) {
  const [Icon,tint] = icon && Object.hasOwn(steps,icon) ? steps[icon] : steps.branch;
  return <span className={'step-icon '+tint}><Icon size={20} /></span>;
}

export const portNames = {yes:'Yes',no:'No',next:'Next'};
const outlet = (port:Port)=>height/2+(port==='yes'?-26:port==='no'?26:0);

function wire(from:Point, to:Point, port:Port, points:Map<string,Point>) {
  const x = from.x+width, y = from.y+outlet(port), right = to.x, end = to.y+height/2;
  const midX = (right+x)/2, midY = (y+end)/2;
  const across = [...points.values()].filter(p=>p.x>x && p.x+width<right && p.y<Math.max(y,end)+15 && p.y+height>Math.min(y,end)-15);
  if (right-x<28 || across.length) {
    // Loop over intervening cards or back to an earlier column during a rewire.
    const lane = port==='no' ? Math.max(y,end,...across.map(p=>p.y+height))+42 :
      Math.min(from.y,to.y,...across.map(p=>p.y))-38;
    return {
      path:['M',x,y,'C',x+55,y,x+12,lane,x+46,lane,'L',right-46,lane,
        'C',right-12,lane,right-55,end,right,end].join(' '),
      x:midX,y:lane,
    };
  }
  return {path:['M',x,y,'C',midX,y,midX,end,right,end].join(' '),x:midX,y:midY};
}

type Viewport = Point & {zoom:number};
function fit(points:Map<string,Point>, box:Point, min:number):Viewport {
  const all = [...points.values()];
  if (!all.length) return {x:0,y:0,zoom:1};
  const left = Math.min(...all.map(p=>p.x)), top = Math.min(...all.map(p=>p.y));
  const w = Math.max(...all.map(p=>p.x))-left+width, h = Math.max(...all.map(p=>p.y))-top+height;
  const zoom = Math.max(min, Math.min(1,(box.x-84)/w,(box.y-134)/h));
  return {zoom,x:Math.max(32,(box.x-w*zoom)/2)-left*zoom,y:Math.max(64,(box.y-h*zoom)/2)-top*zoom};
}

export type EditFlow = (fn:(workflow:Workflow)=>void)=>void;
type Props = {
  flow:Workflow; catalog:CatalogItem[]; edit:EditFlow; latest?:Run; owner?:string;
  selected?:string; select:(id:string)=>void; add:(at?:Slot)=>void;
};

export function Graph({flow,catalog,edit,latest,selected,select,add,owner}:Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [box,setBox] = useState({x:900,y:460});
  const [camera,setCamera] = useState<Viewport>();
  const [link,setLink] = useState<Slot>();
  const [drag,setDrag] = useState<{id:string;point:Point}>();
  const gesture = useRef<{id?:string;origin:Point;start:Point}>();
  const points = positions(flow);
  const view = camera ?? fit(points,box,.66);
  if (drag) points.set(drag.id,drag.point);
  const count = flow.nodes.length;
  useLayoutEffect(()=>{
    const observer = new ResizeObserver(([entry])=>{
      setBox({x:entry.contentRect.width,y:entry.contentRect.height}); setCamera(undefined);
    });
    observer.observe(ref.current!);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{setCamera(undefined);setLink(undefined)},[count]);
  useEffect(()=>{
    if (!link) return;
    const escape = (e:KeyboardEvent)=>{if(e.key==='Escape')setLink(undefined)};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[link]);

  function begin(e:PointerEvent<HTMLDivElement>,id?:string) {
    if (e.button!==0 || !e.isPrimary || (!id && e.target!==e.currentTarget)) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {id,origin:id?points.get(id)!:view,start:{x:e.clientX,y:e.clientY}};
    setCamera(view);
  }
  function move(e:PointerEvent) {
    if (!gesture.current || !e.isPrimary) return;
    const {id,origin,start} = gesture.current;
    const scale = id ? view.zoom : 1;
    const point = {x:Math.round(origin.x+(e.clientX-start.x)/scale),y:Math.round(origin.y+(e.clientY-start.y)/scale)};
    if (id) setDrag({id,point}); else setCamera({...point,zoom:view.zoom});
  }
  function finish() {
    if (drag) edit(w=>{ w.nodes.find(n=>n.id===drag.id)!.position=drag.point; });
    gesture.current = undefined;
    setDrag(undefined);
  }
  function zoomBy(scale:number) {
    const zoom = Math.max(.12,Math.min(1.7,view.zoom*scale));
    setCamera({zoom, x:box.x/2+(view.x-box.x/2)*zoom/view.zoom, y:box.y/2+(view.y-box.y/2)*zoom/view.zoom});
  }
  function pick(id:string) {
    if (!link) { select(id); return; }
    if (link.from!==id) edit(w=>connect(w,link,id));
    setLink(undefined);
  }
  const lines = flow.edges.flatMap(edge=>{
    const from = points.get(edge.from), to = points.get(edge.to);
    return from && to ? [{...edge,...wire(from,to,edge.port,points)}] : [];
  });
  const title = (id:string)=>flow.nodes.find(n=>n.id===id)?.title || id;
  return <div ref={ref} className="board" aria-label="Workflow graph"
    style={{backgroundPosition:view.x+'px '+view.y+'px'}}
    onPointerDown={e=>begin(e)} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={()=>{gesture.current=undefined;setDrag(undefined)}}>
    {count===0 && <div className="blank">
      <StepIcon icon="branch"/><h2>Choose your first step</h2>
      <p>Add a step from the project catalog, then connect its outputs to the next steps.</p>
      <button className="btn primary" onClick={()=>add()}><Plus size={16}/>Add first step</button>
    </div>}
    <div className="plane" style={{transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')'}}>
      <svg className="wires" aria-hidden="true">
        <defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="8" refY="3.5" orient="auto">
          <path d="M0,0 L7,3.5 L0,7" fill="#709688"/>
        </marker></defs>
        {lines.map(l=><path key={l.from+l.port} className={l.port} d={l.path} markerEnd="url(#arrow)"/>)}
      </svg>
      {lines.filter(l=>![...points.values()].some(p=>
        l.x>=p.x-22 && l.x<=p.x+width+34 && l.y>=p.y-16 && l.y<=p.y+height+16
      )).map(l=><button key={l.from+l.port} className={'insert '+l.port}
        aria-label={'Insert between '+title(l.from)+' and '+title(l.to)+' · '+portNames[l.port]}
        title={'Insert on '+portNames[l.port]+' path'} style={{left:l.x,top:l.y}}
        onClick={()=>{setLink(undefined);add({from:l.from,port:l.port})}}><Plus size={17}/></button>)}
      {flow.nodes.map(node=>{
        const item = catalog.find(c=>c.action===node.action);
        const point = points.get(node.id)!;
        const last = latest?.steps.find(s=>s.id===node.id);
        const hint = nodeHint(node,item);
        const agent = node.assignee ?? item?.defaultAssignee ?? owner;
        const agentLabel = agent && 'Agent · '+agent;
        const chosen = selected===node.id;
        const ports = item?.ports ?? [];
        return <div key={node.id} className={'node-cell'+(drag?.id===node.id?' moving':'')}
          style={{left:point.x,top:point.y,width,height}}>
          {flow.entry===node.id && <span className="entry">Start</span>}
          <button className={'node'+(link && node.id!==link.from?' target':'')} aria-pressed={chosen}
            aria-label={(link?'Connect to ':'Edit ')+title(node.id)} aria-description={agentLabel}
            title={[title(node.id),agentLabel,hint].filter(Boolean).join(' · ')}
            onClick={()=>pick(node.id)} onFocus={e=>{
              if (!e.currentTarget.matches(':focus-visible')) return;
              const x=view.x+point.x*view.zoom, y=view.y+point.y*view.zoom;
              if (x<0 || y<0 || x+width*view.zoom>box.x || y+height*view.zoom>box.y)
                setCamera({...view,x:(box.x-width*view.zoom)/2-point.x*view.zoom,y:(box.y-height*view.zoom)/2-point.y*view.zoom});
            }}>
            <span className="node-meta">
              <StepIcon icon={item?.icon}/><span className={agent?'node-agent':undefined}>{agent ?? item?.agent}</span>
              {node.approval && <LockKeyhole size={14} aria-label="Approval"/>}
              {last && <StatusIcon status={last.status}/>}
            </span>
            <strong>{title(node.id)}</strong><small>{hint}</small>
          </button>
          <div className="grip" title="Drag to move" onPointerDown={e=>begin(e,node.id)}><GripVertical size={18}/></div>
          {ports.map(port=><button key={port} className={'port '+port} style={{top:outlet(port)}}
            aria-label={'Wire '+portNames[port]+' from '+title(node.id)}
            aria-pressed={link?.from===node.id && link.port===port}
            title={'Connect '+portNames[port]+' to another step'} onClick={()=>setLink(link?.from===node.id && link.port===port?undefined:{from:node.id,port})}>
            {port==='next'?<span/>:portNames[port]}
          </button>)}
        </div>;
      })}
    </div>
    {link && <div className="wiring" role="status">
      <span>{title(link.from)} · {portNames[link.port]} → Choose a step</span>
      <button className="btn small" onClick={()=>{setLink(undefined);add(link)}}>Add new</button>
      <button className="icon-btn" onClick={()=>setLink(undefined)} aria-label="Cancel connection"><X size={15}/></button>
    </div>}
    {count>0 && <div className="map-tools">
      <button className="icon-btn" aria-label="Zoom out" onClick={()=>zoomBy(.82)}><Minus size={16}/></button>
      <button title="Reset zoom" onClick={()=>zoomBy(1/view.zoom)}>{Math.round(view.zoom*100)}%</button>
      <button className="icon-btn" aria-label="Zoom in" onClick={()=>zoomBy(1.22)}><Plus size={16}/></button>
      <button className="icon-btn" aria-label="Fit graph" title="Fit graph" onClick={()=>setCamera(fit(points,box,.12))}><Maximize size={15}/></button>
      <button className="inline" title="Arrange steps by path" onClick={()=>{
        const layout = positions(flow,true);
        edit(w=>{for(const n of w.nodes)n.position=layout.get(n.id)});
        setCamera(fit(layout,box,.12));
      }}><WandSparkles size={14}/>Arrange</button>
    </div>}
  </div>;
}
