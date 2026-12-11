// The channel thread on assistant-ui (spec 6.2 to 6.5, 6.13 to 6.17, 7.1.2, 7.1.3, 8.1 to 8.5). Our store and converter
// stay the source of truth: assistant-ui gets one message per timeline item and never owns, edits or sends anything.
import {createContext,useCallback,useContext,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type Ref} from 'react';
import {foldAgentTimeline} from './agent-folds';
import {ArrowDownIcon,ChevronRightIcon} from 'lucide-react';
import {appRedaction,type AppRedaction} from '../activity';
import {TurnActivity} from '../components/TurnActivity';
import {AgentAvatar} from '../components/AgentAvatar';
import type {Agent,EventRow} from '../types';
import {createPortal} from 'react-dom';
import {AssistantRuntimeProvider,ThreadPrimitive,useAuiState,useExternalStoreRuntime,useThreadViewportStore} from './aui';
import type {ChannelEventsCore,ChannelEventsSnapshot} from './channel-events';
import {serverClock} from '../server-clock';
import {ChatAppsHere,useAppHistory,useServerTick,withAppHistory} from './AppsHere';
import {appFilterStays,filterTimelineByApp,latestOwnMessageId} from './filter-app';
import {filterTimelineByParticipant,keepsParticipantAfterOwnMessage,participantFilterStays,participantHasLines,showsParticipantFilter,toFilterParticipants,type Participant} from './filter-participant';
import {ParticipantFilterButton,ParticipantFilterLine} from './ParticipantFilter';
import {ExportButton} from './ExportButton';
import {ChatHeaderSlotsContext,ChatSetupSlotsContext} from './header-slots';
import {formatDay,formatTime} from './format';
import {MessageActions} from './MessageActions';
import {MessageBody} from './MessageBody';
import type {ReplyTarget} from './quote-types';
import {SelectionQuote} from './SelectionQuote';
import {attachesTo,buildTimeline,dayKey,upsertEvents,isContinuation,isTraceEvent,newestTimelineAt,replyNudgeLine,toThreadMessage,type ChatMeta,type TimelineItem,type Unanswered} from './timeline';
import {Button} from './ui/button';
import {DaySeparator} from './ui/day-separator';
import {cn} from './ui/lib/utils';
import {ChatPortalProvider} from './ui/portal';
import {activeTurns,type WorkingTurn} from './working';
import {WorkingRow} from './WorkingRow';
import {isServiceAgent,useServiceAgent} from '../canvas/useFlows';
import {ForkIcon} from '../canvas/Links';
import {freshReplies,repliesDuringTurn,workingTurnsAfter} from './working-placement';
import {isReplyDraftEvent,replyDraftEvents,type VisibleReplyDraft} from './reply-drafts';
import {useSmoothText} from './smooth-text';
import {holdHeight,leftRowHeight,RISE,SmoothHeight} from './motion';
import {ReplyRing} from './ReplyRing';
import {messageExcerpt,messagePlainText,parseActionReply} from './json-render';
import './chat.css';

export type ChatThreadProps={
 snapshot:ChannelEventsSnapshot;core:ChannelEventsCore;currentUsername:string;agents:Agent[];
 focusedMessageId:string|null;isConversationEmpty:boolean;
 onPreviewDemo(path:string):void;onQuote(target:ReplyTarget,quotedText:string):void;footer?:ReactNode;headerActions?:ReactNode;
 /** Settings: before headerActions in the thread's own row, or in a host's More menu (ChatHeaderSlotsContext). */
 headerMore?:ReactNode;
 /** The chat's state (the Archived tag), first in the thread's own row; a host with header slots shows its own. */
 headerStatus?:ReactNode;
 channelLabel:string;wrappedAgents?:string[];onFocusMessage(eventId:string):void;handle?:Ref<ChatThreadHandle>;
 /** The chat's only agent, if it has exactly one. */
 soleAgent?:string|null;
 /** Phase 2 (canvas flag): the Apps here bar, the wrapped-agent line, app-call titles and redaction, and file tiles in messages. */
 appActivity?:boolean;
 /** The open canvas chat only: who is in the chat, for the participant filter chips (the service agent is left out here). */
 participants?:{subscriberType:string;subscriberId:string}[];
 /** Phase 3 (canvas flag and flows set up only, R20): Fork from here on messages, and a chip under each forked message. */
 flows?:ChatFlows;
 /** Replies the agents are writing right now; each shows as its message until the stored one replaces it in place. */
 replyDrafts?:readonly VisibleReplyDraft[];
};
/** Forks in the thread: the service agent (its messages never fork), each forked message's fork by event id, and the actions. */
export type ChatFlows={serviceAgent:string;forks:ReadonlyMap<string,{channelId:string;title:string}>;onFork(item:ChatMessageItem):void;onOpenChat(channelId:string):void};
export type ChatMessageItem=Extract<TimelineItem,{kind:'message'}>;
// What the page may ask of the thread: after a send it follows the new message down (the viewport is the thread's own).
export type ChatThreadHandle={scrollToBottom():void};
type MessageItem=Extract<TimelineItem,{kind:'message'}>;
type ActivityItem=Extract<TimelineItem,{kind:'activity'}>;
type ThreadView={folding:ReturnType<typeof foldAgentTimeline>;toggleFold(id:string):void;byId:ReadonlyMap<string,TimelineItem>;turns:readonly WorkingTurn[];answered:ReadonlyMap<string,string>;drafting:ReadonlyMap<string,string>;settling:ReadonlySet<string>;props:ChatThreadProps;apps:AppRedaction|null;focused(eventId:string):void};

