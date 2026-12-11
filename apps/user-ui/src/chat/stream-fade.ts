// Newly revealed text of a streaming reply fades in (spec: reply drafts). Each reveal step is its own span for the
// whole stream, so earlier spans keep their place (React reuses them unchanged) and only new ones animate; a span
// carries the fade class only while its step is younger than STREAM_FADE_MS.
import type {Element,ElementContent,Root,RootContent,Text} from 'hast';
import {STREAM_FADE_MS,type StreamSegment} from './smooth-text';

/** Opacity only: inline spans cannot be transformed. */
export const STREAM_FADE_CLASS='animate-in fade-in duration-300 ease-out';

const fresh=(segment:StreamSegment,now:number)=>now-segment.at<STREAM_FADE_MS;
const span=(text:string,segment:StreamSegment,now:number):Element=>({
 type:'element',tagName:'span',
 properties:fresh(segment,now)?{className:STREAM_FADE_CLASS.split(' ')}:{},
 children:[{type:'text',value:text}],
});

/** Plain-text pieces by segment, for messages not rendered as Markdown. Text outside every segment has no segment. */
export function segmentPieces(text:string,segments:readonly StreamSegment[]):{text:string;segment?:StreamSegment}[]{
 const pieces:{text:string;segment?:StreamSegment}[]=[];
 let at=0;
 for(const segment of segments){
  if(segment.start>=text.length)break;
  if(segment.start>at)pieces.push({text:text.slice(at,segment.start)});
  const end=Math.min(segment.end,text.length);
  if(end>segment.start)pieces.push({text:text.slice(segment.start,end),segment});
  at=Math.max(at,end);
 }
 if(at<text.length)pieces.push({text:text.slice(at)});
 return pieces;
}

// Splits a text node at segment boundaries by its source offsets. A node whose source differs from its value
// (escapes, entities, inline code) cannot be split exactly and goes whole into the segment where it starts.
function splitText(node:Text,segments:readonly StreamSegment[],now:number):ElementContent[]{
 const start=node.position?.start.offset,end=node.position?.end.offset;
 if(start===undefined||end===undefined)return [node];
 if(end-start!==node.value.length){
  const segment=segments.find(candidate=>start>=candidate.start&&start<candidate.end);
  return segment?[span(node.value,segment,now)]:[node];
 }
 // Offsets are in the source; walk the node's own range.
 const out:ElementContent[]=[];
 let at=start;
 for(const segment of segments){
  if(segment.end<=at)continue;
  if(segment.start>=end)break;
  if(segment.start>at){out.push({type:'text',value:node.value.slice(at-start,segment.start-start)});at=segment.start;}
  const stop=Math.min(segment.end,end);
  out.push(span(node.value.slice(at-start,stop-start),segment,now));
  at=stop;
 }
 if(at<end)out.push({type:'text',value:node.value.slice(at-start)});
 return out;
}

function walk(parent:Root|Element,segments:readonly StreamSegment[],now:number):void{
 const children:(RootContent|ElementContent)[]=[];
 for(const child of parent.children){
  if(child.type==='text')children.push(...splitText(child,segments,now));
  else{
   // Code blocks render from their text through the highlighter; spans there would only cost work.
   if(child.type==='element'&&child.tagName!=='pre')walk(child,segments,now);
   children.push(child);
  }
 }
 parent.children=children as typeof parent.children;
}

/** A rehype plugin wrapping each reveal segment's text in a span (see the file comment). */
export function rehypeStreamSegments(segments:readonly StreamSegment[],now:number){
 return (tree:Root)=>{walk(tree,segments,now);};
}
