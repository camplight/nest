// Smooth reveal for a reply the agent is still writing (spec: working row / reply drafts). The engine sends the
// draft's whole text about every 120 ms; this paces the new characters out between updates instead of dropping
// each chunk in at once. The pacing follows assistant-ui's useSmooth (0.15.31: each frame reveals the remaining
// characters over a drain window, never slower than one character per 5 ms), which cannot be reused here because
// it reads assistant-ui's message-part context. Reveals stop at word ends so half words and half markdown
// markers (`**bo`) do not flash, and React commits are capped so the Markdown is not re-parsed every frame.
import {useEffect,useRef,useState} from 'react';

export const SMOOTH_MIN_DRAIN_MS=150;
export const SMOOTH_MAX_DRAIN_MS=600;
export const SMOOTH_DEFAULT_DRAIN_MS=250;
const MAX_CHAR_INTERVAL_MS=5;
const COMMIT_MS=32;
const WORD_LOOKAHEAD=24;
// Gaps longer than this are a pause in the model's output, not the engine's send interval.
const MAX_ARRIVAL_GAP_MS=2_000;

/** How many characters `elapsedMs` reveals, with the time left over towards the next one. */
export function revealStep(shown:number,target:number,elapsedMs:number,drainMs:number):{length:number;carryMs:number}{
 const remaining=target-shown;
 if(remaining<=0)return {length:target,carryMs:0};
 const perChar=Math.min(MAX_CHAR_INTERVAL_MS,drainMs/remaining);
 const count=Math.min(remaining,Math.floor(elapsedMs/perChar));
 return {length:shown+count,carryMs:count===remaining?0:elapsedMs-count*perChar};
}

/** Extends a cut that lands inside a word to the word's end (when near), and never splits a surrogate pair. */
export function snapToWord(text:string,length:number):number{
 if(length<=0||length>=text.length)return Math.max(0,Math.min(length,text.length));
 const limit=Math.min(text.length,length+WORD_LOOKAHEAD);
 let end=length;
 while(end<limit&&!/\s/.test(text[end]))end++;
 if(end<limit||end===text.length)return end;
 const code=text.charCodeAt(length-1);
 return code>=0xd800&&code<=0xdbff?length+1:length;
}

/** The drain window: about one send interval, so a chunk finishes revealing as the next one arrives. */
export function nextDrainMs(drainMs:number,gapMs:number):number{
 if(!(gapMs>0)||gapMs>MAX_ARRIVAL_GAP_MS)return drainMs;
 const blended=drainMs*0.7+gapMs*0.3;
 return Math.min(SMOOTH_MAX_DRAIN_MS,Math.max(SMOOTH_MIN_DRAIN_MS,blended));
}

const commonPrefix=(a:string,b:string)=>{let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;return i;};

/**
 * Where the reveal continues from when the text changes: the shown text, or (a draft rewrote its tail, such as a
 * code fence turning into a placeholder) the part both share. Once the reply is stored, anything that is not a
 * plain continuation of what is shown, or that adds a block the draft only showed as a placeholder, appears at once.
 */