// Ported from classic isMessagesPanelNearBottom.
const NEAR_BOTTOM_PX=80;
const FAR_FROM_BOTTOM_PX=240;
const AUTO_LOAD_PX=120;
const NO_AGENTS:string[]=[];
const NO_ERROR=()=>Promise.reject(new Error('The Nest composer sends messages'));

// Author branch: agents get their portrait, humans their initials, system sources nothing.
export function authorAvatar(meta:ChatMeta):JSX.Element|null{
 if(meta.authorKind==='agent')return <AgentAvatar name={meta.authorName} size={32}/>;
 if(meta.authorKind==='human')return <span className="message-human-avatar grid size-8 place-items-center rounded-full border border-border bg-muted text-[11px] font-semibold leading-none text-foreground" aria-hidden="true">{meta.authorName.trim().slice(0,2).toUpperCase()}</span>;
 return null;
}
// Continuation branch: avatar and name only on the first message of a run (spec 7.1.2).
export function showsAuthor(previous:TimelineItem|undefined,item:TimelineItem):boolean{
 return !isContinuation(previous,item);
}
// Highlight branch: the deep-linked message is focusable and highlighted.
export function isHighlighted(item:TimelineItem,focusedMessageId:string|null):boolean{
 return focusedMessageId!==null&&item.id===focusedMessageId;
}
// New-content branch: "New messages below" only for content newer than any shown before, while scrolled up (spec 6.13).
export function arrivedWhileAway(previousNewest:number|null,newest:number,nearBottom:boolean):boolean{
 return previousNewest!==null&&newest>previousNewest&&!nearBottom;
}

const distanceFromBottom=(panel:HTMLElement)=>panel.scrollHeight-panel.scrollTop-panel.clientHeight;
const dayLabel=formatDay;

const ThreadContext=createContext<ThreadView|null>(null);

// The look follows assistant-ui's thread.aui.tsx at @assistant-ui/react@0.15.31 (message roots, load-earlier button,
// scroll-to-bottom button, welcome and history skeleton), laid out left-aligned with an avatar gutter (spec 4.5).
// Utilities are important in chat.css, so they win over the classic rules still bound to .message and .messages-panel.
// Run spacing sits below an item, chosen by its successor, so a prepend that turns the old first message into a
// continuation never moves that message (the viewport restores scrollTop from the content above it).
// Messages carry no bottom padding, so these margins are the whole gap: a small one between authors, tight within a run.
const spaceAfter=(item:TimelineItem,next:TimelineItem|undefined)=>
 !next?'mb-0':item.kind!=='message'||next.kind!=='message'?'mb-3':isContinuation(item,next)?'mb-0.5':'mb-3';
// The classic rgba backgrounds of .trace-group-agent and -system read as a grey bar in dark mode; token-themed here.
// Chips line up with the message text: no box or inset around the group (the classic .trace-group padding is reset).
const ACTIVITY_RESET='[&>article]:bg-transparent [&>article]:p-0 [&>article]:rounded-none [&>article]:max-w-none';
const ACTIVITY_SLOT=cn('w-full self-start ps-12',ACTIVITY_RESET);
const ACTIVITY_IN_MESSAGE=cn('mt-1',ACTIVITY_RESET);
const SHELL='group relative flex w-full max-w-none min-w-0 gap-3 self-start rounded-xl border-0 bg-transparent px-2 py-0 shadow-none animate-in fade-in duration-150 has-[[data-slot=message-focus]:focus-visible]:ring-2 has-[[data-slot=message-focus]:focus-visible]:ring-ring';
// A draft that takes its working row's place keeps still: the avatar and name stay where the row showed them.
const SHELL_STILL=SHELL.replace(' animate-in fade-in duration-150','');
// The content column is the message's Tab stop (spec 7.2): focus in it reveals the actions through group-focus-within,
// and they are the next stops. The article itself stays unfocusable except as a deep-link target. The bar is 16 px
// icons beside the time on the header line (or absolute at a follow-up line's top edge), so showing it never moves content.
const COLUMN='relative min-w-0 flex-1 pb-0 outline-none';
// The current user's own messages sit on the right like a chat app's: no avatar or name, the bubble and its actions
// right-aligned (the operator's call, superseding spec 4.5's left-aligned layout).
const MINE_COLUMN='flex flex-col items-end';
// The mock's `.fork-btn` (absolute, 6 px in, shown on hover and keyboard focus within) and `.msg .forked` chip.
const FORK_BUTTON='fork-btn absolute top-1.5 z-20 flex items-center gap-[5px] rounded-lg border border-border bg-card px-2 py-[3px] text-[11.5px] leading-4 font-normal text-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [&_svg]:size-3';
const FORKED='forked mt-1.5 inline-flex max-w-full cursor-pointer items-center gap-[5px] rounded-lg border border-[color-mix(in_srgb,var(--nest-accent)_30%,var(--nest-border))] px-2 py-[3px] text-xs leading-4 text-(--nest-accent) hover:bg-muted [&_svg]:size-3 [&_svg]:shrink-0';

