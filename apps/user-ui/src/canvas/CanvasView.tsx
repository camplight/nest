// Canvas view: top bar, first-canvas prompt, notices and the board surface.
import {useCallback,useContext,useEffect,useId,useLayoutEffect,useMemo,useReducer,useRef,useState,useSyncExternalStore,type CSSProperties,type FormEvent,type MutableRefObject,type ReactNode} from 'react';
import {Columns2,Ellipsis,FileText,Search,Share2,SquareArrowOutUpRight,X} from 'lucide-react';
import {createPortal} from 'react-dom';
import type {AccessDecision,SelectedMention,WorkspaceRole} from '@nest/schemas';
import {mentionedPeople,promptFor,useAccessRequests} from './access';
import {MentionAccessPrompt} from './MentionAccessPrompt';
import {AGENT_PIN_LIMIT_MESSAGE,CanvasTint,relTime,ruleText,type AgentPins,type TriggerView,type BoardLink,type Link,DEFAULT_CARD_WIDTH,MAX_MESSAGE_ATTACHMENTS,areaFor,type BoardCard,type Canvas,type CanvasArea,type ContextSummary,type NewArea,type Project,type ScheduleView,type PresencePeer,holdKey} from '@nest/schemas';
import type {Agent,Channel} from '../types';
import {olderToast,type ToastShown} from './one-toast';
import {WorkspaceTopbar} from '../components/WorkspaceTopbar';
import {ApiError,apiFetch,apiJson,getApiHeaders} from '../api';
import {addChatMember,removeChatMember} from '../chat-members';
import {StartChat} from '../ProjectStart';
import {NOT_SCHEDULED_NO_AGENT,browserZone,notScheduledText,typedRefusal,type TypedSchedule} from '../dock-schedule';
import {archiveOrHide} from './archive-chats';
import {addCardAgent,decideRequest,markRequestSeen,putMembers,reach,requestAccess,getMembers,getPlaced,locateChat,markOpened,type CanvasMembers,boardApi,createCanvas,setCardHome,deleteCanvas,getAgentPins,getHidden,isCanvasGone,isPinsConflict,putAgentPins,listCanvases,renameCanvas,setHidden,withFreshVersion} from './api';
import {CanvasSwitcher} from './CanvasSwitcher';
import {ShareDialog} from './ShareDialog';
import {createBoardStore,type BoardOp} from './board-store';
import {REVEAL_MS,Surface,type FileDropTarget,type SurfaceControls} from './Surface';
import {FOLDER_NOTICE,dragCarriesFiles,outsideCanvasChat} from '../components/file-drop';
import {ChatHeaderSlotsContext,ChatSetupSlotsContext,type ChatHeaderSlots} from '../chat/header-slots';
import {useSetupSlots} from '../chat/use-setup-slots';
import {nudgeMessage,type CanvasLive} from './live';
import {CANT_ADD,canAddAgents,inviteAreaTitle,inviteBlock,inviteConfirm,inviteSees,jobFailed,linkedTitles,type InviteTarget} from './invite';
import {InvitePopover} from './InvitePopover';
import {LooseDrawer,LooseToggle,MAX_BULK} from './LooseDrawer';
import type {DrawerControl} from './drawer-size';
import {startFailed} from './agent-drop';
import {newChatLanding,newChatRequest} from './new-chat';
import {fileViewerOwns} from './file-viewer';
import {besideCard,canLinkLoose,looseDropAction} from './loose-drop';
import {CanvasAccessGate} from './CanvasAccessGate';
import {chatRoute,type ClosedCanvas} from './chat-route';
import {unlistedChats,type Asked} from './unlisted-chats';
import {CARD_PLACE_HEIGHT,areaAround,clearOfCards,dropLayout,gridPlacement,looseChats,looseNeedsYou,slotInArea,slotOutsideAreas,type Placed} from './loose';
import {SPLIT_MAX,SPLIT_MIN,clampSplit,readSplit,splitAt,writeSplit} from './split';
import {cardTitle} from './Card';
import {CardTools,toolPath} from './CardTools';
import {forkParentTitle, withPersonalChatTitles} from './personal-title';
import {AgentTray,trayHeading} from './AgentTray';
import {AddAgentPicker} from './AddAgentPicker';
import {busyCounts,effectivePins,togglePin,trayAgents} from './tray';
import {createPinPresses,createPinSaver} from './pin-saver';
import {NeedsYou,useReviews} from './NeedsYou';
import {needsByChannel,needsYouItems,type NeedsItem} from './needs';
import {PhoneList,PhoneViewToggle,usePhoneLayout} from './PhoneList';
import {canvasChrome,readPhoneView,shownChatMode,writePhoneView,type PhoneView} from './phone-view';
import {searchIndex,type SearchItem} from './search';
import {SearchSourceContext} from '../search/search-context';
import {canvasSummary,type CardPulse} from './pulse';
import {summaryText} from './area-summary';
import {Legend} from './Legend';
import {ShareAvatars} from './ShareAvatars';
import {HereNow} from './Presence';
import {createPresenceClient,presenceUrl,type PresenceClient} from './presenceClient';
import {wsUrl} from '../config';
import {ORIGIN,cardCentre,growToFit,type Point,type View} from './geometry';
import type {AreaContext} from './Area';
import {CONTEXT_WARNING,ContextPanel} from './ContextPanel';
import {errorText,getContextSummary,uploadContextFile,type PanelScope} from './context-api';
import {chatSees,contextLabel,joinNames,type ChatSees} from './context-label';
import {clearOfDrawer,stageBounds,type Bounds} from './sheet';
import {bringToFront,closeWindow,moveWindow,openWindow,placeWindow,pruneWindows,readWindows,resizeWindow,sizeOf,viewToShow,windowRect,windowVars,writeWindows,type ChatWindow,type WindowList,type WindowSize} from './chat-windows';
import {ACTIVE_CONTROL,ActiveWindowBody,CHAT_CONNECT_TITLE,ChatFaces,PassiveChat,PassiveWindow,SCHEDULE_TITLE,windowFileDrop,type ChatPerson,type WindowChat} from './PassiveWindow';
import {useWindowDrag} from './useWindowDrag';
import {useWindowResize} from './useWindowResize';
import {WindowGrip} from './WindowGrip';
import {HuddleHold} from './HuddleHold';
import {isServiceAgent,useFlows} from './useFlows';
import {LinkConflict,createAppTrigger,getAppTriggerTypes,getConnectedApps,createLink,createSchedule,createTrigger,deleteLink,deleteSchedule,deleteTrigger,flowError,getLinks,patchLatest,patchSchedule,patchTrigger,rotateTrigger,runScheduleNow,sendNow,type LinkView} from './flows-api';
import {useDigestActions,type ChangeRequests} from './useDigestActions';
import {ChatDigest,agentLine} from './ChatDigest';
import {participantRows} from './rows';
import {HandoffPopover,type HandoffChange} from './HandoffPopover';
import {LinkPicker} from './LinkPicker';
import {AgentCard,type AgentDetails} from './AgentCard';
import {ChatSetup,setupShows} from './ChatSetup';
import {LinkIcon} from './Links';
import {startFork,type ForkResult,type ForkSource} from './fork';
import {SchedulePopover,changedFields,type AppDraft,type ScheduleDraft,type WebhookDraft} from './SchedulePopover';
import {ClockIcon,ScheduledList,scheduleStrip} from './ScheduledList';
import {jobsByChannel,scheduleJobs,scheduledCount,setupChip,type ScheduleJob} from './schedule-jobs';
import type {WindowCores} from '../chat/window-cores';
import type {ChannelEventsCore} from '../chat/channel-events';
import './canvas.css';

export type CanvasHuman = {id?: string; username: string};
export type CanvasChatMode = 'focus' | 'split';
export type CanvasViewProps = {
  /** Live cores for the chat windows (passive ones show their own thread; the active one until App's chat is ready). */
  windowCores: WindowCores;
  /** What App lends the windows' chats so a window not holding App's chat still draws it the same (flows, Stop, voice). */
  windowChat?: WindowChat;
  canvasId: string | null;
  humanId: string;
  username: string;
  /** The member's own personal agent, which titles their personal agent chat when other agents joined it. */
  personalAgent?: string | null;
  channels: Channel[];
  projects: Project[];
  agents: Agent[];
  humans: CanvasHuman[];
  /** `replace` swaps the history entry, for redirects that Back should skip. */
  /** `chat` opens that chat on the canvas once it is shown (a chat that belongs to another canvas). */
  onSelectCanvas(id: string | null, options?: {replace?: boolean; chat?: {channelId: string; mode: CanvasChatMode}}): void;
  /** Opens the Canvases page. */
  onAllCanvases(): void;
  /** Needs you opens as the canvas loads (the Canvases page's Review); onNeedsSeen once it closes. */
  openNeeds?: boolean;
  onNeedsSeen?(): void;
  /** The last message sent from App's chat, with its mentions, and where to put the offer to share above the message box. */
  sent?: {channelId: string; mentions: SelectedMention[]; at: number} | null;
  promptSlot?: HTMLElement | null;
  onMenu(): void;
  chat: ReactNode;
  chatChannelId: string | null;
  chatMode: CanvasChatMode | null;
  /** App's events are for `chatChannelId` and loaded: the active window then swaps its own thread for App's chat. */
  chatReady: boolean;
  /** `replace` swaps the history entry (activating a window); without it App replaces only when the chat stays the same. */
  onOpenChat(channelId: string, mode: CanvasChatMode, options?: {replace?: boolean}): void;
  /** `replace` closes without a new history entry, as when the open chat leaves the visible list. */
  onCloseChat(options?: {replace?: boolean}): void;
  onOpenRegular(channelId: string): void;
  /** Opens an agent's settings (the All agents picker's edit links). */
  onOpenAgent?(name: string): void;
  /** Files dropped on a card: App queues them in that chat's reply box and sends them once uploaded. The chat is already open. */
  /** `autoSend`: send the files at once (a card drop) or only attach them to the chat's message box (a window drop). */
  onChatFiles(channelId: string, files: File[], autoSend: boolean): void;
  live: CanvasLive;
  /** Re-reads App's channel and project lists without navigating, so a chat started here shows in Loose chats. */
  refreshChannels(): Promise<void>;
  /** The confirmed channel list after an agent is added or removed here (App's setChannels). */
  onChannels(channels: Channel[]): void;
  /**
   * Request changes in the open chat's digest: App's reply box asks `What should change?` and hands the next message sent to
   * the armed callback; cancel restores it.
   */
  changeRequests?: ChangeRequests;
  /**
   * Forks from App's thread (flows set up): the canvas registers how it forks (create, place the fork under its parent's
   * card and frame it, or open it as a loose chat) and how a fork chip opens a chat.
   */
  forks?: MutableRefObject<CanvasForks | null>;
};
export type CanvasForks = {fork(source: ForkSource, parentChannelId: string): Promise<ForkResult | null>; open(channelId: string): void};
/** The mock's fork toast. */
export const forkToast = (parent: string) => `Forked. The new conversation sees "${parent}" up to that message.`;
/** A short message over the canvas about a membership change, with Undo after a removal. */
type MemberNotice = {id: number; text: string; undo?: () => void};
/** Files dropped on an area going straight into its context, with their combined progress. */
type AreaUpload = {id: number; text: string; progress: number};
const MEMBER_NOTICE_MS = 6000;
export {CANT_ADD} from './invite';
/** The canvas's file-drag banner (the mock's three targets); a viewer's areas take no files. */
export const FILE_DRAG_HINT = 'Drop on a chat to share files with it, on an area to add them to its context, or anywhere else to start a chat';
const FILE_DRAG_HINT_VIEW = 'Drop on a chat to share files with it, or anywhere else to start a chat';
const VIEW_ONLY_FILES = 'You can view this canvas but not add files to its context.';
const s = (n: number) => n === 1 ? '' : 's';
const them = (n: number) => n === 1 ? 'it' : 'them';

// The board re-reads when the presence socket says a saved change happened; the poll is only a fallback (chat
// titles and access change in the engine, which pushes nothing here): 60 s with that socket up, 15 s without it.
const SYNC_INTERVAL_MS = 15_000;
const PUSHED_SYNC_INTERVAL_MS = 60_000;
const NO_PULSES: ReadonlyMap<string, CardPulse> = new Map();
const NOTHING: ReadonlySet<string> = new Set();
const NO_LINKS: LinkView[] = [];
const NO_JOBS: readonly ScheduleJob[] = [];
const NO_WINDOWS: WindowList = [];
const NO_CORES: ReadonlyMap<string, ChannelEventsCore> = new Map();
/**
 * The back window's z-index (canvas.css's own for a desktop focus chat); each window nearer the front is one higher. Above
 * the canvas side (0) and the Loose chats drawer (1); under the canvas top bar (10, so its menus open over windows), App's
 * dialogs (20) and the canvas's popovers and modals (60).
 */
const WINDOW_Z = 3;
const noop = () => {};
/**
 * The open clock popover: a new item (`key` fixed when it opened), a schedule, or a webhook. `url` is a webhook's full URL
 * right after it was made or rotated, shown once; `created` is the made webhook until the list has it.
 */
type SchedPop = {
  channelId: string; scheduleId: string | null; triggerId: string | null; anchor: HTMLElement | null; newId: string; key: string;
  url: string | null; created: TriggerView | null;
};
/** The mock's toasts after a schedule is saved and deleted. */
export const scheduledToast = (rule: Parameters<typeof ruleText>[0], nextAt: number | null, now: number) =>
  rule.kind === 'webhook' || rule.kind === 'app' ? `${ruleText(rule)}. Runs each time it happens.`
    : nextAt === null ? `${ruleText(rule)}.` : `${ruleText(rule)}. Next run ${relTime(nextAt, now)}.`;
export const SCHEDULE_DELETED = 'Schedule deleted. Past runs stay in the chat.';
/** A chat started from the toolbar or an area before its first message names it. */
const NEW_CHAT_NAME = 'New chat';
/** The mock's toast after a bottom-box send that repeats (Task 12); the notices when it is not saved are in dock-schedule.ts. */
export const typedScheduledToast = (rule: Parameters<typeof ruleText>[0]) => `Scheduled: ${ruleText(rule)}. First run now, then on schedule.`;
/** The mock's newStep toast (without its rename hint: a card title is renamed from the chat, not by double-click). */
export const NEW_STEP_TOAST = 'New step added. Pick who picks it up.';
const TINTS = CanvasTint.options;
/** Keeps a placed grid (or area) well inside the ±1,000,000 coordinate limit. */
const PLACE_LIMIT = 900_000;
const clampPoint = (p: Point): Point => ({x: Math.round(Math.min(PLACE_LIMIT, Math.max(-PLACE_LIMIT, p.x))), y: Math.round(Math.min(PLACE_LIMIT, Math.max(-PLACE_LIMIT, p.y)))});
const PINS_SAVE_FAILED = 'Couldn\'t save your pinned agents. Try again.';
const PINS_LOAD_FAILED = 'Couldn\'t load your pinned agents. Try again.';
const PINS_SAVED_ELSEWHERE = 'Your pinned agents were saved elsewhere. Showing them now.';
const mostRecent = (canvases: Canvas[]) => canvases.reduce<Canvas | null>((best, c) => !best || c.updatedAt > best.updatedAt ? c : best, null);

/** Nudge goes through the normal send path as the signed-in human. */
async function sendNudge(channelId: string, agent: string) {
  await apiJson('/api/messages', {method: 'POST', headers: getApiHeaders(), body: JSON.stringify(nudgeMessage(channelId, agent))});
}

/** An agent's settings for its card (the Agents page reads the same). */
const loadAgentDetails = (name: string, signal: AbortSignal) => apiJson<AgentDetails>(`/api/agents/${encodeURIComponent(name)}`, {signal});

/** The context of an area the summary has not seen yet: nothing added. */
const EMPTY_AREA_CONTEXT: AreaContext = {hasContext: false, notes: false, fileCount: 0, linkCount: 0, files: [], links: [], usedBy: []};

