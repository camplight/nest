// A chat window on the desktop canvas that is not the active one. It looks exactly like the active window (header
// controls, sub-line, Setup and digest, the same chat workspace with its live thread and its message box showing its draft).
// There is one real message box, App's: a press in a passive window (or Enter or Space on the window itself) makes it the
// active window, which brings the box there; a header control makes it active and then does what it says.
import {memo,useCallback,useContext,useMemo,useRef,useState,type CSSProperties,type DragEvent as ReactDragEvent,type ReactNode} from 'react';
import {Columns2,Ellipsis,Headphones,SquareArrowOutUpRight,X} from 'lucide-react';
import type {Agent,Channel} from '../types';
import type {ChannelEventsCore,ChannelEventsSnapshot} from '../chat/channel-events';
import {ChatComposer,ComposerSessionProvider,type ComposerSessionOptions} from '../chat/ChatComposer';
import {ChatThread,type ChatFlows} from '../chat/ChatThread';
import {activeTurns} from '../chat/working';
import {unseenAppAgents} from '../chat/wrapped';
import {loadChatDraft} from '../drafts';
import {ChatHeaderSlotsContext,ChatSetupSlotsContext,type ChatHeaderSlots} from '../chat/header-slots';
import {useSetupSlots} from '../chat/use-setup-slots';
import {isTraceEvent} from '../chat/timeline';
import {useChannelEvents} from '../chat/useChannelEvents';
import {AgentAvatar} from '../components/AgentAvatar';
import {dragCarriesFiles,droppedFiles} from '../components/file-drop';
import type {Point} from './geometry';
import type {Bounds} from './sheet';
import {sizeOf,windowVars,type ChatWindow,type WindowSize} from './chat-windows';
import {useWindowDrag} from './useWindowDrag';
import {useWindowResize} from './useWindowResize';
import {WindowGrip} from './WindowGrip';
import {LinkIcon} from './Links';
import {ClockIcon} from './ScheduledList';

export const SCHEDULE_TITLE = 'Schedule or trigger: run this on a timer or when something happens';
export const CHAT_CONNECT_TITLE = 'Connect: pass results to another chat';
/**
 * The active window's control each passive header button stands for: pressing one makes the window active and then
 * presses this control there (`activateWin`'s `then`).
 */
export const ACTIVE_CONTROL = {
  schedule: '.canvas-chat-clock',
  connect: '.canvas-chat-connect',
  huddle: '.canvas-chat-actions .huddle-launch',
  more: '.canvas-chat-more > button',
  filter: '.canvas-chat-filter',
  rename: '.canvas-chat-rename',
} as const;
export type PassiveControl = keyof typeof ACTIVE_CONTROL;
/** React 18 has no `inert` prop type; the attribute still reaches the DOM. */
const INERT = {inert: ''} as object;

/** Who is in a chat, for its header's faces. `service`: the Switchyard agent, which posts hand-offs and never replies. */
export type ChatPerson = {agent: boolean; name: string; service?: boolean};
/** Slots that go nowhere: a passive thread has no Huddle, Sharing or Export (they belong to the active chat). */
const NO_SLOTS: ChatHeaderSlots = {actions: null, more: null};
/**
 * A passive thread's header slots: only the title row's spot for its Filter (its window's, or the active window's while
 * App's chat is not ready there), never More. Huddle, Sharing and Export belong to App's chat.
 */
const passiveSlots = (host: ChatHeaderSlots | null): ChatHeaderSlots => host ? {actions: host.actions, more: null, filter: host.filter} : NO_SLOTS;
const MAX_FACES = 5;
const initials = (name: string) => name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

/** The mock's `.ch-sub` faces: up to five participants, then `+N`. */
export function ChatFaces({people}: {people: readonly ChatPerson[]}) {
  if (!people.length) return null;
  const shown = people.slice(0, MAX_FACES), more = people.length - shown.length;
  return <span className="canvas-chat-faces" role="img" aria-label={`In this chat: ${people.map(p => p.name).join(', ')}`}>
    {shown.map(person => person.agent
      ? <span key={`a:${person.name}`} className="canvas-chat-face" title={person.service ? `${person.name} · posts hand-offs and scheduled runs; never replies` : person.name}><AgentAvatar name={person.name} size={20}/></span>
      : <span key={`h:${person.name}`} className="canvas-chat-face is-human" title={person.name} aria-hidden="true">{initials(person.name)}</span>)}
    {more ? <span className="canvas-chat-face is-more" aria-hidden="true">+{more}</span> : null}
  </span>;
}