function MessageShell({item,previous,view,spacing,activity}:{item:MessageItem;previous?:TimelineItem;view:ThreadView;spacing:string;activity?:ActivityItem}){
 const {meta}=item,{props}=view;
 const highlighted=isHighlighted(item,props.focusedMessageId);
 const author=showsAuthor(previous,item);
 const mine=meta.isMine&&meta.authorKind==='human';
 // A continuation's time floats right of its first line, in the same column as the time in an author line.
 // The time follows the author's name; a continuation (no name line) shows it in the avatar gutter on hover.
 const time=<time className={cn('shrink-0 whitespace-nowrap text-xs font-normal leading-4 text-muted-foreground tabular-nums',!author&&!mine&&'block pt-1 text-end text-[10px] leading-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100')}
  dateTime={new Date(meta.displayAt).toISOString()}>{formatTime(meta.displayAt)}</time>;
 const quote=()=>{const text=meta.authorKind==='human'&&parseActionReply(item.text)?messageExcerpt(item):messagePlainText(item);props.onQuote({eventId:item.id,author:meta.authorName,excerpt:messageExcerpt(item)},text);};
 // Beside the time on a header line; a follow-up line (no header) shows them at its top edge on the empty side.
 // A reply still being written has no actions yet: its text and id are not stored until it is posted.
 const draft=isReplyDraftEvent(item.event);
 const actions=(placement:string)=>draft?null:<MessageActions item={item} onQuote={quote} className={placement}/>;
 // A reply seen as a draft keeps revealing smoothly after it is stored, from the same element (same id).
 const streamed=useRef(draft);
 if(draft)streamed.current=true;
 // Mounted as a draft while the agent's turn was working: it replaces the working row in place.
 const handoff=useRef<boolean|null>(null);
 handoff.current??=draft&&view.turns.some(turn=>turn.agent===meta.authorName&&!turn.interrupted);
 const smooth=useSmoothText(item.text,draft,streamed.current);
 const body=useMemo(()=>smooth.text===item.text?item:{...item,text:smooth.text},[item,smooth.text]);
 const ref=useRef<HTMLElement|null>(null);
 const releaseHeight=useRef<(()=>void)|null>(null);
 useLayoutEffect(()=>{
  const height=handoff.current?leftRowHeight(meta.authorName):undefined;
  if(height&&ref.current)releaseHeight.current=holdHeight(ref.current,height);
 },[]);
 const settled=smooth.segments===null;
 useEffect(()=>{if(settled){releaseHeight.current?.();releaseHeight.current=null;}},[settled]);
 // Deep link: centre and focus the target in the commit that renders it; a re-focus toggles highlighted and runs again.
 useLayoutEffect(()=>{
  const node=ref.current;
  if(!highlighted||!node)return;
  const reveal=()=>{node.scrollIntoView({block:'center'});node.focus({preventScroll:true});};
  reveal();
  view.focused(item.id);
  const frame=window.requestAnimationFrame(reveal);
  return()=>window.cancelAnimationFrame(frame);
 },[highlighted]);
 // Forks (Phase 3): never from the service agent's own messages; a forked message shows a chip that opens its fork.
 const flows=props.flows;
 const fork=Boolean(flows)&&!(meta.authorKind==='agent'&&meta.authorName===flows!.serviceAgent);
 const forked=flows?.forks.get(meta.eventId);
 // A Switchyard line (the mock's `.msg.src`): `↳` in the avatar gutter and its first line in muted italics, then the
 // rest as an ordinary body with its files. No author line, portrait or `To @…` line: it is a note of what moved, not a voice.
 if(item.switchyard!==undefined)return <article ref={ref} id={`message-${item.id}`} data-message-id={item.id} tabIndex={highlighted?-1:undefined}
  className={cn('message message-src',SHELL,spacing,highlighted&&'message-highlight bg-accent/40 ring-2 ring-ring')}>
  <div className="w-8 shrink-0 pt-0.5 text-center text-sm leading-5 text-muted-foreground" aria-hidden="true">↳</div>
  <div data-slot="message-focus" tabIndex={0} role="group" aria-label={`${meta.authorName}, ${formatTime(meta.displayAt)}`} className={COLUMN}>
   {actions('absolute top-0 end-0 z-10')}
   <p className="message-src-line m-0 pe-12 text-[13.5px] italic leading-5 text-muted-foreground [font-synthesis:style] [overflow-wrap:anywhere]">{item.switchyard}</p>
   {item.text||item.attachments.length?<MessageBody item={item} channelId={props.snapshot.channelId??''} core={props.core} onPreviewDemo={props.onPreviewDemo}
    onFocusMessage={props.onFocusMessage} onQuote={quote} fileTiles={props.appActivity}/>:null}
  </div>
 </article>;
 // A reply streamed in this view grows smoothly and fades its new words in; history renders as before.
 const messageBody=<MessageBody item={body} segments={smooth.segments} channelId={props.snapshot.channelId??''} core={props.core} onPreviewDemo={props.onPreviewDemo}
  onFocusMessage={props.onFocusMessage} onQuote={quote} fileTiles={props.appActivity}
  activity={activity&&<div data-aui-quote-selectable="false" className={ACTIVITY_IN_MESSAGE}>
   <TurnActivity events={activity.events} tone={activity.tone} formatTime={formatTime} apps={view.apps}/>
  </div>}/>;
 return <article ref={ref} id={`message-${item.id}`} data-message-id={item.id} tabIndex={highlighted?-1:undefined}
  {...(draft?{'data-reply-draft':'','data-aui-quote-selectable':'false','aria-busy':true}:{})}
  className={cn('message',`message-${meta.authorKind}`,handoff.current?SHELL_STILL:SHELL,spacing,highlighted&&'message-highlight bg-accent/40 ring-2 ring-ring',
   draft&&!handoff.current&&RISE)}>
  {!mine&&<div className="w-8 shrink-0 pt-0.5">{author?(activity&&meta.authorKind==='agent'
   ?<ReplyRing agent={meta.authorName} events={activity.events}>{authorAvatar(meta)}</ReplyRing>:authorAvatar(meta)):time}</div>}
  <div data-slot="message-focus" tabIndex={0} role="group" aria-label={`${meta.authorName}, ${formatTime(meta.displayAt)}`} className={cn(COLUMN,mine&&MINE_COLUMN)}>
   {mine?(author?<div className="flex items-center justify-end gap-2">{actions('')}{time}</div>:actions(cn('absolute top-0 z-10',fork?'start-34':'start-0'))):author?<div className="flex min-w-0 items-center gap-2">
    <strong className="message-author min-w-0 text-sm font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{meta.authorName}</strong>
    {time}
    {actions('')}
   </div>:actions(cn('absolute top-0 z-10',fork?'end-34':'end-0'))}
   {meta.targetAgents.length>0&&<span className="message-target mt-0.5 mb-0 block text-xs text-muted-foreground">To {meta.targetAgents.map(name=>'@'+name).join(', ')}</span>}
   {streamed.current?<SmoothHeight active={smooth.segments!==null}>{messageBody}</SmoothHeight>:messageBody}
   {forked&&<button type="button" className={FORKED} title={`Open the fork ${forked.title}`} onClick={()=>flows!.onOpenChat(forked.channelId)}><ForkIcon/>{forked.title}</button>}
  </div>
  {/* The mock's fork-btn: top right on hover or keyboard focus within (top left on your own messages, whose time is on the right). */}
  {fork&&<button type="button" className={cn(FORK_BUTTON,mine?'start-1.5':'end-1.5')} onClick={()=>flows!.onFork(item)}><ForkIcon/>Fork from here</button>}
 </article>;
}