export function CanvasView({windowCores, windowChat, canvasId, humanId, username, personalAgent = null, humans, channels, projects, agents, onSelectCanvas, onAllCanvases, openNeeds = false, onNeedsSeen, sent = null, promptSlot = null, onMenu, chat, chatChannelId, chatMode, chatReady, onOpenChat, onCloseChat, onOpenRegular, onOpenAgent, onChatFiles, live, refreshChannels, onChannels, changeRequests, forks}: CanvasViewProps) {
  const store = useMemo(() => createBoardStore({api: boardApi, now: Date.now, intervalMs: SYNC_INTERVAL_MS}), []);
  // Phones (760 px and below) show the canvas without its legend and zoom buttons, and chats full screen; the top bar's
  // List toggle swaps in the list instead, remembered per browser.
  const phone = usePhoneLayout();
  const phoneRef = useRef(phone); phoneRef.current = phone;
  const [phoneView, setPhoneView] = useState<PhoneView>(readPhoneView);
  const phoneList = phone && phoneView === 'list';
  const phoneListRef = useRef(phoneList); phoneListRef.current = phoneList;
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  // The list is stamped with the view it was read for: a list read before the URL lost its canvas never drives the redirect.
  const [fetched, setFetched] = useState<{key: string; list: Canvas[]} | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);
  const listKey = `${canvasId ?? ''}:${listAttempt}`;
  const canvases = fetched?.list ?? null;
  const freshList = fetched?.key === listKey ? fetched.list : null;
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Who the canvas is shared with, for the avatars in the owner's Share button; a failed read just shows none.
  const [members, setMembers] = useState<{canvasId: string; members: CanvasMembers['members']} | null>(null);
  const loadMembers = useCallback((id: string) => { getMembers(id).then(result => setMembers({canvasId: id, members: result.members}), () => {}); }, []);
  const selectRef = useRef(onSelectCanvas); selectRef.current = onSelectCanvas;
  /** Re-reads the person's canvases (after create, rename, delete, sharing or access loss). */
  const reloadList = useCallback(async () => {
    const list = await listCanvases();
    setFetched(current => ({key: current?.key ?? '', list}));
    return list;
  }, []);

  useEffect(() => {
    let current = true;
    setListFailed(false);
    listCanvases().then(list => {
      if (!current) return;
      setFetched({key: listKey, list});
      // Without a canvas in the URL, open the most recently updated one in place of this entry.
      if (!canvasId) { const recent = mostRecent(list); if (recent) selectRef.current(recent.id, {replace: true}); }
    }).catch(() => { if (current) setListFailed(true); });
    return () => { current = false; };
  }, [canvasId, listAttempt]);

  useEffect(() => {
    if (!canvasId) return;
    void store.open(canvasId);
    store.start();
    return () => store.stop();
  }, [canvasId, store]);

  const storeBoard = state.canvasId === canvasId ? state.board : null;
  // The member's agent chat is named for its engine channel; show it as its agent (the board's titles are the server's).
  const board = useMemo(() => storeBoard ? withPersonalChatTitles(storeBoard, channels, personalAgent) : null, [storeBoard, channels, personalAgent]);
  // Recent on the Canvases page: one record per canvas shown (the server keeps at most one a minute).
  const shownId = board?.canvas.id ?? null;
  useEffect(() => { if (shownId) void markOpened(shownId).catch(() => {}); }, [shownId]);

  // Context: one summary per board load feeds every area's chip, `↳` chips, shelf and footer; an edit re-reads it.
  const [summary, setSummary] = useState<{canvasId: string; summary: ContextSummary} | null>(null);
  const summaryCanvas = useRef(canvasId); summaryCanvas.current = canvasId;
  const summaryRef = useRef<ContextSummary | null>(null);
  // A board load joins a read already under way for the same canvas (StrictMode runs effects twice); an edit always re-reads.
  const summaryRead = useRef<{id: string} | null>(null);
  const loadSummary = useCallback((id: string, joinRunning = false) => {
    if (joinRunning && summaryRead.current?.id === id) return;
    const read = {id};
    summaryRead.current = read;
    getContextSummary(id)
      .then(next => { if (summaryCanvas.current === id && summaryRead.current === read) setSummary({canvasId: id, summary: next}); })
      .catch(() => {})
      .finally(() => { if (summaryRead.current === read) summaryRead.current = null; });
  }, []);
  useEffect(() => { if (canvasId) loadSummary(canvasId, true); }, [canvasId, loadSummary]);
  const contextSummary = summary?.canvasId === canvasId ? summary.summary : null;
  summaryRef.current = contextSummary;
  // An area drawn after the summary was read (here or by someone else) has no context yet: it gets an empty entry, so its
  // header still offers Add context.
  const boardAreas = board?.areas;
  const areaContext = useMemo(() => {
    const map = new Map<string, AreaContext>((contextSummary?.areas ?? []).map(({areaId, ...rest}) => [areaId, rest]));
    if (contextSummary) for (const area of boardAreas ?? []) if (!map.has(area.id)) map.set(area.id, EMPTY_AREA_CONTEXT);
    return map;
  }, [contextSummary, boardAreas]);
  // The context popover: its scope and the control it is anchored to.
  const [panel, setPanel] = useState<(PanelScope & {anchor: HTMLElement | null}) | null>(null);
  useEffect(() => { setPanel(null); }, [canvasId]);
  const areaGone = Boolean(panel?.kind === 'area' && board && !board.areas.some(a => a.id === panel.areaId));
  useEffect(() => { if (areaGone) setPanel(null); }, [areaGone]);
  const pulses = useSyncExternalStore(live.subscribe, live.snapshot);
  // Hand-offs: shown only when the server has them set up. The service agent (Switchyard) posts them; it is never a
  // card row, a tray or picker face, a mention or a quiet agent.
  const flows = useFlows(Boolean(canvasId));
  const flowsOn = flows.availability?.enabled === true;
  const service = flows.availability?.serviceAgent ?? null;
  const roster = useMemo(() => agents.filter(agent => !isServiceAgent(agent.name, service)), [agents, service]);
  // Live state refreshes only while the canvas view is mounted.
  useEffect(() => { live.start(); return () => live.stop(); }, [live]);
  const cards = board?.cards;

  // Loose chats: the person's chats not on this canvas. The hidden list is personal, across canvases.
  const [hidden, setHiddenIds] = useState<ReadonlySet<string>>(NOTHING);
  const [showHidden, setShowHidden] = useState(false);
  useEffect(() => {
    let current = true;
    getHidden().then(result => { if (current) setHiddenIds(new Set(result.channelIds)); }).catch(() => {});
    return () => { current = false; };
  }, [humanId]);
  const boardIds = useMemo(() => new Set((cards ?? []).map(card => card.channelId)), [cards]);
  // Every loose chat, hidden or not and before live state: what the live store covers besides the cards.
  const candidates = useMemo(() => cards ? looseChats({channels, projects, boardChannelIds: boardIds, hidden: NOTHING, username, userId: humanId, pulses: NO_PULSES, showHidden: true, personalAgent}) : [],
    [cards, channels, projects, boardIds, username, humanId, personalAgent]);
  const candidatesRef = useRef(candidates); candidatesRef.current = candidates;

  useEffect(() => {
    live.setCards([
      ...(cards ?? []).flatMap(card => card.access === 'open'
        ? [{channelId: card.channelId, agentNames: card.participants.filter(p => p.subscriberType === 'AGENT' && !isServiceAgent(p.subscriberId, service)).map(p => p.subscriberId)}] : []),
      ...candidates.map(chat => ({channelId: chat.channelId, agentNames: chat.agents.filter(name => !isServiceAgent(name, service))})),
    ]);
  }, [cards, candidates, live, service]);

  const [memberNotice, setMemberNotice] = useState<MemberNotice | null>(null);
  useEffect(() => { setMemberNotice(null); }, [canvasId]);
  const noticeId = useRef(0);
  const say = useCallback((text: string, undo?: () => void) => setMemberNotice({id: ++noticeId.current, text, undo}), []);
  // One toast at a time: a new notice of either kind replaces the one still showing.
  const [dockElement, setDockElement] = useState<HTMLDivElement | null>(null);
  const shownToast = useRef<ToastShown>({notice: null, member: null});
  const storeNotice = state.notice && state.canvasId === canvasId ? state.notice : null;
  useEffect(() => {
    const next = {notice: storeNotice, member: memberNotice?.id ?? null};
    const older = olderToast(shownToast.current, next);
    shownToast.current = next;
    if (older === 'notice') store.clearNotice();
    else if (older === 'member') setMemberNotice(null);
  }, [storeNotice, memberNotice?.id, store]);
  /**
   * Board writes, plus the drop warning: a move or placement that puts a chat into an area with context AND
   * changes the chat's home says who can see it, with an Undo. The home comes from the server's answer, so
   * it is compared before and after rather than guessed. Undo moves a moved card back, or takes a placed card off
   * (which clears the home again).
   */
  const applyTracked = useCallback(async (op: BoardOp) => {
    if (op.kind !== 'moveCard' && op.kind !== 'placeCards') return store.apply(op);
    const prior = store.snapshot().board;
    const ids = op.kind === 'moveCard' ? [op.channelId] : op.cards.map(card => card.channelId);
    const ok = await store.apply(op);
    const now = store.snapshot().board;
    if (!ok || !prior || !now || now.canvas.id !== prior.canvas.id) return ok;
    const withContext = (areaId: string | undefined) => {
      const area = summaryRef.current?.areas.find(a => a.areaId === areaId);
      return Boolean(area && (area.hasContext || area.links.some(link => link.available)));
    };
    const changed = ids.flatMap(channelId => {
      const before = prior.cards.find(card => card.channelId === channelId), after = now.cards.find(card => card.channelId === channelId);
      if (!after || after.access !== 'open' || !after.home?.isHere) return [];
      const area = areaFor(cardCentre(after), now.areas)?.id;
      const was = before?.access === 'open' ? before.home : null;
      // The home was already on this canvas when the card was home before the drop.
      const wasHere = Boolean(before && was?.isHere);
      const sameHome = wasHere && was!.label === after.home.label && areaFor(cardCentre(before!), prior.areas)?.id === area;
      // A home newly on this canvas brings the canvas's own notes and files too, in an area or not.
      const canvasContext = !wasHere && Boolean(summaryRef.current?.canvas.hasContext);
      return !sameHome && (canvasContext || withContext(area)) ? [{channelId, before, x: after.x, y: after.y}] : [];
    });
    if (!changed.length) return ok;
    const canvasOfDrop = now.canvas.id;
    say(CONTEXT_WARNING, () => {
      setMemberNotice(null);
      // Only on the canvas the drop happened on, and only a card still where the drop left it: a newer move stays.
      const current = store.snapshot().board;
      if (!current || current.canvas.id !== canvasOfDrop) return;
      for (const {channelId, before, x, y} of changed) {
        const card = current.cards.find(c => c.channelId === channelId);
        if (!card || card.x !== x || card.y !== y) continue;
        void store.apply(before ? {kind: 'moveCard', channelId, x: before.x, y: before.y, w: before.w} : {kind: 'removeCard', channelId});
      }
    });
    return ok;
  }, [store, say]);
  const controls = useRef<SurfaceControls | null>(null);
  // Live presence on the open canvas: cursors, moves and who is here; anyone's saved change refreshes the board at once.
  const [presence, setPresence] = useState<PresenceClient | null>(null);
  const presenceRef = useRef(presence); presenceRef.current = presence;
  const presenceCanvas = state.canvasId === canvasId ? state.board?.canvas.id ?? null : null;
  useEffect(() => {
    if (!presenceCanvas || !humanId) return;
    const client = createPresenceClient({url: presenceUrl(wsUrl(), presenceCanvas), humanId,
      onChanged: () => { void store.refresh(); },
      onConnection: pushed => store.setIntervalMs(pushed ? PUSHED_SYNC_INTERVAL_MS : SYNC_INTERVAL_MS),
      onDenied: target => {
        controls.current?.cancelHold(target);
        const holder = client.snapshot().holds.get(holdKey(target))?.peer.name;
        say(holder ? `${holder} is moving this.` : 'Someone else is moving this.');
      }});
    setPresence(client);
    return () => { client.close(); setPresence(null); store.setIntervalMs(SYNC_INTERVAL_MS); };
  }, [presenceCanvas, humanId, store, say]);
  /** A face in Here now: show where that person is pointing, or the middle of what they see. */
  const lookAtPeer = useCallback((peer: PresencePeer) => {
    if (peer.cursor) controls.current?.lookAt(peer.cursor);
    else if (peer.view) controls.current?.lookAt({x: peer.view.cx, y: peer.view.cy}, peer.view.zoom);
  }, []);
  /** A card's measured height once it is mounted, else the placement estimate. Placement only; never area membership. */
  const heightOf = useCallback((channelId: string) => controls.current?.cardHeight(channelId) ?? CARD_PLACE_HEIGHT, []);
  const measured = useCallback((cards: readonly BoardCard[]): Placed[] => cards.map(card => ({x: card.x, y: card.y, w: card.w, h: heightOf(card.channelId)})), [heightOf]);
  /** A new area whose title opens for typing as soon as it is shown (drawn, or made from chats). */
  const [renameAreaId, setRenameAreaId] = useState<string | null>(null);
  useEffect(() => { setRenameAreaId(null); }, [canvasId]);
  const renameStarted = useCallback((areaId: string) => setRenameAreaId(current => current === areaId ? null : current), []);
  /**
   * Places the chats in a 3-wide grid at the viewport centre, optionally inside a new area, in one call.
   * A grid (or its area) that would cover existing cards moves down below them.
   */
  const place = useCallback((channelIds: string[], withArea: boolean) => {
    const current = store.snapshot().board;
    if (!current || !channelIds.length) return Promise.resolve(false);
    const centre = clampPoint(controls.current?.centre() ?? {x: 0, y: 0});
    const first = gridPlacement(channelIds, centre);
    const dy = clearOfCards(withArea ? areaAround(first.bounds) : first.bounds, measured(current.cards));
    const {cards: placed, bounds} = dy ? gridPlacement(channelIds, clampPoint({x: centre.x, y: centre.y + dy})) : first;
    const area: NewArea | undefined = withArea ? {id: crypto.randomUUID(), title: 'New area', ...areaAround(bounds), tint: TINTS[current.areas.length % TINTS.length]} : undefined;
    const saved = applyTracked({kind: 'placeCards', cards: placed, ...(area ? {area} : {})});
    // The mock's areaFromChats: frame the new area, open its title for typing and say what to do next.
    if (area) void saved.then(ok => {
      if (!ok) return;
      say(`New area with ${channelIds.length} chat${channelIds.length === 1 ? '' : 's'}. Rename it, and add context they should all share.`);
      requestAnimationFrame(() => { controls.current?.reveal({areaId: area.id}); setRenameAreaId(area.id); });
    });
    return saved;
  }, [store, applyTracked, say, measured]);
  /** Chats dropped from the drawer; dropped into an area, that area grows so they all fit inside it. */
  const connectRef = useRef<(from: string, to: string) => Promise<boolean>>(async () => false);
  const dropChat = useCallback((channelIds: string[], at: Point, onto?: string) => {
    const current = store.snapshot().board;
    if (!current) return;
    const ids = [...new Set(channelIds)].filter(id => !current.cards.some(card => card.channelId === id) && candidatesRef.current.some(chat => chat.channelId === id)).slice(0, MAX_BULK);
    if (!ids.length) return;
    // One chat on an open card is placed below-right of it and linked from it (the mock's place with linkTo).
    const card = onto ? current.cards.find(c => c.channelId === onto) : undefined;
    const action = looseDropAction(ids, card, canLinkLoose(flowsOn, current.canvas.role));
    const targetRect = action.kind === 'placeAndLink' && card ? measured([card])[0] : undefined;
    const cards = targetRect ? [{channelId: ids[0]!, ...clampPoint(besideCard({...targetRect, h: targetRect.h ?? CARD_PLACE_HEIGHT}))}] : dropLayout(ids, at, measured(current.cards)).map(card => ({...card, ...clampPoint(card)}));
    const placed = applyTracked({kind: 'placeCards', cards});
    // A failed placement links nothing; a failed link shows its own toast and the card stays placed.
    if (action.kind === 'placeAndLink') void placed.then(ok => { if (ok) void connectRef.current(action.from, ids[0]!); });
    const here = targetRect ? cards[0]! : at;
    const target = areaFor(here, current.areas);
    // The dropped cards are not mounted yet, so the area grows for the placement estimate.
    const grown = target ? growToFit(target, cards.map(card => ({...card, w: DEFAULT_CARD_WIDTH, h: CARD_PLACE_HEIGHT}))) : null;
    if (target && grown) void store.apply({kind: 'patchArea', areaId: target.id, patch: grown});
  }, [store, applyTracked, measured, flowsOn]);
  // The Loose chats drawer (under its top-bar button, over the canvas, which keeps its width) and the agent picker (above
  // the tray) can overlap, so opening either closes the other, as in the mock. Both start closed.
  const drawerId = useId();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [drawerFocus, setDrawerFocus] = useState(0);
  const looseButton = useRef<HTMLButtonElement>(null);
  const showDrawer = useCallback((open: boolean) => { setDrawerOpen(open); if (open) setPickerOpen(false); }, []);
  const showPicker = useCallback((open: boolean) => { setPickerOpen(open); if (open) setDrawerOpen(false); }, []);
  const drawerRef = useRef(drawerOpen); drawerRef.current = drawerOpen;
  /** The open drawer's answer to the button: whether it is under it, and going back there (drawer-size.ts). */
  const drawerControl = useRef<DrawerControl | null>(null);
  // The phone list has no drawer: the toggle selects the list's own Loose chats segment instead.
  const [phoneLoose, setPhoneLoose] = useState(0);
  const toggleDrawer = useCallback(() => {
    // A phone chat covers the canvas or list, so it closes first; on the canvas the drawer then opens.
    const covered = Boolean(phoneRef.current && modeRef.current);
    if (covered) closeRef.current();
    if (phoneListRef.current) { setPhoneLoose(n => n + 1); return; }
    // An open drawer that was dragged away, or left behind by a pan or zoom, comes back under the button and stays open.
    const control = drawerControl.current;
    if (!covered && drawerRef.current && control && !control.atHome()) { control.goHome(); return; }
    const open = covered || !drawerRef.current;
    showDrawer(open);
    if (open) setDrawerFocus(n => n + 1);
  }, [showDrawer]);
  /** The phone's List toggle: an open chat (which covers both views) closes, so the switch is seen, and the choice is kept. */
  const choosePhoneView = useCallback((view: PhoneView) => {
    if (modeRef.current) closeRef.current();
    setDrawerOpen(false);
    setPhoneView(view);
    writePhoneView(view);
  }, []);
  const closeDrawer = useCallback((returnFocus: boolean) => {
    setDrawerOpen(false);
    if (returnFocus) looseButton.current?.focus({preventScroll: true});
  }, []);
  /** New area from these: the chats in a new area at the view's centre, its title open for typing; the drawer closes (the mock's areaFromChats). */
  const newArea = useCallback(async (channelIds: string[]) => {
    const ok = await place(channelIds, true);
    if (ok) setDrawerOpen(false);
    return ok;
  }, [place]);

  // A chat that belongs on a canvas this person cannot open shows the request page instead (see chatRoute).
  const [gate, setGate] = useState<{canvasId: string; canvas: ClosedCanvas; channelId: string; mode: CanvasChatMode} | null>(null);
  const gated = Boolean(gate && gate.canvasId === canvasId && gate.channelId === chatChannelId);
  // A chat that is not a card here waits until it is located, so it never flashes open over the wrong canvas.
  const routeKey = board && board.canvas.id === canvasId && chatChannelId && chatMode && !boardIds.has(chatChannelId) ? `${board.canvas.id}\n${chatChannelId}` : null;
  const [routedKey, setRoutedKey] = useState<string | null>(null);
  // Until the board is in, whether the chat is a card here is unknown (a canvas that is gone or failed waits for nothing).
  const boardPending = Boolean(canvasId && !board && !(state.canvasId === canvasId && (state.status === 'gone' || state.status === 'error')));
  const routePending = Boolean(chatChannelId && chatMode && (boardPending || (routeKey && routedKey !== routeKey)));
  // One chat at a time, and only one this person can read: never a locked or unavailable card's.
  const chatShown = Boolean(chat && chatChannelId && chatMode && !gated && !routePending && channels.some(channel => channel.id === chatChannelId));
  // A phone has room for one full-screen chat: a split chat (a `mode=split` URL, or a tablet rotated to phone width) shows in focus.
  const shownMode = shownChatMode(phone, chatMode);
  // On a phone the drawer closes whenever a chat opens over it (a row, search, Needs you, a card, the URL), before paint.
  const phoneChatKey = phone && chatShown ? chatChannelId : null;
  useLayoutEffect(() => { if (phoneChatKey) setDrawerOpen(false); }, [phoneChatKey]);
  const openCard = cards?.find(card => card.channelId === chatChannelId);
  /**
   * A focus chat on the desktop is a window: fixed to the screen beside its card (or cascaded), dragged by its header, over
   * a canvas that stays fully usable (no dimming, nothing hidden). A phone has room for one chat at a time: it fills the body.
   */
  const windowed = chatShown && chatMode === 'focus' && !phone;
  /** A chat's name in its window header: its card's title, else its loose-chat title, else `Chat`. */
  const titleFor = (channelId: string | null) => {
    const card = cards?.find(c => c.channelId === channelId);
    return (card?.access === 'open' ? cardTitle(card) : null) ?? candidates.find(c => c.channelId === channelId)?.title ?? 'Chat';
  };
  /** Who is in a chat (its open card's participants, else its channel's). */
  const participantsOf = (channelId: string | null) => {
    const card = cards?.find(c => c.channelId === channelId);
    return (card?.access === 'open' ? card.participants : channels.find(channel => channel.id === channelId)?.participants) ?? [];
  };
  const personOf = (p: {subscriberType: string; subscriberId: string}): ChatPerson =>
    ({agent: p.subscriberType === 'AGENT', name: p.subscriberId, service: p.subscriberType === 'AGENT' && isServiceAgent(p.subscriberId, service)});
  const chatTitle = titleFor(chatChannelId);
  /** The open chat's project when this person owns it: only the owner may rename it (PATCH /api/projects/:id). */
  const chatProject = projects.find(project => project.channelId === chatChannelId && project.ownerId === humanId) ?? null;
  // A loose chat this person may place: an editor's, with the canvas shown (the phone list has none to place it on).
  const canPlaceLoose = Boolean(board && chatShown && !openCard && !phoneList && board.canvas.role !== 'view' && candidates.some(c => c.channelId === chatChannelId));
  // The header's Area picker: editors only, for a card on a canvas with areas, or a loose chat (which can also go on the
  // canvas outside any area, so it has the picker even on a canvas without areas).
  const chatArea = board && chatShown && board.canvas.role !== 'view' && (openCard ? openCard.access === 'open' && board.areas.length : candidates.some(c => c.channelId === chatChannelId) && (board.areas.length || canPlaceLoose))
    ? {areas: board.areas.map(a => ({id: a.id, title: a.title})), current: openCard ? areaFor(cardCentre(openCard), board.areas)?.id ?? null : null,
      placed: Boolean(openCard), onCanvas: canPlaceLoose, onMove: (areaId: string | null) => void moveToAreaRef.current(chatChannelId!, areaId)}
    : undefined;
  // The keyboard (and single-pointer) way to put one loose chat on the canvas, beside dragging its drawer row.
  const placeHere = canPlaceLoose ? () => void moveToAreaRef.current(chatChannelId!, null) : undefined;
  // The header's sub-line: who is in the chat, then where it sits and which context it reads (home semantics).
  const chatPeople = participantsOf(chatChannelId);
  /** A window's sub-line (any open chat, active or not): who is in it, where its card sits and which context it reads. */
  const subFor = (channelId: string): ChatSub | undefined => {
    if (!board) return undefined;
    const card = cards?.find(c => c.channelId === channelId);
    const channel = channels.find(c => c.id === channelId);
    const home = card?.access === 'open' ? areaFor(cardCentre(card), board.areas) ?? null : null;
    return {
      people: participantsOf(channelId).map(personOf),
      state: channel?.archivedAt ? 'Archived' : channel?.canPost === false ? 'Read-only' : undefined,
      place: card?.access === 'open'
        ? {kind: 'card', area: home ? home.title || 'Untitled area' : null,
          sees: chatSees(card, board.canvas.name, home, home ? areaContext.get(home.id)?.links ?? [] : [])}
        : {kind: 'loose'},
      onSees: (areaId, opener) => openPanel(areaId ? {kind: 'area', areaId} : {kind: 'canvas'}, opener),
    };
  };
  const chatSub = chatShown && chatChannelId ? subFor(chatChannelId) : undefined;
  /** The tint of the area a chat's card sits in (none for a loose chat or a card outside every area): its window wears it. */
  const tintFor = (channelId: string | null) => {
    const card = cards?.find(c => c.channelId === channelId);
    return board && card?.access === 'open' ? areaFor(cardCentre(card), board.areas)?.tint : undefined;
  };
  // "Use this area's context": chat members only, for a card on this canvas that is not the chat's home.
  const chatMember = openCard?.access === 'open' && (openCard.participants.some(p => p.subscriberType === 'HUMAN' && p.subscriberId === username)
    || channels.find(channel => channel.id === chatChannelId)?.ownerHumanId === humanId);
  const useHere = board && chatShown && openCard?.access === 'open' && chatMember && !openCard.home?.isHere
    ? async () => {
      const name = areaFor(cardCentre(openCard), board.areas)?.title || board.canvas.name;
      try {
        await setCardHome(board.canvas.id, openCard.channelId);
        await store.refresh({force: true});
        say(`This chat now uses ${name}'s context.`);
      } catch { say('Could not change the context. Try again.'); }
    }
    : undefined;
  const modeRef = useRef(shownMode); modeRef.current = chatShown ? shownMode : null;
  /** Moves the view so a card sits where a sheet of the open chat's height, centred, would fit above the bottom box. */
  const viewRoot = useRef<HTMLElement>(null);
  const presentCard = useCallback((channelId: string) => {
    const root = viewRoot.current, surface = root?.querySelector('.canvas-surface')?.getBoundingClientRect();
    const dock = root?.querySelector('.canvas-dock')?.getBoundingClientRect();
    const sheet = root?.querySelector<HTMLElement>('.canvas-chat[data-mode="focus"]:not(.is-passive)');
    const dockTop = surface && dock?.height ? dock.top - surface.top : null;
    // The card lands clear of an open Loose chats drawer when the sheet fits beside it.
    const drawer = root?.querySelector('.canvas-drawer')?.getBoundingClientRect();
    const edges = surface && drawer?.width ? {left: drawer.left - surface.left, right: drawer.right - surface.left} : null;
    return controls.current?.present(channelId, Math.max(SHEET_OPEN_HEIGHT, sheet?.offsetHeight ?? 0), dockTop, edges) ?? false;
  }, []);
  /** Shows a card: a focus chat's card where its sheet fits, any other centred at a readable zoom. */
  const showCard = useCallback((channelId: string) => {
    if (modeRef.current === 'focus' && !phoneRef.current) presentCard(channelId);
    else controls.current?.reveal({channelId});
  }, [presentCard]);
  /**
   * Chat windows (desktop focus mode): this canvas's open windows, front to back, with their top-left in canvas units:
   * they sit on the canvas like its cards, so pan and zoom move and scale them (`followView`). The active one is App's open chat; the others are passive and show their own
   * live thread. Kept per canvas in session storage (dropping chats no longer in the person's list), so a reload brings
   * them back. Phones never use them; split screen hides them and keeps the list for floating again.
   */
  const [winState, setWinState] = useState<{canvasId: string | null; list: WindowList}>(() => ({canvasId, list: canvasId ? readWindows(canvasId) : NO_WINDOWS}));
  // Another canvas: its own windows, read in this render so no window of the last canvas is ever drawn over this one.
  if (winState.canvasId !== canvasId) setWinState({canvasId, list: canvasId ? readWindows(canvasId) : NO_WINDOWS});
  const windows = winState.canvasId === canvasId ? winState.list : NO_WINDOWS;
  const setWindows = useCallback((change: (list: WindowList) => WindowList) =>
    setWinState(current => { const list = change(current.list); return list === current.list ? current : {...current, list}; }), []);
  useEffect(() => { if (winState.canvasId) writeWindows(winState.canvasId, winState.list); }, [winState]);
  // Chats that left the person's list close their windows (not before App's first channel read, when the list is empty).
  useEffect(() => {
    if (!channels.length) return;
    const ids = new Set(channels.map(channel => channel.id));
    setWindows(list => { const next = pruneWindows(list, ids); return next.length === list.length ? list : next; });
  }, [channels, canvasId, setWindows]);
  // The windows this person can open now (never on phones), and those drawn: floating mode, i.e. no split-screen chat.
  const openable = useMemo(() => phone ? NO_WINDOWS : windows.filter(win => channels.some(channel => channel.id === win.channelId)), [phone, windows, channels]);
  const floatingOn = !phone && !(chatShown && chatMode === 'split');
  const shownWindows = floatingOn ? openable : NO_WINDOWS;
  const hasWindows = openable.length > 0;
  const activeWindowId = windowed ? chatChannelId : null;
  const windowsRef = useRef(openable); windowsRef.current = openable;
  const activeWindowRef = useRef(activeWindowId); activeWindowRef.current = activeWindowId;
  const chatIdRef = useRef(chatChannelId); chatIdRef.current = chatChannelId;
  /** The room windows are sized and opened in (the surface clear of the bottom box, in surface px), measured while any is open and on a resize. */
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const windowFor = windowed ? chatChannelId : null;
  // Placed again once the stage is there: a chat opened while the canvas loads (a reload or deep link) first measures the
  // bare body, with no card and no bottom box to keep clear of.
  const stageFor = board?.canvas.id ?? null;
  const placedEarly = useRef<string | null>(null);
  const boardNow = useRef(board); boardNow.current = board;
  /** The active window the view last came to (once per activation, so a pan away is not undone). */
  const shownFor = useRef<string | null>(null);
  /**
   * The one place a window opens: whenever a chat becomes the active floating chat (a card, the drawer, a new chat, Needs
   * you, search, a fork, the URL, or the header's float button), it comes to the front, or opens beside its card (right,
   * else left), else cascaded from the front window when that is on screen, else at the room's top-left (clear of an open
   * Loose chats drawer when it fits). A 5th window closes the back-most passive one. Before paint, so a window never shows
   * at a fallback spot. When the window (with a new window's card) is not fully on screen at a readable zoom, the view
   * then moves to show it.
   */
  useLayoutEffect(() => {
    if (!windowFor) shownFor.current = null;
    if (!floatingOn || (!windowFor && !hasWindows)) return;
    const body = viewRoot.current?.querySelector<HTMLElement>('.canvas-body');
    if (!body) return;
    const frame = windowFrame(body);
    setBounds(frame.bounds);
    if (!windowFor) return;
    const staged = Boolean(body.querySelector('.canvas-stage'));
    const view = controls.current?.view() ?? ORIGIN;
    const drawer = body.querySelector('.canvas-drawer')?.getBoundingClientRect();
    const room = clearOfDrawer(frame.bounds, drawer?.width ? {left: drawer.left - frame.surface.left, right: drawer.right - frame.surface.left} : null);
    const card = boardNow.current?.cards.find(c => c.channelId === windowFor) ?? null;
    const open = windowsRef.current.find(win => win.channelId === windowFor);
    let at: Point;
    if (open && (placedEarly.current !== windowFor || !staged)) {
      at = open;
      setWindows(list => list[0]?.channelId === windowFor ? list : bringToFront(list, windowFor));
    } else {
      placedEarly.current = staged ? null : windowFor;
      at = placeWindow(card, windowsRef.current.find(win => win.channelId !== windowFor) ?? null, view, room);
      setWindows(list => openWindow(list.filter(win => win.channelId !== windowFor), windowFor, at, windowFor));
    }
    if (!staged || shownFor.current === windowFor) return;
    shownFor.current = windowFor;
    const rects = [windowRect(at, frame.bounds), ...(card && !open ? [{x: card.x, y: card.y, w: card.w, h: heightOf(card.channelId)}] : [])];
    const next = viewToShow(rects, view, room);
    // After any reveal of the card that opened it (search, Needs you), so the window ends up in view too.
    if (next) requestAnimationFrame(() => requestAnimationFrame(() => controls.current?.moveTo(next)));
  }, [floatingOn, windowFor, stageFor, hasWindows, setWindows, heightOf]);
  /**
   * Draws the windows at the canvas's pan and zoom: `--view-x/--view-y` (the canvas origin in `.canvas-body` px) and
   * `--view-z`, set on each window itself. On `.canvas-body` they were inherited by every card on the surface, so each
   * pan frame restyled the whole canvas (150 cards at Fit fell under 30 fps); with no window open nothing is read or set.
   */
  const followView = useCallback((view: View) => {
    const centre = controls.current?.centre();
    const limit = (n: number) => Math.max(-1_000_000, Math.min(1_000_000, n));
    if (centre) presenceRef.current?.view({cx: limit(centre.x), cy: limit(centre.y), zoom: view.zoom});
    const body = viewRoot.current?.querySelector<HTMLElement>('.canvas-body');
    const surface = body?.querySelector('.canvas-surface');
    // The windows, and the Loose chats drawer once it sits on the canvas.
    const windows = body?.querySelectorAll<HTMLElement>('.canvas-chat[data-window="true"], .canvas-drawer.is-placed');
    if (!body || !surface || !windows?.length) return;
    const b = body.getBoundingClientRect(), s = surface.getBoundingClientRect();
    const x = `${Math.round(s.left - b.left + view.x)}px`, y = `${Math.round(s.top - b.top + view.y)}px`, z = String(view.zoom);
    for (const win of windows) {
      win.style.setProperty('--view-x', x);
      win.style.setProperty('--view-y', y);
      win.style.setProperty('--view-z', z);
    }
  }, []);
  /** The view in `.canvas-body` px (what followView writes): the Loose chats drawer opens under its button in it. */
  const bodyView = useCallback(() => {
    const body = viewRoot.current?.querySelector<HTMLElement>('.canvas-body'), surface = body?.querySelector('.canvas-surface'), view = controls.current?.view();
    if (!body || !surface || !view) return null;
    const b = body.getBoundingClientRect(), s = surface.getBoundingClientRect();
    return {x: Math.round(s.left - b.left + view.x), y: Math.round(s.top - b.top + view.y), zoom: view.zoom};
  }, []);
  // A window that mounts (or turns into one) between view changes takes the current view at once, before paint.
  useLayoutEffect(() => { const view = controls.current?.view(); if (view) followView(view); });
  // Any change of room re-measures: the window, a sidebar resize (the body), or a bottom box that grows or shrinks (the
  // dock). Windows keep their canvas spots; only their size follows the room.
  useEffect(() => {
    if (!floatingOn || !hasWindows) return;
    const body = viewRoot.current?.querySelector<HTMLElement>('.canvas-body');
    if (!body) return;
    const measure = () => {
      const next = windowFrame(body).bounds;
      setBounds(current => current && current.left === next.left && current.top === next.top && current.right === next.right && current.bottom === next.bottom ? current : next);
    };
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    for (const element of [body, body.querySelector('.canvas-stage'), body.querySelector('.canvas-dock')]) if (element) observer?.observe(element);
    return () => { window.removeEventListener('resize', measure); observer?.disconnect(); };
  }, [floatingOn, hasWindows, stageFor]);
  /** A dragged window's new top-left (canvas units), saved on release. */
  const moveWin = useCallback((channelId: string, at: Point) => setWindows(list => moveWindow(list, channelId, at)), [setWindows]);
  /** A window's size from its corner grip (null: back to the default size), saved on release. */
  const resizeWin = useCallback((channelId: string, size: WindowSize | null) => setWindows(list => resizeWindow(list, channelId, size)), [setWindows]);
  /**
   * Each open window holds its chat's live core (the active one too, so it can show its own thread until App's chat is
   * ready and is instant once passive again). Released when the window closes, the canvas changes or the view unmounts.
   */
  const coreKey = openable.map(win => win.channelId).join('\n');
  const heldCores = useRef<{from: WindowCores; cores: Map<string, ChannelEventsCore>}>({from: windowCores, cores: new Map()});
  const [cores, setCores] = useState<ReadonlyMap<string, ChannelEventsCore>>(NO_CORES);
  useLayoutEffect(() => {
    const held = heldCores.current;
    // A new session's cores: the old ones are dropped with their session.
    if (held.from !== windowCores) {
      for (const id of held.cores.keys()) held.from.release(id);
      heldCores.current = {from: windowCores, cores: new Map()};
    }
    const now = heldCores.current, want = new Set(coreKey ? coreKey.split('\n') : []);
    for (const id of [...now.cores.keys()]) if (!want.has(id)) { windowCores.release(id); now.cores.delete(id); }
    for (const id of want) if (!now.cores.has(id)) now.cores.set(id, windowCores.acquire(id));
    setCores(new Map(now.cores));
  }, [coreKey, windowCores]);
  useEffect(() => () => {
    const held = heldCores.current;
    for (const id of held.cores.keys()) held.from.release(id);
    held.cores.clear();
  }, []);
  // Only chats in App's visible list open: a UI-hidden chat is never loaded or marked seen behind the canvas.
  const visibleRef = useRef(channels); visibleRef.current = channels;
  // A chat that already has a window only comes forward, so its history entry is replaced like an activation.
  const openRef = useRef(onOpenChat);
  openRef.current = (channelId: string, mode: CanvasChatMode, options?: {replace?: boolean}) => {
    if (!visibleRef.current.some(channel => channel.id === channelId)) return;
    const raised = mode === 'focus' && !phoneRef.current && windowsRef.current.some(win => win.channelId === channelId);
    const replace = options?.replace ?? (raised || undefined);
    onOpenChat(channelId, mode, replace === undefined ? undefined : {replace});
  };
  // The open chat left the visible list (hidden, or access lost): close it in place of this entry.
  const closeRef = useRef(onCloseChat); closeRef.current = onCloseChat;
  const listed = useRef(false);
  useEffect(() => {
    if (!chatChannelId) { listed.current = false; return; }
    if (channels.some(channel => channel.id === chatChannelId)) { listed.current = true; return; }
    // Before App's first channel read the list is empty; App's own load closes an unreadable chat from the URL.
    if (listed.current || channels.length) { listed.current = false; closeRef.current({replace: true}); }
  }, [chatChannelId, channels]);
  /**
   * A press, Enter or Space, or file drop in a passive window: it comes to the front and becomes the active chat (no new
   * history entry). `then`: a header control pressed in the passive window (a selector), pressed again in the active one
   * once it is ready, so a passive window's header works in one press like the active one's.
   */
  const replyTo = useRef<{channelId: string; then?: string} | null>(null);
  const activateWin = useCallback((channelId: string, then?: string) => {
    if (channelId === activeWindowRef.current) return;
    setWindows(list => bringToFront(list, channelId));
    replyTo.current = {channelId, then};
    openRef.current(channelId, 'focus', {replace: true});
  }, [setWindows]);
  /** A passive window's header drag started: it comes to the front at once (it becomes active on release). */
  const raiseWin = useCallback((channelId: string) => setWindows(list => list[0]?.channelId === channelId ? list : bringToFront(list, channelId)), [setWindows]);
  // Its message box takes focus once App's chat for it is ready (the window shows its own thread until then).
  useEffect(() => {
    const pending = replyTo.current;
    if (pending === null) return;
    if (pending.channelId !== chatChannelId || !windowed) { replyTo.current = null; return; }
    if (!chatReady) return;
    replyTo.current = null;
    const frame = requestAnimationFrame(() => {
      const active = viewRoot.current?.querySelector<HTMLElement>('.canvas-chat[data-window="true"]:not(.is-passive)');
      const control = pending.then ? active?.querySelector<HTMLElement>(pending.then) : null;
      if (control) control.click();
      else active?.querySelector<HTMLTextAreaElement>('textarea')?.focus({preventScroll: true});
    });
    return () => cancelAnimationFrame(frame);
  }, [chatReady, chatChannelId, windowed]);
  /** Close on a window: the active one hands the box to the next window front to back, or closes the chat when it was the last. */
  const closeWin = useCallback((channelId: string) => {
    const {next} = closeWindow(windowsRef.current, channelId);
    setWindows(list => list.some(win => win.channelId === channelId) ? closeWindow(list, channelId).list : list);
    if (channelId !== activeWindowRef.current) return;
    if (next) openRef.current(next, 'focus', {replace: true}); else closeRef.current();
  }, [setWindows]);
  // The active chat closed some other way (App, a fork, the chat leaving the list): its window closes with it. Passive ones stay.
  const lastActive = useRef<{canvasId: string | null; channelId: string} | null>(null);
  useEffect(() => {
    const was = lastActive.current;
    lastActive.current = chatChannelId ? {canvasId, channelId: chatChannelId} : null;
    if (!was || chatChannelId || was.canvasId !== canvasId || phoneRef.current) return;
    setWindows(list => list.some(win => win.channelId === was.channelId) ? closeWindow(list, was.channelId).list : list);
  }, [chatChannelId, canvasId, setWindows]);
  // The context popover floats over the canvas: opening it leaves an open chat (split or focus) as it is.
  // The same opener closes it again; another opener moves it there.
  const panelRef = useRef(panel); panelRef.current = panel;
  const openPanel = useCallback((scope: PanelScope, anchor: HTMLElement | null) => {
    const open = panelRef.current;
    const same = open && open.kind === scope.kind && (scope.kind === 'canvas' || (open.kind === 'area' && open.areaId === scope.areaId));
    setPanel(same && open.anchor === anchor ? null : {...scope, anchor});
  }, []);
  /**
   * Files on a card go to that chat, in split screen unless a chat is already open (R10). Files on an area go straight
   * into its context with a progress notice and a toast, opening nothing; while that area's popover is open they join
   * its Files section instead. A viewer's drop on an area only says why nothing happened.
   */
  const [areaFiles, setAreaFiles] = useState<{id: number; areaId: string; files: File[]} | null>(null);
  const [areaUploads, setAreaUploads] = useState<AreaUpload[]>([]);
  useEffect(() => { setAreaUploads([]); }, [canvasId]);
  const uploadId = useRef(0);
  const roleRef = useRef(board?.canvas.role); roleRef.current = board?.canvas.role;
  const chatFilesRef = useRef(onChatFiles); chatFilesRef.current = onChatFiles;
  const uploadToArea = useCallback((areaId: string, dropped: File[]) => {
    const current = store.snapshot().board;
    const area = current?.areas.find(a => a.id === areaId);
    if (!current || !area) return;
    const canvas = current.canvas.id, name = area.title || 'Untitled area';
    const files = dropped.slice(0, MAX_MESSAGE_ATTACHMENTS), cut = dropped.length - files.length;
    const id = ++uploadId.current, done = new Array<number>(files.length).fill(0);
    const text = `Adding ${files.length} file${s(files.length)} to ${name}'s context…`;
    setAreaUploads(rows => [...rows, {id, text, progress: 0}]);
    const progress = () => setAreaUploads(rows => rows.map(row => row.id === id ? {...row, progress: done.reduce((a, b) => a + b, 0) / files.length} : row));
    void Promise.allSettled(files.map((file, n) => uploadContextFile(canvas, {kind: 'area', areaId}, file, fraction => { done[n] = fraction; progress(); })
      .then(saved => { done[n] = 1; progress(); return saved; })))
      .then(results => {
        setAreaUploads(rows => rows.filter(row => row.id !== id));
        loadSummary(canvas);
        if (store.snapshot().board?.canvas.id !== canvas) return;
        const added = results.filter(result => result.status === 'fulfilled').length;
        const failed = results.flatMap((result, n) => result.status === 'rejected' ? [{name: files[n].name, reason: errorText(result.reason, 'Upload failed')}] : []);
        // The spec's warning when chats in the area (or in areas that use it) read this context.
        const board = store.snapshot().board!;
        const holdsChat = board.cards.some(card => areaFor(cardCentre(card), board.areas)?.id === areaId);
        const parts = [
          added ? `Added ${added} file${s(added)} to ${name}'s context. Every chat in the area can now see ${them(added)}.` : '',
          failed.length ? `Could not add ${joinNames(failed.map(f => f.name))}: ${failed[0].reason}` : '',
          cut ? `Only the first ${MAX_MESSAGE_ATTACHMENTS} files were added.` : '',
          added && holdsChat ? CONTEXT_WARNING : '',
        ];
        say(parts.filter(Boolean).join(' '));
      });
  }, [store, loadSummary, say]);
  const dropFiles = useCallback((target: FileDropTarget, files: File[], folders: boolean) => {
    if (target.kind === 'area' && roleRef.current === 'view') { say(VIEW_ONLY_FILES); return; }
    if (folders && (target.kind === 'card' ? visibleRef.current.some(channel => channel.id === target.channelId) : true)) say(FOLDER_NOTICE);
    if (!files.length) return;
    if (target.kind === 'card') {
      if (!visibleRef.current.some(channel => channel.id === target.channelId)) return;
      setSelectedId(target.channelId);
      openRef.current(target.channelId, modeRef.current ?? 'split');
      chatFilesRef.current(target.channelId, files, true);
      return;
    }
    const open = panelRef.current;
    if (open?.kind === 'area' && open.areaId === target.areaId) setAreaFiles(current => ({id: (current?.id ?? 0) + 1, areaId: target.areaId, files}));
    else uploadToArea(target.areaId, files);
  }, [say, uploadToArea]);
  // Files wait only for their own popover: once it closes or moves to another area they are gone.
  useEffect(() => { if (areaFiles && !(panel?.kind === 'area' && panel.areaId === areaFiles.areaId)) setAreaFiles(null); }, [panel, areaFiles]);
  const openAreaContext = useCallback((areaId: string, opener: HTMLElement) => openPanel({kind: 'area', areaId}, opener), [openPanel]);
  // Empty canvas: files always go to the bottom box (even with a split chat open), which says so and takes focus.
  const dockFiles = useCallback((count: number) => say(`Attached ${count} file${s(count)}. Say what you want done with ${them(count)}, then press Send.`), [say]);
  // The banner during any file drag over the canvas, chat windows open or not (a window takes the drops on itself).
  const [fileDrag, setFileDrag] = useState(false);
  useEffect(() => {
    if (!canvasId || phone) { setFileDrag(false); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { clearTimeout(timer); setFileDrag(false); };
    const over = (event: DragEvent) => {
      if (!dragCarriesFiles(event.dataTransfer)) return;
      setFileDrag(true);
      clearTimeout(timer);
      // Dragover repeats while the pointer is in the window; a pause means it left or the drag ended.
      timer = setTimeout(stop, 300);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') stop(); };
    window.addEventListener('dragover', over, true);
    window.addEventListener('drop', stop, true);
    window.addEventListener('dragend', stop, true);
    window.addEventListener('keydown', key);
    return () => {
      stop();
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('drop', stop, true);
      window.removeEventListener('dragend', stop, true);
      window.removeEventListener('keydown', key);
    };
  }, [canvasId, phone]);
  // A card opens in focus, or replaces the split-screen chat beside the canvas.
  const openFromCard = useCallback((channelId: string) => { setSelectedId(channelId); openRef.current(channelId, modeRef.current ?? 'focus'); }, []);
  // Agents on cards: the selected card leads the tray's suggestions; membership goes through the engine.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => { setSelectedId(null); }, [canvasId]);
  const selected = cards?.find(card => card.channelId === selectedId && card.access === 'open');
  // Tray pins are personal and follow the person across canvases and devices; null until read. A failed read
  // shows the seed but is marked `failed`, so a star press re-reads first and never saves the seed over real pins.
  const [pins, setPinState] = useState<(AgentPins & {failed?: true}) | null>(null);
  const pinsRef = useRef(pins);
  const setPins = useCallback((next: (AgentPins & {failed?: true}) | null) => { pinsRef.current = next; setPinState(next); }, []);
  const agentsRef = useRef(roster); agentsRef.current = roster;
  // One saver and press queue per person: when the person changes or the view closes, pending saves are dropped and
  // answers still on their way are ignored, so one person's list is never saved under the next session.
  const pinControl = useRef<{press(name: string): void} | null>(null);
  useEffect(() => {
    let live = true;
    const fail = () => { if (live) setPins({agentNames: [], saved: false, failed: true}); };
    const saver = createPinSaver({
      put: putAgentPins, isConflict: isPinsConflict, onSaved: setPins,
      onError: confirmed => { setPins(confirmed); say(PINS_SAVE_FAILED); },
      // A seeded save met pins saved on another device: show those instead.
      onConflict: () => {
        load().then(() => { if (live) say(PINS_SAVED_ELSEWHERE); }).catch(() => { fail(); if (live) say(PINS_LOAD_FAILED); });
      },
    });
    async function load() {
      const result = await getAgentPins();
      if (!live) throw Error('Pins read for a previous person');
      saver.confirm(result);
      setPins(result);
      return result;
    }
    const presses = createPinPresses<AgentPins & {failed?: true}>({
      current: () => pinsRef.current, reload: load, onLoadFailed: () => say(PINS_LOAD_FAILED),
      apply: (name, state) => {
        const next = togglePin(effectivePins(state, agentsRef.current, humanId), name);
        if (!next) { say(AGENT_PIN_LIMIT_MESSAGE); return; }
        setPins({agentNames: next, saved: true});
        saver.save(next);
      },
    });
    pinControl.current = presses;
    setPins(null);
    load().catch(fail);
    return () => {
      live = false;
      saver.dispose();
      presses.dispose();
      if (pinControl.current === presses) pinControl.current = null;
    };
  }, [humanId, say, setPins]);
  // The pins the person sees (the seed until they save any). A star press saves that list with the one change.
  const shownPins = useMemo(() => effectivePins(pins, roster, humanId), [pins, roster, humanId]);
  const toggle = useCallback((name: string) => { pinControl.current?.press(name); }, []);
  const tray = useMemo(() => board ? trayAgents({agents: roster, cards: board.cards, areas: board.areas, selectedId: selected?.channelId ?? null, pins: shownPins})
    : {suggested: [], pinned: []}, [board, roster, selected, shownPins]);
  const busy = useMemo(() => busyCounts(board?.cards ?? [], pulses), [board, pulses]);
  // Every card with a window drawn gets the open ring (the active one keeps the stronger is-open).
  const windowKey = shownWindows.map(win => win.channelId).join('\n');
  const windowChannelIds = useMemo<ReadonlySet<string>>(() => windowKey ? new Set(windowKey.split('\n')) : NOTHING, [windowKey]);
  const owners = useMemo(() => new Map(humans.flatMap(person => person.id ? [[person.id, person.username] as const] : [])), [humans]);
  // Needs you and search. Only chats the person can see are named: open cards and loose chats, never a locked or unavailable card.
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    for (const card of cards ?? []) if (card.access === 'open') map.set(card.channelId, card.title || 'Untitled chat');
    for (const chat of candidates) map.set(chat.channelId, chat.title || 'Untitled chat');
    return map;
  }, [cards, candidates]);
  // Cards show their chat's Needs you items too (mentions and reviews), so the reviews are read here for both.
  const [needsOpen, setNeedsOpen] = useState(false);
  // Read once for a shown canvas, phones included: the phone list's Needs you takes them from here, and a loose chat
  // that only waits on a review turns the top-bar count coral there too. Read again as either Needs you opens.
  const [phoneNeedsOpen, setPhoneNeedsOpen] = useState(false);
  // Bumped after a review decided in the open chat's digest, so the reviews are read again at once.
  const [reviewsRead, rereadReviews] = useReducer((n: number) => n + 1, 0);
  const reviews = useReviews(needsOpen || phoneNeedsOpen, Boolean(canvasId), reviewsRead);
  const needsCache = useRef<ReadonlyMap<string, NeedsItem[]>>(new Map());
  // Flow items (approvals, paused links, missed runs) join from useFlows; cards show them as their pill too.
  const cardNeeds = useMemo(() => {
    const next = needsByChannel(needsYouItems({pulses, titles, reviews, projects, flows: flows.needs}), needsCache.current);
    needsCache.current = next;
    return next;
  }, [pulses, titles, reviews, projects, flows.needs]);
  // The drawer's rows read the same pulses and Needs you items as the cards: a row's reason, activity and chip.
  // Chats on other canvases (open to this person or not) open there, so they leave the drawer.
  const [placed, setPlaced] = useState<ReadonlySet<string>>(NOTHING);
  useEffect(() => {
    let current = true;
    getPlaced().then(result => { if (current) setPlaced(new Set(result.channelIds)); }).catch(() => {});
    return () => { current = false; };
  }, [canvasId, boardIds]);
  const placedElsewhere = useMemo(() => new Set([...placed].filter(id => !boardIds.has(id))), [placed, boardIds]);
  // Chats deleted here stay out of the drawer while the chat lists reload: their card leaves first.
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(NOTHING);
  const loose = useMemo(() => cards ? looseChats({channels: deleted.size ? channels.filter(channel => !deleted.has(channel.id)) : channels, projects, boardChannelIds: boardIds, placedElsewhere, hidden, username, userId: humanId, pulses, needs: cardNeeds, showHidden, showArchived: showHidden, personalAgent}) : [],
    [cards, channels, deleted, projects, boardIds, placedElsewhere, hidden, username, humanId, pulses, cardNeeds, showHidden, personalAgent]);
  // A chat opens on the canvas it belongs to: once per canvas and chat, a chat that is not a card here is located; it
  // switches to an open canvas that holds it, or shows the request page for a closed one, else stays as a loose chat.
  const routed = useRef<string | null>(null);
  const routeKeyRef = useRef(routeKey); routeKeyRef.current = routeKey;
  const needsRef = useRef(cardNeeds); needsRef.current = cardNeeds;
  const humansRef = useRef(humans); humansRef.current = humans;
  useEffect(() => {
    if (!chatChannelId) routed.current = null;
    if (!routeKey || routed.current === routeKey || !board || !chatChannelId || !chatMode) return;
    routed.current = routeKey;
    const here = board.canvas.id, channelId = chatChannelId, mode = chatMode;
    const mentioner = needsRef.current.get(channelId)?.find(item => item.kind === 'mention')?.from ?? null;
    const ownerId = mentioner ? humansRef.current.find(person => person.username === mentioner)?.id ?? null : null;
    locateChat(channelId).then(location => {
      if (routeKeyRef.current !== routeKey) return;
      const route = chatRoute(location, here, {ownerId});
      if (route.kind === 'switch') selectRef.current(route.canvasId, {replace: true, chat: {channelId, mode}});
      else if (route.kind === 'gate') { setGate({canvasId: here, canvas: route.canvas, channelId, mode}); setDrawerOpen(false); }
      setRoutedKey(routeKey);
    }).catch(() => { if (routeKeyRef.current === routeKey) setRoutedKey(routeKey); });
  }, [routeKey, board, chatChannelId, chatMode]);
  const ownsBoard = board?.canvas.role === 'owner', boardId = board?.canvas.id;
  useEffect(() => { if (ownsBoard && boardId) loadMembers(boardId); }, [ownsBoard, boardId, loadMembers]);
  const boardCards = board?.cards;
  const summaryLine = useMemo(() => boardCards ? summaryText(canvasSummary(boardCards, pulses)) : '', [boardCards, pulses]);
  const shownLoose = useMemo(() => showHidden ? loose.filter(chat => !hidden.has(chat.channelId) && !chat.archived) : loose, [loose, hidden, showHidden]);
  const looseHot = useMemo(() => shownLoose.some(looseNeedsYou), [shownLoose]);
  // Scheduled jobs (flows): the viewer's schedules and agents' own booked runs. Cards show a badge, the open chat its strips,
  // and the top bar the jobs in chats on this canvas or loose.
  const jobs = useMemo(() => scheduleJobs({schedules: flows.schedules.schedules, agentMade: flows.schedules.agentMade, triggers: flows.schedules.triggers, viewerId: humanId, names: owners, tz: browserZone()}),
    [flows.schedules, humanId, owners]);
  const jobsCache = useRef<ReadonlyMap<string, readonly ScheduleJob[]>>(new Map());
  const cardJobs = useMemo(() => {
    const next = jobsByChannel(jobs, jobsCache.current);
    jobsCache.current = next;
    return next;
  }, [jobs]);
  const canvasJobs = useMemo(() => jobs.filter(job => titles.has(job.channelId)), [jobs, titles]);
  const [schedList, setSchedList] = useState<HTMLElement | null>(null);
  useEffect(() => { setSchedList(null); }, [canvasId]);
  const [highlight, setHighlight] = useState<{id: string; n: number} | null>(null);
  const highlightCount = useRef(0);
  useEffect(() => { setHighlight(null); }, [canvasId]);
  // The pointer fades once the chat that was opened over the drawer is closed.
  useEffect(() => {
    if (!highlight || chatShown) return;
    const timer = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(timer);
  }, [highlight, chatShown]);
  /** A chat on this canvas is selected and opened (its window beside the card when it is on screen); any other opens as a plain chat and the drawer points at it. */
  const jumpTo = useCallback((channelId: string) => {
    const card = store.snapshot().board?.cards.find(c => c.channelId === channelId);
    if (card?.access === 'open') setSelectedId(channelId);
    else {
      setHighlight({id: channelId, n: ++highlightCount.current});
      // A phone's chat covers the screen, so its drawer stays closed (the list lists loose chats in its own segment).
      if (!phoneRef.current) showDrawer(true);
    }
    openRef.current(channelId, 'focus');
  }, [store, showDrawer]);
  const openLoose = useCallback((channelId: string) => openRef.current(channelId, 'focus'), []);
  /**
   * A sent bottom-box chat stays in sight: on a canvas this person can edit it is placed at the
   * centre of the view (clear of other cards) and opens beside the canvas; otherwise it opens in
   * focus and the drawer points at it. The box starts over either way.
   */
  const [dockKey, setDockKey] = useState(0);
  const refreshRef = useRef(refreshChannels); refreshRef.current = refreshChannels;
  // A card or chat that arrives after App loaded its chat list (a finding chat, a teammate's) is not clickable until the list holds it: refresh for each unlisted open card (again when its access or members change) and for a chat just opened (at most every 3 s), one request at a time.
  const askedChats = useRef(new Map<string, Asked>());
  const askingChats = useRef(false);
  const seenChat = useRef<string | null>(null);
  const [listTick, setListTick] = useState(0);
  useEffect(() => {
    if (askingChats.current) return;
    const opened = chatChannelId !== seenChat.current ? chatChannelId : null;
    const now = Date.now();
    const asks = unlistedChats({cards, channelIds: new Set(channels.map(channel => channel.id)), opened, asked: askedChats.current, now});
    seenChat.current = chatChannelId;
    if (!asks.length) return;
    for (const {id, sig} of asks) askedChats.current.set(id, {sig, at: now});
    askingChats.current = true;
    refreshRef.current().catch(() => {}).finally(() => { askingChats.current = false; setListTick(tick => tick + 1); });
  }, [cards, channels, chatChannelId, listTick]);
  const looseRef = useRef(loose); looseRef.current = loose;
  const hiddenRef = useRef(hidden); hiddenRef.current = hidden;
  /** The engine archive through Nest (which pauses the chat's hand-offs); false when the engine refused it. */
  const engineArchive = useCallback(async (channelId: string, archived: boolean) => {
    try { await apiFetch(`/api/channels/${encodeURIComponent(channelId)}/${archived ? 'archive' : 'unarchive'}`, {method: 'POST'}); return true; }
    catch { return false; }
  }, []);
  /**
   * The card ✕ menu's Delete chat: the engine deletes the chat for everyone (it throws when refused, and the menu shows
   * why), then its window closes, its card comes off the canvas and the chat lists reload (as Chat settings' delete does).
   * The chat is marked deleted first, so between its card leaving and the reload the drawer never offers it as loose.
   */
  const deleteChat = useCallback(async (channelId: string) => {
    await apiFetch(`/api/channels/${encodeURIComponent(channelId)}`, {method: 'DELETE'});
    setDeleted(current => new Set(current).add(channelId));
    if (windowsRef.current.some(win => win.channelId === channelId)) closeWin(channelId);
    else if (chatIdRef.current === channelId) closeRef.current();
    await store.apply({kind: 'removeCard', channelId});
    await refreshRef.current();
  }, [closeWin, store]);
  /** The drawer's Archive (and its undo): see archiveOrHide. */
  const hide = useCallback(async (channelIds: string[], value: boolean) => {
    const result = await archiveOrHide(channelIds, value, {chats: looseRef.current, hidden: hiddenRef.current, engineArchive, setHidden, refresh: () => refreshRef.current()});
    if (result.hidden) setHiddenIds(new Set(result.hidden));
    if (result.notice) say(result.notice);
    return result.ok;
  }, [engineArchive, say]);
  /** Renames the open chat's project (owner only), then reloads the chat list and the board so card and window show it. */
  const renameChat = useCallback(async (name: string) => {
    if (!chatProject) return false;
    try {
      await apiJson<Project>(`/api/projects/${encodeURIComponent(chatProject.id)}`, {method: 'PATCH', headers: getApiHeaders(),
        body: JSON.stringify({name, description: chatProject.description, expected: {name: chatProject.name, description: chatProject.description}})});
    } catch (error) {
      say(error instanceof ApiError && error.status === 409 ? 'This chat was renamed meanwhile. Try again.' : 'Could not rename this chat. Try again.');
      return false;
    }
    await refreshRef.current().catch(() => {});
    void store.refresh({force: true});
    return true;
  }, [chatProject, say, store]);
  /**
   * A typed repeat from the bottom box, saved once its chat exists and the message is sent. A failure keeps the chat and
   * the message and only says why; the lead agent is the chat's, so the engine has it as a member already.
   */
  const scheduleTyped = useCallback(async (channelId: string, typed: TypedSchedule) => {
    const refused = typedRefusal(typed);
    // typedRefusal already refuses a missing agent; `!typed.agent` only narrows its type for createSchedule.
    if (refused || !typed.agent) { say(refused ?? NOT_SCHEDULED_NO_AGENT); return; }
    try {
      await createSchedule({id: typed.id, channelId, agent: typed.agent, prompt: typed.prompt, rule: typed.rule, timezone: browserZone()});
      say(typedScheduledToast(typed.rule));
    } catch (error) {
      say(notScheduledText(error));
    } finally { flows.refresh(); }
  }, [say, flows.refresh]);
  /** A new chat's card at its landing spot; started in an area (if it still exists), the area grows to hold it. */
  const placeNewChat = useCallback(async (channelId: string, spot: Point, areaId?: string) => {
    if (!await applyTracked({kind: 'placeCards', cards: [{channelId, ...spot}]})) return false;
    const area = areaId ? store.snapshot().board?.areas.find(a => a.id === areaId) : undefined;
    const grown = area ? growToFit(area, [{...spot, w: DEFAULT_CARD_WIDTH, h: CARD_PLACE_HEIGHT}]) : null;
    if (area && grown) void store.apply({kind: 'patchArea', areaId: area.id, patch: grown});
    return true;
  }, [store, applyTracked]);
  const created = useCallback(async (project: Project, typed?: {schedule?: TypedSchedule}) => {
    setDockKey(n => n + 1);
    if (typed?.schedule && project.channelId) void scheduleTyped(project.channelId, typed.schedule);
    const before = store.snapshot().board?.canvas.id;
    await refreshRef.current().catch(() => {});
    const channelId = project.channelId;
    const board = store.snapshot().board;
    if (!channelId || !board || board.canvas.id !== before) return;
    const onBoard = board.cards.some(card => card.channelId === channelId)
      || (!phoneListRef.current && board.canvas.role !== 'view' && await place([channelId], false));
    // Let App's refreshed chat list reach the canvas before opening the chat from it.
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (!onBoard) { jumpTo(channelId); return; }
    setSelectedId(channelId);
    // A phone has room for one chat, full screen: it opens in focus there, which keeps Tab in the chat.
    const mode = modeRef.current ?? (phoneRef.current ? 'focus' : 'split');
    openRef.current(channelId, mode);
    // Centre the card once the chat beside it has taken its room; it was placed at the view's centre, so a window opens beside it.
    if (mode === 'split') requestAnimationFrame(() => requestAnimationFrame(() => controls.current?.reveal({channelId})));
  }, [store, place, jumpTo, scheduleTyped]);
  /** The chat mode last used on the canvas (a card click's floating sheet until one is opened), for chats started without one open. */
  const lastModeRef = useRef<CanvasChatMode>('focus');
  if (chatShown && shownMode) lastModeRef.current = shownMode;
  const startingChat = useRef(false);
  /** The chat this person is starting: a placeholder at its landing spot, on the canvas it was started on. */
  const [pendingChat, setPendingChat] = useState<{canvasId: string; at: Point} | null>(null);
  useEffect(() => { setPendingChat(null); }, [canvasId]);
  /**
   * The toolbar's `Chat`, an area's `+ Chat` and an agent dropped from the tray on empty canvas (editors): a new team chat
   * named "New chat" (the first message names it, as from the bottom box) with the dropped agent, or else the person's own
   * agent if they have one (the server adds it), placed at the drop point, inside the area (which grows to hold it) or at
   * the view's centre, then flashed and opened in the current or last chat mode with its composer focused. A placeholder
   * holds the landing spot and New chat shows it is busy from the click until the card is placed.
   */
  const newChat = useCallback(async ({areaId, at, agent}: {areaId?: string; at?: Point; agent?: string} = {}) => {
    const current = store.snapshot().board;
    if (!current || current.canvas.role === 'view' || phoneListRef.current || startingChat.current) return;
    startingChat.current = true;
    const centre = clampPoint(controls.current?.centre() ?? {x: 0, y: 0});
    setPendingChat({canvasId: current.canvas.id, at: clampPoint(newChatLanding({areaId, at, centre, areas: current.areas, cards: measured(current.cards)}))});
    try {
      let project: Project;
      try {
        project = await apiJson<Project>('/api/projects', {method: 'POST', headers: getApiHeaders(),
          body: JSON.stringify({id: crypto.randomUUID(), name: NEW_CHAT_NAME, ...newChatRequest(agent), collaboration: 'team'})});
      } catch { say(startFailed(agent)); return; }
      await refreshRef.current().catch(() => {});
      const now = store.snapshot().board;
      if (!now || now.canvas.id !== current.canvas.id) return;
      // The spot again, against the board as it is now: the area may have moved or gone, and cards may have been placed.
      const spot = clampPoint(newChatLanding({areaId, at, centre, areas: now.areas, cards: measured(now.cards)}));
      if (!await placeNewChat(project.channelId, spot, areaId)) { say('Could not put the new chat on the canvas. Try again.'); return; }
      setPendingChat(null);
      // Let App's refreshed chat list reach the canvas before opening the chat from it.
      await new Promise(resolve => requestAnimationFrame(resolve));
      setSelectedId(project.channelId);
      const mode = modeRef.current ?? lastModeRef.current;
      // A window shows its message box only once App's chat is ready, which can outlast the polling below.
      if (mode === 'focus') replyTo.current = {channelId: project.channelId};
      openRef.current(project.channelId, mode);
      if (mode === 'split') requestAnimationFrame(() => requestAnimationFrame(() => controls.current?.reveal({channelId: project.channelId})));
      // The card takes the placeholder's spot with the mock's flash, once it is mounted.
      let cardTries = 0;
      const flash = () => {
        const card = viewRoot.current?.querySelector<HTMLElement>(`.canvas-card[data-channel-id="${CSS.escape(project.channelId)}"]`);
        if (card) flashCard(card); else if (++cardTries < 60) requestAnimationFrame(flash);
      };
      requestAnimationFrame(flash);
      let tries = 0;
      const focus = () => {
        const box = viewRoot.current?.querySelector<HTMLTextAreaElement>('.canvas-chat:not(.is-passive) textarea');
        if (box) box.focus({preventScroll: true}); else if (++tries < 60) requestAnimationFrame(focus);
      };
      requestAnimationFrame(focus);
    } finally { startingChat.current = false; setPendingChat(null); }
  }, [store, say, placeNewChat, measured]);
  const newChatHere = useCallback(() => void newChat(), [newChat]);
  const newChatInArea = useCallback((areaId: string) => void newChat({areaId}), [newChat]);
  /** An agent dropped from the tray on empty canvas: in an area the chat joins it; elsewhere it lands at the drop point. */
  const dropAgentAt = useCallback((agent: string, at: Point, areaId: string | null) => void newChat(areaId ? {agent, areaId} : {agent, at}), [newChat]);
  /**
   * The open chat's header moves its card into an area (a free spot under the title bar; the area
   * grows to fit) or, with no area, just outside the one it is in. A loose chat is placed straight
   * into the area, or with no area at the viewport centre (clear of other cards, as Place on canvas).
   * The view follows the card; an open window stays where it is.
   */
  const moveToArea = useCallback(async (channelId: string, areaId: string | null) => {
    const current = store.snapshot().board;
    if (!current || current.canvas.role === 'view') return;
    const card = current.cards.find(c => c.channelId === channelId);
    const others = current.cards.filter(c => c.channelId !== channelId);
    const w = card?.w ?? DEFAULT_CARD_WIDTH;
    const target = areaId ? current.areas.find(a => a.id === areaId) : undefined;
    const home = card ? areaFor(cardCentre(card), current.areas) : undefined;
    if (!areaId && !card) {
      if (!candidatesRef.current.some(chat => chat.channelId === channelId) || !await place([channelId], false)) return;
      setSelectedId(channelId);
      return;
    }
    if (areaId ? !target || target.id === home?.id : !card || !home) return;
    const h = heightOf(channelId);
    const spot = clampPoint(target ? slotInArea(target, measured(others), w, h) : slotOutsideAreas(home!, current.areas, measured(others), w, h));
    const saved = card ? applyTracked({kind: 'moveCard', channelId, ...spot}) : applyTracked({kind: 'placeCards', cards: [{channelId, ...spot}]});
    const grown = target ? growToFit(target, [{...spot, w, h}]) : null;
    if (target && grown) void store.apply({kind: 'patchArea', areaId: target.id, patch: grown});
    if (!await saved) return;
    if (target) setSelectedId(channelId);
    requestAnimationFrame(() => showCard(channelId));
  }, [store, applyTracked, measured, heightOf, showCard, place]);
  const moveToAreaRef = useRef(moveToArea); moveToAreaRef.current = moveToArea;
  // Archived (hidden) chats are always searchable, whatever the drawer's Show archived says; the drawer's list is unchanged.
  const index = useMemo(() => {
    const listed = new Set(loose.map(chat => chat.channelId));
    const off = new Set([...hidden, ...loose.filter(chat => chat.archived).map(chat => chat.channelId)]);
    return searchIndex({canvases: canvases ?? [], board, archived: off, loose: [...loose, ...candidates.filter(chat => hidden.has(chat.channelId) && !listed.has(chat.channelId))]});
  }, [canvases, board, loose, candidates, hidden]);
  const choose = useCallback((item: SearchItem) => {
    if (item.kind === 'area') controls.current?.reveal({areaId: item.id});
    else if (item.kind === 'canvas') { if (item.id !== canvasId) selectRef.current(item.id); }
    // An archived chat opens in place; it stays archived and the drawer is not touched.
    else if (item.archived) openLoose(item.id);
    else jumpTo(item.id);
  }, [canvasId, jumpTo, openLoose]);
  // Ctrl K is App's search everywhere: while a canvas is open its first tab, This canvas, finds what is on it.
  const search = useContext(SearchSourceContext);
  const indexRef = useRef(index); indexRef.current = index;
  const chooseRef = useRef(choose); chooseRef.current = choose;
  useEffect(() => {
    if (!canvasId) return;
    search.registerCanvasSource({items: () => indexRef.current, choose: item => chooseRef.current(item)});
    return () => search.registerCanvasSource(null);
  }, [canvasId, search]);
  // As in the regular chat: the engine's canManage, not archived, and a project chat only for the project's owner.
  const manageable = useCallback((card: BoardCard) => card.access === 'open' && card.canManage && !card.archived
    && (!card.projectId || projects.some(project => project.id === card.projectId && project.ownerId === humanId)), [projects, humanId]);
  /** Adding agents: the chat owner's rule, or a canvas editor who is in the chat (added through the canvas). */
  const addable = useCallback((card: BoardCard) => canAddAgents({card, manageable: manageable(card), role: store.snapshot().board?.canvas.role,
    viewer: {id: humanId, username}, chat: visibleRef.current.find(channel => channel.id === card.channelId)}), [manageable, store, humanId, username]);
  /** Adds an agent to a card's chat: through the engine when the person manages it, else through the canvas. */
  const joinAgent = useCallback(async (card: BoardCard, agent: string): Promise<Channel[]> => {
    if (manageable(card)) return addChatMember({channelId: card.channelId, projectId: card.access === 'open' ? card.projectId : null, member: {subscriberType: 'AGENT', subscriberId: agent}, fetch: apiFetch, fetchJson: apiJson});
    const canvas = store.snapshot().board?.canvas.id;
    if (!canvas) throw Error('No canvas');
    await addCardAgent(canvas, card.channelId, agent);
    return apiJson<Channel[]>('/api/channels?includeArchived=1');
  }, [manageable, store]);
  useEffect(() => {
    if (!memberNotice) return;
    const timer = setTimeout(() => setMemberNotice(current => current?.id === memberNotice.id ? null : current), MEMBER_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [memberNotice]);
  const humanRef = useRef(humanId); humanRef.current = humanId;
  const channelsRef = useRef(onChannels); channelsRef.current = onChannels;
  /** Hands the confirmed list to App and re-reads the board, whose participants come from the server. */
  const settle = useCallback((fresh: Channel[], by: string) => {
    if (humanRef.current !== by) return false;
    channelsRef.current(fresh);
    void store.refresh({force: true});
    return true;
  }, [store]);
  const cardFor = (channelId: string) => store.snapshot().board?.cards.find(card => card.channelId === channelId);
  /** Adds an agent to an open card's chat; true once the chat has it for the person who asked. */
  const add = useCallback(async (channelId: string, agent: string) => {
    const card = cardFor(channelId), by = humanRef.current;
    if (!card || card.access !== 'open') return false;
    try {
      const fresh = await joinAgent(card, agent);
      if (!settle(fresh, by)) return false;
      say(`Added ${agent}`);
      return true;
    } catch { if (humanRef.current === by) say(`Could not add ${agent}. Try again.`); return false; }
  }, [store, settle, say, joinAgent]);
  /** The open chat's `Add agent…` pick: the invite checks, then adds at once (no drop point for the invite step). */
  const pickAgent = useCallback((channelId: string, agent: string) => {
    const card = cardFor(channelId);
    if (!card || card.access !== 'open') return;
    const block = inviteBlock(card, agent, addable(card));
    if (block) { say(block); return; }
    void add(channelId, agent);
  }, [store, addable, add, say]);
  const removeAgent = useCallback(async (channelId: string, agent: string) => {
    const card = cardFor(channelId), by = humanRef.current;
    if (!card || !manageable(card)) return;
    try {
      const fresh = await removeChatMember({channelId, member: {subscriberType: 'AGENT', subscriberId: agent}, fetch: apiFetch, fetchJson: apiJson});
      if (settle(fresh, by)) say(`Removed ${agent}`, () => { setMemberNotice(null); void add(channelId, agent); });
    } catch { if (humanRef.current === by) say(`Could not remove ${agent}. Try again.`); }
  }, [store, manageable, settle, say, add]);
  /**
   * The Hand-off popover: opened from a line's label, read from the link API (version, titles and rights), and saved
   * one change at a time so each write carries the version the previous one returned. While it is open the line shows
   * its settings (and the name as typed) before the board re-reads them.
   */
  // `chat`: opened from the open chat's links row, whose other chat may not be on this canvas (no line to follow).
  const [flowPop, setFlowPop] = useState<{linkId: string; anchor: HTMLElement | null; view: LinkView | null; draft?: string; chat?: true} | null>(null);
  const flowPopRef = useRef(flowPop); flowPopRef.current = flowPop;
  useEffect(() => { setFlowPop(null); }, [canvasId]);
  const flowLinkGone = Boolean(flowPop && !flowPop.chat && board && !board.links.some(l => l.id === flowPop.linkId && l.access === 'open'));
  useEffect(() => { if (flowLinkGone) setFlowPop(null); }, [flowLinkGone]);
  /** The link with its version and rights, read through a chat the viewer can read (the source first). */
  const readLink = useCallback(async (linkId: string): Promise<LinkView | null> => {
    const current = store.snapshot().board, link = current?.links.find(l => l.id === linkId);
    if (!current || !link) return null;
    const readable = (id: string) => current.cards.some(card => card.channelId === id && card.access === 'open');
    for (const channelId of readable(link.from) || !readable(link.to) ? [link.from, link.to] : [link.to, link.from]) {
      try { const found = (await getLinks(channelId)).find(l => l.id === linkId); if (found) return found; } catch {}
    }
    return null;
  }, [store]);
  const openFlowLink = useCallback((linkId: string, anchor: HTMLElement | null) => {
    if (flowPopRef.current?.linkId === linkId) return;
    setLinkPick(null);
    setFlowPop({linkId, anchor, view: null});
    void readLink(linkId).then(view => {
      if (flowPopRef.current?.linkId !== linkId) return;
      if (view) setFlowPop(current => current?.linkId === linkId ? {...current, view} : current);
      else { setFlowPop(null); say('Could not open this hand-off. Try again.'); }
    });
  }, [readLink, say]);
  const closeFlowPop = useCallback(() => setFlowPop(null), []);
  const flowQueue = useRef<Promise<void>>(Promise.resolve());
  /** The newest version this page saved for each link, for changes that run after their popover closed. */
  const flowVersions = useRef(new Map<string, number>());
  const queueFlow = useCallback((run: () => Promise<void>) => { flowQueue.current = flowQueue.current.then(run, run); }, []);
  // The link comes from the popover with the change: a name flushed as the popover closes (Escape, a press outside)
  // runs after flowPop is already null, and still saves.
  const changeFlow = useCallback((change: HandoffChange, link: LinkView) => queueFlow(async () => {
    const open = flowPopRef.current?.view?.id === link.id ? flowPopRef.current.view : null;
    const view = open ?? link;
    const by = humanRef.current;
    // An agent from `+ Someone else` joins the receiving chat first (manage rights), then picks it up.
    if (change.who) {
      const card = cardFor(view.to);
      const inChat = card?.access === 'open' && card.participants.some(p => p.subscriberType === 'AGENT' && p.subscriberId === change.who);
      if (!inChat) {
        if (!card || card.access !== 'open' || !addable(card)) { say(CANT_ADD); return; }
        try {
          const fresh = await joinAgent(card, change.who);
          if (!settle(fresh, by)) return;
        } catch { if (humanRef.current === by) say(`Could not add ${change.who}. Try again.`); return; }
      }
    }
    const before = view;
    setFlowPop(current => current?.linkId === view.id && current.view ? {...current, view: {...current.view, ...change}} : current);
    try {
      const live = flowPopRef.current?.view?.id === view.id ? flowPopRef.current.view.version : undefined;
      const saved = await patchLatest(view.id, change, Math.max(live ?? 0, flowVersions.current.get(view.id) ?? 0, view.version));
      flowVersions.current.set(saved.id, saved.version);
      setFlowPop(current => current?.linkId === saved.id && current.view
        ? {...current, view: {...current.view, ...saved}, draft: change.label !== undefined && current.draft === saved.label ? undefined : current.draft} : current);
      void store.refresh({force: true});
      bumpLinks();
      if (change.on !== undefined) flows.refresh();
    } catch (error) {
      setFlowPop(current => current?.linkId === before.id && current.view
        ? {...current, view: {...current.view, what: before.what, when: before.when, who: before.who, label: before.label, on: before.on}, draft: undefined} : current);
      if (error instanceof LinkConflict && !error.current) { setFlowPop(null); void store.refresh({force: true}); }
      say(flowError(error, 'Could not change the hand-off. Try again.'));
    }
  }), [queueFlow, manageable, settle, say, store, flows.refresh]);
  const disconnectFlow = useCallback(() => queueFlow(async () => {
    const view = flowPopRef.current?.view;
    if (!view) return;
    const version = flowPopRef.current?.view?.version ?? view.version;
    try {
      try { await deleteLink(view.id, version); } catch (error) {
        if (!(error instanceof LinkConflict)) throw error;
        if (error.current) await deleteLink(view.id, error.current.version);
      }
      setFlowPop(null);
      say(`Disconnected. "${view.toTitle}" keeps what it already got.`);
      void store.refresh({force: true});
      bumpLinks();
      flows.refresh();
    } catch (error) { say(flowError(error, 'Could not disconnect. Try again.')); }
  }), [queueFlow, say, store, flows.refresh]);
  const sendFlow = useCallback(() => queueFlow(async () => {
    const view = flowPopRef.current?.view;
    if (!view) return;
    try {
      await sendNow(view.id);
      setFlowPop(null);
      say(`Sent to "${view.toTitle}".`);
    } catch (error) { say(flowError(error, 'Could not send it. Try again.')); }
  }), [queueFlow, say]);
  const draftFlowLabel = useCallback((label: string) => setFlowPop(current => current ? {...current, draft: label} : current), []);
  /** A fork line's label: findings stop or start flowing back to the parent, with no popover (the mock's toggle-link). */
  const toggleFork = useCallback((linkId: string) => queueFlow(async () => {
    const view = await readLink(linkId);
    if (!view) { say('Could not change the fork. Try again.'); return; }
    try {
      const saved = await patchLatest(view.id, {on: !view.on}, view.version);
      say(saved.on ? `Findings from "${view.fromTitle}" flow back to "${view.toTitle}" again.` : `Paused: findings from "${view.fromTitle}" no longer flow back to "${view.toTitle}".`);
      void store.refresh({force: true});
      bumpLinks();
      flows.refresh();
    } catch (error) { say(flowError(error, 'Could not change the fork. Try again.')); }
  }), [queueFlow, readLink, say, store, flows.refresh]);
  // The board's links, with the open popover's settings (and the name as typed) over its own line.
  const shownLinks = useMemo((): BoardLink[] | undefined => {
    if (!flowsOn || !board) return undefined;
    const view = flowPop?.view;
    if (!view) return board.links;
    return board.links.map(l => l.id === view.id && l.access === 'open'
      ? {...l, what: view.what, when: view.when, who: view.who, on: view.on, label: flowPop?.draft ?? view.label} : l);
  }, [flowsOn, board, flowPop]);
  /**
   * Connecting chats (the mock's connect, linkpick and newStep): a dragged `+` port, the chat picker (a card's connect
   * button, the open chat's header and its `+ Connect`) or a new step. A new link, or the pair's existing one, opens its
   * Hand-off popover under its label once the board shows it. A refusal (S9: no access to either chat) is a toast.
   */
  const [linkPick, setLinkPick] = useState<{from: string; anchor: HTMLElement | null} | null>(null);
  useEffect(() => { setLinkPick(null); }, [canvasId]);
  const pickFrom = linkPick && board ? board.cards.find((card): card is Extract<BoardCard, {access: 'open'}> => card.channelId === linkPick.from && card.access === 'open') : undefined;
  useEffect(() => { if (linkPick && board && !pickFrom) setLinkPick(null); }, [linkPick, board, pickFrom]);
  // Connecting changes the shared canvas (both cards show the line), so view-role members cannot (T7-R1).
  const openLinkPick = useCallback((from: string, anchor: HTMLElement | null) => {
    if (store.snapshot().board?.canvas.role === 'view') return;
    setFlowPop(null);
    setLinkPick(current => current?.from === from && current.anchor === anchor ? null : {from, anchor});
  }, [store]);
  const closeLinkPick = useCallback(() => setLinkPick(null), []);
  /** Opens a link's popover under its label, once the label is drawn (a few frames after the board re-read). */
  const showLink = useCallback((linkId: string) => {
    if (phoneRef.current) { openFlowLink(linkId, null); return; }
    let tries = 0;
    const go = () => {
      const label = viewRoot.current?.querySelector<HTMLElement>(`.canvas-world > .lab[data-link-id="${CSS.escape(linkId)}"]`) ?? null;
      if (label || ++tries >= 30) openFlowLink(linkId, label); else requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }, [openFlowLink]);
  const connect = useCallback(async (from: string, to: string, intro = false) => {
    setLinkPick(null);
    if (store.snapshot().board?.canvas.role === 'view') return false;
    let link: Link;
    try { link = await createLink({id: crypto.randomUUID(), from, to, ...(intro ? {intro: true} : {})}); } catch (error) {
      say(flowError(error, 'Could not connect these chats. Try again.'));
      return false;
    }
    bumpLinks();
    await store.refresh({force: true});
    showLink(link.id);
    return true;
  }, [say, store, showLink]);
  connectRef.current = connect;
  const connectCards = useCallback((from: string, to: string) => void connect(from, to), [connect]);
  /**
   * A new step after a chat (editors only): a new team chat named after it, placed with its top 60 px above `at` (the
   * mock's newStep; an area there grows to hold it), connected with the intro note, its popover open.
   */
  const newStep = useCallback(async (from: string, at: Point) => {
    const current = store.snapshot().board;
    const source = current?.cards.find(card => card.channelId === from);
    if (!current || current.canvas.role === 'view' || source?.access !== 'open') return;
    setLinkPick(null);
    let project: Project;
    try {
      project = await apiJson<Project>('/api/projects', {method: 'POST', headers: getApiHeaders(),
        body: JSON.stringify({id: crypto.randomUUID(), name: `Next step after "${cardTitle(source).slice(0, 26)}"`, members: [], collaboration: 'team'})});
    } catch { say('Could not add a new step. Try again.'); return; }
    void refreshRef.current().catch(() => {});
    const now = store.snapshot().board;
    if (!now || now.canvas.id !== current.canvas.id) return;
    const spot = clampPoint({x: at.x, y: at.y - 60});
    if (!await store.apply({kind: 'placeCards', cards: [{channelId: project.channelId, ...spot}]})) { say('Could not put the new step on the canvas. Try again.'); return; }
    const target = areaFor(cardCentre(spot), now.areas);
    const grown = target ? growToFit(target, [{...spot, w: DEFAULT_CARD_WIDTH, h: CARD_PLACE_HEIGHT}]) : null;
    if (target && grown) await store.apply({kind: 'patchArea', areaId: target.id, patch: grown});
    if (await connect(from, project.channelId, true)) say(NEW_STEP_TOAST);
  }, [store, say, connect]);
  const dropNewStep = useCallback((from: string, at: Point) => void newStep(from, at), [newStep]);
  /** The picker's new step goes 120 px right of the chat and 60 px down (the mock's lp-new). */
  const pickNewStep = useCallback((from: string) => {
    const card = store.snapshot().board?.cards.find(c => c.channelId === from);
    if (card) void newStep(from, {x: card.x + card.w + 120, y: card.y + 60});
  }, [store, newStep]);
  /**
   * Fork from here (the mock's fork()): the new chat goes 40 px right and 360 px below its parent's card when that card is
   * on this canvas and the person may edit it (into the parent's area, which grows to hold it), and is framed and flashed.
   * From a desktop chat window the parent's window stays open (now passive) and the fork opens as the new active window
   * beside its card; from split screen the open chat closes and the fork's card takes focus. Otherwise (a phone, another
   * canvas, a view-role member, a loose parent) the fork opens as a loose chat. Either way the toast says what the fork sees.
   */
  const forkFrom = useCallback(async (source: ForkSource, parentChannelId: string): Promise<ForkResult | null> => {
    const before = store.snapshot().board;
    const parentTitle = forkParentTitle(parentChannelId, {board: before, channels, candidates: candidatesRef.current, projects, personalAgent});
    let result: ForkResult;
    try { result = await startFork({ownerId: humanRef.current, parentChannelId, source}); } catch (error) {
      say(flowError(error, 'Could not fork this chat. Try again.'));
      return null;
    }
    await refreshRef.current().catch(() => {});
    const child = result.childChannelId;
    const now = store.snapshot().board;
    const parent = now?.cards.find(card => card.channelId === parentChannelId);
    let placed = false;
    if (now && before && now.canvas.id === before.canvas.id && now.canvas.role !== 'view' && parent) {
      placed = now.cards.some(card => card.channelId === child);
      if (!placed) {
        const spot = clampPoint({x: parent.x + 40, y: parent.y + 360});
        placed = await store.apply({kind: 'placeCards', cards: [{channelId: child, ...spot}]});
        const area = areaFor(cardCentre(parent), now.areas);
        const grown = placed && area ? growToFit(area, [{...spot, w: DEFAULT_CARD_WIDTH, h: CARD_PLACE_HEIGHT}]) : null;
        if (area && grown) await store.apply({kind: 'patchArea', areaId: area.id, patch: grown});
      }
    }
    // Let App's refreshed chat list reach the canvas before opening the chat from it.
    await new Promise(resolve => requestAnimationFrame(resolve));
    // A desktop chat window: the parent's window stays (it becomes passive) and the fork opens as another window.
    const windowedFork = placed && !phoneRef.current && modeRef.current === 'focus';
    if (placed && !phoneRef.current) {
      if (!windowedFork) closeRef.current();
      setSelectedId(child);
      // Once the card is mounted (and a split chat gone): frame it and flash it. A window then opens for the fork, beside
      // the framed card once the view has settled; from split screen the card takes focus (never the page body).
      let tries = 0;
      const frame = () => {
        const root = viewRoot.current;
        const card = root?.querySelector<HTMLElement>(`.canvas-card[data-channel-id="${CSS.escape(child)}"]`);
        if ((!card || (!windowedFork && root?.querySelector('.canvas-chat:not(.is-passive)'))) && ++tries < 60) { requestAnimationFrame(frame); return; }
        controls.current?.reveal({channelId: child});
        if (card) flashCard(card);
        if (windowedFork) { setTimeout(() => { if (viewRoot.current?.isConnected) openRef.current(child, 'focus'); }, REVEAL_MS + 40); return; }
        card?.querySelector<HTMLElement>('.canvas-card-open')?.focus({preventScroll: true});
      };
      requestAnimationFrame(frame);
    } else jumpTo(child);
    void store.refresh({force: true});
    bumpLinks();
    say(forkToast(parentTitle));
    return result;
  }, [store, projects, channels, personalAgent, say, jumpTo]);
  /** A fork chip: the chat opens like a card does (in the current mode), or as a loose chat. */
  const openFork = useCallback((channelId: string) => {
    if (store.snapshot().board?.cards.some(card => card.channelId === channelId && card.access === 'open')) openFromCard(channelId);
    else jumpTo(channelId);
  }, [store, openFromCard, jumpTo]);
  useEffect(() => {
    if (!forks) return;
    const handle: CanvasForks = {fork: forkFrom, open: openFork};
    forks.current = handle;
    return () => { if (forks.current === handle) forks.current = null; };
  }, [forks, forkFrom, openFork]);
  const canLink = flowsOn && Boolean(board) && board?.canvas.role !== 'view';
  const canConnect = useCallback((card: BoardCard) => canLink && card.access === 'open', [canLink]);
  /**
   * Each open chat's links (for its Setup line: the open chat's and every window's, so a window shows them active or not
   * and has them at once when it becomes active), re-read as the board's links change and after each change made here.
   */
  const [linksTick, bumpLinks] = useReducer((n: number) => n + 1, 0);
  const [chatLinks, setChatLinks] = useState<ReadonlyMap<string, LinkView[]>>(() => new Map());
  const boardLinks = useMemo(() => JSON.stringify(board?.links ?? []), [board?.links]);
  const linkChats = [...new Set([...(chatShown && chatChannelId ? [chatChannelId] : []), ...windowChannelIds])].sort().join('\n');
  useEffect(() => {
    if (!flowsOn || !linkChats) return;
    let live = true;
    for (const channelId of linkChats.split('\n'))
      getLinks(channelId).then(links => { if (live) setChatLinks(current => new Map(current).set(channelId, links)); }).catch(() => {});
    return () => { live = false; };
  }, [flowsOn, linkChats, boardLinks, linksTick]);
  // The popover's settings show on the chips at once (a pause strikes its chip through before the re-read).
  const linksOf = useCallback((channelId: string | null) => {
    const links = (channelId ? chatLinks.get(channelId) : undefined) ?? NO_LINKS;
    const view = flowPop?.view;
    return view ? links.map(l => l.id === view.id ? {...l, ...view} : l) : links;
  }, [chatLinks, flowPop]);
  const setupLinks = useMemo(() => linksOf(chatChannelId), [linksOf, chatChannelId]);
  // An agent's card, from a Setup line's agent chip; it belongs to the open chat, so closing or switching chats closes it.
  const [agentPop, setAgentPop] = useState<{name: string; anchor: HTMLElement} | null>(null);
  const openAgentCard = useCallback((name: string, anchor: HTMLElement) => setAgentPop(current => current?.anchor === anchor ? current : {name, anchor}), []);
  useEffect(() => { setAgentPop(null); }, [canvasId, chatChannelId]);
  const agentByName = useMemo(() => new Map(agents.map(agent => [agent.name, agent])), [agents]);
  const openChatLink = useCallback((link: LinkView, anchor: HTMLElement) => {
    if (flowPopRef.current?.linkId === link.id) return;
    setLinkPick(null);
    setFlowPop({linkId: link.id, anchor, view: link, chat: true});
  }, []);
  /**
   * The clock popover (the mock's openSched): a new schedule for the open chat from its header's clock, or one of its
   * schedules from a strip's Edit. Saving first adds an agent who is not in the chat yet (manage rights, as `+ Someone else`).
   */
  const [schedPop, setSchedPop] = useState<SchedPop | null>(null);
  const schedPopRef = useRef(schedPop); schedPopRef.current = schedPop;
  useEffect(() => { setSchedPop(null); }, [canvasId]);
  // It belongs to the open chat: closing or switching the chat closes it, and so does its schedule or webhook being deleted
  // elsewhere. A webhook made in it is read from its create answer until the list has it.
  const popSchedule = schedPop?.scheduleId ? flows.schedules.schedules.find(s => s.id === schedPop.scheduleId) ?? null : null;
  const popTrigger = schedPop?.triggerId ? flows.schedules.triggers.find(t => t.id === schedPop.triggerId) ?? (schedPop.created?.id === schedPop.triggerId ? schedPop.created : null) : null;
  const schedPopStale = Boolean(schedPop && (!chatShown || schedPop.channelId !== chatChannelId || (schedPop.scheduleId && !popSchedule) || (schedPop.triggerId && !popTrigger)));
  useEffect(() => { if (schedPopStale) setSchedPop(null); }, [schedPopStale]);
  const schedulesRef = useRef(flows.schedules.schedules); schedulesRef.current = flows.schedules.schedules;
  const triggersRef = useRef(flows.schedules.triggers); triggersRef.current = flows.schedules.triggers;
  const peopleRef = useRef(chatPeople); peopleRef.current = chatPeople;
  const openSchedule = useCallback((channelId: string, scheduleId: string | null, anchor: HTMLElement | null, triggerId: string | null = null) => {
    setFlowPop(null); setLinkPick(null); setSchedList(null);
    setSchedPop(current => current && current.channelId === channelId && current.scheduleId === scheduleId && current.triggerId === triggerId && current.anchor === anchor ? null
      : {channelId, scheduleId, triggerId, anchor, newId: crypto.randomUUID(), key: scheduleId ?? triggerId ?? crypto.randomUUID(), url: null, created: null});
  }, []);
  const closeSchedPop = useCallback(() => setSchedPop(null), []);
  /**
   * The invite step (the mock's showInvite): an agent dropped on a chat card opens a popover at the drop asking for its
   * job there, unless the person cannot add to that chat or the agent is already in it (a toast instead). One popover
   * at a time: a new drop replaces it, and it closes with the canvas, the open chat or its card changing.
   */
  const [invite, setInvite] = useState<InviteTarget | null>(null);
  const inviteRef = useRef(invite); inviteRef.current = invite;
  useEffect(() => { setInvite(null); }, [canvasId, chatChannelId, chatShown]);
  const inviteCard = invite && board ? board.cards.find((card): card is Extract<BoardCard, {access: 'open'}> => card.channelId === invite.channelId && card.access === 'open') : undefined;
  const inviteGone = Boolean(invite && board && !inviteCard);
  useEffect(() => { if (inviteGone) setInvite(null); }, [inviteGone]);
  const inviteAgent = useCallback((channelId: string, agent: string, at: {x: number; y: number}) => {
    const card = cardFor(channelId);
    const block = inviteBlock(card, agent, Boolean(card && addable(card)));
    if (block) { say(block); return; }
    setFlowPop(null); setLinkPick(null); setSchedPop(null); setSchedList(null);
    setInvite({channelId, agent, at});
  }, [store, addable, say]);
  const cancelInvite = useCallback(() => setInvite(null), []);
  const confirmInvite = useCallback((job: string) => {
    const target = inviteRef.current;
    if (!target) return;
    setInvite(null);
    const by = humanRef.current;
    const current = () => { const card = cardFor(target.channelId); return {card, canManage: Boolean(card && addable(card))}; };
    void inviteConfirm({current, add, post: message => apiJson('/api/messages', {method: 'POST', headers: getApiHeaders(), body: JSON.stringify(message)})}, target, job)
      .then(result => { if (result === 'blocked' && humanRef.current === by) say(CANT_ADD); },
        () => { if (humanRef.current === by) say(jobFailed(target.agent)); });
  }, [store, addable, add, say]);
  const inviteView = useMemo(() => {
    if (!invite || !board || !inviteCard) return null;
    const area = areaFor(cardCentre(inviteCard), board.areas);
    return {title: cardTitle(inviteCard), sees: inviteSees({areaTitle: inviteAreaTitle(inviteCard, area?.title ?? null), linkedTitles: linkedTitles(board.links, board.cards, invite.channelId, cardTitle)})};
  }, [invite, board, inviteCard]);
  /** Whether the person may add agents to this chat: a card's rule, or for a loose chat the same rule on its channel. */
  const canAddTo = useCallback((channelId: string) => {
    const card = cardFor(channelId);
    if (card) return addable(card);
    const channel = visibleRef.current.find(c => c.id === channelId), project = projects.find(p => p.channelId === channelId);
    return Boolean(channel?.canManage && !channel.archivedAt && (!project || project.ownerId === humanId));
  }, [store, addable, projects, humanId]);
  /** Adds the agent to the chat first when it is a pinned one not in it yet (manage rights); false when it could not. */
  const ensureAgent = useCallback(async (channelId: string, agent: string): Promise<boolean> => {
    if (peopleRef.current.some(p => p.subscriberType === 'AGENT' && p.subscriberId === agent)) return true;
    const by = humanRef.current;
    if (!canAddTo(channelId)) { say(CANT_ADD); return false; }
    const card = cardFor(channelId);
    try {
      const fresh = card?.access === 'open' ? await joinAgent(card, agent) : await addChatMember({channelId, projectId: projects.find(p => p.channelId === channelId)?.id ?? null,
        member: {subscriberType: 'AGENT', subscriberId: agent}, fetch: apiFetch, fetchJson: apiJson});
      return settle(fresh, by);
    } catch { if (humanRef.current === by) say(`Could not add ${agent}. Try again.`); return false; }
  }, [canAddTo, projects, settle, say, joinAgent]);
  const saveSchedule = useCallback(async (draft: ScheduleDraft, opened: ScheduleView | null): Promise<boolean> => {
    const pop = schedPopRef.current;
    if (!pop) return false;
    const {channelId} = pop;
    const current = pop.scheduleId ? schedulesRef.current.find(s => s.id === pop.scheduleId) : null;
    if (pop.scheduleId && !current) return false;
    // Only an existing schedule's cron is kept without a rule; a new one always has one.
    if (!current && !draft.rule) return false;
    if (!await ensureAgent(channelId, draft.agent)) return false;
    // Only what the person changed since the popover opened: someone else's edit in the meantime stays.
    const base = opened ?? current;
    try {
      const saved = current && base
        ? await patchSchedule(current.id, changedFields(draft, base), current.version)
        : await createSchedule({id: pop.newId, channelId, agent: draft.agent, prompt: draft.prompt, rule: draft.rule!, timezone: browserZone()});
      if (schedPopRef.current === pop) setSchedPop(null);
      say(scheduledToast(saved.rule, saved.nextAt, Date.now()));
      flows.refresh();
      return true;
    } catch (error) {
      say(flowError(error, 'Could not save the schedule. Try again.'));
      return false;
    }
  }, [ensureAgent, say, flows.refresh]);
  /**
   * The Webhook kind's save. A new webhook keeps the popover open on its URL, shown once with Copy (the URL lives only in
   * this state, never in storage or logs); an edit closes it.
   */
  const saveWebhook = useCallback(async (draft: WebhookDraft, opened: TriggerView | null): Promise<boolean> => {
    const pop = schedPopRef.current;
    if (!pop) return false;
    const {channelId} = pop;
    const current = pop.triggerId ? triggersRef.current.find(t => t.id === pop.triggerId) ?? pop.created : null;
    if (pop.triggerId && !current) return false;
    if (!await ensureAgent(channelId, draft.agent)) return false;
    try {
      if (current) {
        const base = opened ?? current;
        await patchTrigger(current.id, {
          ...(draft.prompt !== base.prompt ? {prompt: draft.prompt} : {}),
          ...(draft.agent !== base.agent ? {agent: draft.agent} : {}),
          ...(draft.label !== base.label ? {label: draft.label} : {}),
        }, current.version);
        if (schedPopRef.current === pop) setSchedPop(null);
      } else {
        const made = await createTrigger({id: pop.newId, channelId, agent: draft.agent, prompt: draft.prompt, label: draft.label});
        setSchedPop(now => now === pop ? {...pop, triggerId: made.trigger.id, created: made.trigger, url: made.url} : now);
      }
      say(scheduledToast({kind: 'webhook'}, null, Date.now()));
      flows.refresh();
      return true;
    } catch (error) {
      say(flowError(error, `Could not save the ${current?.kind === 'app' ? 'app event' : 'webhook'}. Try again.`));
      return false;
    }
  }, [ensureAgent, say, flows.refresh]);
  /** The App event kind's save: closes on success; a refusal (not connected, Composio unavailable) is returned for the popover to show. */
  const saveAppEvent = useCallback(async (draft: AppDraft): Promise<string | null> => {
    const pop = schedPopRef.current;
    if (!pop || pop.triggerId) return null;
    if (!await ensureAgent(pop.channelId, draft.agent)) return 'Could not add this agent to the chat. Try again.';
    try {
      await createAppTrigger({kind: 'app', id: pop.newId, channelId: pop.channelId, ...draft});
      if (schedPopRef.current === pop) setSchedPop(null);
      say(scheduledToast({kind: 'app'}, null, Date.now()));
      flows.refresh();
      return null;
    } catch (error) {
      return flowError(error, 'Could not save the app event. Try again.');
    }
  }, [ensureAgent, say, flows.refresh]);
  /** Rotate URL: the new URL replaces the masked one, shown once. */
  const rotateWebhook = useCallback(async () => {
    const pop = schedPopRef.current;
    if (!pop?.triggerId) return;
    const id = pop.triggerId;
    try {
      const {url} = await rotateTrigger(id);
      setSchedPop(now => now && now.triggerId === id ? {...now, url} : now);
      flows.refresh();
    } catch (error) { say(flowError(error, 'Could not change the URL. Try again.')); }
  }, [say, flows.refresh]);
  const pauseSchedule = useCallback(async (on: boolean) => {
    const pop = schedPopRef.current;
    const current = pop?.scheduleId ? schedulesRef.current.find(s => s.id === pop.scheduleId) : null;
    const hook = pop?.triggerId ? triggersRef.current.find(t => t.id === pop.triggerId) ?? pop.created : null;
    if (!pop || (!current && !hook)) return;
    try {
      if (current) await patchSchedule(current.id, {on}, current.version);
      else await patchTrigger(hook!.id, {on}, hook!.version);
      if (schedPopRef.current === pop) setSchedPop(null);
      flows.refresh();
    } catch (error) { say(flowError(error, on ? 'Could not resume the schedule. Try again.' : 'Could not pause the schedule. Try again.')); }
  }, [say, flows.refresh]);
  const removeSchedule = useCallback(async () => {
    const pop = schedPopRef.current;
    const current = pop?.scheduleId ? schedulesRef.current.find(s => s.id === pop.scheduleId) : null;
    const hook = pop?.triggerId ? triggersRef.current.find(t => t.id === pop.triggerId) ?? pop.created : null;
    if (!pop || (!current && !hook)) return;
    try {
      if (current) await deleteSchedule(current.id, current.version);
      else await deleteTrigger(hook!.id, hook!.version);
      if (schedPopRef.current === pop) setSchedPop(null);
      say(SCHEDULE_DELETED);
      flows.refresh();
    } catch (error) { say(flowError(error, 'Could not delete the schedule. Try again.')); }
  }, [say, flows.refresh]);
  /** A strip's Run now: posts the run at once; the chat shows `↳ Run started by you`. */
  const runJob = useCallback(async (job: ScheduleJob) => {
    if (!job.schedule) return;
    try { await runScheduleNow(job.schedule.id); } catch (error) { say(flowError(error, 'Could not start the run. Try again.')); } finally { flows.refresh(); }
  }, [say, flows.refresh]);
  // Strips and the Setup chip for the open chat. Run now needs the right to manage it and to post here; Edit follows the
  // server (canEdit or canManage, read-only settings without canEdit), so a view-role canvas member gets it only from there.
  /** Whether the person may post in a chat (strips' Run now and the header's clock need it). */
  const canPostIn = (channelId: string) => { const channel = channels.find(c => c.id === channelId); return Boolean(channel && channel.canPost !== false && !channel.archivedAt); };
  const chatCanPost = Boolean(chatChannelId && canPostIn(chatChannelId));
  /** A chat's schedule strips (any open window's). */
  const stripsFor = (channelId: string) => {
    const jobs = cardJobs.get(channelId) ?? NO_JOBS, canPost = canPostIn(channelId);
    return jobs.length ? <>{jobs.map(job => scheduleStrip(job, {now: Date.now(), canRun: Boolean(job.schedule?.canManage && canPost), onRunNow: runJob,
      onEdit: job.schedule && (job.schedule.canEdit || job.schedule.canManage) ? (j, anchor) => openSchedule(j.channelId, j.schedule!.id, anchor)
        : job.trigger && (job.trigger.canEdit || job.trigger.canManage) ? (j, anchor) => openSchedule(j.channelId, null, anchor, j.trigger!.id) : undefined}))}</> : null;
  };
  // The header's clock: anyone who can post in the chat, except a view-role member of this canvas (T7-R1).
  const mayScheduleIn = (channelId: string) => Boolean(flowsOn && board && board.canvas.role !== 'view' && canPostIn(channelId));
  const chatSchedule = chatShown && chatChannelId && mayScheduleIn(chatChannelId) ? (anchor: HTMLElement) => openSchedule(chatChannelId, null, anchor) : undefined;
  const agentsIn = (channelId: string) => participantsOf(channelId).filter(p => p.subscriberType === 'AGENT' && !isServiceAgent(p.subscriberId, service)).map(p => p.subscriberId);
  const chatAgents = chatChannelId ? agentsIn(chatChannelId) : [];
  const onBoard = (channelId: string) => cards?.find(c => c.channelId === channelId)?.access === 'open';
  /** A chat's Setup line (any open window's); none for a chat with nothing to set up (setupShows). */
  const setupFor = (channelId: string) => {
    if (!flowsOn) return null;
    const names = agentsIn(channelId), loose = !onBoard(channelId), links = channelId === chatChannelId ? setupLinks : linksOf(channelId);
    const jobs = cardJobs.get(channelId) ?? NO_JOBS;
    if (!setupShows({channelId, loose, links, agents: names.length, jobs: jobs.length})) return null;
    return <ChatSetup key={channelId} channelId={channelId} loose={loose} links={links} agents={names.map(name => agentByName.get(name) ?? {name})}
      viewer={humanId} schedules={stripsFor(channelId)} scheduleChip={setupChip(jobs)} onOpenAgent={openAgentCard} onOpenLink={openChatLink}/>;
  };
  const chatSetup = chatShown && chatChannelId ? setupFor(chatChannelId) : null;
  const mayConnectFrom = (channelId: string) => Boolean(canLink && onBoard(channelId));
  const chatConnect = chatChannelId && mayConnectFrom(chatChannelId) ? (anchor: HTMLElement) => openLinkPick(chatChannelId, anchor) : undefined;
  // Where it stands: what in the open chat waits on the person, with Approve / Request changes or Run now in place. A refusal
  // (already decided, the link paused, not theirs to decide) is a toast, and the items are read again.
  const chatNeeds = chatShown && chatChannelId ? cardNeeds.get(chatChannelId) : undefined;
  const {approve: approveNeed, requestChanges, decline: declineNeed, cancelChanges, armedKey, runNow, canDecide} = useDigestActions({say, refreshFlows: flows.refresh, rereadReviews, changeRequests,
    links: setupLinks, projects, humanId, chatNeeds, chatKey: chatShown ? `${chatChannelId}:${shownMode}` : ''});
  /** A chat's digest (any open window's; only the active one's buttons act, a passive window's are a picture of them). */
  const digestFor = (channelId: string) => {
    const needs = cardNeeds.get(channelId);
    return needs ? <ChatDigest key={`digest:${channelId}`} items={needs} onApprove={approveNeed} onRequestChanges={requestChanges} onRunNow={runNow} canDecide={canDecide}
      onDecline={declineNeed} armedKey={channelId === chatChannelId ? armedKey : null} onCancelChanges={cancelChanges}
      agentLine={agentLine(participantRows({participants: participantsOf(channelId), pulse: pulses.get(channelId), needs: [], viewer: username, service}).find(row => row.kind === 'agent'))}/> : null;
  };
  const chatDigest = chatNeeds && chatChannelId ? digestFor(chatChannelId) : null;
  /** A window's chat when App's is not in it (a passive window, or the active one while App's chat loads): App's chat, drawn alike. */
  const windowChatFor = (channelId: string, core: ChannelEventsCore, title: string, activate: () => void) => windowChat
    ? <PassiveChat core={core} channelId={channelId} channel={channels.find(c => c.id === channelId) ?? null} userId={humanId} username={username}
      agents={agents} title={title} chat={windowChat} onActivate={activate}/> : null;
  const flowCards = flowPop?.view && board ? {from: board.cards.find(c => c.channelId === flowPop.view!.from), to: board.cards.find(c => c.channelId === flowPop.view!.to)} : null;
  const agentsOf = (card: BoardCard | undefined) => card?.access === 'open'
    ? card.participants.filter(p => p.subscriberType === 'AGENT' && !isServiceAgent(p.subscriberId, service)).map(p => p.subscriberId) : [];
  // Access lost: say so, open the menu on what is left, and stay put (no redirect, so no loop).
  const gone = state.status === 'gone' && state.canvasId === canvasId;
  useEffect(() => {
    if (!gone) return;
    setSwitcherOpen(true);
    void reloadList().catch(() => {});
  }, [gone, reloadList]);
  useEffect(() => { if (switcherOpen) void reloadList().catch(() => {}); }, [switcherOpen, reloadList]);
  useEffect(() => { setSharing(false); }, [canvasId]);

  const schedCount = scheduledCount(canvasJobs);
  const canvasVersion = () => store.snapshot().board?.canvas.version ?? 0;
  const freshVersion = async () => (await reloadList()).find(c => c.id === canvasId)?.version ?? null;

  // Canvas access in Needs you: the owner decides requests in place; a requester's outcome opens the canvas on a yes.
  const access = useAccessRequests(Boolean(canvasId));
  const decide = useCallback(async (requestId: string, decision: AccessDecision) => {
    await decideRequest(requestId, decision);
    access.reload();
    void store.refresh({force: true});
    void reloadList().catch(() => {});
    say(decision === 'decline' ? 'Declined. They can ask again.' : 'Done. They can open the canvas now.');
  }, [access, store, reloadList, say]);
  const acknowledge = useCallback((item: NeedsItem) => {
    if (item.gate?.kind !== 'access-outcome') return;
    const {requestId, canvasId: target, approved} = item.gate;
    void markRequestSeen(requestId).catch(() => {}).finally(access.reload);
    if (approved) onSelectCanvas(target, {chat: {channelId: item.channelId, mode: 'focus'}});
  }, [access, onSelectCanvas]);
  const needsChanged = useCallback((open: boolean) => { setNeedsOpen(open); if (!open && openNeeds) onNeedsSeen?.(); }, [openNeeds, onNeedsSeen]);

  // After a message mentions people who cannot open this canvas (the chat is a card here), the owner is offered to share
  // it and an editor to ask the owner; a viewer is not. Once per person per canvas in this session; never blocks sending.
  const prompted = useRef(new Map<string, Set<string>>());
  const [prompt, setPrompt] = useState<{canvasId: string; channelId: string; queue: {humanId: string; mode: 'share' | 'ask'}[]} | null>(null);
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState('');
  useEffect(() => { setPrompt(null); setPromptError(''); }, [canvasId]);
  const handledSent = useRef(sent);
  useEffect(() => {
    if (!sent || sent === handledSent.current) return;
    handledSent.current = sent;
    const current = store.snapshot().board;
    if (!current || current.canvas.role === 'view' || !current.cards.some(card => card.channelId === sent.channelId)) return;
    const ids = mentionedPeople(sent.mentions, humansRef.current, humanId || null);
    if (!ids.length) return;
    const {id, role} = current.canvas;
    reach(id, ids).then(({humanIds}) => {
      const shown = prompted.current.get(id) ?? new Set<string>();
      const next = promptFor(role, humanIds, shown);
      if (!next.length) return;
      for (const person of next) shown.add(person.humanId);
      prompted.current.set(id, shown);
      setPromptError('');
      setPrompt(open => open && open.canvasId === id ? {...open, queue: [...open.queue, ...next]} : {canvasId: id, channelId: sent.channelId, queue: next});
    }).catch(() => {});
  }, [sent, store, humanId]);
  const nextPrompt = () => { setPromptError(''); setPrompt(open => open && open.queue.length > 1 ? {...open, queue: open.queue.slice(1)} : null); };
  const promptPerson = prompt?.queue[0];
  const promptName = promptPerson ? owners.get(promptPerson.humanId) ?? 'They' : '';
  const shareWith = async (role: WorkspaceRole) => {
    if (!prompt || !promptPerson || promptBusy) return;
    setPromptBusy(true); setPromptError('');
    try {
      const current = await getMembers(prompt.canvasId);
      const members = [...current.members.filter(m => m.humanId !== promptPerson.humanId && (m.role === 'edit' || m.role === 'view')).map(m => ({humanId: m.humanId, role: m.role as WorkspaceRole})),
        {humanId: promptPerson.humanId, role}];
      const visibility = current.visibility === 'private' ? 'shared' : current.visibility;
      await withFreshVersion(canvasVersion(), freshVersion, version => putMembers(prompt.canvasId,
        {visibility, ...(visibility === 'workspace' ? {workspaceRole: current.workspaceRole ?? 'view'} : {}), members, version}));
      loadMembers(prompt.canvasId);
      void store.refresh({force: true});
      void reloadList().catch(() => {});
      say(`Shared with ${promptName}.`);
      nextPrompt();
    } catch { setPromptError('Could not share. Try again.'); }
    finally { setPromptBusy(false); }
  };
  const askOwner = async () => {
    if (!prompt || !promptPerson || promptBusy) return;
    setPromptBusy(true); setPromptError('');
    try {
      await requestAccess(prompt.canvasId, {role: 'view', channelId: prompt.channelId, humanId: promptPerson.humanId});
      say(`Asked the owner to share it with ${promptName}.`);
      nextPrompt();
    } catch { setPromptError('Could not ask. Try again.'); }
    finally { setPromptBusy(false); }
  };
  const mentionPrompt = prompt && promptPerson && promptSlot && board && board.canvas.id === prompt.canvasId && chatShown && chatChannelId === prompt.channelId
    ? createPortal(<MentionAccessPrompt name={promptName} mode={promptPerson.mode} ownerName={owners.get(board.canvas.ownerId) ?? 'the owner'} canvasName={board.canvas.name}
      busy={promptBusy} error={promptError} onShare={role => void shareWith(role)} onAsk={() => void askOwner()} onDismiss={nextPrompt}/>, promptSlot)
    : null;
  const createNew = async (newName: string) => { const created = await createCanvas(newName); await reloadList().catch(() => {}); onSelectCanvas(created.id); };
  const rename = async (newName: string) => {
    if (!canvasId) return;
    await withFreshVersion(canvasVersion(), freshVersion, version => renameCanvas(canvasId, newName, version));
    void store.refresh({force: true});
    void reloadList().catch(() => {});
  };
  const remove = async () => {
    if (!canvasId) return;
    try { await withFreshVersion(canvasVersion(), freshVersion, version => deleteCanvas(canvasId, version)); } catch (error) { if (!isCanvasGone(error)) throw error; }
    // The next most recent canvas, or the first-canvas prompt when none is left.
    const rest = (await listCanvases().catch(() => [] as Canvas[])).filter(c => c.id !== canvasId);
    const next = mostRecent(rest);
    onSelectCanvas(next ? next.id : null, {replace: true});
  };
  const current = board?.canvas ?? canvases?.find(c => c.id === canvasId) ?? null;
  const ownerName = current && current.role !== 'owner' ? humans.find(h => h.id === current.ownerId)?.username ?? 'the owner' : null;
  const name = board?.canvas.name ?? canvases?.find(c => c.id === canvasId)?.name ?? '';
  // Front window highest; the active window is always the front one.
  const windowZ = (channelId: string) => WINDOW_Z + Math.max(0, shownWindows.length - 1 - shownWindows.findIndex(win => win.channelId === channelId));
  const activeEntry = windowed ? shownWindows.find(win => win.channelId === chatChannelId) : undefined;
  const activeWin = activeEntry && bounds ? activeEntry : undefined;
  const activeCore = activeWindowId ? cores.get(activeWindowId) : undefined;
  const chrome = canvasChrome(phone, phoneView, chatShown ? shownMode : null);
  let body: ReactNode;
  if (!canvasId) {
    body = listFailed ? <CanvasMessage text="Could not load your canvases." action="Try again" onAction={() => setListAttempt(n => n + 1)}/>
      : freshList && !freshList.length ? <FirstCanvas onCreated={id => onSelectCanvas(id, {replace: true})}/>
      : <CanvasMessage text="Loading canvases…"/>;
  } else if (state.status === 'gone' && state.canvasId === canvasId) {
    body = <CanvasMessage text="This canvas is no longer shared with you"/>;
  } else if (state.status === 'error' && state.canvasId === canvasId) {
    body = <CanvasMessage text="Could not load this canvas." action="Try again" onAction={() => void store.open(canvasId)}/>;
  } else if (!board) {
    body = <CanvasMessage text="Loading canvas…"/>;
  } else if (gate && gated) {
    const open = gate;
    const mentioner = cardNeeds.get(open.channelId)?.find(item => item.kind === 'mention')?.from ?? null;
    body = <CanvasAccessGate key={`${open.canvas.id}:${open.channelId}`} canvas={open.canvas} channelId={open.channelId} chatTitle={titleFor(open.channelId)}
      mentioner={mentioner} ownerName={humans.find(person => person.id === open.canvas.ownerId)?.username ?? 'the owner'}
      onApproved={() => onSelectCanvas(open.canvas.id, {chat: {channelId: open.channelId, mode: open.mode}})}
      onBack={() => { setGate(null); onCloseChat({replace: true}); }}/>;
  } else if (chrome.list) {
    // The bottom box stays under the list.
    body = <div className="canvas-phone-stage">
      <PhoneList key={board.canvas.id} board={board} pulses={pulses} loose={shownLoose} titles={titles} projects={projects}
        onOpenChat={openLoose} openChannelId={chatShown ? chatChannelId : null} areaContext={areaContext} onAreaContext={openAreaContext} looseKey={phoneLoose}
        reviews={reviews} flows={flows.needs} onRunNow={runNow} onNeedsShown={setPhoneNeedsOpen}
        access={access.requests} names={owners} onDecide={decide} onOutcome={acknowledge}/>
      {humanId ? <div ref={setDockElement} className="canvas-dock"><StartChat key={dockKey} ownerId={humanId} variant="dock" voice schedules={flowsOn} onCreated={created} fileDrop={!chatShown} fileDropAccept={outsideCanvasChat} onFilesDropped={dockFiles}/></div> : null}
    </div>;
  } else {
    // Keyed by canvas so the saved view, gestures and measured card heights start fresh per canvas.
    const canPlace = board.canvas.role !== 'view';
    body = <>
      <div className="canvas-stage">
        <Surface key={board.canvas.id} board={board} humanId={humanId} onApply={applyTracked} pulses={pulses} onNudge={sendNudge}
          onDropChat={canPlace ? dropChat : undefined} controls={controls} onViewChange={followView} onOpenChat={openFromCard} openChannelId={chatShown ? chatChannelId : null} windowChannelIds={windowChannelIds}
          onDropAgent={inviteAgent} onInviteAgent={inviteAgent} onDropAgentAt={canPlace ? dropAgentAt : undefined} onRemoveAgent={removeAgent} onDeleteChat={deleteChat} canManageCard={manageable} canAddAgentCard={addable} onSelectCard={setSelectedId} selectedChannelId={selected?.channelId ?? null}
          areaContext={areaContext} onAreaContext={openAreaContext} contextAreaId={panel?.kind === 'area' ? panel.areaId : null} onOpenCanvas={id => onSelectCanvas(id)} onDropFiles={dropFiles}
          needs={cardNeeds} viewer={username} onNotice={say} onAreaCreated={setRenameAreaId} renameAreaId={renameAreaId} onRenameStarted={renameStarted}
          links={shownLinks} onOpenLink={openFlowLink} onToggleFork={toggleFork}
          onNewChat={canPlace ? newChatHere : undefined} onNewChatInArea={canPlace ? newChatInArea : undefined}
          pendingChat={pendingChat && pendingChat.canvasId === board.canvas.id ? pendingChat.at : null} newChatBusy={pendingChat !== null}
          canConnect={canConnect} onConnect={connectCards} onNewStep={canPlace ? dropNewStep : undefined} onLinkPick={openLinkPick} schedules={flowsOn ? cardJobs : undefined}
          zoomButtons={chrome.zoom} presence={presence}/>
        <AgentTray suggested={tray.suggested} pinned={tray.pinned} pins={shownPins} pinsReady={pins !== null} onTogglePin={toggle}
          agents={roster} humanId={humanId} owners={owners} busy={busy} cards={board.cards} areas={board.areas} open={pickerOpen} onOpenChange={showPicker} onOpenAgent={onOpenAgent}/>
        {/* Files dropped on empty canvas start a chat here, beside a split chat or chat windows too; a window takes the drops on itself. */}
        {chrome.legend ? <Legend heading={trayHeading(tray.suggested.length > 0)}/> : null}
        {humanId ? <div ref={setDockElement} className="canvas-dock"><StartChat key={dockKey} ownerId={humanId} variant="dock" voice schedules={flowsOn} onCreated={created} fileDrop
          fileDropAccept={outsideCanvasChat} fileDropOverlay={false} onFilesDropped={dockFiles}/></div> : null}
        {fileDrag ? <p className="canvas-file-hint" role="status">{board.canvas.role === 'view' ? FILE_DRAG_HINT_VIEW : FILE_DRAG_HINT}</p> : null}
      </div>
    </>;
  }

  const workspace = <>
    {/* Drawn above App's message box (promptSlot) through a portal. */}
    {mentionPrompt}
    <WorkspaceTopbar onMenu={onMenu} actions={canvasId ? <div className="canvas-tools">
      {/* In the phone list Needs you is a segment instead. */}
      {chrome.needsButton ? <NeedsYou pulses={pulses} titles={titles} projects={projects} reviews={reviews} flows={flows.needs} onRunNow={runNow} onOpenChange={needsChanged} onJump={jumpTo}
        access={access.requests} names={owners} onDecide={decide} onOutcome={acknowledge} defaultOpen={openNeeds}/> : null}
      {/* Top-bar labels collapse to their icons as the bar narrows (canvas.css); the text stays as the name. */}
      {flowsOn && board ? <button type="button" className="canvas-search-button canvas-sched-button" title="Scheduled jobs on this canvas" aria-haspopup="dialog"
        aria-expanded={Boolean(schedList)} onClick={event => { const button = event.currentTarget; setSchedPop(null); setSchedList(current => current ? null : button); }}>
        <ClockIcon/><span className="canvas-bar-label">Scheduled</span><span className={`cnt${schedCount.hot ? ' hot' : ''}`}>{schedCount.text}</span>
      </button> : null}
      <button type="button" className="canvas-search-button" title="Search (Ctrl+K)" onClick={search.openSearch}>
        <Search size={16} aria-hidden="true"/><span className="canvas-bar-label">Search</span>
      </button>
      {chrome.viewToggle && board ? <PhoneViewToggle view={phoneList ? 'list' : 'canvas'} onChange={choosePhoneView}/> : null}
    </div> : undefined} leading={canvasId ? <div className="canvas-heading">
      <h1 className="canvas-name" title={name}>{name}</h1>
      {summaryLine ? <span className="canvas-summary">{summaryLine}</span> : null}
      <CanvasSwitcher canvases={canvases ?? []} current={current} open={switcherOpen} onOpenChange={setSwitcherOpen}
        onSelect={id => onSelectCanvas(id)} onAll={onAllCanvases} onCreate={createNew} onRename={rename} onDelete={remove}/>
      {board && board.canvas.role === 'owner' ? <button type="button" className="canvas-share-button canvas-share-open" title="Share this canvas" onClick={() => setSharing(true)}>
        <Share2 size={16} aria-hidden="true"/><span className="canvas-bar-label">Share</span>
        {members?.canvasId === board.canvas.id ? <ShareAvatars members={members.members} viewerId={humanId}/> : null}
      </button> : null}
      {board && presence ? <HereNow client={presence} onLookAt={lookAtPeer}/> : null}
      {board ? <button type="button" className={`canvas-share-button canvas-context-button${contextSummary?.canvas.hasContext ? ' has-context' : ''}`}
        aria-haspopup="dialog" aria-expanded={panel?.kind === 'canvas'} title={`Canvas context: notes and files every chat on ${board.canvas.name} can see`}
        onClick={event => openPanel({kind: 'canvas'}, event.currentTarget)}>
        {/* Narrower windows show the mock's shorter `Context`; the name stays `Canvas context`. */}
        <FileText size={16} aria-hidden="true"/>
        {/* One flex item, so the label and count read as one line. */}
        <span><span className="canvas-context-long">Canvas context</span><span className="canvas-context-short" aria-hidden="true">Context</span>{contextSummary?.canvas.hasContext ? <span className="canvas-context-count"> · {contextLabel(contextSummary.canvas)}</span> : null}</span>
      </button> : null}
      {board ? <LooseToggle count={shownLoose.length} hot={looseHot} open={chrome.drawer ? drawerOpen : undefined} controls={drawerId} onClick={toggleDrawer} buttonRef={looseButton}/> : null}
      {ownerName ? <span className="canvas-shared-by">Shared by {ownerName}</span> : null}
    </div> : undefined}/>
    <div className={`canvas-body${chatShown ? ` has-chat is-${shownMode}` : ''}`}>
      {sharing && board && board.canvas.role === 'owner' ? <ShareDialog canvasId={board.canvas.id} ownerId={board.canvas.ownerId} humans={humans}
        version={canvasVersion} freshVersion={freshVersion} onSaved={() => { loadMembers(board.canvas.id); void store.refresh({force: true}); void reloadList().catch(() => {}); }} onClose={() => setSharing(false)}/> : null}
      <CanvasMain inert={chatShown && phone} dock={dockElement}>
        <div className="canvas-notices">
          {board ? areaUploads.map(upload => <div key={upload.id} className="canvas-notice" role="status">
            <span>{upload.text}</span>
            <span className="composer-attachment-progress canvas-notice-progress" role="progressbar" aria-label={upload.text} aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round(upload.progress * 100)}><span style={{width: `${Math.round(upload.progress * 100)}%`}}/></span>
          </div>) : null}
          {storeNotice ? <div className="canvas-notice" role="status">
            <span>{storeNotice}</span>
            <button type="button" onClick={store.clearNotice}>Dismiss</button>
          </div> : null}
          {memberNotice && board ? <div key={memberNotice.id} className="canvas-notice" role="status">
            <span>{memberNotice.text}</span>
            {memberNotice.undo ? <button type="button" onClick={memberNotice.undo}>Undo</button> : null}
            <button type="button" onClick={() => setMemberNotice(null)}>Dismiss</button>
          </div> : null}
        </div>
        {body}
      </CanvasMain>
      {/*
        * Over the left of the canvas, which keeps its full width; chat windows sit above it. A press on the canvas leaves
        * it open: it is not a popover. A phone's full-screen chat closes it and it is not drawn while that chat is open
        * (chrome.drawer), so nothing behind the chat is left to Tab to or read.
        */}
      {board && chrome.drawer && !gated ? <LooseDrawer id={drawerId} open={drawerOpen} chats={loose} count={shownLoose.length} hidden={hidden} showHidden={showHidden} onShowHidden={setShowHidden}
        canPlace={board.canvas.role !== 'view'} draggable onNewArea={newArea} onArchive={hide} onClose={closeDrawer} now={Date.now}
        onOpenChat={openLoose} highlight={highlight} focusKey={drawerFocus} button={looseButton} view={bodyView} control={drawerControl}/> : null}
      {chatShown ? <CanvasChat key={chatChannelId} channelId={chatChannelId!} mode={shownMode!} canSplit={chrome.splitScreen}
        win={activeWin} bounds={bounds ?? undefined} zIndex={activeWin ? windowZ(activeWin.channelId) : undefined} onMove={at => moveWin(chatChannelId!, at)}
        onResize={size => resizeWin(chatChannelId!, size)}
        // Until App's chat is ready its drop zone takes none (appDropAccept), so these handlers do; after, that zone takes them.
        onFiles={windowed && !chatReady ? (files, folders) => { if (folders) say(FOLDER_NOTICE); if (files.length) chatFilesRef.current(chatChannelId!, files, false); } : undefined}
        title={chatTitle} tint={tintFor(chatChannelId)} onRename={chatProject ? renameChat : undefined} sub={chatSub} area={chatArea} onPlace={placeHere} onUseHere={useHere}
        onAddAgent={openCard?.access === 'open' && addable(openCard) ? {agents: roster, members: openCard.participants.filter(p => p.subscriberType === 'AGENT').map(p => p.subscriberId), onPick: name => pickAgent(openCard.channelId, name)} : undefined}
        digest={chatDigest} setup={chatSetup} onConnect={chatConnect} onSchedule={chatSchedule}
        announce={memberNotice && board ? {id: memberNotice.id, text: memberNotice.text} : state.notice && state.canvasId === canvasId ? {id: `store:${state.notice}`, text: state.notice} : null}
        onMode={mode => onOpenChat(chatChannelId!, mode)} onClose={() => windowed ? closeWin(chatChannelId!) : onCloseChat()} onOpenRegular={() => onOpenRegular(chatChannelId!)}>
        {/* A window shows its own live thread until App's chat (thread and message box) is ready for it: no blank on a switch. */}
        {windowed ? <ActiveWindowBody ready={chatReady} passive={activeCore
          ? windowChatFor(chatChannelId!, activeCore, chatTitle, noop) : null}>{chat}</ActiveWindowBody> : chat}
      </CanvasChat> : null}
      {/*
        * The other windows: live and read-only; a press, Enter or Space, or a file drop makes one the active chat. Drawn in
        * a stable order (z-index sets front to back), so raising a window never moves its node, which would end its drag.
        */}
      {bounds ? [...shownWindows].sort((a, b) => (a.channelId < b.channelId ? -1 : a.channelId > b.channelId ? 1 : 0)).map(win => {
        const core = cores.get(win.channelId);
        if (win.channelId === activeWindowId || !core) return null;
        const id = win.channelId;
        const sub = subFor(id), digest = digestFor(id), setup = setupFor(id);
        return <PassiveWindow key={id} win={win} bounds={bounds} zIndex={windowZ(id)} title={titleFor(id)} tint={tintFor(id)} sub={sub ? <ChatSubline sub={sub}/> : null}
          controls={{split: chrome.splitScreen, schedule: mayScheduleIn(id), connect: mayConnectFrom(id), rename: projects.some(project => project.channelId === id && project.ownerId === humanId)}} top={digest || setup ? <>{digest}{setup}</> : null} hasSetup={Boolean(setup)}
          chat={activate => windowChatFor(id, core, titleFor(id), activate)}
          onActivate={() => activateWin(id)} onControl={control => activateWin(id, ACTIVE_CONTROL[control])}
          onSplit={() => onOpenChat(id, 'split')} onOpenRegular={() => onOpenRegular(id)}
          onRaise={() => raiseWin(id)} onClose={() => closeWin(id)} onMove={at => moveWin(id, at)} onResize={size => resizeWin(id, size)}
          onFiles={(files, folders) => { if (folders) say(FOLDER_NOTICE); if (!files.length) return; activateWin(id); chatFilesRef.current(id, files, false); }}/>;
      }) : null}
      {panel && board ? <ContextPanel key={`${board.canvas.id}:${panel.kind === 'area' ? panel.areaId : 'canvas'}`} canvasId={board.canvas.id}
        canvasName={board.canvas.name} scope={panel.kind === 'area' ? {kind: 'area', areaId: panel.areaId} : {kind: 'canvas'}} anchor={panel.anchor}
        title={panel.kind === 'area' ? board.areas.find(a => a.id === panel.areaId)?.title : undefined}
        canEdit={board.canvas.role !== 'view'} dropped={areaFiles?.areaId === (panel.kind === 'area' ? panel.areaId : null) ? areaFiles : null} holdsChat={panel.kind === 'canvas' ? board.cards.length > 0 : board.cards.some(card => areaFor(cardCentre(card), board.areas)?.id === panel.areaId)}
        onViewOnlyDrop={() => say(VIEW_ONLY_FILES)} onChanged={() => loadSummary(board.canvas.id)} onClose={() => setPanel(null)}/> : null}
      {linkPick && pickFrom && board ? <LinkPicker key={`pick:${linkPick.from}`} from={pickFrom} cards={board.cards} areas={board.areas} links={board.links} service={service}
        anchor={linkPick.anchor} onPick={to => void connect(linkPick.from, to)} onNewStep={board.canvas.role !== 'view' ? () => pickNewStep(linkPick.from) : undefined}
        onClose={closeLinkPick}/> : null}
      {flowPop?.view && board ? <HandoffPopover key={flowPop.linkId} link={flowPop.view} fromTitle={flowPop.view.fromTitle} toTitle={flowPop.view.toTitle}
        fromAgent={agentsOf(flowCards?.from)[0] ?? null} candidates={flowCards?.to?.access === 'open' ? agentsOf(flowCards.to) : flowPop.view.who ? [flowPop.view.who] : []}
        pinned={shownPins} anchor={flowPop.anchor} editable={flowPop.view.canEdit && board.canvas.role !== 'view'}
        onChange={changeFlow} onLabelDraft={draftFlowLabel} onDisconnect={disconnectFlow} onSendNow={sendFlow} onClose={closeFlowPop}/> : null}
      {agentPop ? <AgentCard key={agentPop.name} agent={agentByName.get(agentPop.name) ?? {name: agentPop.name}} humanId={humanId} owners={owners} anchor={agentPop.anchor}
        load={loadAgentDetails} onEdit={onOpenAgent ? name => { setAgentPop(null); onOpenAgent(name); } : undefined} onClose={() => setAgentPop(null)}/> : null}
      {schedPop && !schedPopStale && board ? <SchedulePopover key={`${schedPop.channelId}:${schedPop.key}`} chat={{channelId: schedPop.channelId, title: chatTitle}}
        schedule={popSchedule} trigger={popTrigger} webhooks={flows.availability?.webhooks === true} appEvents={flows.availability?.appEvents === true}
        loadApps={getConnectedApps} loadTypes={getAppTriggerTypes} onSaveApp={saveAppEvent} url={schedPop.url}
        agents={chatAgents} pinned={shownPins.filter(name => !isServiceAgent(name, service))} timezone={browserZone()} anchor={schedPop.anchor} now={Date.now}
        onSave={saveSchedule} onSaveWebhook={saveWebhook} onRotate={rotateWebhook}
        onPause={(popSchedule ?? popTrigger)?.canManage ? pauseSchedule : undefined} onDelete={(popSchedule ?? popTrigger)?.canManage ? removeSchedule : undefined} onClose={closeSchedPop}/> : null}
      {invite && inviteView ? <InvitePopover key={`${invite.channelId}:${invite.agent}:${invite.at.x}:${invite.at.y}`} target={invite} title={inviteView.title} sees={inviteView.sees}
        onCancel={cancelInvite} onConfirm={confirmInvite}/> : null}
      {schedList && board && flowsOn ? <ScheduledList canvasName={board.canvas.name} jobs={canvasJobs} titles={titles} onCanvas={boardIds} anchor={schedList} now={Date.now}
        onGoto={channelId => { setSchedList(null); jumpTo(channelId); }} onClose={() => setSchedList(null)}/> : null}
    </div>
  </>;
  return <section ref={viewRoot} className="canvas-view" aria-label="Canvas">
    {toolPath && board && board.canvas.role !== 'view' && !gated
      ? <CardTools key={board.canvas.id} board={board} path={toolPath}>{workspace}</CardTools>
      : workspace}
  </section>;
}

/**
 * The canvas side of the body. Chat windows leave it fully live (pointer, keyboard and screen readers). Behind a phone's
 * full-screen chat it is inert. A layout effect, so that is gone before the closing chat's passive cleanup moves focus
 * back here.
 */
function CanvasMain({inert, dock, children}: {inert: boolean; dock: HTMLElement | null; children: ReactNode}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (inert) element.setAttribute('inert', ''); else element.removeAttribute('inert');
  }, [inert]);
  // The toast sits just above the bottom box, which grows with a long draft: keep its top edge in `--canvas-dock-top`.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const place = () => {
      const top = dock ? element.getBoundingClientRect().bottom - dock.getBoundingClientRect().top : 0;
      element.style.setProperty('--canvas-dock-top', `${Math.max(0, Math.round(top))}px`);
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(place);
    sizes.observe(element);
    if (dock) sizes.observe(dock);
    return () => sizes.disconnect();
  }, [dock]);
  return <div ref={ref} className="canvas-main">{children}</div>;
}

