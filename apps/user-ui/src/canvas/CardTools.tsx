import {createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {ArrowRight, X} from 'lucide-react';
import {z} from 'zod';
import type {CanvasBoard} from '@nest/schemas';
import {fit, type Rect, type Size} from './geometry';
import {apiErrorStatus, apiJson} from '../api';

// The operator opts into one trusted same-origin panel at build time. Neither chat
// messages nor a canvas layout can choose which document Nest embeds.
export const toolPath = import.meta.env.VITE_CANVAS_TOOL_PATH as string | undefined;
const tool = z.object({
  channelId: z.string().min(1),
  subtitle: z.string(),
  status: z.enum(['idle','ready','waiting','running','failed','completed','cancelled']),
  action: z.object({label:z.string().trim().min(1), path:z.string()}),
});
type Tool = z.infer<typeof tool>;
const response = z.object({canvasId:z.string(), cards:z.array(z.unknown())});

export function readCardTools(value:unknown, canvasId:string, base:string) {
  const result = new Map<string, Tool>();
  const parsed = response.safeParse(value);
  if (!parsed.success || parsed.data.canvasId !== canvasId || !/^(?:\/[a-zA-Z0-9_-]+)+$/.test(base)) return result;
  for (const card of parsed.data.cards) {
    const row = tool.safeParse(card);
    if (row.success && row.data.action.path.split(/[?#]/, 1)[0] === base) result.set(row.data.channelId, row.data);
  }
  return result;
}

type VisibleTool = Tool & {title:string};
export const CardToolContext = createContext<{tools:ReadonlyMap<string, VisibleTool>; open(id:string):void} | null>(null);

export function availableTools(board:CanvasBoard, tools:ReadonlyMap<string, Tool>) {
  const visible = new Map<string, VisibleTool>();
  if (board.canvas.role !== 'view') for (const card of board.cards) {
    const item = tools.get(card.channelId);
    if (item && card.access === 'open' && !card.archived) visible.set(card.channelId, {...item,title:card.title || 'Untitled chat'});
  }
  return visible;
}

export function CardTools({board, path, children}:{board:CanvasBoard;path:string;children:ReactNode}) {
  const id = board.canvas.id;
  const [tools, setTools] = useState(new Map<string, Tool>());
  const [selected, select] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let reading = false;
    async function refresh() {
      if (reading) return;
      reading = true;
      try {
        const data = await apiJson<unknown>('/canvas-tools/' + encodeURIComponent(id), {
          signal, mode:'same-origin', redirect:'error', cache:'no-store',
        });
        if (signal.aborted) return;
        const next = readCardTools(data, id, path);
        setTools(next);
      } catch (error) {
        // Keep the open form through a network hiccup. Losing access closes it.
        if (!signal.aborted && [401,403,404].includes(apiErrorStatus(error) ?? 0)) {
          setTools(new Map());
          select(undefined);
        }
      } finally { reading = false; }
    }
    const whenVisible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = setInterval(whenVisible, 4000);
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [id, path]);
  const context = useMemo(()=>({tools:availableTools(board,tools), open:select}), [board,tools]);
  const current = selected && context.tools.get(selected);
  useEffect(() => { if (!current) select(undefined); }, [current]);
  return <CardToolContext.Provider value={context}>
    {children}
    {current ? <ToolDrawer item={current} close={()=>select(undefined)}/> : null}
  </CardToolContext.Provider>;
}

export function useCardTools() {
  return useContext(CardToolContext);
}

// Shared by the top bar and the phone list. This only opens the panel.
export function useToolNeeds(close?:()=>void) {
  const context = useCardTools();
  if (!context) return [];
  return [...context.tools.values()].filter(item=>item.status==='waiting').map(item =>
    <li key={'tool:'+item.channelId} className="canvas-needs-row">
      <button type="button" className="canvas-needs-item" aria-haspopup="dialog"
        onClick={()=>{close?.();context.open(item.channelId)}}>
        <span className="canvas-needs-title">{item.title}</span>
        <span className="canvas-needs-detail">{item.subtitle}</span>
        <ArrowRight className="canvas-needs-age" size={16} aria-hidden="true"/>
      </button>
    </li>);
}

export function CardToolButton({tool, onOpen}:{tool:Tool;onOpen():void}) {
  return <button type="button" className="canvas-card-tool" aria-haspopup="dialog" aria-label={tool.action.label}
    data-status={tool.status} title={tool.subtitle} onClick={onOpen}>
    <span><strong>{tool.action.label}</strong><small>{tool.subtitle}</small></span><ArrowRight size={17} aria-hidden="true"/>
  </button>;
}

// Leave the dock clear at first fit and on Fit, even on a shorter laptop screen.
// A temporarily expanded composer should never shrink the view to a sliver.
export function toolFitSize(size:Size, dockTop:number) {
  return {...size, h:Math.max(size.h * 0.65, Math.min(dockTop, size.h))};
}

// The add-chat and area tools overlay the left edge of the surface.
export function fitWithTools(rects:Rect[], size:Size, dockTop:number, railRight:number) {
  const {w,h} = toolFitSize(size,dockTop);
  const left = Math.max(0, Math.min(railRight,w * 0.35));
  const view = fit(rects,{w:w-left,h},24);
  return {...view,x:view.x+left};
}

function ToolDrawer({item,close}:{item:VisibleTool;close():void}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A status refresh can change where a *new* click leads. Keep this form intact.
  const [path] = useState(item.action.path);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="canvas-tool-drawer" aria-label={item.title} aria-modal="true" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="canvas-tool-heading">
      <strong>{item.title}</strong>
      <button type="button" aria-label="Close panel" onClick={close}><X size={20}/></button>
    </div>
    <iframe title={item.action.label} src={path} referrerPolicy="no-referrer"/>
  </dialog>;
}