// A finished turn that did not answer the person waiting for it: the agent's row, so it reads as the agent's turn
// (avatar, name, time), with what it said about ending and the turn's Details underneath.
function UnansweredRow({item,unanswered,spacing}:{item:ActivityItem;unanswered:Unanswered;spacing:string}){
 const time=formatTime(unanswered.at);
 return <article id={`message-${item.id}`} data-message-id={item.id} data-aui-quote-selectable="false" className={cn('message message-agent message-unanswered',SHELL,spacing)}>
  <div className="w-8 shrink-0 pt-0.5"><AgentAvatar name={unanswered.agent} size={32}/></div>
  <div data-slot="message-focus" tabIndex={0} role="group" aria-label={`${unanswered.agent}, ${time}`} className={COLUMN}>
   <div className="flex min-w-0 items-center gap-2">
    <strong className="message-author min-w-0 text-sm font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{unanswered.agent}</strong>
    <time className="shrink-0 whitespace-nowrap text-xs font-normal leading-4 text-muted-foreground tabular-nums" dateTime={new Date(unanswered.at).toISOString()}>{time}</time>
   </div>
   <p className="m-0 text-sm italic text-muted-foreground">Ended without replying</p>
   {unanswered.reason&&<p className="m-0 mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">It said: “{unanswered.reason}”</p>}
   <div className={ACTIVITY_IN_MESSAGE}><TurnActivity events={item.events} tone={item.tone} formatTime={formatTime}/></div>
  </div>
 </article>;
}