/**
 * The room chat windows are sized and opened in: the canvas surface with 16 px gutters, above the bottom box, in surface
 * px (the view's own coordinates). `surface` is its box on screen.
 */
function windowFrame(body: HTMLElement) {
  const surface = (body.querySelector('.canvas-surface') ?? body.querySelector('.canvas-stage') ?? body).getBoundingClientRect();
  const dock = body.querySelector('.canvas-dock')?.getBoundingClientRect();
  return {surface, bounds: stageBounds({w: surface.width, h: surface.height}, dock?.height ? dock.top - surface.top : null)};
}

const SPLIT_STEP = 2;
/** Another dialog above the chat (manage channel, the tour) takes Escape and Tab for itself, and so does an open context popover. */
const OTHER_DIALOG = '[aria-modal="true"]:not(.canvas-chat), .dialog-backdrop, .canvas-context, .canvas-flow-pop';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** A sheet's height while it opens (its CSS min-height): the camera centres at least this much. */
const SHEET_OPEN_HEIGHT = 440;
/**
 * The open chat: a window over the canvas (focus; a phone's fills the body), or on the right with a draggable divider (split).
 * The header holds Split screen, Open in the regular chat view and Close; the chat itself is App's chat workspace.
 */
/** `onCanvas`: a loose chat that can also be placed outside any area (`No area (on the canvas)`). */
type ChatArea = {areas: {id: string; title: string}[]; current: string | null; placed: boolean; onCanvas: boolean; onMove(areaId: string | null): void};
/** The Area picker's value for `No area (on the canvas)`: never an area id, which are UUIDs. */
const ON_CANVAS = 'canvas';
/** Who is in the open chat, and where its card sits and which context it reads. */
type ChatSub = {
  /** `service`: the Switchyard agent, which posts hand-offs and scheduled runs and never replies. */
  people: ChatPerson[];
  /** An archived or read-only chat says so here (the regular view's header line, which the sheet leaves out). */
  state?: 'Archived' | 'Read-only';
  place: {kind: 'loose'} | {kind: 'card'; area: string | null; sees: ChatSees};
  /** Opens the context the chat sees (its home area's, or the canvas's) under the pressed control. */
  onSees(areaId: string | null, opener: HTMLElement): void;
};

