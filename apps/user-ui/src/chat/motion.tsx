// Motion for a turn's live UI (spec: working row and reply drafts), using the design mockup's `rise` easing
// (cubic-bezier(.2,.9,.3,1)). Under reduced motion chat.css's motion layer turns every animation and transition off.
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {cn} from './ui/lib/utils';

/** Fades in and rises 8 px over 250 ms. */
export const RISE='animate-in fade-in slide-in-from-bottom-2 duration-250 ease-[cubic-bezier(.2,.9,.3,1)]';
const OPEN_MS=250;
const GROW_MS=280;

// The height of each agent's working row as it left, for the draft message that takes its place in that commit.
const leftRows=new Map<string,{height:number;at:number}>();
const HANDOFF_WINDOW_MS=200;

/** The height (margin included) of the agent's working row if it left just now. */
export function leftRowHeight(agent:string):number|undefined{
 const left=leftRows.get(agent);
 return left&&performance.now()-left.at<HANDOFF_WINDOW_MS?left.height:undefined;
}

const holds=new WeakMap<HTMLElement,()=>void>();

/**
 * Keeps a message that replaces a working row at least as tall as the row was, so the thread does not drop by
 * the difference in one frame while the message's text is still short. The floor goes once the message's own
 * content is as tall (no visible change), or when the returned release is called: then it eases away. It is not
 * time-based from the start because the render that mounts the message can take longer than an animation would.
 */
export function holdHeight(node:HTMLElement,height:number):()=>void{
 const existing=holds.get(node);
 if(existing)return existing;
 const floor=height-parseFloat(getComputedStyle(node).marginBottom||'0');
 const content=node.querySelector<HTMLElement>('[data-slot="message-focus"]');
 if(!content||!(floor>node.offsetHeight))return ()=>undefined;
 // The message is a flex item of the scrolling column: with a set min-height it would lose its content-size
 // minimum, so it must not shrink while the floor holds. Its own columns align to the top so the content column
 // keeps its natural height (stretched, it would measure as the floor).
 node.style.flexShrink='0';
 node.style.alignItems='flex-start';
 node.style.minHeight=`${floor}px`;
 let held=true;
 const observer=new ResizeObserver(()=>{if(held&&content.offsetHeight>=floor)clear();});
 const clear=()=>{held=false;observer.disconnect();node.style.minHeight='';node.style.flexShrink='';node.style.alignItems='';};
 observer.observe(content);
 const release=()=>{
  if(!held)return;
  const to=content.offsetHeight;
  clear();
  if(typeof node.animate!=='function'||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  node.style.flexShrink='0';
  const animation=node.animate([{minHeight:`${floor}px`},{minHeight:`${to}px`}],{duration:GROW_MS,easing:'cubic-bezier(.3,.6,.4,1)'});
  const done=()=>{node.style.flexShrink='';};
  animation.addEventListener('finish',done);
  animation.addEventListener('cancel',done);
 };
 holds.set(node,release);
 return release;
}

/**
 * Opens its space from nothing when it mounts, so a new row eases the thread aside instead of pushing it.
 * With `handoff` (the agent's name) it records its height as it leaves (see leftRowHeight).
 */
export function OpeningSpace({children,handoff}:{children:ReactNode;handoff?:string}):JSX.Element{
 const [opening,setOpening]=useState(true);
 const ref=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{const timer=window.setTimeout(()=>setOpening(false),OPEN_MS+50);return()=>window.clearTimeout(timer);},[]);
 // Layout cleanups run while the node is still attached, before the commit's new nodes run their layout effects.
 useLayoutEffect(()=>()=>{
  const height=ref.current?.offsetHeight;
  if(handoff&&height)leftRows.set(handoff,{height,at:performance.now()});
 },[handoff]);
 return <div ref={ref} data-slot="opening-space" className={cn('grid w-full',opening&&'nest-space-open')}>
  <div className={cn('min-h-0 min-w-0',opening&&'overflow-hidden')}>{children}</div>
 </div>;
}

/**
 * While `active`, the box follows its content's height with a short transition instead of jumping a line at a
 * time; the thread's auto-scroll follows the growth frame by frame, so the thread glides. The curve is gentler
 * than the entrance's: new lines keep arriving, and a front-loaded curve would move most of each line in a frame. The content is clipped
 * only while active (and one transition after), then the box is left to size itself.
 */
export function SmoothHeight({active,children}:{active:boolean;children:ReactNode}):JSX.Element{
 const outer=useRef<HTMLDivElement|null>(null),inner=useRef<HTMLDivElement|null>(null);
 const [on,setOn]=useState(active);
 useEffect(()=>{
  if(active){setOn(true);return;}
  const timer=window.setTimeout(()=>setOn(false),GROW_MS+60);
  return()=>window.clearTimeout(timer);
 },[active]);
 useLayoutEffect(()=>{
  const box=outer.current,content=inner.current;
  if(!on||!box||!content)return;
  const follow=()=>{box.style.height=`${content.offsetHeight}px`;};
  follow();
  const observer=new ResizeObserver(follow);
  observer.observe(content);
  return()=>{observer.disconnect();box.style.height='';};
 },[on]);
 return <div ref={outer} data-slot="smooth-height" className={cn(on&&'overflow-hidden transition-[height] duration-280 ease-[cubic-bezier(.3,.6,.4,1)]')}>
  <div ref={inner} className="flow-root">{children}</div>
 </div>;
}