// Neighbours come from the runtime's list, so separators, grouping and markers change in the commit that renders
// the runtime's new messages, never one commit early (a prepend would shift the reader before it is anchored).
function ThreadItem(){
 const id=useAuiState(state=>state.message.id);
 const [previousId,nextId,afterNextId]=useAuiState(useCallback((state:{thread:{messages:readonly {id:string}[]}})=>{
  const messages=state.thread.messages,index=messages.findIndex(message=>message.id===id);
  return `${messages[index-1]?.id??''}\n${messages[index+1]?.id??''}\n${messages[index+2]?.id??''}`;
 },[id])).split('\n');
 const view=useContext(ThreadContext);
 // An agent's working row gives way to its draft only once the runtime renders the draft (a commit after our
 // state), so there is no frame with neither and the thread does not drop and jump back.
 const draftKey=view?[...view.drafting.values()].join('\n'):'';
 const renderedDrafts=useAuiState(useCallback((state:{thread:{messages:readonly {id:string}[]}})=>{
  if(!draftKey)return '';
  const ids=new Set(state.thread.messages.map(message=>message.id));
  return draftKey.split('\n').filter(draft=>ids.has(draft)).join('\n');
 },[draftKey]));
 const item=view?.byId.get(id);
 if(!view||!item)return null;
 const previous=previousId?view.byId.get(previousId):undefined,next=nextId?view.byId.get(nextId):undefined;
 const foldControl=view.folding.controls.get(id);
 const rendered=new Set(renderedDrafts?renderedDrafts.split('\n'):[]);
 const hidden={has:(agent:string)=>{const draft=view.drafting.get(agent);return view.settling.has(agent)||(draft!==undefined&&rendered.has(draft));}};
 const newDay=!previous||dayKey(previous.meta.displayAt)!==dayKey(item.meta.displayAt);
 return <>
  {newDay&&<DaySeparator className="my-4 px-2" label={dayLabel(item.meta.displayAt)}/>}
  {foldControl&&<Button variant="ghost" size="sm" className="agent-message-fold mb-3 h-auto min-h-11 self-start max-w-full gap-3 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2 whitespace-normal text-start text-muted-foreground"
   aria-label={`${foldControl.expanded?'Hide':'Show'} ${foldControl.fold.messageIds.length-1} earlier agent messages`}
   aria-describedby={`fold-participants-${foldControl.fold.id}`} title={`Participants: ${foldControl.fold.agentNames.join(', ')}`} aria-expanded={foldControl.expanded} onClick={()=>view.toggleFold(foldControl.fold.id)}>
   <span className="flex shrink-0 -space-x-2" aria-hidden="true">
    {foldControl.fold.agentNames.slice(0,3).map(name=><span key={name} title={name} className="rounded-full ring-2 ring-background"><AgentAvatar name={name} size={24}/></span>)}
    {foldControl.fold.agentNames.length>3&&<span className="grid size-6 place-items-center rounded-full bg-muted text-[10px] font-semibold ring-2 ring-background">+{foldControl.fold.agentNames.length-3}</span>}
   </span>
   <span className="min-w-0 flex-1">
    <span className="block truncate text-xs font-medium text-foreground" title={foldControl.fold.agentNames.join(', ')}>{foldControl.fold.agentNames.slice(0,3).join(', ')}{foldControl.fold.agentNames.length>3?` +${foldControl.fold.agentNames.length-3}`:''}</span>
    <span className="block text-xs">{foldControl.expanded?'Hide': 'Show'} {foldControl.fold.messageIds.length-1} earlier agent messages</span>
   </span>
   <span id={`fold-participants-${foldControl.fold.id}`} className="sr-only">Participants: {foldControl.fold.agentNames.join(', ')}</span>
   <ChevronRightIcon aria-hidden="true" className={cn('size-4 shrink-0',foldControl.expanded&&'rotate-90')}/>
  </Button>}
  {item.kind==='message'&&replyNudgeLine(item.event)?
   <p id={`message-${item.id}`} data-message-id={item.id} role="note" className={cn('my-1 self-center px-2 text-center text-xs text-muted-foreground',spaceAfter(item,next))}>
    {replyNudgeLine(item.event)} <time dateTime={new Date(item.meta.displayAt).toISOString()}>{formatTime(item.meta.displayAt)}</time>
   </p>:
   item.kind==='message'?(attachesTo(item,next)?
    <MessageShell item={item} previous={previous} view={view} activity={next as ActivityItem}
     spacing={spaceAfter(next as ActivityItem,afterNextId?view.byId.get(afterNextId):undefined)}/>:
    <MessageShell item={item} previous={previous} view={view} spacing={spaceAfter(item,next)}/>):
   attachesTo(previous,item)?null:
   item.unanswered?<UnansweredRow item={item} unanswered={item.unanswered} spacing={spaceAfter(item,next)}/>:
   <div data-aui-quote-selectable="false" className={cn(ACTIVITY_SLOT,spaceAfter(item,next))}>
    <TurnActivity events={item.events} tone={item.tone} formatTime={formatTime} standalone apps={view.apps}/>
   </div>}
  {workingTurnsAfter(view.turns,item.id,!next,{redirects:view.folding.redirects,loaded:view.byId,answered:view.answered,hidden}).map(turn=>
   <WorkingRow key={turn.agent} turn={turn} activityUnavailable={view.props.snapshot.activityUnavailable} events={view.props.snapshot.events}
    onReview={()=>view.props.onFocusMessage(turn.triggerEventId)}/>)}
  {item.meta.detached&&next&&!next.meta.detached&&<div data-slot="detached-marker" className="my-3 self-center rounded-full bg-muted/70 px-3 py-1 text-xs text-muted-foreground">Earlier messages not loaded</div>}
 </>;
}
const MESSAGE_COMPONENTS={Message:ThreadItem};

// Hands ChatThread the viewport's scroll-to-bottom, which only components inside the viewport can reach.
function ViewportScroll({target}:{target:{current:(()=>void)|null}}){
 const store=useThreadViewportStore();
 useEffect(()=>{
  target.current=()=>store.getState().scrollToBottom({behavior:'instant'});
  return()=>{target.current=null;};
 },[store,target]);
 return null;
}

// Reads hasEarlier from the runtime, so the button leaves in the same commit as the prepended messages arrive.
// While loading it stays a disabled hit target (the copied Button would pass pointer events through to the panel).
function LoadOlderButton({loadingOlder,onClick}:{loadingOlder:boolean;onClick():void}){
 const hasEarlier=useAuiState(state=>state.thread.hasEarlier);
 if(!hasEarlier)return null;
 return <Button variant="ghost" size="sm" className="mb-6 shrink-0 self-center rounded-full text-muted-foreground disabled:pointer-events-auto disabled:cursor-not-allowed" disabled={loadingOlder} onClick={onClick}>
  <span className={cn(loadingOlder&&'animate-pulse')}>{loadingOlder?'Loading previous messages...':'Load previous messages'}</span>
 </Button>;
}

// Loading: thread.aui.tsx's ThreadHistorySkeleton, left-aligned, under the visible status text.
function ThreadLoading(){
 return <div role="status" className="flex flex-col gap-6 px-2 pt-2 animate-in fade-in fill-mode-both [animation-delay:150ms] [animation-duration:200ms]">
  <strong className="text-sm font-medium text-muted-foreground">Loading messages...</strong>
  {[['w-11/12','w-4/5','w-3/5'],['w-10/12','w-2/3']].map((lines,index)=><div key={index} className="flex gap-3">
   <span className="size-8 shrink-0 animate-pulse rounded-full bg-accent"/>
   <div className="flex flex-1 flex-col gap-2 pt-1">{lines.map(width=><span key={width} className={cn('h-4 animate-pulse rounded-md bg-accent',width)}/>)}</div>
  </div>)}
 </div>;
}