/** The mock's `.ch-sub`: participant faces, then `in {area} · sees N contexts` (a button to that context) or where it comes from. */
function ChatSubline({sub}: {sub: ChatSub}) {
  const {people, place} = sub;
  const where = place.kind === 'loose' ? 'Plain chat · not on this canvas' : place.area ? `in ${place.area}` : 'on the canvas';
  let sees: ReactNode = null;
  if (place.kind === 'card') {
    const s = place.sees;
    sees = s.kind === 'sees'
      ? <button type="button" className="canvas-chat-sees" aria-haspopup="dialog" title={`Sees: ${s.names.join(', ')}`} onClick={event => sub.onSees(s.areaId, event.currentTarget)}>
        {s.names.length === 1 ? `sees ${s.names[0]}` : `sees ${s.names.length} contexts`}
      </button>
      : s.kind === 'from' ? <span>context from {s.label}</span>
      : s.kind === 'unavailable' ? <span>context <span className="canvas-context-tag">unavailable</span></span>
      : <span>no shared context yet</span>;
  }
  return <p className="canvas-chat-sub">
    <ChatFaces people={people}/>
    <span className="canvas-chat-where">{where}{sees ? ' · ' : ''}</span>{sees}
    {sub.state ? <span className="canvas-chat-state"> · {sub.state}</span> : null}
  </p>;
}