/** Files dragged onto a window: taken by it (never the bottom box behind), handed over with whether folders were left out. */
export function windowFileDrop(onFiles: (files: File[], folders: boolean) => void) {
  return {
    onDragOver(event: ReactDragEvent<HTMLElement>) {
      if (!dragCarriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDrop(event: ReactDragEvent<HTMLElement>) {
      if (!dragCarriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      const {files, folders} = droppedFiles(event.dataTransfer);
      onFiles(files, folders);
    },
  };
}

/** No message or agent activity yet, once loaded: the same test App makes for its own thread. */
export const conversationEmpty = (snapshot: ChannelEventsSnapshot) =>
  !snapshot.loading && !snapshot.events.some(event => event.type === 'message.created' || isTraceEvent(event));

/** What App lends every window's chat so it renders like App's own: thread flows (fork and hand-off notes), Stop and voice. */
export type WindowChat = {flowsFor(channelId: string): ChatFlows | undefined; canStop: boolean; voice: boolean};
const noop = () => {};
const quiet = async () => {};

/**
 * A window's chat from its own core, built exactly as App builds its chat workspace (`.workspace` > `.artifact-chat-layout`
 * > `.chat-stack`, the same ChatThread props and the real ChatComposer), so a window looks the same active or not. The box
 * is the real composer on its own session for this chat, which shows the chat's saved draft; it is inert (no typing, no
 * focus, hidden from screen readers): a press on it activates the window, which puts App's box there. The session only
 * ever writes back the draft it read, and it re-reads when the saved draft changes (the key).
 * Memoised: it re-renders for its own events, not for every canvas render.
 */
export const PassiveChat = memo(function PassiveChat({core, channelId, channel, userId, username, agents, title, chat, onActivate}: {
  core: ChannelEventsCore; channelId: string; channel: Channel | null; userId: string; username: string; agents: Agent[]; title: string;
  chat: WindowChat; onActivate(): void;
}) {
  const snapshot = useChannelEvents(core);
  const host = useContext(ChatHeaderSlotsContext);
  const slots = useMemo(() => passiveSlots(host), [host]);
  const participants = channel?.participants;
  const soleAgent = useMemo(() => {
    const names = (participants ?? []).filter(participant => participant.subscriberType === 'AGENT').map(participant => participant.subscriberId);
    return names.length === 1 ? names[0]! : null;
  }, [participants]);
  const wrapped = useMemo(() => unseenAppAgents(participants, agents), [participants, agents]);
  const canPost = Boolean(channel && channel.canPost !== false && !channel.archivedAt);
  const empty = conversationEmpty(snapshot);
  const turns = chat.canStop && canPost ? activeTurns(snapshot.events, agents, snapshot.agentStarts).filter(turn => !turn.wrapped && !turn.interrupted) : [];
  const options = useMemo<ComposerSessionOptions>(() => ({userId: userId || null, channel, canPost, onStateChange: noop, onSent: noop, onError: noop,
    mentionCandidates: [], canInvite: false, onInvite: quiet, onAskAssistant: noop}), [userId, channel, canPost]);
  let saved = '';
  try { saved = userId ? JSON.stringify(loadChatDraft(userId, channelId)) : ''; } catch {}
  return <section className="workspace">
    <div className="artifact-chat-layout">
      <section className="chat-stack" data-passive-thread="">
        <ChatHeaderSlotsContext.Provider value={slots}>
          <ChatThread key={channelId} snapshot={snapshot} core={core} currentUsername={username} agents={agents} soleAgent={soleAgent} focusedMessageId={null}
            isConversationEmpty={empty} channelLabel={title} wrappedAgents={wrapped} appActivity participants={participants ?? []} flows={chat.flowsFor(channelId)}
            onPreviewDemo={onActivate} onQuote={onActivate} onFocusMessage={onActivate}/>
        </ChatHeaderSlotsContext.Provider>
        <div className="canvas-chat-inert" aria-hidden="true" {...INERT}>
          <ComposerSessionProvider key={saved} options={options}>
            <ChatComposer conversationName={title} isConversationEmpty={empty} inProject={false} mentionCandidates={[]} canInvite={false}
              onInvite={quiet} onAskAssistant={noop} openInvite={noop} openFiles={noop} voice={chat.voice}
              stop={turns.length ? {agents: [...new Set(turns.map(turn => turn.agent))], stopping: turns.every(turn => turn.stopping), onStop: onActivate} : undefined}/>
          </ComposerSessionProvider>
        </div>
      </section>
    </div>
  </section>;
}, (a, b) => a.core === b.core && a.channelId === b.channelId && a.channel === b.channel && a.userId === b.userId && a.username === b.username
  && a.agents === b.agents && a.title === b.title && a.onActivate === b.onActivate && a.chat.canStop === b.chat.canStop && a.chat.voice === b.chat.voice
  && sameFlows(a.chat.flowsFor(a.channelId), b.chat.flowsFor(b.channelId)));

/**
 * Whether two renders' flows draw the same thread. Their callbacks are never called from a window that is not active (a
 * press activates it first), so only what they draw counts.
 */
const sameFlows = (a: ChatFlows | undefined, b: ChatFlows | undefined) => a === b || (Boolean(a) && Boolean(b) && a!.serviceAgent === b!.serviceAgent && a!.forks === b!.forks);

/**
 * The active window's body: App's chat (thread and message box) once App's events are for this chat and loaded, and this
 * window's own thread until then, so activating a window never shows a blank or loading thread.
 */
export function ActiveWindowBody({ready, passive, children}: {ready: boolean; passive: ReactNode; children: ReactNode}) {
  return <>{ready ? children : passive}</>;
}

/**
 * Keyboard activation: Enter or Space while the window itself is focused (it is in the Tab order), never on focus and
 * never from something inside it. Activating as Tab passes through would swap the DOM order and bounce the keyboard.
 */
export function passiveActivation(onActivate: () => void) {
  return {
    onKeyDown(event: {target: EventTarget; currentTarget: EventTarget; key: string; preventDefault(): void}) {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      onActivate();
    },
  };
}

/**
 * Whether a press at (clientX, clientY) on `element` hits its own scrollbar rather than its content: outside its client
 * box (which leaves the scrollbars out) while it has something to scroll. Such a press scrolls the thread; activating
 * the window then would swap the thread and lose the scroll drag.
 */
export function pressOnScrollbar(element: {
  clientLeft: number; clientTop: number; clientWidth: number; clientHeight: number; scrollWidth: number; scrollHeight: number;
  getBoundingClientRect(): {left: number; top: number};
}, clientX: number, clientY: number): boolean {
  if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) return false;
  const box = element.getBoundingClientRect();
  const x = clientX - box.left - element.clientLeft, y = clientY - box.top - element.clientTop;
  return x < 0 || y < 0 || x >= element.clientWidth || y >= element.clientHeight;
}

/**
 * A passive window: the active window's header (title, sub-line, controls, Close), Setup and digest, and the same chat
 * workspace (PassiveChat). Not modal; it is in the Tab order, and Tabbing through it does not activate it. The
 * header drags it: the drag brings it to the front at once and activates it on release, so the drag is not lost to the
 * swap. Split screen and Open in the regular chat view act at once; the other controls activate the window and then
 * press the same control there.
 */
export function PassiveWindow({win, bounds, zIndex, title, tint, sub, controls, top, hasSetup = false, chat, onActivate, onControl, onSplit, onOpenRegular, onRaise, onClose, onMove, onResize, onFiles}: {
  win: ChatWindow; bounds: Bounds; zIndex: number; title: string;
  /** The tint of the area the chat's card sits in, worn as the active window wears it. */
  tint?: string;
  /** The sub-line under the title (faces, where the chat sits, what it sees), as the active window shows it. */
  sub: ReactNode;
  /** Which of the active window's optional header controls this chat has. */
  controls: {split: boolean; schedule: boolean; connect: boolean; rename: boolean};
  /** The digest and Setup line, above the thread. Shown as they are; a press on them activates the window. */
  top?: ReactNode;
  /** `top` holds a Setup line: the thread's "Apps here" goes into it, as in the active window. */
  hasSetup?: boolean;
  /** The window's chat (PassiveChat); given `activate`, the window's one stable activate, so its memo holds. */
  chat(activate: () => void): ReactNode;
  onActivate(): void; onClose(): void; onMove(at: Point): void;
  /** The corner grip set a size (null: back to the default size). */
  onResize?(size: WindowSize | null): void;
  /** A header control that belongs to the active chat: activate, then press it there. */
  onControl(control: PassiveControl): void;
  onSplit?(): void; onOpenRegular(): void;
  /** A header drag started: the window comes to the front (z-order only; it becomes active on release). */
  onRaise?(): void;
  /** Files dropped on the window: they go to this chat, which becomes active. */
  onFiles?(files: File[], folders: boolean): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const header = useRef<HTMLElement>(null);
  // One activate for the thread across renders, so its memo holds.
  const activateRef = useRef(onActivate); activateRef.current = onActivate;
  const activate = useCallback(() => activateRef.current(), []);
  const setupSlots = useSetupSlots(hasSetup);
  // The thread's Filter goes on the title row where the active window has it; a press opens the active window's.
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  const filterRef = useRef(onControl); filterRef.current = onControl;
  const headerSlots = useMemo<ChatHeaderSlots>(() => ({actions: filterSlot, more: null, filter: () => filterRef.current('filter')}), [filterSlot]);
  const drag = useWindowDrag({win, panel, onMove, onStart: onRaise, onEnd: activate});
  // A grip press raises the window; it becomes active once the size changed (a double-click's presses leave it passive).
  const resize = useWindowResize({win: drag.win ?? win, panel, onResize, onStart: onRaise, onEnd: activate});
  const shown = resize.win ?? win;
  const keys = passiveActivation(onActivate);
  const drop = onFiles ? windowFileDrop(onFiles) : undefined;
  const label = (name: string) => `${name}: ${title}`;
  return <section ref={panel} className="canvas-chat is-passive" data-mode="focus" data-window="true" data-sized={sizeOf(shown) ? 'true' : undefined}
    data-channel-id={win.channelId} data-tint={tint} role="dialog" aria-label={`Chat ${title}`} tabIndex={0} style={{...windowVars(shown, bounds), zIndex} as CSSProperties}
    onPointerDown={event => {
      // A header control does its own thing; a press elsewhere on the header drags and activates on release; one on the
      // thread's scrollbar scrolls; anywhere else activates now.
      const target = event.target;
      if (target instanceof Element && (target.closest('.canvas-chat-actions button, .canvas-chat-rename') || (event.button === 0 && header.current?.contains(target)))) return;
      if (target instanceof HTMLElement && pressOnScrollbar(target, event.clientX, event.clientY)) return;
      onActivate();
    }}
    onKeyDown={keys.onKeyDown}
    onDragOver={drop?.onDragOver} onDrop={drop?.onDrop}>
    <header ref={header} className="canvas-chat-bar" {...drag.handlers}>
      <div className="canvas-chat-heading">
        <h2 className="canvas-chat-title">{controls.rename
          ? <button type="button" className="canvas-chat-rename" title="Rename chat" onClick={() => onControl('rename')}>{title}</button>
          : title}</h2>
        {sub}
      </div>
      <div className="canvas-chat-actions">
        {controls.split && onSplit ? <button type="button" className="canvas-chat-icon" aria-label={label('Split screen')} aria-pressed={false}
          title="Split screen: the chat on the right, the canvas stays usable" onClick={onSplit}><Columns2 size={16} aria-hidden="true"/></button> : null}
        {controls.schedule ? <button type="button" className="canvas-chat-icon canvas-chat-clock" aria-label={label(SCHEDULE_TITLE)} title={SCHEDULE_TITLE}
          aria-haspopup="dialog" onClick={() => onControl('schedule')}><ClockIcon/></button> : null}
        {controls.connect ? <button type="button" className="canvas-chat-icon canvas-chat-connect" aria-label={label(CHAT_CONNECT_TITLE)} title={CHAT_CONNECT_TITLE}
          aria-haspopup="dialog" onClick={() => onControl('connect')}><LinkIcon/></button> : null}
        <span ref={setFilterSlot} className="canvas-chat-slot"/>
        <span className="canvas-chat-slot"><button type="button" className="huddle-launch" aria-label={label('Huddle')} title="Start a huddle (voice room) in this chat"
          aria-haspopup="dialog" onClick={() => onControl('huddle')}><Headphones size={17} aria-hidden="true"/>Huddle</button></span>
        <button type="button" className="canvas-chat-icon" aria-label={label('Open in the regular chat view')} title="Open in the regular chat view"
          onClick={onOpenRegular}><SquareArrowOutUpRight size={16} aria-hidden="true"/></button>
        <div className="canvas-chat-more">
          <button type="button" className="canvas-chat-icon" aria-label={label('More chat actions')} title="More: area, sharing and export"
            aria-expanded={false} onClick={() => onControl('more')}><Ellipsis size={16} aria-hidden="true"/></button>
        </div>
        <button type="button" className="canvas-chat-icon canvas-chat-close" aria-label={`Close chat ${title}`} title="Close" onClick={onClose}><X size={16} aria-hidden="true"/></button>
      </div>
    </header>
    <ChatHeaderSlotsContext.Provider value={headerSlots}><ChatSetupSlotsContext.Provider value={setupSlots}><div className="canvas-chat-body">
      {top ? <div className="canvas-chat-inert" aria-hidden="true" {...INERT}>{top}</div> : null}
      {chat(activate)}
    </div></ChatSetupSlotsContext.Provider></ChatHeaderSlotsContext.Provider>
    {onResize ? <WindowGrip handlers={resize.grip}/> : null}
  </section>;
}