// Empty: thread.aui.tsx's welcome and the registry's empty-state greeting.
function ThreadEmpty(){
 return <div className="my-auto flex flex-col items-center gap-2 px-4 py-10 text-center">
  <strong className="text-2xl font-medium tracking-tight text-foreground animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-200">No messages yet</strong>
  <p className="m-0 text-sm text-muted-foreground">Send a short update or request to start the conversation.</p>
 </div>;
}

/** A turn usually ends within milliseconds of its reply; until then the agent's working row stays hidden. */
const REPLY_SETTLE_MS=1500;
function useSettlingAgents(replies:ReadonlyMap<string,string>,loaded:boolean):ReadonlySet<string>{
 const seen=useRef<ReadonlyMap<string,string>|null>(null);
 const timers=useRef(new Map<string,number>());
 const [settling,setSettling]=useState<ReadonlySet<string>>(()=>new Set());
 // Before paint, so the row never shows for a frame between the reply and the turn's end.
 useLayoutEffect(()=>{
  const step=freshReplies(seen.current,replies,loaded);
  seen.current=step.seen;
  const fresh=step.fresh;
  if(fresh.length===0)return;
  setSettling(previous=>new Set([...previous,...fresh]));
  for(const agent of fresh){
   window.clearTimeout(timers.current.get(agent));
   timers.current.set(agent,window.setTimeout(()=>{
    timers.current.delete(agent);
    setSettling(previous=>{const next=new Set(previous);next.delete(agent);return next;});
   },REPLY_SETTLE_MS));
  }
 },[replies,loaded]);
 useEffect(()=>()=>{for(const timer of timers.current.values())window.clearTimeout(timer);},[]);
 return settling;
}