function CanvasChat({channelId, mode, canSplit = true, win, bounds, onMove, onResize, onFiles, zIndex, title, tint, onRename, sub, area, onPlace, onUseHere, onAddAgent, digest, setup, announce, onConnect, onSchedule, onMode, onClose, onOpenRegular, children}: {
  channelId: string; mode: CanvasChatMode;
  /** Offers Split screen (not on a phone, which shows one full-screen chat). */
  canSplit?: boolean;
  /** A desktop focus chat: a window at this top-left (relative to `.canvas-body`), sized from `bounds`. Phones and split screen have none. */
  win?: ChatWindow; bounds?: Bounds;
  /** Dragging the window's header asks for this top-left on release; the owner clamps and saves it. */
  onMove?(at: Point): void;
  /** The window's corner grip set a size (null: back to the default size); the owner saves it. */
  onResize?(size: WindowSize | null): void;
  /** Files dropped on the window while App's chat is not ready to take them itself (App's drop zone takes them after). */
  onFiles?(files: File[], folders: boolean): void;
  zIndex?: number;
  /** The chat's owner may rename it (a project chat): the title opens for typing, as does Rename chat in the More menu. False keeps the editor open. */
  onRename?(name: string): Promise<boolean>;
  title: string;
  /** The tint of the area the chat's card sits in: the window wears it (border, header, a dot before `in {area}`), like the card. */
  tint?: string;
  sub?: ChatSub; area?: ChatArea; onPlace?(): void; onUseHere?(): Promise<void>;
  /** The person may add agents here: the More menu's Add agent… opens a picker of these agents (members shown disabled); a pick runs the same add as a drop. */
  onAddAgent?: {agents: Agent[]; members: string[]; onPick(name: string): void};
  /** Where it stands, above the Setup line (the mock's digest before cfgBlock). */
  digest?: ReactNode;
  /** The Setup line, at the top of the chat body. */
  setup?: ReactNode;
  /**
   * The canvas's newest notice. A phone's full-screen chat makes the canvas behind it inert, notices included, so it
   * carries its own live region that says it too (a window leaves the canvas's own notices readable).
   */
  announce?: {id: number | string; text: string} | null;
  /** A chat on this canvas, with hand-offs set up: the header's connect button opens the chat picker under it. */
  onConnect?(anchor: HTMLElement): void;
  /** Flows set up and the person may schedule here: the header's clock opens the schedule popover under it (loose chats too). */
  onSchedule?(anchor: HTMLElement): void;
  onMode(mode: CanvasChatMode): void; onClose(): void; onOpenRegular(): void; children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  // Renaming: the title becomes an input; Enter or leaving it saves, Escape keeps the old name.
  const [renaming, setRenaming] = useState(false);
  const renameDone = useRef(false);
  const startRename = () => { renameDone.current = false; setRenaming(true); };
  const commitRename = async (value: string) => {
    if (renameDone.current) return;
    renameDone.current = true;
    const name = value.trim().slice(0, 120);
    if (!name || name === title || !onRename) { setRenaming(false); return; }
    if (await onRename(name)) setRenaming(false); else renameDone.current = false;
  };
  const [split, setSplit] = useState(readSplit);
  const splitRef = useRef(split); splitRef.current = split;
  const resizing = useRef<number | null>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const modeRef = useRef(mode); modeRef.current = mode;
  const windowed = Boolean(win);
  // The header drags a window: it follows the pointer locally and is saved on release.
  const drag = useWindowDrag({win, panel, onMove, focusOnStart: true});
  const resize = useWindowResize({win: drag.win, panel, onResize});

  // Tab stays inside a phone's full-screen chat (the canvas behind it is inert). It acts only when focus is in the chat,
  // on the page body or in the canvas: focus in any other dialog or portal (the Huddle, Manage channel, a popover) is that
  // dialog's to move, and is never pulled back here. A desktop window traps nothing: the canvas stays usable.
  useEffect(() => {
    if (mode !== 'focus' || windowed) return;
    const key = (event: KeyboardEvent) => {
      const sheet = panel.current;
      if (event.key !== 'Tab' || event.defaultPrevented || !sheet || document.querySelector(OTHER_DIALOG)) return;
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(element => element.getClientRects().length > 0 && !element.closest('[hidden]'));
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      const inside = active instanceof Node && sheet.contains(active);
      if (!inside && active && active !== document.body && !active.closest('.canvas-main')) return;
      if (!inside || (event.shiftKey ? active === first || active === sheet : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mode, windowed]);

  // The More menu (⋯): Move to area, Use this area's context, Sharing and Export chat. Escape and an outside press close
  // it before anything else, and choosing an action closes it.
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const [adding, setAdding] = useState(false);
  const closeAdding = useCallback(() => { setAdding(false); menuButton.current?.focus({preventScroll: true}); }, []);
  useEffect(() => {
    if (!menu) return;
    // The file viewer (on the body) keeps its presses and its Escape.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || fileViewerOwns(event)) return;
      event.preventDefault();
      setMenu(false);
      menuButton.current?.focus();
    };
    const press = (event: PointerEvent) => { if (!fileViewerOwns(event) && !(event.target instanceof Node && menuRef.current?.contains(event.target))) setMenu(false); };
    // Choosing an action closes it. A native listener: Sharing and Export are portaled from the thread, so their clicks
    // travel React's tree (the thread), not this panel's.
    const panelElement = menuRef.current?.querySelector('.canvas-chat-menu');
    const choose = (event: Event) => { if (event.target instanceof Element && event.target.closest('button')) setMenu(false); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', press, true);
    panelElement?.addEventListener('click', choose);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', press, true);
      panelElement?.removeEventListener('click', choose);
    };
  }, [menu]);
  // Huddle goes on the title row; Sharing and Export chat into the More menu (ChatThread portals them).
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const [moreSlot, setMoreSlot] = useState<HTMLElement | null>(null);
  const slots = useMemo<ChatHeaderSlots>(() => ({actions: actionsSlot, more: moreSlot}), [actionsSlot, moreSlot]);
  const setupSlots = useSetupSlots(Boolean(setup));

  // Focus moves into the chat when it opens. On close it returns to the opened card's Open button when that card
  // is mounted (after a mouse open too), else to what was focused before, else the canvas. A chat that stays open as a
  // passive window (another window became active) only hands over: no focus move and no flash.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const body = panel.current?.closest<HTMLElement>('.canvas-body') ?? null;
    panel.current?.focus({preventScroll: true});
    return () => {
      if (!body?.isConnected || body.querySelector(`.canvas-chat.is-passive[data-channel-id="${CSS.escape(channelId)}"]`)) return;
      const cardElement = body.querySelector<HTMLElement>(`.canvas-card[data-channel-id="${CSS.escape(channelId)}"]`);
      const card = cardElement?.querySelector<HTMLElement>('.canvas-card-open') ?? null;
      const surface = body.querySelector<HTMLElement>('.canvas-surface');
      // Never into a passive window: that is another chat.
      const target = [card, previous, surface].find(element => element?.isConnected && body.contains(element) && !element.closest('.canvas-chat.is-passive'));
      target?.focus({preventScroll: true});
      // The mock's closeCard: the card the chat closed back into flashes once.
      if (cardElement && modeRef.current === 'focus') flashCard(cardElement);
    };
  }, []);

  // Escape closes a focus chat, after any inner popup (the mention picker) has had it. A window closes only while focus is
  // in it or on the page body: Escape elsewhere on the live canvas (a card, the tray, the drawer) is theirs.
  useEffect(() => {
    if (mode !== 'focus') return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector(OTHER_DIALOG)) return;
      const active = document.activeElement;
      if (windowed && active && active !== document.body && !panel.current?.contains(active)) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mode, windowed]);

  const resizeTo = (clientX: number) => {
    const body = panel.current?.parentElement?.getBoundingClientRect();
    if (body) setSplit(splitAt(clientX, {left: body.left, width: body.width}));
  };
  const finish = () => { if (resizing.current === null) return; resizing.current = null; writeSplit(splitRef.current); };
  const nudge = (delta: number) => { const next = clampSplit(splitRef.current + delta); setSplit(next); writeSplit(next); };

  const focus = mode === 'focus';
  const sheet = focus && resize.win && bounds ? {...windowVars(resize.win, bounds), ...(zIndex === undefined ? {} : {zIndex})} as CSSProperties : undefined;
  const drop = windowed && onFiles ? windowFileDrop(onFiles) : undefined;
  return <section ref={panel} className="canvas-chat" data-mode={mode} data-window={windowed ? 'true' : undefined}
    data-sized={windowed && resize.win && sizeOf(resize.win) ? 'true' : undefined} data-channel-id={channelId} data-tint={tint} tabIndex={-1}
    role={focus ? 'dialog' : 'region'} aria-modal={focus && !windowed ? true : undefined} aria-label={`Open chat ${title}`}
    style={focus ? sheet : {width: `${split}%`}} onDragOver={drop?.onDragOver} onDrop={drop?.onDrop}>
    {focus ? null : <div className="canvas-chat-divider" role="separator" aria-label="Resize chat" aria-orientation="vertical"
      aria-valuenow={split} aria-valuemin={SPLIT_MIN} aria-valuemax={SPLIT_MAX} aria-valuetext={`Chat ${Math.round(split)}% wide`} tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        resizing.current = event.pointerId;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      }}
      onPointerMove={event => { if (resizing.current === event.pointerId) resizeTo(event.clientX); }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); nudge(SPLIT_STEP); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); nudge(-SPLIT_STEP); }
      }}/>}
    {/* The mock's `.ch-head`: title and sub-line, then `.ch-acts` of 30 px icon buttons and Close. */}
    <header className="canvas-chat-bar" {...(windowed ? drag.handlers : {})}>
      <div className="canvas-chat-heading">
        {renaming
          ? <input className="canvas-chat-title-input" aria-label="Chat name" defaultValue={title} maxLength={120} autoFocus
              onFocus={event => event.currentTarget.select()}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); void commitRename(event.currentTarget.value); }
                else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); renameDone.current = true; setRenaming(false); }
              }}
              onBlur={event => void commitRename(event.currentTarget.value)}/>
          : <h2 className="canvas-chat-title">{onRename
            ? <button type="button" className="canvas-chat-rename" title="Rename chat" onClick={startRename}>{title}</button>
            : title}</h2>}
        {sub ? <ChatSubline sub={sub}/> : null}
      </div>
      <div className="canvas-chat-actions">
        {canSplit ? <button type="button" className="canvas-chat-icon" aria-label="Split screen" aria-pressed={!focus}
          title={focus ? 'Split screen: the chat on the right, the canvas stays usable' : 'Float over the canvas instead'}
          onClick={() => onMode(focus ? 'split' : 'focus')}><Columns2 size={16} aria-hidden="true"/></button> : null}
        {onSchedule ? <button type="button" className="canvas-chat-icon canvas-chat-clock" aria-label={SCHEDULE_TITLE} title={SCHEDULE_TITLE}
          aria-haspopup="dialog" onClick={event => onSchedule(event.currentTarget)}><ClockIcon/></button> : null}
        {onConnect ? <button type="button" className="canvas-chat-icon canvas-chat-connect" aria-label={CHAT_CONNECT_TITLE} title={CHAT_CONNECT_TITLE}
          aria-haspopup="dialog" onClick={event => onConnect(event.currentTarget)}><LinkIcon/></button> : null}
        <span ref={setActionsSlot} className="canvas-chat-slot"/>
        <HuddleHold/>
        <button type="button" className="canvas-chat-icon" aria-label="Open in the regular chat view" title="Open in the regular chat view"
          onClick={onOpenRegular}><SquareArrowOutUpRight size={16} aria-hidden="true"/></button>
        <div ref={menuRef} className="canvas-chat-more">
          <button ref={menuButton} type="button" className="canvas-chat-icon" aria-label="More chat actions" title="More: area, sharing and export"
            aria-expanded={menu} aria-controls={menuId} onClick={() => setMenu(open => !open)}><Ellipsis size={16} aria-hidden="true"/></button>
          <div id={menuId} className="canvas-chat-menu" role="group" aria-label="More chat actions" hidden={!menu}>
            {area ? <label className="canvas-chat-area">
              <span>Area</span>
              <select value={area.current ?? ''} onChange={event => { setMenu(false); area.onMove(event.target.value === ON_CANVAS ? null : event.target.value || null); }}>
                <option value="" disabled={!area.placed}>{area.placed ? 'No area' : 'Not on this canvas'}</option>
                {area.areas.map(option => <option key={option.id} value={option.id}>{option.title || 'Untitled area'}</option>)}
                {/* Last, so a first arrow press (which commits on Windows and Linux) never lands on it. */}
                {!area.placed && area.onCanvas ? <option value={ON_CANVAS}>No area (on the canvas)</option> : null}
              </select>
            </label> : null}
            {onPlace ? <button type="button" className="canvas-chat-menu-item" title="Put this chat on the canvas at the centre of the view"
              onClick={() => { setMenu(false); menuButton.current?.focus({preventScroll: true}); onPlace(); }}>Place on canvas</button> : null}
            {onUseHere ? <button type="button" className="canvas-chat-menu-item" onClick={() => void onUseHere()}>Use this area's context</button> : null}
            {onRename ? <button type="button" className="canvas-chat-menu-item" onClick={() => { setMenu(false); startRename(); }}>Rename chat</button> : null}
            {onAddAgent ? <button type="button" className="canvas-chat-menu-item" aria-haspopup="dialog" onClick={() => setAdding(true)}>Add agent…</button> : null}
            <span ref={setMoreSlot} className="canvas-chat-slot"/>
          </div>
          {adding && onAddAgent ? <AddAgentPicker agents={onAddAgent.agents} members={onAddAgent.members}
            onPick={name => { onAddAgent.onPick(name); closeAdding(); }} onClose={closeAdding}/> : null}
        </div>
        <button type="button" className="canvas-chat-icon canvas-chat-close" aria-label="Close" title="Close" onClick={onClose}><X size={16} aria-hidden="true"/></button>
      </div>
    </header>
    <ChatHeaderSlotsContext.Provider value={slots}>
      <ChatSetupSlotsContext.Provider value={setupSlots}><div className="canvas-chat-body">{digest}{setup}{children}</div></ChatSetupSlotsContext.Provider>
      {focus && !windowed ? <div className="canvas-visually-hidden canvas-chat-announce" role="status">{announce ? <span key={announce.id}>{announce.text}</span> : null}</div> : null}
    </ChatHeaderSlotsContext.Provider>
    {focus && windowed && onResize ? <WindowGrip handlers={resize.grip}/> : null}
  </section>;
}