export function revealFrom(shown:string,text:string,streaming:boolean):number{
 if(text.startsWith(shown)){
  if(streaming)return shown.length;
  return /```|<[a-z]/i.test(text.slice(shown.length))?text.length:shown.length;
 }
 return streaming?snapBack(text,commonPrefix(shown,text)):text.length;
}

const snapBack=(text:string,length:number)=>{let end=length;while(end>0&&!/\s/.test(text[end-1]))end--;return end;};

function prefersReducedMotion():boolean{
 try{return typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches===true;}catch{return false;}
}

/** One reveal step: the text from `start` to `end` appeared at `at` (performance.now()). */
export type StreamSegment={start:number;end:number;at:number};
/** How long newly revealed text fades in; segments younger than this render with the fade class. */
export const STREAM_FADE_MS=320;

/** The segments after the shown text became `length` long: a rewind drops what is gone, growth adds a segment. */
export function addSegment(segments:readonly StreamSegment[],length:number,at:number):StreamSegment[]{
 const kept=segments.filter(segment=>segment.end<=length);
 const end=kept.at(-1)?.end??0;
 return length>end?[...kept,{start:end,end:length,at}]:kept;
}

export type SmoothText={
 text:string;
 /** The reveal steps while the message is streaming or settling, else null (render plainly). */
 segments:readonly StreamSegment[]|null;
};

/**
 * The text to render for a message. `streaming` is true while it is a live draft; `smoothed` is true for a message
 * that was ever a draft in this view, so its stored version finishes the reveal instead of jumping ahead.
 * Messages loaded from history, and every message under reduced motion, render their text unchanged.
 * Segments stay until the last one has faded in, so the last words do not pop to full strength.
 */
export function useSmoothText(text:string,streaming:boolean,smoothed:boolean):SmoothText{
 const enabled=smoothed&&!prefersReducedMotion();
 const [view,setView]=useState<{text:string;segments:readonly StreamSegment[]}>(()=>({text:enabled&&streaming?'':text,segments:[]}));
 const [settled,setSettled]=useState(false);
 // `cursor` is the paced position; `length` is what is shown, the cursor rounded up to a word end. Pacing the
 // cursor (not the shown length) keeps the word rounding from speeding the reveal up.
 const state=useRef({committed:-1,cursor:0,length:enabled&&streaming?0:text.length,target:text,carry:0,last:0,commit:0,drain:SMOOTH_DEFAULT_DRAIN_MS,arrived:0,frame:0});
 useEffect(()=>{
  const s=state.current;
  if(!enabled){window.cancelAnimationFrame(s.frame);s.frame=0;s.target=text;s.length=s.cursor=text.length;return;}
  const now=performance.now();
  const show=(length:number,at:number)=>{
   s.committed=length;
   const shown=s.target.slice(0,length);
   setView(previous=>({text:shown,segments:addSegment(previous.segments,length,at)}));
  };
  if(streaming&&s.arrived)s.drain=nextDrainMs(s.drain,now-s.arrived);
  if(streaming)s.arrived=now;
  const current=s.target.slice(0,s.length);
  s.target=text;
  s.length=enabled?revealFrom(current,text,streaming):text.length;
  s.cursor=Math.min(s.cursor,s.length);
  if(s.length>=text.length){
   window.cancelAnimationFrame(s.frame);s.frame=0;
   s.cursor=text.length;
   show(text.length,now);
   return;
  }
  if(s.length!==current.length)show(s.length,now);
  if(s.frame)return;
  s.last=now;s.carry=0;
  const tick=(time:number)=>{
   // A frame's timestamp can precede the effect that scheduled it.
   const step=revealStep(s.cursor,s.target.length,Math.max(0,time-s.last)+s.carry,s.drain);
   s.last=Math.max(s.last,time);s.carry=step.carryMs;s.cursor=step.length;
   s.length=Math.max(s.length,snapToWord(s.target,s.cursor));
   const done=s.length>=s.target.length;
   if(s.length!==s.committed&&(done||time-s.commit>=COMMIT_MS)){s.commit=time;show(s.length,performance.now());}
   s.frame=done?0:window.requestAnimationFrame(tick);
  };
  s.frame=window.requestAnimationFrame(tick);
 },[text,streaming,enabled]);
 // Clear the id too: StrictMode remounts reuse this ref, and a stale id would stop the next run from scheduling.
 useEffect(()=>()=>{const s=state.current;window.cancelAnimationFrame(s.frame);s.frame=0;},[]);
 // Once stored and fully shown, keep the segments until the last fade ends, then render plainly.
 const caughtUp=view.text===text;
 useEffect(()=>{
  if(!enabled||streaming||!caughtUp){setSettled(false);return;}
  const last=view.segments.at(-1)?.at??0;
  const timer=window.setTimeout(()=>setSettled(true),Math.max(0,last+STREAM_FADE_MS-performance.now()));
  return()=>window.clearTimeout(timer);
 },[enabled,streaming,caughtUp,view.segments]);
 if(!enabled||settled)return {text,segments:null};
 return view;
}