export function ChatThread(props:ChatThreadProps):JSX.Element{
 const {snapshot,core,currentUsername,focusedMessageId}=props;
 // A host with its own header (the canvas sheet) takes Huddle, Sharing and Export; the thread then has no header row.
 const slots=useContext(ChatHeaderSlotsContext);
 const setupSlots=useContext(ChatSetupSlotsContext);
 const previousItems=useRef<TimelineItem[]>([]);
 const serviceAgent=useServiceAgent();
 // Scheduled runs (the canvas flag, R20): due triggers become `↳` lines; one booked for later stays out until it is due.
 const scheduledRuns=props.appActivity===true;
 // Live drafts join the timeline as the messages they will become (same id), so a stored reply updates in place.
 const timelineEvents=useMemo(()=>{
  const drafts=props.replyDrafts&&snapshot.channelId?replyDraftEvents(props.replyDrafts,snapshot.events,snapshot.channelId):[];
  return drafts.length?upsertEvents(snapshot.events,drafts):snapshot.events;
 },[snapshot.events,snapshot.channelId,props.replyDrafts]);
 const items=useMemo(()=>{
  const next=buildTimeline(timelineEvents,{currentUsername,detachedIds:snapshot.detachedIds,serviceAgent,soleAgent:props.soleAgent,
   ...(scheduledRuns?{scheduledRuns:{now:serverClock.serverNow()}}:{})},previousItems.current);
  previousItems.current=next;
  return next;
 },[timelineEvents,snapshot.detachedIds,currentUsername,serviceAgent,scheduledRuns,props.soleAgent]);
 // Each active turn's row follows its trigger message, or the last item when the trigger is not loaded (spec 7.5.1).
 const turns=useMemo(()=>activeTurns(snapshot.events,props.agents,snapshot.agentStarts),[snapshot.events,props.agents,snapshot.agentStarts]);
 // A deep-link focus is pending until it scrolled into view and the reader then scrolled themselves (spec 8.5).
 const focusedRef=useRef<string|null>(null);
 const focused=useCallback((eventId:string)=>{focusedRef.current=eventId;},[]);
 // App calls and their processes are linked across the whole loaded window, not one activity group.
 // A tick re-reads the server clock while a call runs, so one stuck for 10 minutes turns failed in a quiet chat.
 const [tick,setTick]=useState(0);
 const apps=useMemo(()=>props.appActivity?appRedaction(snapshot.events,serverClock.serverNow()):null,[props.appActivity,snapshot.events,tick]);
 useServerTick(!!apps&&[...apps.lines.values()].some(call=>call.state==='running'),serverClock,setTick);
 const [expandedFolds,setExpandedFolds]=useState<ReadonlySet<string>>(new Set());
 useEffect(()=>setExpandedFolds(new Set()),[snapshot.channelId]);
 // Apps here counts the chat's app history (its newest 1000 tool events) with what is loaded, not only the loaded pages.
 const appHistory=useAppHistory(props.appActivity?props.core.appHistory:null,snapshot.channelId);
 const appEvents=useMemo(()=>withAppHistory(appHistory,snapshot.events),[appHistory,snapshot.events]);
 // The Apps here filter (only where that bar shows): one app per open chat, not saved, cleared when the chat changes.
 const [appFilter,setAppFilter]=useState<string|null>(null);
 useEffect(()=>setAppFilter(null),[snapshot.channelId]);
 // Sending a message clears the filter (it would hide the message); so does an app with no calls left in the chat's app history.
 const ownId=useMemo(()=>latestOwnMessageId(snapshot.events,currentUsername),[snapshot.events,currentUsername]);
 const ownRef=useRef(ownId);
 const activeFilter=appFilterStays(appFilter,appEvents)?appFilter:null;
 useEffect(()=>{if(appFilter!==null&&activeFilter===null)setAppFilter(null);},[appFilter,activeFilter]);
 // The participant filter (open canvas chat only): one person or agent, not saved, cleared when the chat changes; it combines with the app filter.
 const people=useMemo(()=>toFilterParticipants(props.participants??[],serviceAgent),[props.participants,serviceAgent]);
 const [personFilter,setPersonFilter]=useState<Participant|null>(null);
 useEffect(()=>setPersonFilter(null),[snapshot.channelId]);
 // Sending clears the app filter, and the participant filter unless it is the signed-in person.
 useEffect(()=>{if(ownRef.current!==ownId){ownRef.current=ownId;setAppFilter(null);setPersonFilter(current=>keepsParticipantAfterOwnMessage(current,currentUsername)?current:null);}},[ownId,currentUsername]);
 // The app filter applies first: a person chip must have lines in what the app filter leaves.
 const appItems=useMemo(()=>props.appActivity?filterTimelineByApp(items,activeFilter):items,[items,activeFilter,props.appActivity]);
 const activePerson=showsParticipantFilter(people)&&participantFilterStays(personFilter,people,appItems)?personFilter:null;
 useEffect(()=>{if(personFilter!==null&&activePerson===null)setPersonFilter(null);},[personFilter,activePerson]);
 const personHasLines=useCallback((who:Participant)=>participantHasLines(appItems,who),[appItems]);
 const shown=useMemo(()=>filterTimelineByParticipant(appItems,activePerson),[appItems,activePerson]);
 const folding=useMemo(()=>foldAgentTimeline(shown,expandedFolds,focusedMessageId),[shown,expandedFolds,focusedMessageId]);
 const toggleFold=useCallback((id:string)=>{
  const control=[...folding.controls.values()].find(value=>value.fold.id===id);
  if(control?.expanded&&focusedMessageId&&control.fold.hiddenIds.includes(focusedMessageId))props.onFocusMessage(control.fold.latestId);
  setExpandedFolds(previous=>{const next=new Set(previous);if(control?.expanded)next.delete(id);else next.add(id);return next;});
 },[folding,focusedMessageId,props.onFocusMessage]);
 const answered=useMemo(()=>repliesDuringTurn(turns,snapshot.events),[turns,snapshot.events]);
 // The draft message stands in for its agent's working row, and a row does not flash back in the moment
 // between a reply and the end of its turn: it returns only if the turn keeps working.
 const settling=useSettlingAgents(answered,!snapshot.loading);
 const drafting=useMemo(()=>new Map(timelineEvents.filter(isReplyDraftEvent).map(event=>[event.source.slice(6),event.id])),[timelineEvents]);
 const view=useMemo<ThreadView>(()=>({byId:new Map(folding.items.map(item=>[item.id,item])),turns,answered,drafting,settling,props,apps,focused,folding,toggleFold}),[folding,turns,answered,drafting,settling,props,apps,focused,toggleFold]);
 const runtime=useExternalStoreRuntime({
  messages:folding.items,convertMessage:toThreadMessage,isRunning:false,onNew:NO_ERROR,
  hasEarlier:snapshot.hasOlder,onLoadEarlier:()=>core.loadOlder(),
 });

 const panelRef=useRef<HTMLDivElement|null>(null);
 const snapshotRef=useRef(snapshot);snapshotRef.current=snapshot;
 const nearBottomRef=useRef(true);
 const [farFromBottom,setFarFromBottom]=useState(false);
 // Messages scrolled under the header actions: show where the toolbar ends.
 const [scrolled,setScrolled]=useState(false);
 const [hasNew,setHasNew]=useState(false);
 const [focusPending,setFocusPending]=useState(focusedMessageId!==null);
 const focusPendingRef=useRef(focusPending);focusPendingRef.current=focusPending;

 // Scrolling through the viewport (not the element) also resumes its follow: assistant-ui pauses following when a
 // disclosure in a message opens (Details) and resumes only on the reader's own scroll gesture, so a direct
 // scrollTo left later growth (the reply to the message just sent) unfollowed below the fold.
 const viewportScroll=useRef<(()=>void)|null>(null);
 const scrollToBottom=useCallback(()=>{
  const panel=panelRef.current;
  if(!panel)return;
  const toBottom=()=>viewportScroll.current?viewportScroll.current():panel.scrollTo({top:panel.scrollHeight,behavior:'instant'});
  toBottom();
  // The runtime renders new messages a commit later; follow them there too.
  window.requestAnimationFrame(toBottom);
  nearBottomRef.current=true;
  setHasNew(false);setFarFromBottom(false);
 },[]);
 useImperativeHandle(props.handle,()=>({scrollToBottom}),[scrollToBottom]);
 const loadOlder=useCallback(()=>{
  const current=snapshotRef.current;
  if(!current.hasOlder||current.loading||current.loadingOlder)return;
  // The viewport keeps the previously first message in place across the prepend (it measures and restores
  // scrollTop itself, so this holds without browser scroll anchoring).
  void core.loadOlder();
 },[core]);
 const onScroll=useCallback(()=>{
  const panel=panelRef.current;
  if(!panel)return;
  const distance=distanceFromBottom(panel);
  nearBottomRef.current=distance<NEAR_BOTTOM_PX;
  if(nearBottomRef.current)setHasNew(false);
  setFarFromBottom(distance>=FAR_FROM_BOTTOM_PX);
  setScrolled(panel.scrollTop>2);
  if(panel.scrollTop<AUTO_LOAD_PX&&!focusPendingRef.current)loadOlder();
 },[loadOlder]);

 // New content: pinned at the bottom it follows, scrolled up it offers "New messages below".
 const newest=snapshot.loading?null:newestTimelineAt(snapshot.events,scheduledRuns?{now:serverClock.serverNow()}:null);
 const newestRef=useRef<number|null>(null);
 useLayoutEffect(()=>{
  const previous=newestRef.current;
  newestRef.current=newest;
  if(newest===null)return;
  if(previous===null){if(!focusedMessageId)scrollToBottom();return;}
  if(arrivedWhileAway(previous,newest,nearBottomRef.current))setHasNew(true);
  else if(newest>previous)scrollToBottom();
 },[newest]);

 useLayoutEffect(()=>{
  focusedRef.current=null;
  setFocusPending(focusedMessageId!==null);
 },[focusedMessageId]);
 useEffect(()=>{
  const panel=panelRef.current;
  if(!panel)return;
  const gesture=(event:Event)=>{
   if(focusedRef.current!==null){focusPendingRef.current=false;setFocusPending(false);}
   // Already at the top a wheel turn scrolls nothing, so no scroll event would start the auto-load.
   if(event instanceof WheelEvent&&event.deltaY<0&&panel.scrollTop<AUTO_LOAD_PX&&!focusPendingRef.current)loadOlder();
  };
  const events=['wheel','touchmove','pointerdown','keydown'] as const;
  for(const name of events)panel.addEventListener(name,gesture,{passive:true});
  return()=>{for(const name of events)panel.removeEventListener(name,gesture);};
 },[loadOlder]);

 // The filter is not used often: a Filter button in the header holds its options (a passive window's opens the active one's).
 const filterButton=props.participants&&showsParticipantFilter(people)
  ?<ParticipantFilterButton participants={people} selected={activePerson} hasLines={personHasLines} onSelect={setPersonFilter} onOpen={slots?.filter}/>:null;
 // No channel selected yet (the shell is still loading): no conversation, so no empty state either.
 const empty=snapshot.channelId!==null&&!snapshot.loading&&items.length===0;
 return <AssistantRuntimeProvider runtime={runtime}><ChatPortalProvider><ThreadContext.Provider value={view}>
  <div className={cn('nest-chat relative flex min-h-0 flex-1 flex-col',scrolled&&'is-scrolled')}>
   {/* Keep Settings and Huddle reachable on mobile. Export stays hidden at the existing mobile breakpoint. */}
   {slots
    ? <>{slots.actions&&createPortal(<>{filterButton}{props.headerActions}</>,slots.actions)}{slots.more&&createPortal(<>{props.headerMore}<ExportButton items={items} channelLabel={props.channelLabel} menuItem/></>,slots.more)}</>
    : <div className="chat-header-actions flex shrink-0 flex-wrap items-center justify-end gap-3 px-3 pb-2 empty:hidden">{props.headerStatus}{props.headerMore}{filterButton}{props.headerActions}<span className="max-[761px]:hidden"><ExportButton items={items} channelLabel={props.channelLabel}/></span></div>}
   {/* In a host's Setup line when it has one (the canvas chat), else here above the messages. */}
   {props.appActivity&&<ChatAppsHere events={appEvents} wrappedAgents={props.wrappedAgents??NO_AGENTS} selected={activeFilter} onSelect={setAppFilter} slots={setupSlots}/>}
   <ParticipantFilterLine selected={activePerson} onClear={()=>setPersonFilter(null)}/>
   <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col">
    <ThreadPrimitive.Viewport ref={panelRef} turnAnchor="bottom" autoScroll={!focusPending} scrollToBottomOnInitialize={!focusedMessageId}
     onScroll={onScroll} className={cn('messages-panel gap-0 px-1 pt-1 pb-4 sm:ps-2 sm:pe-3',(empty||props.isConversationEmpty)&&'messages-panel-empty')}>
     <ViewportScroll target={viewportScroll}/>
     {!snapshot.loading&&<LoadOlderButton loadingOlder={snapshot.loadingOlder} onClick={loadOlder}/>}
     {snapshot.loading?<ThreadLoading/>
      :snapshot.channelId===null?null
      :empty?<ThreadEmpty/>
      :<ThreadPrimitive.Messages components={MESSAGE_COMPONENTS}/>}
    </ThreadPrimitive.Viewport>
    <SelectionQuote onQuote={props.onQuote}/>
    {hasNew?<Button size="sm" className="new-messages-button absolute bottom-4 left-1/2 z-10 m-0 -translate-x-1/2 rounded-full px-4 shadow-md shadow-foreground/10 animate-in fade-in slide-in-from-bottom-1 duration-200"
     onClick={scrollToBottom}><ArrowDownIcon aria-hidden="true"/>New messages below</Button>
     // Placed like aui's ThreadScrollToBottom: centred 48 px above the viewport footer (the composer).
     :farFromBottom&&<div className="absolute inset-x-0 bottom-0 flex flex-col">
      <Button variant="outline" size="icon" aria-label="Scroll to latest" title="Scroll to latest" onClick={scrollToBottom}
       className="absolute -top-12 z-10 self-center rounded-full border border-border bg-card hover:bg-accent dark:bg-background dark:hover:bg-accent animate-in fade-in duration-200">
       <ArrowDownIcon aria-hidden="true"/>
      </Button>
     </div>}
   </ThreadPrimitive.Root>
   {props.footer}
  </div>
 </ThreadContext.Provider></ChatPortalProvider></AssistantRuntimeProvider>;
}