/** A short lime ring that fades out (the mock's `.card.flash`). A data attribute, so the card's own re-renders keep it. */
function flashCard(element: HTMLElement) {
  element.removeAttribute('data-flash');
  void element.offsetWidth;
  element.setAttribute('data-flash', '');
  element.addEventListener('animationend', () => element.removeAttribute('data-flash'), {once: true});
  // Reduced motion runs no animation: the marker goes on its own.
  setTimeout(() => element.removeAttribute('data-flash'), 1400);
}

function CanvasMessage({text, action, onAction}: {text: string; action?: string; onAction?: () => void}) {
  return <div className="canvas-message">
    <p>{text}</p>
    {action && onAction ? <button type="button" className="canvas-button" onClick={onAction}>{action}</button> : null}
  </div>;
}

function FirstCanvas({onCreated}: {onCreated(id: string): void}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The id survives a failed submit, so a retry after a lost response cannot create a second canvas.
  const [id, setId] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const canvas = await createCanvas(name.trim(), id);
      onCreated(canvas.id);
    } catch (failure) {
      setError('Could not create the canvas. Try again.');
      // 409: that id already holds a canvas with another name; the next attempt needs a new one.
      if (failure instanceof ApiError && failure.status === 409) setId(crypto.randomUUID());
      setBusy(false);
    }
  }
  return <div className="canvas-first">
    <img className="canvas-first-character" src={`${import.meta.env.BASE_URL}design/avatars/moss.png`} alt="" aria-hidden="true"/>
    <h2>Create your first canvas</h2>
    <p>Lay out your chats on one board and see where each one stands.</p>
    <form onSubmit={submit}>
      <label>Canvas name<input value={name} maxLength={120} placeholder="Launch" onChange={event => setName(event.target.value)} autoFocus/></label>
      <button type="submit" className="canvas-button" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create canvas'}</button>
    </form>
    {error ? <p className="canvas-error" role="alert">{error}</p> : null}
  </div>;
}
