// One message's parts (spec 6.5 to 6.7), each through its slot: text, interactive blocks, demo previews, attachments, reply link, activity.
import type {ReactNode} from 'react';
import {demoArtifacts} from '../demo-artifacts';
import {MessageAttachments} from './attachments-view';
import type {ChannelEventsCore} from './channel-events';
import {JsonRenderBlock} from './JsonRenderBlock';
import {hasJsonRenderBlock,splitJsonRenderMarkdown} from './json-render-markdown';
import {OrgopsSecretInput} from './OrgopsSecretInput';
import {ReplyLink} from './ReplyLink';
import {hasSecretInputBlock,splitSecretInputMarkdown} from './secret-input-markdown';
import type {TimelineItem} from './timeline';
import {Button} from './ui/button';
import {cn} from './ui/lib/utils';
import {MarkdownText} from './ui/MarkdownText';
import {mentionNames,splitMentions} from './mentions-highlight';

type MessageItem=Extract<TimelineItem,{kind:'message'}>;

// Text styling after assistant-ui's thread.aui.tsx (0.15.31): agent and system text sits on the page like
// AssistantMessage's content, a human's text in UserMessage's muted bubble, kept left-aligned (spec 4.5).
// The bubble's rounded-2xl is chat.css's --radius-2xl alias (aui's 1rem --composer-radius).
// The [&_p] utilities neutralise the classic `.message p` rule (size, colour, margin) inside the chat.
const TEXT='text-base leading-relaxed text-foreground [overflow-wrap:anywhere] [&_p]:text-[length:inherit] [&_p]:leading-[inherit] [&_p]:text-inherit';
const BUBBLE='w-fit max-w-full rounded-2xl bg-bubble px-4 py-2';

function renderRichText(text:string,markdown:boolean,names:readonly string[]):JSX.Element{
 return markdown?<MarkdownText text={text} mentions={names}/>:<p className="m-0 whitespace-pre-wrap">{splitMentions(text,names).map((part,index)=>
  typeof part==='string'?part:<span key={index} className="chat-mention">@{part.mention}</span>)}</p>;
}

// `activity` is the agent activity group that directly follows this message; it renders under the message's own parts.
export function MessageBody({item,channelId,core,username='',canPost=true,onPreviewDemo,onFocusMessage,onQuote,activity}:{
 item:MessageItem;channelId:string;core:ChannelEventsCore;username?:string;canPost?:boolean;
 onPreviewDemo(path:string):void;onFocusMessage(eventId:string):void;onQuote():void;activity?:ReactNode;
}):JSX.Element{
 const names=mentionNames(item.event.payload,item.meta.targetAgents);
 const interactive=hasJsonRenderBlock(item.text)||hasSecretInputBlock(item.text);
 const postingAgentName=item.meta.authorKind==='agent'?item.meta.authorName:'';
 return <>
  <div className={cn(TEXT,item.meta.authorKind==='human'?cn(BUBBLE,'mt-0.5',item.meta.isMine&&'max-w-[85%]'):'mt-0')}>
   {interactive?splitJsonRenderMarkdown(item.text).map((jsonPart,jsonIndex)=>
    jsonPart.kind==='json-render'
     ?<JsonRenderBlock key={`${item.id}-json-${jsonIndex}`} specText={jsonPart.specText} channelId={channelId||null} username={username} canPost={canPost} agentName={postingAgentName}/>
     :splitSecretInputMarkdown(jsonPart.text).map((secretPart,secretIndex)=>
      secretPart.kind==='secret-input'
       ?<OrgopsSecretInput key={`${item.id}-secret-${jsonIndex}-${secretIndex}`} spec={secretPart.spec} agentName={postingAgentName}/>
       :secretPart.text.trim()?<div key={`${item.id}-text-${jsonIndex}-${secretIndex}`}>{renderRichText(secretPart.text,item.markdown,names)}</div>:null)
   ):renderRichText(item.text,item.markdown,names)}
  </div>
  {demoArtifacts(item.text,window.location.origin).map(path=>
   <Button variant="outline" size="sm" className="demo-open me-2 mt-2 rounded-full" type="button" key={path} onClick={()=>onPreviewDemo(path)}>Preview {path.slice(6)}</Button>)}
  {item.attachments.length>0&&<MessageAttachments attachments={item.attachments}/>}
  {item.meta.inReplyTo&&<ReplyLink inReplyTo={item.meta.inReplyTo} channelId={channelId} core={core} onFocusMessage={onFocusMessage}/>}
  {activity}
 </>;
}
