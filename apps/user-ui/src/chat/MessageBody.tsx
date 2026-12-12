// One message's parts (spec 6.5 to 6.7), each through its slot: text, demo previews, attachments, reply link, activity.
import type {ReactNode} from 'react';
import {demoArtifacts} from '../demo-artifacts';
import {MessageAttachments,MessageFiles} from './attachments-view';
import type {ChannelEventsCore} from './channel-events';
import {ReplyLink} from './ReplyLink';
import type {TimelineItem} from './timeline';
import {MousePointerClickIcon} from 'lucide-react';
import {Button} from './ui/button';
import {cn} from './ui/lib/utils';
import {MarkdownText} from './ui/MarkdownText';
import {mentionNames,splitMentions} from './mentions-highlight';
import {SecretInputForm} from './SecretInputForm';
import {actionReplySummary,messageParts,parseActionReply,type ActionReply} from './json-render';
import {JsonRenderBlock} from './JsonRenderBlock';
import {STREAM_FADE_MS,type StreamSegment} from './smooth-text';
import {segmentPieces,STREAM_FADE_CLASS} from './stream-fade';

type MessageItem=Extract<TimelineItem,{kind:'message'}>;

// Text styling after assistant-ui's thread.aui.tsx (0.15.31): agent and system text sits on the page like
// AssistantMessage's content, a human's text in UserMessage's muted bubble, kept left-aligned (spec 4.5).
// The bubble's rounded-2xl is chat.css's --radius-2xl alias (aui's 1rem --composer-radius).
// The [&_p] utilities neutralise the classic `.message p` rule (size, colour, margin) inside the chat.
const TEXT='text-base leading-relaxed text-foreground [overflow-wrap:anywhere] [&_p]:text-[length:inherit] [&_p]:leading-[inherit] [&_p]:text-inherit';
const BUBBLE='w-fit max-w-full rounded-2xl bg-bubble px-4 py-2';

// `activity` is the agent activity group that directly follows this message; it renders under the message's own parts.
// `fileTiles` (canvas flag) shows files as artifact tiles instead of the Attachments list.
// `segments` are a streaming reply's reveal steps (smooth-text.ts); its new words fade in (stream-fade.ts).
export function MessageBody({item,channelId,core,onPreviewDemo,onFocusMessage,onQuote,activity,fileTiles=false,segments}:{
 item:MessageItem;channelId:string;core:ChannelEventsCore;
 onPreviewDemo(path:string):void;onFocusMessage(eventId:string):void;onQuote():void;activity?:ReactNode;fileTiles?:boolean;
 segments?:readonly StreamSegment[]|null;
}):JSX.Element{
 const names=mentionNames(item.event.payload,item.meta.targetAgents);
 const mentioned=(value:string)=>splitMentions(value,names).map((part,index)=>
  typeof part==='string'?part:<span key={index} className="chat-mention">@{part.mention}</span>);
 const plain=(value:string,streamed?:readonly StreamSegment[]|null)=>{
  if(!streamed)return mentioned(value);
  const now=performance.now();
  return segmentPieces(value,streamed).map((piece,index)=>piece.segment
   ?<span key={index} className={now-piece.segment.at<STREAM_FADE_MS?STREAM_FADE_CLASS:undefined}>{piece.text}</span>:piece.text);
 };
 const text=(value:string,key?:number,streamed?:readonly StreamSegment[]|null)=>item.markdown
  ?<MarkdownText key={key} text={value} mentions={names} segments={streamed}/>
  :<p key={key} className="m-0 whitespace-pre-wrap">{plain(value,streamed)}</p>;
 // Only an agent's message can hold a json-render block (spec 7.7) or a secret form (spec 7.6); both act for that agent.
 const parts=messageParts(item.text,item.meta.authorKind);
 // A json-render button's message (spec 7.7) shows what was clicked; the text the agent received stays under Details.
 const reply=item.meta.authorKind==='human'?parseActionReply(item.text):null;
 return <>
  <div className={cn(TEXT,item.meta.authorKind==='human'?cn(BUBBLE,'mt-0.5',item.meta.isMine&&'max-w-[85%]'):'mt-0')}>
   {reply?<ActionReplyChip reply={reply} text={item.text}/>:parts.length===1&&parts[0].kind==='text'?text(item.text,undefined,segments):parts.map((part,index)=>part.kind==='text'?text(part.text,index)
    :part.kind==='json-render'?<JsonRenderBlock key={index} specText={part.specText} agent={item.meta.authorName} channelId={channelId} messageId={item.id}/>
    :<SecretInputForm key={index} spec={part.spec} agent={item.meta.authorName}/>)}
  </div>
  {demoArtifacts(item.text,window.location.origin).map(path=>
   <Button variant="outline" size="sm" className="demo-open me-2 mt-2 rounded-full" type="button" key={path} onClick={()=>onPreviewDemo(path)}>Preview {path.slice(6)}</Button>)}
  {item.attachments.length>0&&(fileTiles?<MessageFiles attachments={item.attachments}/>:<MessageAttachments attachments={item.attachments}/>)}
  {item.meta.inReplyTo&&<ReplyLink inReplyTo={item.meta.inReplyTo} channelId={channelId} core={core} onFocusMessage={onFocusMessage}/>}
  {activity}
 </>;
}

export function ActionReplyChip({reply,text}:{reply:ActionReply;text:string}):JSX.Element{
 return <div data-slot="action-reply" className="flex flex-col gap-1 text-sm">
  <p className="m-0 flex items-center gap-1.5 font-medium"><MousePointerClickIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>
   <span className="[overflow-wrap:anywhere]">{actionReplySummary(reply)}</span></p>
  {reply.answers.length>0&&<dl className="m-0 flex flex-col gap-0.5 ps-5.5">{reply.answers.map(([id,value])=><div key={id} className="flex min-w-0 gap-1">
   <dt className="shrink-0 text-muted-foreground">{id}:</dt><dd className="m-0 line-clamp-3 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>}
  <details className="ps-5.5 text-xs text-muted-foreground">
   <summary className="w-fit cursor-pointer select-none rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Details</summary>
   <pre className="m-0 mt-1 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-xs [overflow-wrap:anywhere]">{text}</pre>
  </details>
 </div>;
}
