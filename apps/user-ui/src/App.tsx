import { AnimatePresence } from "motion/react";
import {rosterChange} from './chat/members';
import { createWindowCores, type WindowCores } from "./chat/window-cores";
import {rememberWorkspaceLoginReturn, consumeWorkspaceLoginReturn} from './workspace-login-return';
import {canonicalWorkspaceEntry, isOnboardingEntry} from './workspace-entry';
import {AgentNavigation, AgentWorkspaceTabs, canConnectApps, type AgentTab} from './components/AgentNavigation';
import {conversationAgent, recentAgentChat, rememberAgentChat} from './agent-conversations';
import {QuickTour, tourSeen, rememberTour} from './components/QuickTour';
import {SidebarResizer, readSidebarWidth, sidebarWidthStyle} from './components/SidebarResizer';
import {demoReturnTo, pendingDemoReturnTo, rememberDemoReturnTo, clearDemoReturnTo} from './demo-return';

import {DemoArtifact} from './components/DemoArtifact';
import {ChatFileDrop} from './components/ChatFileDrop';
import {createChannelEventsCore,type ChannelEventsCore} from './chat/channel-events';
import {fetchAgentStarts} from './chat/lifecycles';
import {useChannelEvents} from './chat/useChannelEvents';
import {adaptiveMessageBatchSize} from './chat/history';
import {ChatThread, type ChatFlows, type ChatThreadHandle} from './chat/ChatThread';
import {activeTurns as workingTurns} from './chat/working';
import {useEngineCapabilities} from './engine-capabilities';
import {ChatComposer,ComposerSessionProvider,type ComposerSessionOptions,type ChatComposerHandle} from './chat/ChatComposer';
import {CanvasChatFilesBridge,mergeChatFiles,type CanvasChatFiles} from './canvas/ChatFilesBridge';
import {ArchivedTag, ChatSettingsButton, ChatSettingsDialog} from './components/ChatSettingsDialog';
import {keepsProjectPage} from './project-archive';
import {HuddleButton} from './huddle/HuddleButton';
import './huddle/huddle.css';
import type {ChannelEventsSnapshot} from './chat/channel-events';
import {consumeConnectionReturn,forgetConnectionReturn} from './project-connection-return';
import {ProjectConnections} from './ProjectConnections';
import {loadChatDraft,saveChatDraft,clearOwnerDrafts,rememberProject,recentProject} from './drafts';
import { readAgentRequestLocation } from "./AgentRequests";
import {WorkspaceHeaderProvider, WorkspaceTopbar} from './components/WorkspaceTopbar';
import { mentionCandidates } from "./mentions";
import { createRefreshGate, FOCUS_REFRESH_MIN_AGE_MS } from "./refresh-gate";

const AGENT_REFRESH_INTERVAL_MS = 60_000;
import { agentIcon, type OnboardingState, type OnboardingSummary } from "@nest/schemas";
import { FirstDay } from "./first-day/FirstDay";
import { forgetPending, hasPendingFirstDay } from "./first-day/connect-state";
import { SetupCard } from "./first-day/SetupCard";
import { firstDayReturnRoute, setupEntry } from "./first-day/setup-entry";
import {apiUrl} from './config';
import {GoogleSignIn} from '../../nest-brand/GoogleSignIn';
import { Community } from "./Community";
import { CanvasView, type CanvasChatMode, type CanvasForks } from "./canvas/CanvasView";
import { CanvasesPage } from "./canvas/CanvasesPage";
import { useFlowsEnabled, useServiceAgent } from "./canvas/useFlows";
import { flowError, getForks } from "./canvas/flows-api";
import { startFork, type ForkSource } from "./canvas/fork";
import { appDropAccept } from "./components/file-drop";
import { canvasAvailability } from "./canvas/api";
import { usePhoneLayout } from "./canvas/PhoneList";
import { unseenAppAgents } from "./chat/wrapped";
import { serverClock } from "./server-clock";
import { createCanvasLive, type CanvasLive } from "./canvas/live";
import type { ForkView, Project, SelectedMention } from "@nest/schemas";
import { Projects } from "./Projects";
import { ProjectNavigation } from "./components/ProjectNavigation";
import { Agents } from "./Agents";
import { AgentAvatar, AgentAvatarChoices } from "./components/AgentAvatar";
import {AgentRuntimeStatus} from './components/AgentRuntimeStatus';
import { Dashboard, DesignIcon } from "./Dashboard";
import { useBranding } from "../../nest-brand/BrandingProvider";
import { PoweredByNest, InstanceBrand, ThemeToggle } from "../../nest-brand/Brand";
import {
  FormEvent,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState
} from "react";
import { apiFetch, apiJson, getApiHeaders, readableError } from "./api";
import { addChatMember, removeChatMember, type ChatMember } from "./chat-members";
import { wsUrl } from "./config";
import { applyReplyDraft, clearReplyDraftsForEvent, pruneStaleReplyDrafts, visibleReplyDrafts, type ReplyDrafts } from "./chat/reply-drafts";
import type { Agent, AuthMe, Channel, ChannelParticipant, ChannelShare, EventRow, Team } from "./types";

function sourceLabel(source: string) {
  if (source.startsWith("human:")) return source.slice("human:".length) || "Human";
  if (source.startsWith("agent:")) return source.slice("agent:".length) || "Agent";
  return source || "System";
}

const DIRECT_CHANNEL_KINDS = new Set(["HUMAN_AGENT_DM", "AGENT_AGENT_DM", "DIRECT_GROUP"]);
const CHANNEL_GROUPS = [
  { id: "direct", label: "Direct messages" },
  { id: "channels", label: "Channels" },
  { id: "shared", label: "Shared channels" }
] as const;

type ChannelGroupId = (typeof CHANNEL_GROUPS)[number]["id"];

type WsServerEventMessage =
  | { type: "event"; topic: string; data: EventRow }
  | { type: "reply_draft"; topic: string; data: unknown };

function normalizedSubscriberType(participant: ChannelParticipant) {
  return participant.subscriberType.trim().toUpperCase();
}

function isDirectChannel(channel?: Channel | null) {
  return Boolean(channel?.kind && DIRECT_CHANNEL_KINDS.has(channel.kind.toUpperCase()));
}

function isHumanAgentDirectChannel(channel?: Channel | null) {
  return channel?.kind?.toUpperCase() === "HUMAN_AGENT_DM";
}

function channelHasHumanParticipant(channel: Channel, humanId: string) {
  return (channel.participants ?? []).some(
    (participant) =>
      normalizedSubscriberType(participant) === "HUMAN" && participant.subscriberId === humanId
  );
}

function isLifecycleChannel(channel: Channel) {
  return channel.name.toLowerCase().startsWith("agent.lifecycle.");
}

function lifecycleAgentName(channel: Channel) {
  return channel.name.slice("agent.lifecycle.".length) || channel.name;
}

function channelGroupId(channel: Channel): ChannelGroupId {
  if (isDirectChannel(channel)) return "direct";
  return "channels";
}

function isTraceEvent(event: EventRow) {
  return (
    event.type === "agent.turn.started" ||
    event.type === "agent.turn.phase" ||
    event.type === "agent.turn.completed" ||
    event.type === "agent.turn.failed" ||
    event.type === "wrapper.turn.started" ||
    event.type === "wrapper.turn.completed" ||
    event.type === "wrapper.turn.failed" ||
    event.type === "process.started" ||
    event.type === "process.output" ||
    event.type === "process.exited" ||
    event.type === "tool.started" ||
    event.type === "tool.executed" ||
    event.type === "tool.failed" ||
    event.type === "telemetry.context.window.updated" ||
    event.type === "agent.turn.cancel_requested" ||
    event.type === "agent.context.compacted" ||
    event.type === "telemetry.nest.connection.action"
  );
}

function participantDisplayName(participant: ChannelParticipant, currentUsername?: string) {
  if (
    normalizedSubscriberType(participant) === "HUMAN" &&
    currentUsername &&
    participant.subscriberId === currentUsername
  ) {
    return "you";
  }
  return participant.subscriberId || participant.subscriberType || "participant";
}

function channelDisplayName(channel?: Channel | null, currentUsername?: string) {
  if (!channel) return "Select a channel";
  if (isLifecycleChannel(channel)) return lifecycleAgentName(channel);
  if (!isDirectChannel(channel)) return channel.name;

  const participants = channel.participants ?? [];
  const visibleParticipants = participants.filter(
    (participant) =>
      normalizedSubscriberType(participant) !== "HUMAN" || participant.subscriberId !== currentUsername
  );
  const names = (visibleParticipants.length > 0 ? visibleParticipants : participants).map((participant) =>
    participantDisplayName(participant, currentUsername)
  );

  if (channel.kind?.toUpperCase() === "HUMAN_AGENT_DM" && names[0]) return names[0];
  if (names.length > 0) return `Direct: ${names.join(", ")}`;
  return channel.name;
}

function channelLabel(channel?: Channel | null, currentUsername?: string) {
  if (!channel) return "Select a channel";
  return isDirectChannel(channel) || isLifecycleChannel(channel)
    ? channelDisplayName(channel, currentUsername)
    : `# ${channel.name}`;
}

function participantName(participant: ChannelParticipant) {
  return participant.subscriberId || participant.subscriberType || "Participant";
}

function participantType(participant: ChannelParticipant) {
  const type = normalizedSubscriberType(participant);
  if (type === "HUMAN") return "Human";
  if (type === "AGENT") return "Agent";
  return participant.subscriberType || "Participant";
}

function shareTypeLabel(share: ChannelShare) {
  const type = share.viewerType.trim().toUpperCase();
  if (type === "HUMAN") return "Shared human viewer";
  if (type === "AGENT") return "Shared agent viewer";
  return "Shared viewer";
}

function channelHasHumanShare(channel: Channel, humanId: string) {
  return (channel.shares ?? []).some(
    (share) => share.viewerType.trim().toUpperCase() === "HUMAN" && share.viewerId === humanId
  );
}

function isSharedChannelForUser(channel: Channel, currentUsername: string) {
  return Boolean(currentUsername && channelHasHumanShare(channel, currentUsername));
}

function channelMatchesQuery(channel: Channel, query: string, currentUsername: string) {
  const displayName = channelDisplayName(channel, currentUsername).toLowerCase();
  return channel.name.toLowerCase().includes(query) || displayName.includes(query);
}

function canManageUserChannel(channel: Channel | null, userId: string | null) {
  if (!channel || isLifecycleChannel(channel)) return false;
  if (typeof channel.canManage === "boolean") return channel.canManage;
  if (channel.visibility === "PRIVATE") return Boolean(userId && channel.ownerHumanId === userId);
  return true;
}

function channelHasTeamParticipant(channel: Channel, teamIds: Set<string>) {
  return (channel.participants ?? []).some(
    (participant) =>
      normalizedSubscriberType(participant) === "TEAM" && teamIds.has(participant.subscriberId)
  );
}

function channelVisibleToUserUi(
  channel: Channel,
  userId: string | null,
  username: string,
  viewerTeamIds: Set<string>
) {
  const isSharedToHuman = channelHasHumanShare(channel, username);
  if (isLifecycleChannel(channel)) return false;
  if (isHumanAgentDirectChannel(channel)) {
    return channelHasHumanParticipant(channel, username) || isSharedToHuman;
  }
  if (isDirectChannel(channel)) {
    return channelHasHumanParticipant(channel, username) || isSharedToHuman;
  }
  if (channel.visibility !== "PRIVATE") return true;
  if (Boolean(userId && channel.ownerHumanId === userId)) return true;
  if (channelHasHumanParticipant(channel, username)) return true;
  if (channelHasTeamParticipant(channel, viewerTeamIds)) return true;
  return isSharedToHuman;
}

function agentVisibleToUserUi(
  agent: Agent,
  visibleChannelAgentNames: Set<string>,
  userId: string | null
) {
  if (agent.visibility !== "PRIVATE") return true;
  if (Boolean(userId && agent.ownerHumanId === userId)) return true;
  return visibleChannelAgentNames.has(agent.name);
}

function readLinkedChannelId() {
  return new URL(window.location.href).searchParams.get("channel");
}

function readProjectTab() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("project") && url.searchParams.get("create") === "project") return "new";
  const tab = url.searchParams.get("tab");
  if(tab==="members")return "chat";
  return tab && ["chat", "tasks", "files", "members"].includes(tab) ? tab : url.searchParams.has("task") ? "tasks" : "chat";
}

function readPendingShareToken() {
  const token = new URL(window.location.href).searchParams.get("share");
  return token?.trim() || null;
}

function updateChannelDeepLink(channelId: string | null, replace = false, dashboard = false) {
  const url = new URL(window.location.href);
  url.searchParams.delete("message");
  url.searchParams.delete("request");url.searchParams.delete("assistant");
  url.searchParams.delete("category");
  url.searchParams.delete("view");
  url.searchParams.delete("agent"); url.searchParams.delete("skill");
  url.searchParams.delete("project");
  url.searchParams.delete("task"); url.searchParams.delete("tab"); url.searchParams.delete("create");
  clearCanvasParams(url);
  if (channelId) {
    url.searchParams.set("channel", channelId);
  } else {
    url.searchParams.delete("channel");
    if (dashboard) url.searchParams.set("view", "dashboard");
  }
  const method = replace ? "replaceState" : "pushState";
  window.history[method](null, "", url);
}

function clearCanvasParams(url: URL) {
  for (const key of ["canvas", "chat", "mode"]) url.searchParams.delete(key);
}

function readCanvasChat(): { channelId: string | null; mode: CanvasChatMode | null } {
  const url = new URL(window.location.href);
  const channelId = url.searchParams.get("chat"), mode = url.searchParams.get("mode");
  return channelId && (mode === "focus" || mode === "split") ? { channelId, mode } : { channelId: null, mode: null };
}

function consumeShareToken(channelId?: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("share");
  if (channelId) {
    url.searchParams.set("channel", channelId);
  }
  window.history.replaceState(null, "", url);
}

// The canvas flag as the channel core reads it (scheduled runs in the chat, R20): App mirrors canvasAvailable here.
const chatFlags = { scheduledRuns: false };

function createSessionChannelEvents() {
  const limit = () =>
    adaptiveMessageBatchSize(
      (
        navigator as Navigator & {
          connection?: { downlink?: number; effectiveType?: string; saveData?: boolean };
        }
      ).connection
    );
  return createChannelEventsCore({ fetchJson: apiJson, limit, loadAgentStarts:()=>fetchAgentStarts(apiJson), scheduledRuns:()=>chatFlags.scheduledRuns });
}

const NO_EVENTS: EventRow[] = [];
const NO_DETACHED: ReadonlySet<string> = new Set();

export default function App() {
  const { branding } = useBranding();
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const chatThreadRef = useRef<ChatThreadHandle | null>(null);
  const activeChannelIdRef = useRef<string | null>(null);
  const lastSeenByChannelRef = useRef<Record<string, number>>({});
  const channelsRef = useRef<Channel[]>([]);
  const rosterReloadsRef = useRef<Set<string>>(new Set());
  const usernameRef = useRef("");
  const userIdRef = useRef<string | null>(null);
  const viewerTeamIdsRef = useRef<Set<string>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const wsSubscribedTopicsRef = useRef<Set<string>>(new Set());
  const wsReconnectTimerRef = useRef<number | null>(null);
  const wsShouldReconnectRef = useRef(true);
  const wsReconnectAttemptRef = useRef(0);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [personalSetup, setPersonalSetup] = useState<OnboardingSummary | null>(null);
  // Eligible new members get the full-window first-day flow instead of the workspace shell.
  const [firstDay, setFirstDay] = useState<OnboardingState | null>(null);
  // Until the first shell load has decided between the workspace and the first-day takeover, neither renders,
  // so a new member never sees the workspace flash before their welcome.
  const [entryDecided, setEntryDecided] = useState(false);
  const firstDayLeftRef = useRef(false);
  // Finish setup and Connect your apps: the same steps as a closable layer over the workspace.
  const [setupLayer, setSetupLayer] = useState<{ state: OnboardingState; startAt?: "connect"; returnFocus?: HTMLElement | null } | null>(null);
  const [creatingPersonalAgent, setCreatingPersonalAgent] = useState(() => new URL(window.location.href).searchParams.get("create") === "personal");
  const [humans, setHumans] = useState<Array<{ id?: string; username: string }>>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [channelEvents, setChannelEvents] = useState<ChannelEventsCore>(createSessionChannelEvents);
  // Live cores for passive canvas windows; replaced with channelEvents so one session's cores never serve the next.
  const [windowCores, setWindowCores] = useState<WindowCores>(() => createWindowCores(createSessionChannelEvents));
  const windowCoresRef = useRef(windowCores);
  windowCoresRef.current = windowCores;
  const channelEventsRef = useRef(channelEvents);
  channelEventsRef.current = channelEvents;
  const channelSnapshot = useChannelEvents(channelEvents);
  // Until the core has switched to a newly selected channel, render that channel as loading and empty.
  const channelEventsCurrent = channelSnapshot.channelId === activeChannelId;
  const events = channelEventsCurrent ? channelSnapshot.events : NO_EVENTS;
  // The new chat reads the snapshot itself; a channel the core has not switched to yet renders as loading and empty.
  const threadSnapshot = useMemo<ChannelEventsSnapshot>(() => channelEventsCurrent ? channelSnapshot : {
    channelId: activeChannelId, events: NO_EVENTS, detachedIds: NO_DETACHED, loading: Boolean(activeChannelId), loadingOlder: false, hasOlder: false, error: null
  }, [channelEventsCurrent, channelSnapshot, activeChannelId]);
  const [view, setView] = useState<"dashboard" | "workspace" | "agents" | "projects" | "community" | "canvas" | "canvases">(() => readLinkedChannelId() ? "workspace" : isOnboardingEntry(new URL(window.location.href)) ? "agents" : new URL(window.location.href).searchParams.get("view") === "agents" ? "agents" : new URL(window.location.href).searchParams.get("view") === "projects" ? "projects" : new URL(window.location.href).searchParams.get("view") === "community" ? "community" : new URL(window.location.href).searchParams.get("view") === "canvas" ? "canvas" : new URL(window.location.href).searchParams.get("view") === "canvases" ? "canvases" : "dashboard");
  const [selectedCanvas, setSelectedCanvas] = useState<string | null>(() => new URL(window.location.href).searchParams.get("canvas"));
  const [canvasChat, setCanvasChat] = useState(readCanvasChat);
  // The last message sent from the canvas chat, with its mentions: the canvas offers to share with mentioned people.
  const [canvasSent, setCanvasSent] = useState<{channelId: string; mentions: SelectedMention[]; at: number} | null>(null);
  // Where the canvas puts that offer: just above the message box.
  const [canvasPromptSlot, setCanvasPromptSlot] = useState<HTMLDivElement | null>(null);
  // The canvas whose Needs you opens as it loads (the Canvases page's Review).
  const [needsFor, setNeedsFor] = useState<string | null>(null);
  // null until the product API answers; the Canvas entry shows only when it says available.
  const [canvasAvailable, setCanvasAvailable] = useState<boolean | null>(null);
  chatFlags.scheduledRuns = canvasAvailable === true;
  const [selectedCommunitySkill, setSelectedCommunitySkill] = useState<string|null>(()=>new URL(window.location.href).searchParams.get("skill"));
  const [projectIndex, setProjectIndex] = useState<Project[]>([]);
  const [projectTab, setProjectTab] = useState(readProjectTab);
  const chatVisibleRef = useRef(false);
  // One live card store per session; CanvasView starts and stops its refresh.
  const canvasLiveRef = useRef<CanvasLive | null>(null);
  canvasLiveRef.current ??= createCanvasLive({ fetchJson: apiJson, now: Date.now, clock: serverClock });
  const canvasViewRef = useRef(false);
  canvasViewRef.current = view === "canvas";
  // A chat open over or beside the canvas is as visible as the workspace one: live events, seen and unread follow it.
  chatVisibleRef.current = view === "workspace" || (view === "projects" && projectTab === "chat") || (view === "canvas" && canvasChat.mode !== null);
  const onProjectLoaded = useCallback((project: Project) => {
    setProjectIndex(current => current.some(p => p.id === project.id && p.channelId === project.channelId && p.name === project.name && p.description === project.description && Boolean(p.archived) === Boolean(project.archived) && p.starred === project.starred && p.lastActivityAt === project.lastActivityAt) ? current : [...current.filter(p => p.id !== project.id), project]);
    void apiJson<Channel[]>("/api/channels?includeArchived=1").then(setChannels).catch(() => {});
  }, []);
  const [selectedProject, setSelectedProject] = useState<string | null>(() => new URL(window.location.href).searchParams.get("project"));
  const [selectedTask, setSelectedTask] = useState<string | null>(() => new URL(window.location.href).searchParams.get("task"));
  const [sharedAssistants,setSharedAssistants] = useState<import("@nest/schemas").AssistantOffer[]>([]);
  const [requestLocation,setRequestLocation] = useState(readAgentRequestLocation);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(() => new URL(window.location.href).searchParams.get("agent"));
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [collapsedChannelGroups, setCollapsedChannelGroups] = useState<Record<ChannelGroupId, boolean>>({
    channels: false,
    direct: false,
    shared: false
  });
  const [channelQuery, setChannelQuery] = useState("");
  const [conversationName, setConversationName] = useState("");
  const [conversationDescription, setConversationDescription] = useState("");
  const [conversationVisibility, setConversationVisibility] = useState<"PUBLIC" | "PRIVATE">("PRIVATE");
  const [selectedConversationAgents, setSelectedConversationAgents] = useState<string[]>([]);
  const [agentSearchQuery, setAgentSearchQuery] = useState("");
  const [showArchivedChannels, setShowArchivedChannels] = useState(false);
  const [showConversationDialog, setShowConversationDialog] = useState(false);
  const [showParticipantsDialog, setShowParticipantsDialog] = useState(false);
  const [showChannelManageDialog, setShowChannelManageDialog] = useState(false);
  const [confirmingChannelDelete, setConfirmingChannelDelete] = useState(false);
  useEffect(() => {
    if (!showChannelManageDialog) setConfirmingChannelDelete(false);
  }, [showChannelManageDialog, activeChannelId]);
  const [focusedMessage,setFocusedMessage]=useState<string|null>(()=>new URL(window.location.href).searchParams.get('message'));
  const [username, setUsername] = useState("");
  const [userId, setUserId] = useState<string | null>(null);
  const [loginUsername, setLoginUsername] = useState("admin");
  const [loginPassword, setLoginPassword] = useState("");
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [demoPreview, setDemoPreview] = useState<{channel:string;path:string}|null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const messagesLoading = channelEventsCurrent ? channelSnapshot.loading : Boolean(activeChannelId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [participantKind, setParticipantKind] = useState<"HUMAN" | "AGENT">("AGENT");
  const [participantValue, setParticipantValue] = useState("");
  const [participantSubmitting, setParticipantSubmitting] = useState(false);
  const [participantRemovingKey, setParticipantRemovingKey] = useState<string | null>(null);
  const [shareKind, setShareKind] = useState<"HUMAN" | "AGENT">("HUMAN");
  const [shareValue, setShareValue] = useState("");
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [shareRemovingKey, setShareRemovingKey] = useState<string | null>(null);
  const [channelVisibilityDraft, setChannelVisibilityDraft] = useState<"PUBLIC" | "PRIVATE">("PRIVATE");
  const [updatingChannelVisibility, setUpdatingChannelVisibility] = useState(false);
  const [archivingChannel, setArchivingChannel] = useState(false);
  const [channelSettingsError, setChannelSettingsError] = useState<string | null>(null);
  const [projectReload, setProjectReload] = useState(0);
  const [shareLinkCopied, setShareLinkCopied] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  // Agent replies while the model writes them (transient reply_draft messages; never stored).
  const [replyDrafts, setReplyDrafts] = useState<ReplyDrafts>({});
  const hasReplyDrafts = Object.keys(replyDrafts).length > 0;
  useEffect(() => {
    if (!hasReplyDrafts) return;
    const timer = window.setInterval(() => setReplyDrafts(drafts => pruneStaleReplyDrafts(drafts, Date.now())), 5_000);
    return () => window.clearInterval(timer);
  }, [hasReplyDrafts]);
  const activeReplyDrafts = useMemo(() => visibleReplyDrafts(replyDrafts, activeChannelId), [replyDrafts, activeChannelId]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  // Desktop icon-only sidebar, remembered per browser (a per-viewer convenience, not product state).
  // The canvas keeps its own setting and starts collapsed so the surface gets the room; other views start expanded.
  const [sidebarPrefs, setSidebarPrefs] = useState(() => {
    const read = (key: string, fallback: boolean) => { try { const v = localStorage.getItem(key); return v === null ? fallback : v === "1"; } catch { return fallback; } };
    return {canvas: read("nest-sidebar-collapsed-canvas", true), other: read("nest-sidebar-collapsed", false)};
  });
  const sidebarScope = view === "canvas" || view === "canvases" ? "canvas" : "other";
  // Phones use the slide-in menu at full width, so the icon rail is a desktop-only state.
  const phoneLayout = usePhoneLayout();
  const sidebarCollapsed = !phoneLayout && sidebarPrefs[sidebarScope];
  const toggleSidebar = () => setSidebarPrefs(current => {
    const next = !current[sidebarScope];
    try { localStorage.setItem(sidebarScope === "canvas" ? "nest-sidebar-collapsed-canvas" : "nest-sidebar-collapsed", next ? "1" : "0"); } catch { /* storage may be unavailable */ }
    return {...current, [sidebarScope]: next};
  });
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(readSidebarWidth);
  const [tourOpen,setTourOpen]=useState(false);
  const tourSidebarWasOpen=useRef(false);
  function startTour(){tourSidebarWasOpen.current=mobileSidebarOpen;setMobileSidebarOpen(true);setTourOpen(true);}
  function closeTour(){rememberTour(userId??username);setTourOpen(false);setMobileSidebarOpen(tourSidebarWasOpen.current);}

  const activeChannel = useMemo(
    () => channels.find((channel) => channel.id === activeChannelId) ?? null,
    [activeChannelId, channels]
  );
  // A turn answering nobody in a one-agent chat shows as "Ended without replying" (docs/SPEC.md).
  const soleChannelAgent = useMemo(() => {
    const names = (activeChannel?.participants ?? []).filter((participant) => participant.subscriberType === "AGENT").map((participant) => participant.subscriberId);
    return names.length === 1 ? names[0]! : null;
  }, [activeChannel?.participants]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    usernameRef.current = username;
  }, [username]);

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  const visibleTimelineEvents = useMemo(
    () => events.filter((event) => event.type === "message.created" || isTraceEvent(event)),
    [events]
  );

  const isConversationEmpty = !messagesLoading && visibleTimelineEvents.length === 0;

  const agentIsThinking = useMemo(() => {
    let activeTurns = 0;
    for (const event of events) {
      if (event.type === "agent.turn.started") activeTurns += 1;
      if (event.type === "agent.turn.completed" || event.type === "agent.turn.failed") {
        activeTurns = Math.max(0, activeTurns - 1);
      }
    }
    return activeTurns > 0;
  }, [events]);

  const viewerTeamIds = useMemo(() => new Set(teams.map((team) => team.id)), [teams]);
  useEffect(() => {
    viewerTeamIdsRef.current = viewerTeamIds;
  }, [viewerTeamIds]);
  const visibleChannels = useMemo(
    () =>
      channels.filter((channel) =>
        channelVisibleToUserUi(channel, userId, username, viewerTeamIds)
      ),
    [channels, userId, username, viewerTeamIds]
  );
  const [agentOpening,setAgentOpening]=useState(false);
  const [agentNavigationError,setAgentNavigationError]=useState('');
  const [agentTab,setAgentTab]=useState<AgentTab>(()=>new URL(window.location.href).searchParams.get('tab')==='connections'?'connections':'settings');
  const standaloneChannels = useMemo(() => visibleChannels.filter(channel => !projectIndex.some(project => project.channelId === channel.id)), [visibleChannels, projectIndex]);
  const agentChats = useMemo(()=>{
    const result=new Map<string,Channel[]>();
    for(const channel of standaloneChannels){const name=conversationAgent(channel,username,userId);if(name)result.set(name,[...(result.get(name)??[]),channel]);}
    return result;
  },[standaloneChannels,username,userId]);
  const activeChatAgent = view==='workspace' && activeChannel && standaloneChannels.some(c=>c.id===activeChannel.id) ? conversationAgent(activeChannel,username,userId) : null;
  useEffect(()=>{if(activeChatAgent&&activeChannelId)rememberAgentChat(userId,activeChatAgent,activeChannelId);},[activeChatAgent,activeChannelId,userId]);
  useEffect(() => {
    if (view === "projects") setActiveChannelId(projectIndex.find(project => project.id === selectedProject)?.channelId ?? null);
  }, [view, selectedProject, projectIndex]);
  const activeChannels = useMemo(
    () => standaloneChannels.filter((channel) => !channel.archivedAt && !conversationAgent(channel,username,userId)),
    [standaloneChannels,username,userId]
  );
  const archivedChannels = useMemo(
    () => standaloneChannels.filter((channel) => Boolean(channel.archivedAt) && !conversationAgent(channel,username,userId)),
    [standaloneChannels,username,userId]
  );
  const visibleChannelAgentNames = useMemo(() => {
    const names = new Set<string>();
    for (const channel of visibleChannels) {
      for (const participant of channel.participants ?? []) {
        if (normalizedSubscriberType(participant) === "AGENT" && participant.subscriberId) {
          names.add(participant.subscriberId);
        }
      }
    }
    return names;
  }, [visibleChannels]);
  const visibleAgents = useMemo(
    () => agents.filter((agent) => agentVisibleToUserUi(agent, visibleChannelAgentNames, userId)),
    [agents, visibleChannelAgentNames, userId]
  );

  useEffect(()=>{
    if(!authenticated||!activeChannelId||!userId){setSharedAssistants([]);return;}
    const abort=new AbortController();
    void apiJson<{items:import("@nest/schemas").AssistantOffer[]}>("/api/assistants",{signal:abort.signal}).then(value=>{if(!abort.signal.aborted)setSharedAssistants(Array.isArray(value.items)?value.items:[]);}).catch(()=>{if(!abort.signal.aborted)setSharedAssistants([]);});
    return ()=>abort.abort();
  },[authenticated,activeChannelId,userId]);
  // The Switchyard service agent (flows, behind the canvas flag) is never offered as a mention.
  const serviceAgent = useServiceAgent(canvasAvailable === true);
  // Forks (flows, behind the canvas flag; R20: no flows prop, so no Fork from here or fork chips, with it off). The canvas
  // registers its own fork (placement under the parent's card); elsewhere the fork opens as its project's chat.
  const flowsOn = useFlowsEnabled(canvasAvailable === true) && canvasAvailable === true && serviceAgent !== null;
  const canvasForks = useRef<CanvasForks | null>(null);
  const [forkList, setForkList] = useState<{ channelId: string; forks: ForkView[] } | null>(null);
  const [forksRead, setForksRead] = useState(0);
  useEffect(() => {
    if (!flowsOn || !activeChannelId) return;
    let live = true;
    getForks(activeChannelId).then(forks => { if (live) setForkList({ channelId: activeChannelId, forks }); }).catch(() => {});
    return () => { live = false; };
  }, [flowsOn, activeChannelId, forksRead]);
  const forkMap = useMemo(() => new Map((forkList?.channelId === activeChannelId ? forkList.forks : [])
    .map(fork => [fork.parentEventId, { channelId: fork.childChannelId, title: fork.title }] as const)), [forkList, activeChannelId]);
  const forking = useRef(new Set<string>());
  const mentionOptions = useMemo(() => {
    const candidates=mentionCandidates(visibleAgents, humans, activeChannel?.participants ?? [], serviceAgent);
    for(const offer of sharedAssistants.filter(item=>!item.yours)){
      const existing=candidates.find(item=>item.kind==='Agent'&&item.name===offer.agentName);
      if(existing?.inConversation)continue;
      if(existing){existing.assistantOwner=offer.ownerName;existing.id='ASSISTANT:'+offer.agentName;}
      else candidates.push({id:'ASSISTANT:'+offer.agentName,name:offer.agentName,kind:'Agent',inConversation:false,assistantOwner:offer.ownerName});
    }
    return candidates;
  }, [visibleAgents, humans, activeChannel?.participants,sharedAssistants,userId,serviceAgent]);

  const filteredChannels = useMemo(() => {
    const query = channelQuery.trim().toLowerCase();
    if (!query) return activeChannels;
    return activeChannels.filter((channel) => channelMatchesQuery(channel, query, username));
  }, [activeChannels, channelQuery, username]);

  const filteredArchivedChannels = useMemo(() => {
    const query = channelQuery.trim().toLowerCase();
    if (!query) return archivedChannels;
    return archivedChannels.filter((channel) => channelMatchesQuery(channel, query, username));
  }, [archivedChannels, channelQuery, username]);

  const groupedChannels = useMemo(
    () =>
      CHANNEL_GROUPS.map((group) => ({
        ...group,
        channels: filteredChannels.filter((channel) => {
          const shared = isSharedChannelForUser(channel, username);
          if (group.id === "shared") return shared;
          if (group.id === "direct") {
            if (shared || !username) return false;
            return (
              channelGroupId(channel) === "direct" &&
              isHumanAgentDirectChannel(channel) &&
              channelHasHumanParticipant(channel, username)
            );
          }
          if (shared) return false;
          return channelGroupId(channel) === "channels";
        })
      })).filter((group) => group.channels.length > 0),
    [filteredChannels, username]
  );

  const isSearchingChannels = Boolean(channelQuery.trim());
  const activeChannelManageable = canManageUserChannel(activeChannel, userId);
  const activeChannelCanPost = activeChannel ? activeChannel.canPost !== false : false;
  const wrappedParticipants = useMemo(() => unseenAppAgents(activeChannel?.participants, agents), [activeChannel?.participants, agents]);
  // Native agent turns running in the open chat; the composer's Stop asks the engine to end them.
  // Only engines that declare turn cancellation get a Stop button.
  const engineCapabilities = useEngineCapabilities(authenticated);
  const stoppableTurns = useMemo(() => activeChannelCanPost && engineCapabilities.cancelTurn
    ? workingTurns(threadSnapshot.events, agents, threadSnapshot.agentStarts).filter(turn => !turn.wrapped && !turn.interrupted)
    : [], [activeChannelCanPost, engineCapabilities.cancelTurn, threadSnapshot.events, threadSnapshot.agentStarts, agents]);
  const activeConversationName = activeChannel ? projectIndex.find(project => project.channelId === activeChannel.id)?.name ?? channelLabel(activeChannel, username) : "";
  const mentionProject=projectIndex.find(project=>project.channelId===activeChannelId);
  const canInviteMention=activeChannelManageable&&(!mentionProject||mentionProject.ownerId===userId);
  // The provider below owns draft state and survives project tab changes.
  const composerOptions:ComposerSessionOptions = {
    userId,
    channel: activeChannel,
    canPost: activeChannelCanPost,
    onStateChange: state => { setSending(state.sending); if (state.sending) setError(null); },
    onSent: handleSent,
    onError: setError,
    mentionCandidates: mentionOptions,
    canInvite: canInviteMention,
    onInvite: inviteMention,
    onAskAssistant: askAssistant,
  };
  // Files dropped on a canvas card wait here until that chat is the active one and its draft is loaded, then queue and send themselves.
  // CanvasChatFilesBridge (inside the composer provider) sends them; it also lends the canvas cancelRequestChanges.
  const [chatFiles,setChatFiles]=useState<CanvasChatFiles>(null);
  const cancelChangesRef=useRef<(()=>void)|null>(null);
  async function inviteMention(candidate:import('./mentions').MentionCandidate){
    const channelId=activeChannelId,ownerId=userId;
    if(!channelId||!ownerId||!canInviteMention||!activeChannelCanPost||activeChannel?.archivedAt||candidate.inviteBlockedReason)throw Error('Invitation unavailable');
    const member:ChatMember={subscriberType:candidate.kind==='Agent'?'AGENT':'HUMAN',subscriberId:candidate.name};
    const fresh=await addChatMember({channelId,projectId:mentionProject?.id??null,member,fetch:apiFetch,fetchJson:apiJson});
    const channel=fresh.find(channel=>channel.id===channelId);
    if(!channel||channel.archivedAt||channel.canPost===false||!canManageUserChannel(channel,ownerId))throw Error('Invitation unconfirmed');
    if(userIdRef.current!==ownerId)throw Error('Session changed');
    // Refresh the roster without navigating back if the user changed chats.
    setChannels(fresh);
  }
  function askAssistant(name:string,brief:string){if(userId)void apiJson<{channelId:string}>('/api/collaboration/agents/'+encodeURIComponent(name)+'/chat',{method:'POST',headers:getApiHeaders(),body:'{}'}).then(async r=>{const existing=loadChatDraft(userId,r.channelId);if(!existing.text&&!existing.attachments.length&&!existing.request)saveChatDraft(userId,r.channelId,{text:brief,mentions:[],attachments:[]});await refreshChannels(r.channelId);void loadShell();}).catch(()=>setError('Could not open the agent conversation. Try again.'));}
  const canStartConversation =
    Boolean(conversationName.trim()) || selectedConversationAgents.length === 1;
  const selectedConversationAgentRecords = useMemo(
    () =>
      selectedConversationAgents.map((agentName) => visibleAgents.find((agent) => agent.name === agentName) ?? { name: agentName }),
    [visibleAgents, selectedConversationAgents]
  );
  const agentSuggestions = useMemo(() => {
    const query = agentSearchQuery.trim().toLowerCase();
    return visibleAgents
      .filter((agent) => !selectedConversationAgents.includes(agent.name))
      .filter((agent) => !query || agent.name.toLowerCase().includes(query))
      .slice(0, 8);
  }, [agentSearchQuery, visibleAgents, selectedConversationAgents]);

  useEffect(() => {
    if (!activeChannel) return;
    setChannelVisibilityDraft(activeChannel.visibility === "PUBLIC" ? "PUBLIC" : "PRIVATE");
  }, [activeChannel?.id, activeChannel?.visibility, activeChannel?.archivedAt]);

  function selectCommunity(name:string|null) {
    setFocusedMessage(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('message');
    for (const key of ['channel','agent','project','task','tab','create','request','assistant']) url.searchParams.delete(key);
    clearCanvasParams(url);
    url.searchParams.set('view','community');
    url.searchParams.delete('category');
    if (name) url.searchParams.set('skill',name); else url.searchParams.delete('skill');
    window.history.pushState(null,'',url);
    setActiveChannelId(null); setView('community'); setSelectedCommunitySkill(name); setMobileSidebarOpen(false);
  }

  /** `chat` opens that chat over the canvas too: a chat that belongs to this canvas, opened from another one. */
  function selectCanvas(canvasId:string|null, opts?:{replace?:boolean; chat?:{channelId:string; mode:CanvasChatMode}}) {
    setFocusedMessage(null);
    const url = new URL(window.location.href);
    for (const key of ['message','channel','agent','project','task','tab','create','request','assistant','category','skill']) url.searchParams.delete(key);
    clearCanvasParams(url);
    url.searchParams.set('view','canvas');
    if (canvasId) url.searchParams.set('canvas',canvasId);
    const chat = canvasId && opts?.chat ? opts.chat : null;
    if (chat) { url.searchParams.set('chat',chat.channelId); url.searchParams.set('mode',chat.mode); }
    window.history[opts?.replace ? 'replaceState' : 'pushState'](null,'',url);
    setActiveChannelId(chat?.channelId ?? null); setView('canvas'); setSelectedCanvas(canvasId); setCanvasChat(chat ?? {channelId:null,mode:null}); setMobileSidebarOpen(false);
  }

  /** The Canvases page: every canvas the person can open. */
  function selectCanvases(opts?:{replace?:boolean}) {
    setFocusedMessage(null);
    const url = new URL(window.location.href);
    for (const key of ['message','channel','agent','project','task','tab','create','request','assistant','category','skill']) url.searchParams.delete(key);
    clearCanvasParams(url);
    url.searchParams.set('view','canvases');
    window.history[opts?.replace ? 'replaceState' : 'pushState'](null,'',url);
    setActiveChannelId(null); setView('canvases'); setCanvasChat({channelId:null,mode:null}); setMobileSidebarOpen(false);
  }

  /** Opens a chat over (focus) or beside (split) the canvas, or closes it with null. Like selectChannel, the session core switches to it, but the view stays the canvas. */
  function openCanvasChat(channelId:string|null, mode:CanvasChatMode|null, opts?:{replace?:boolean}) {
    setFocusedMessage(null);
    const open = channelId && mode ? {channelId,mode} : {channelId:null,mode:null};
    const url = new URL(window.location.href);
    url.searchParams.delete('message');
    if (open.channelId && open.mode) { url.searchParams.set('chat',open.channelId); url.searchParams.set('mode',open.mode); }
    else { url.searchParams.delete('chat'); url.searchParams.delete('mode'); }
    window.history[opts?.replace ? 'replaceState' : 'pushState'](null,'',url);
    setCanvasChat(open); setActiveChannelId(open.channelId); setMobileSidebarOpen(false);
  }

  function selectProject(project: string | null, task: string | null = null, tab = task ? "tasks" : "chat", replace = false) {
    setFocusedMessage(null);
    const url = new URL(window.location.href);
    url.pathname = "/";
    url.searchParams.delete('message');
    url.searchParams.delete('request');url.searchParams.delete('assistant');
    url.searchParams.delete('category');
    url.searchParams.delete("channel"); url.searchParams.delete("agent"); url.searchParams.delete("skill");
    clearCanvasParams(url);
    url.searchParams.set("view", "projects");
    if (project) url.searchParams.set("project", project); else url.searchParams.delete("project");
    if (task) url.searchParams.set("task", task); else url.searchParams.delete("task"); url.searchParams.delete("tab"); url.searchParams.delete("create");
    if (project) url.searchParams.set("tab", tab); else url.searchParams.delete("tab");
    if (!project && tab === "new") url.searchParams.set("create", "project"); else url.searchParams.delete("create");
    window.history[replace ? "replaceState" : "pushState"](null, "", url);
    setProjectTab(tab);
    setActiveChannelId(projectIndex.find(p => p.id === project)?.channelId ?? null); setView("projects"); setSelectedProject(project); setSelectedTask(task); setMobileSidebarOpen(false);
  }

  function selectAgent(name: string | null, options: {tab?:AgentTab; replace?:boolean; create?:boolean; requests?:boolean; request?:string; assistant?:string} = {}) {
    setFocusedMessage(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('message');
    url.searchParams.delete('category');
    url.searchParams.delete("channel");
    url.searchParams.delete("project"); url.searchParams.delete("task"); url.searchParams.delete("tab"); url.searchParams.delete("create");
    url.searchParams.delete("skill");
    url.pathname = "/";
    clearCanvasParams(url);
    url.searchParams.set("view", "agents");
    url.searchParams.delete("request");url.searchParams.delete("assistant");
    if(options.requests){url.searchParams.set("tab","requests");if(options.request)url.searchParams.set("request",options.request);if(options.assistant)url.searchParams.set("assistant",options.assistant);}
    setRequestLocation({active:Boolean(options.requests),requestId:options.request??null,assistant:options.assistant??null});
    if(options.create) url.searchParams.set("create","personal");
    setCreatingPersonalAgent(Boolean(options.create));
    setAgentTab(options.tab??'settings');
    if(name)url.searchParams.set("tab",options.tab??"settings");
    if (name) url.searchParams.set("agent", name); else url.searchParams.delete("agent"); url.searchParams.delete("skill");
    window.history[options.replace ? "replaceState" : "pushState"](null, "", url);
    setActiveChannelId(null); setView("agents"); setSelectedAgent(name); setMobileSidebarOpen(false);
  }

  function selectChannel(channelId: string | null, options?: { replace?: boolean }) {
    setFocusedMessage(null);
    const project = projectIndex.find(project => project.channelId === channelId);
    if (project) { selectProject(project.id, null, "chat", options?.replace); return; }
    setActiveChannelId(channelId);
    setView(channelId ? "workspace" : "dashboard");
    setMobileSidebarOpen(false);
    updateChannelDeepLink(channelId, options?.replace, channelId === null);
  }

  async function openAgentChat(name:string) {
    if(agentOpening)return;
    const chats=(agentChats.get(name)??[]).filter(c=>!c.archivedAt);
    const previous=recentAgentChat(userId,name);
    const chat=chats.find(c=>c.id===previous)??chats[0];
    if(chat){selectChannel(chat.id);return;}
    setAgentOpening(true);setAgentNavigationError('');
    try {
      const agent=agents.find(a=>a.name===name);
      const shared=!agent||(agent.visibility==='PRIVATE'&&agent.ownerHumanId!==userId);
      const result=await apiJson<{id?:string;channelId?:string}>(shared?`/api/collaboration/agents/${encodeURIComponent(name)}/chat`:'/api/channels/direct/human-agent',{method:'POST',headers:getApiHeaders(),body:JSON.stringify({agentName:name})});
      const id=result.channelId??result.id;
      if(!id)throw Error('No conversation returned');
      await refreshChannels(id);
    }catch{setAgentNavigationError('Could not open this chat. Try again.');}
    finally{setAgentOpening(false);}
  }
  function newAgentChat(name:string) {
    setConversationName(`Chat with ${name} ${(agentChats.get(name)?.length??0)+1}`);
    setConversationDescription('');setConversationVisibility('PRIVATE');setSelectedConversationAgents([name]);setAgentSearchQuery('');setShowConversationDialog(true);setMobileSidebarOpen(false);
  }

  // Deep-link focus inside the open channel (reply links); clearing first makes a repeated id scroll and highlight again.
  function focusMessage(eventId: string) {
    setFocusedMessage(null);
    window.setTimeout(() => {
      setFocusedMessage(eventId);
      const url = new URL(window.location.href);
      url.searchParams.set("message", eventId);
      window.history.replaceState(null, "", url);
    });
  }

  // Asks the engine to stop each agent still working here. A turn that just finished answers 409; nothing to report.
  function stopTurns() {
    const channelId = activeChannelId;
    if (!channelId) return;
    for (const agent of new Set(stoppableTurns.filter(turn => !turn.stopping).map(turn => turn.agent))) {
      void apiFetch(`/api/agents/${encodeURIComponent(agent)}/turns/cancel`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({ channelId }),
      }).catch((reason: unknown) => {
        if (!String(reason instanceof Error ? reason.message : reason).includes("no running turn")) {
          setError(`Could not stop ${agent}. Try again.`);
        }
      });
    }
  }

  async function loadSession() {
    setAuthLoading(true);
    setError(null);
    try {
      const me = await apiJson<AuthMe>("/api/auth/me");
      const nextUsername = me.username ?? "";
      const destination = demoReturnTo(window.location.search, window.location.hash) ?? pendingDemoReturnTo();
      if (nextUsername && !me.mustChangePassword && destination) {
        clearDemoReturnTo();
        window.location.replace(destination);
        return;
      }
      if (nextUsername && !me.mustChangePassword) {
        const workspaceDestination = consumeWorkspaceLoginReturn(window.location.pathname + window.location.search + window.location.hash);
        if (workspaceDestination) {
          window.location.replace(workspaceDestination);
          return;
        }
      }
      setUsername(nextUsername);
      setUserId(me.id ?? null);
      setLoginUsername(nextUsername || "admin");
      setAuthenticated(Boolean(nextUsername));
      setMustChangePassword(Boolean(me.mustChangePassword));
    } catch {
      setAuthenticated(false);
      setUsername("");
      setUserId(null);
      setMustChangePassword(false);
    } finally {
      setAuthLoading(false);
    }
  }

  async function loadShell() {
    if (!authenticated) return;
    setError(null);
    setLoading(true);
    try {
      const pendingShareToken = readPendingShareToken();
      let claimedShareChannelId: string | null = null;
      if (pendingShareToken) {
        try {
          const claimed = await apiJson<{ ok?: boolean; channelId: string }>(
            `/api/channel-share-links/${encodeURIComponent(pendingShareToken)}/claim`,
            {
              method: "POST",
              headers: getApiHeaders()
            }
          );
          claimedShareChannelId = claimed.channelId;
          consumeShareToken(claimed.channelId);
        } catch (claimError) {
          consumeShareToken(readLinkedChannelId());
          setError(
            claimError instanceof Error
              ? claimError.message
              : "Unable to claim shared channel link"
          );
        }
      }
      const [nextChannels, nextAgents, nextHumans, nextTeams, nextProjects, nextOnboarding] = await Promise.all([
        apiJson<Channel[]>("/api/channels?includeArchived=1"),
        apiJson<Agent[]>("/api/agents"),
        apiJson<Array<{ id?: string; username: string }>>("/api/humans").catch(() => []),
        apiJson<Team[]>("/api/teams/me").catch(() => []),
        apiJson<Project[]>("/api/projects"),
        apiJson<OnboardingSummary>("/api/onboarding/summary").catch(() => null)
      ]);
      setProjectIndex(nextProjects);
      setChannels(nextChannels);
      setAgents(nextAgents);
      setHumans(nextHumans);
      setTeams(nextTeams);
      const nextViewerTeamIds = new Set(nextTeams.map((team) => team.id));
      const visibleChannels = nextChannels.filter((channel) =>
        channelVisibleToUserUi(channel, userId, username, nextViewerTeamIds)
      );
      const nextVisibleChannelAgentNames = new Set<string>();
      for (const channel of visibleChannels) {
        for (const participant of channel.participants ?? []) {
          if (normalizedSubscriberType(participant) === "AGENT" && participant.subscriberId) {
            nextVisibleChannelAgentNames.add(participant.subscriberId);
          }
        }
      }
      const nextVisibleAgents = nextAgents.filter((agent) =>
        agentVisibleToUserUi(agent, nextVisibleChannelAgentNames, userId)
      );
      setSelectedConversationAgents((current) =>
        current.filter((agentName) => nextVisibleAgents.some((agent) => agent.name === agentName))
      );
      setPersonalSetup(nextOnboarding);
      const linkedChannelId = readLinkedChannelId();
      const preferredLinkedId = claimedShareChannelId ?? linkedChannelId;
      const linkedChannel = visibleChannels.find((channel) => channel.id === preferredLinkedId);
      const nextActiveChannelId =
        linkedChannel?.id ??
        (activeChannelId && visibleChannels.some((channel) => channel.id === activeChannelId && !channel.archivedAt)
          ? activeChannelId
          : null);
      if (linkedChannel?.archivedAt) setShowArchivedChannels(true);
      const entry = canonicalWorkspaceEntry(new URL(window.location.href));
      if (entry.href !== window.location.href) window.history.replaceState(null, "", entry);
      const urlView = entry.searchParams.get("view");
      // A first-day sign-in returns to the first-day flow's connect step (the takeover, or the layer), not to a project.
      const linked = Boolean(claimedShareChannelId || linkedChannelId);
      const firstDayBack = firstDayReturnRoute({ pending: hasPendingFirstDay(username), flow: nextOnboarding?.flow ?? null, hasPersonalAgent: Boolean(nextOnboarding?.setup?.agentId), linked });
      // A note no first-day view can take is forgotten, so project returns route as usual.
      if (!firstDayBack) forgetPending(username);
      const consumeReturn = () => userId ? consumeConnectionReturn(userId, nextProjects, new URL(window.location.href)) : null;
      let returning = firstDayBack ? null : consumeReturn();
      // Provider returns and shared links win; the full state (suggested name, runtime check) loads only for a first-day view.
      const firstDayState = firstDayBack || (!returning && !linked && !firstDayLeftRef.current && nextOnboarding?.flow?.eligible)
        ? await apiJson<OnboardingState>("/api/onboarding").catch(() => null) : null;
      const firstDayOpens = !firstDayState ? null
        : firstDayBack ? firstDayReturnRoute({ pending: true, flow: firstDayState.flow, hasPersonalAgent: Boolean(firstDayState.setup?.agentId), linked })
        : firstDayState.flow?.eligible ? "takeover" : null;
      if (firstDayBack && !firstDayOpens) { forgetPending(username); returning = consumeReturn(); }
      // The layer covers the window; the workspace underneath routes as usual.
      if (firstDayOpens === "layer" && firstDayState) setSetupLayer(current => current ?? { state: firstDayState, startAt: "connect" });
      if(returning){
        const clean=new URL(window.location.href);clean.searchParams.delete('status');clean.searchParams.delete('connected_account_id');window.history.replaceState(null,'',clean);
        selectProject(returning.id,null,'chat',true);
      } else if (firstDayOpens === "takeover" && firstDayState) {
        setFirstDay(firstDayState);
      } else if (!claimedShareChannelId && !linkedChannelId && (isOnboardingEntry(entry) || (!urlView && nextOnboarding && !nextOnboarding.setup?.completedAt && (nextOnboarding.setup || (!nextProjects.length && !nextAgents.some(a=>a.ownerHumanId===userId)))))) {
        const legacySetupLink = isOnboardingEntry(entry);
        selectAgent(nextOnboarding?.setup?.channelId ? nextOnboarding.setup.name : null, {replace:true,create:legacySetupLink && !nextOnboarding?.setup?.channelId,tab:new URL(window.location.href).searchParams.has('connected_account_id')?'connections':'settings'});
      } else if (!claimedShareChannelId && ["agents", "projects", "community", "canvas", "canvases"].includes(new URL(window.location.href).searchParams.get("view") ?? "") && !linkedChannelId) {
        setActiveChannelId(nextProjects.find(p => p.id === new URL(window.location.href).searchParams.get("project"))?.channelId ?? null); setView(new URL(window.location.href).searchParams.get("view") === "projects" ? "projects" : new URL(window.location.href).searchParams.get("view") === "community" ? "community" : new URL(window.location.href).searchParams.get("view") === "canvas" ? "canvas" : new URL(window.location.href).searchParams.get("view") === "canvases" ? "canvases" : "agents");
        // A reload restores the chat open on the canvas, if this person can still read it.
        const canvasOpen = urlView === "canvas" ? readCanvasChat() : null;
        if (canvasOpen?.channelId && visibleChannels.some(channel => channel.id === canvasOpen.channelId)) setActiveChannelId(canvasOpen.channelId);
        else if (canvasOpen?.channelId) openCanvasChat(null, null, { replace: true });
      } else {
        const linkedMessage=new URL(window.location.href).searchParams.get('message');
        const project = nextProjects.find(p => p.channelId === nextActiveChannelId);
        if (project) selectProject(project.id, null, "chat", true);
        else selectChannel(nextActiveChannelId, { replace: true });
        if(linkedMessage&&linkedChannel){setFocusedMessage(linkedMessage);const link=new URL(window.location.href);link.searchParams.set('message',linkedMessage);window.history.replaceState(null,'',link);}
      }
      // Unread-message refresh is optional; it must not hold the page loading state.
      void loadMessageNotifications({ initialize: true });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load workspace");
    } finally {
      setLoading(false);
      setEntryDecided(true);
    }
  }

  function newestMessageTime(channelEvents: EventRow[]) {
    return channelEvents.reduce((newest, event) => {
      if (event.type !== "message.created" && event.type !== "agent.turn.failed") return newest;
      return Math.max(newest, event.createdAt ?? 0);
    }, 0);
  }

  function markChannelSeen(channelId: string, newestMessageAt: number) {
    if (!chatVisibleRef.current) return;
    if (newestMessageAt > 0) {
      lastSeenByChannelRef.current[channelId] = Math.max(
        lastSeenByChannelRef.current[channelId] ?? 0,
        newestMessageAt
      );
    }
    setUnreadCounts((current) => {
      if (!current[channelId]) return current;
      const next = { ...current };
      delete next[channelId];
      return next;
    });
  }

  async function switchChannelEvents(channelId: string | null) {
    const core = channelEventsRef.current;
    await core.switchTo(channelId);
    const snapshot = core.snapshot();
    if (!channelId || snapshot.channelId !== channelId || snapshot.loading || snapshot.error) return;
    if (channelId !== activeChannelIdRef.current) return;
    markChannelSeen(channelId, newestMessageTime(snapshot.events));
  }

  async function refreshChannelEvents() {
    const channelId = activeChannelIdRef.current;
    const core = channelEventsRef.current;
    if (!channelId || core.snapshot().channelId !== channelId) return;
    const result = await core.refresh();
    if (channelId !== activeChannelIdRef.current || core.snapshot().channelId !== channelId) return;
    markChannelSeen(channelId, result.newestMessageAt);
    noticeRosterChanges(core.snapshot().events);
  }

  // The engine announces no joins, so member lists reload when an agent's add/remove tool succeeds or someone the chat
  // does not list posts. Each add/remove counts once, and each new sender once per chat, so a member reached through a
  // team never reloads on every message; several changes at once share one reload.
  function noticeRosterChanges(events: readonly EventRow[]) {
    let changed = false;
    for (const event of events) {
      const channelId = rosterChange(event, channelsRef.current);
      if (!channelId) continue;
      const key = event.type === "message.created" ? `${channelId}|${event.source}` : event.id;
      if (rosterReloadsRef.current.has(key)) continue;
      rosterReloadsRef.current.add(key);
      changed = true;
    }
    if (changed) void apiJson<Channel[]>("/api/channels?includeArchived=1").then(setChannels).catch(() => {});
  }

  async function loadMessageNotifications(options?: { initialize?: boolean }) {
    if (!authenticated) return;
    try {
      const nextEvents = await apiJson<EventRow[]>(
        "/api/events?type=message.created&limit=100&order=desc"
      );
      if (options?.initialize) {
        const nextSeen = { ...lastSeenByChannelRef.current };
        for (const event of nextEvents) {
          if (!event.channelId) continue;
          nextSeen[event.channelId] = Math.max(nextSeen[event.channelId] ?? 0, event.createdAt ?? 0);
        }
        lastSeenByChannelRef.current = nextSeen;
        setUnreadCounts({});
        return;
      }

      const activeId = chatVisibleRef.current ? activeChannelIdRef.current : null;
      const nextCounts: Record<string, number> = {};
      for (const event of nextEvents) {
        if (!event.channelId || event.channelId === activeId) continue;
        const channel = channels.find((candidate) => candidate.id === event.channelId);
        if (channel?.archivedAt) continue;
        if ((event.createdAt ?? 0) > (lastSeenByChannelRef.current[event.channelId] ?? 0)) {
          nextCounts[event.channelId] = (nextCounts[event.channelId] ?? 0) + 1;
        }
      }
      setUnreadCounts(nextCounts);
    } catch {
      // Notification polling is best-effort; active channel loading reports visible errors.
    }
  }

  function handleIncomingRealtimeEvent(event: EventRow) {
    if (!event.id) return;
    setReplyDrafts(drafts => clearReplyDraftsForEvent(drafts, event));
    const core = channelEventsRef.current;
    core.observeLifecycle(event);
    // A realtime tool event was created a moment ago: it reads the server's clock, in either direction.
    if (event.type.startsWith("tool.") && event.createdAt !== undefined) serverClock.noteServerTime(event.createdAt, { fresh: true });
    // Before the duplicate check: a status republish of a turn event still updates the card pulse.
    if (canvasViewRef.current) canvasLiveRef.current?.ingest(event);
    windowCoresRef.current.ingest(event);
    // Only a first sighting counts for unread and nest-message; a status republish just updates the store.
    const sighting = core.seen(event.id, event.status);
    if (sighting === "duplicate") return;
    const eventChannelId = event.channelId;
    const currentActiveId = activeChannelIdRef.current;
    const activeTimelineEvent =
      chatVisibleRef.current &&
      Boolean(eventChannelId) &&
      eventChannelId === currentActiveId &&
      (event.type === "message.created" || isTraceEvent(event) || (chatFlags.scheduledRuns && event.type === "agent.scheduled.trigger"));
    if (sighting === "update") {
      if (activeTimelineEvent) core.ingest(event);
      return;
    }
    if(event.type==='message.created')window.dispatchEvent(new CustomEvent<EventRow>('nest-message',{detail:event}));
    noticeRosterChanges([event]);
    if (!eventChannelId) return;

    if (activeTimelineEvent) {
      core.ingest(event);
      if (event.type === "message.created" || event.type === "agent.turn.failed") {
        const eventCreatedAt = event.createdAt ?? 0;
        if (eventCreatedAt > 0) {
          lastSeenByChannelRef.current[eventChannelId] = Math.max(
            lastSeenByChannelRef.current[eventChannelId] ?? 0,
            eventCreatedAt
          );
        }
      }
      setUnreadCounts((current) => {
        if (!current[eventChannelId]) return current;
        const next = { ...current };
        delete next[eventChannelId];
        return next;
      });
      return;
    }

    if (event.type !== "message.created") return;
    if (eventChannelId === currentActiveId) return;

    const channel = channelsRef.current.find((candidate) => candidate.id === eventChannelId);
    if (!channel || channel.archivedAt) return;
    if (
      !channelVisibleToUserUi(
        channel,
        userIdRef.current,
        usernameRef.current,
        viewerTeamIdsRef.current
      )
    ) {
      return;
    }
    const eventCreatedAt = event.createdAt ?? 0;
    if (eventCreatedAt <= (lastSeenByChannelRef.current[eventChannelId] ?? 0)) return;

    setUnreadCounts((current) => ({
      ...current,
      [eventChannelId]: (current[eventChannelId] ?? 0) + 1
    }));
  }

  useEffect(() => {
    void loadSession();
  }, []);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    void loadShell();
  }, [authenticated, mustChangePassword]);

  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
    setShowParticipantsDialog(false);
    setShowChannelManageDialog(false);
    setShareValue("");
    setShareLinkCopied(false);
    setShareRemovingKey(null);
    setShareSubmitting(false);
  }, [activeChannelId,userId]);

  useEffect(()=>{if(userId&&view==='projects'&&selectedProject&&projectIndex.some(p=>p.id===selectedProject))rememberProject(userId,selectedProject);},[userId,view,selectedProject,projectIndex]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    void switchChannelEvents(activeChannelId);
  }, [activeChannelId, authenticated, mustChangePassword, projectTab, channelEvents]);

  useEffect(() => {
    if (channelSnapshot.error) setError(channelSnapshot.error);
  }, [channelSnapshot.error]);

  useEffect(()=>{
    if(!authenticated||!activeChannelId||!focusedMessage||messagesLoading)return;
    let cancelled=false;
    void channelEventsRef.current.focus(focusedMessage).then(result=>{
      if(cancelled)return;
      // The thread scrolls the loaded message into view and focuses it (spec 8.5).
      if(result!=='loaded')setError('This mentioned message is no longer available.');
    });
    return()=>{cancelled=true;};
  },[authenticated,activeChannelId,focusedMessage,messagesLoading]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    void loadMessageNotifications();
  }, [authenticated, mustChangePassword, channels]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    const controller = new AbortController();
    let inFlight = false;
    async function refreshAgents() {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const next = await apiJson<Agent[]>('/api/agents', {signal:controller.signal});
        if (!controller.signal.aborted) setAgents(next);
      } catch {
        // Keep directory details usable without presenting stale status as current.
        if (!controller.signal.aborted) {
          setAgents(current => current.map(agent => ({...agent,runtimeState:undefined})));
        }
      } finally { inFlight = false; }
    }
    // The list changes rarely (new agents, Running/Off), and the shell load above
    // already has it; chat activity arrives over the WebSocket, not from here.
    // A hidden tab skips the request, so it doesn't count as fresh data.
    const gate = createRefreshGate(() => {
      if (document.visibilityState === 'hidden') return false;
      void refreshAgents();
    }, FOCUS_REFRESH_MIN_AGE_MS);
    gate.touch();
    const interval = window.setInterval(gate.load, AGENT_REFRESH_INTERVAL_MS);
    window.addEventListener('focus', gate.loadIfStale);
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener('focus', gate.loadIfStale); };
  }, [authenticated, mustChangePassword]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    wsShouldReconnectRef.current = true;
    const url = wsUrl();

    const clearReconnectTimer = () => {
      if (wsReconnectTimerRef.current !== null) {
        window.clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
    };

    const subscribeTopic = (topic: string) => {
      if (!wsSubscribedTopicsRef.current.has(topic)) {
        wsSubscribedTopicsRef.current.add(topic);
      }
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "subscribe", topic }));
      }
    };

    const connect = () => {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onopen = () => {
        setWsConnected(true);
        wsReconnectAttemptRef.current = 0;
        for (const topic of wsSubscribedTopicsRef.current) {
          ws.send(JSON.stringify({ type: "subscribe", topic }));
        }
        void refreshChannelEvents();
        windowCoresRef.current.refreshAll();
        void loadMessageNotifications();
      };
      ws.onmessage = (raw) => {
        try {
          const parsed = JSON.parse(String(raw.data)) as WsServerEventMessage;
          if (parsed.type === "event" && parsed.data) {
            handleIncomingRealtimeEvent(parsed.data);
          } else if (parsed.type === "reply_draft") {
            setReplyDrafts(drafts => applyReplyDraft(drafts, parsed.data, Date.now()));
          }
        } catch {
          // Ignore malformed payloads from background topics.
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        setWsConnected(false);
        if (!wsShouldReconnectRef.current) return;
        const delay = Math.min(5000, 400 * 2 ** wsReconnectAttemptRef.current);
        wsReconnectAttemptRef.current += 1;
        clearReconnectTimer();
        wsReconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      wsShouldReconnectRef.current = false;
      clearReconnectTimer();
      wsRef.current?.close();
      wsRef.current = null;
      wsReconnectAttemptRef.current = 0;
      wsSubscribedTopicsRef.current.clear();
      setWsConnected(false);
    };
  }, [authenticated, mustChangePassword]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    const desiredTopics = new Set<string>();
    for (const channel of visibleChannels) {
      desiredTopics.add(`channel:${channel.id}`);
    }
    const ws = wsRef.current;
    for (const topic of [...wsSubscribedTopicsRef.current]) {
      if (!desiredTopics.has(topic)) {
        wsSubscribedTopicsRef.current.delete(topic);
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "unsubscribe", topic }));
        }
      }
    }
    for (const topic of desiredTopics) {
      if (!wsSubscribedTopicsRef.current.has(topic)) {
        wsSubscribedTopicsRef.current.add(topic);
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "subscribe", topic }));
        }
      }
    }
  }, [authenticated, mustChangePassword, visibleChannels]);

  // Canvas cards follow the socket: realtime events while it is up (a reconnect reseeds them once), the 30 s reseed while down.
  useEffect(() => { canvasLiveRef.current?.setConnected(wsConnected); }, [wsConnected]);

  useEffect(() => {
    if (!authenticated || mustChangePassword || wsConnected) return;
    const interval = window.setInterval(() => {
      void refreshChannelEvents();
      // Passive canvas chat windows poll with the open chat, so none goes stale while the socket is down.
      windowCoresRef.current.refreshAll();
      void loadMessageNotifications();
    }, 10000);
    return () => window.clearInterval(interval);
  }, [authenticated, mustChangePassword, wsConnected]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    function handleShortcut(event: KeyboardEvent) {
      // On the canvas, Ctrl/Cmd+K is the canvas search (CanvasView), and it leaves composers alone.
      if (view !== "canvas" && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        selectProject(null, null, "new");
      }
      if (event.key === "Escape") {
        setShowConversationDialog(false);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [authenticated, mustChangePassword, view]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    let current = true;
    // A failed re-check on focus keeps the last answer, so a network blip does not close an open canvas.
    const probe = () => void canvasAvailability().then(result => { if (current) setCanvasAvailable(result.available === true); }).catch(() => { if (current) setCanvasAvailable(previous => previous ?? false); });
    probe();
    window.addEventListener("focus", probe);
    return () => { current = false; window.removeEventListener("focus", probe); };
  }, [authenticated, mustChangePassword]);

  useEffect(() => {
    if ((view === "canvas" || view === "canvases") && canvasAvailable === false) selectChannel(null, { replace: true });
  }, [view, canvasAvailable]);
  // A chat loaded before the flag's answer reads its scheduled runs once the canvas turns out to be on.
  useEffect(() => {
    if (canvasAvailable === true) void refreshChannelEvents();
  }, [canvasAvailable]);

  useEffect(() => {
    if (!authenticated || mustChangePassword) return;
    function handlePopState() {
      const linkedChannelId = readLinkedChannelId();
      const linkedChannel = channels.find(
        (channel) =>
          channel.id === linkedChannelId &&
          channelVisibleToUserUi(channel, userId, username, viewerTeamIds)
      );
      if (linkedChannel?.archivedAt) setShowArchivedChannels(true);
      setActiveChannelId(linkedChannel?.id ?? null);
      const url = new URL(window.location.href);
      setFocusedMessage(url.searchParams.get("message"));
      setView(linkedChannel ? "workspace" : url.searchParams.get("view") === "onboarding" ? "agents" : url.searchParams.get("view") === "agents" ? "agents" : url.searchParams.get("view") === "projects" ? "projects" : url.searchParams.get("view") === "community" ? "community" : url.searchParams.get("view") === "canvas" ? "canvas" : url.searchParams.get("view") === "canvases" ? "canvases" : "dashboard");
      setSelectedCanvas(url.searchParams.get("canvas")); setCanvasChat(readCanvasChat());
      setSelectedAgent(url.searchParams.get("agent"));
      setAgentTab(url.searchParams.get("tab")==='connections'?'connections':'settings');
      setRequestLocation(readAgentRequestLocation());
      setCreatingPersonalAgent(url.searchParams.get("create") === "personal");
      setSelectedCommunitySkill(url.searchParams.get("skill"));
      setSelectedProject(url.searchParams.get("project")); setSelectedTask(url.searchParams.get("task"));
      setProjectTab(readProjectTab());
      if (!linkedChannel && url.searchParams.get("view") === "projects") setActiveChannelId(projectIndex.find(p => p.id === url.searchParams.get("project"))?.channelId ?? null);
      // Back to the canvas reopens the chat that was open there.
      if (!linkedChannel && url.searchParams.get("view") === "canvas") {
        const open = readCanvasChat().channelId;
        setActiveChannelId(channels.some(channel => channel.id === open && channelVisibleToUserUi(channel, userId, username, viewerTeamIds)) ? open : null);
      }
      const project = projectIndex.find(p => p.channelId === linkedChannelId);
      if (project) selectProject(project.id, null, "chat", true);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [authenticated, channels, mustChangePassword, userId, username, viewerTeamIds, projectIndex]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setAuthLoading(true);
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({
          username: loginUsername.trim(),
          password: loginPassword
        })
      });
      setLoginPassword("");
      await loadSession();
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in");
      setAuthenticated(false);
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    if(userId){clearOwnerDrafts(userId);forgetConnectionReturn(userId);}
    // The first-day takeover and layer belong to this member; the next sign-in loads its own.
    setFirstDay(null);
    setSetupLayer(null);
    setPersonalSetup(null);
    firstDayLeftRef.current = false;
    setEntryDecided(false);
    setAuthenticated(false);
    setUsername("");
    setUserId(null);
    setMustChangePassword(false);
    setNewPassword("");
    setConfirmPassword("");
    setChannels([]);
    setProjectIndex([]);
    try {sessionStorage.removeItem("nest-new-project");sessionStorage.removeItem("nest-new-project-chat");} catch {}
    setAgents([]);
    setTeams([]);
    const nextChannelEvents = createSessionChannelEvents();
    channelEventsRef.current = nextChannelEvents;
    setChannelEvents(nextChannelEvents);
    const nextWindowCores = createWindowCores(createSessionChannelEvents);
    windowCoresRef.current = nextWindowCores;
    setWindowCores(nextWindowCores);
    setActiveChannelId(null);
    updateChannelDeepLink(null, true);
    setChannelQuery("");
    setConversationName("");
    setConversationDescription("");
    setConversationVisibility("PRIVATE");
    setSelectedConversationAgents([]);
    setAgentSearchQuery("");
    setShowArchivedChannels(false);
    setShowConversationDialog(false);
    setUnreadCounts({});
    lastSeenByChannelRef.current = {};
  }

  async function handlePasswordUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const nextPassword = newPassword.trim();
    if (nextPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (nextPassword !== confirmPassword.trim()) {
      setError("New password and confirmation do not match.");
      return;
    }

    setAuthLoading(true);
    try {
      await apiFetch("/api/auth/profile", {
        method: "PATCH",
        headers: getApiHeaders(),
        body: JSON.stringify({
          username: username || loginUsername.trim(),
          newPassword: nextPassword
        })
      });
      setNewPassword("");
      setConfirmPassword("");
      await loadSession();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Unable to update password");
    } finally {
      setAuthLoading(false);
    }
  }

  // After the composer's send: a reload when the WebSocket is down, then the thread scrolls to its end.
  async function handleSent(sent?: {channelId: string; mentions: SelectedMention[]}) {
    if (sent && view === "canvas" && sent.mentions.length) setCanvasSent({...sent, at: Date.now()});
    if (!wsConnected) await refreshChannelEvents();
    window.requestAnimationFrame(() => chatThreadRef.current?.scrollToBottom());
  }

  function addConversationAgent(agentName: string) {
    setSelectedConversationAgents((current) =>
      current.includes(agentName) ? current : [...current, agentName]
    );
    setAgentSearchQuery("");
  }

  function removeConversationAgent(agentName: string) {
    setSelectedConversationAgents((current) => current.filter((name) => name !== agentName));
  }

  /** `select: false` only updates the lists, leaving the current view and selection alone (the canvas uses it). */
  async function refreshChannels(nextActiveChannelId?: string | null, options: { select?: boolean } = {}) {
    const nextChannels = await apiJson<Channel[]>("/api/channels?includeArchived=1");
    setChannels(nextChannels);
    if (options.select === false) return nextChannels;
    // Over the canvas, a refresh keeps the open chat in place; one that goes away (archived, left) just closes.
    if (view === "canvas" && canvasChat.channelId && (nextActiveChannelId === undefined || nextActiveChannelId === canvasChat.channelId)) return nextChannels;
    if (view === "canvas" && canvasChat.channelId && nextActiveChannelId === null) { openCanvasChat(null, null, { replace: true }); return nextChannels; }
    const visibleChannels = nextChannels.filter((channel) =>
      channelVisibleToUserUi(channel, userId, username, viewerTeamIds)
    );
    const nextSelectedChannelId =
      nextActiveChannelId !== undefined
        ? nextActiveChannelId
        : activeChannelId &&
            visibleChannels.some((channel) => channel.id === activeChannelId && !channel.archivedAt)
          ? activeChannelId
          : visibleChannels.find((channel) => !channel.archivedAt)?.id ?? null;
    // A listed project keeps its page when its chat is archived: it shows there tagged Archived.
    if (view === "projects" && keepsProjectPage({selectedProject, channelId: nextSelectedChannelId, projects: projectIndex, channels: visibleChannels})) {
      setActiveChannelId(nextSelectedChannelId);
    } else selectChannel(nextSelectedChannelId, { replace: true });
    return nextChannels;
  }

  async function handleStartConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = conversationName.trim();
    const description = conversationDescription.trim();
    const selectedAgents = selectedConversationAgents.filter(Boolean);
    setError(null);

    if (!name && selectedAgents.length !== 1) {
      setError("Choose one agent for a direct message, or add a channel name.");
      return;
    }

    setLoading(true);
    try {
      if (!name) {
        const direct = await apiJson<{ id: string }>("/api/channels/direct/human-agent", {
          method: "POST",
          headers: getApiHeaders(),
          body: JSON.stringify({ agentName: selectedAgents[0] })
        });
        setCollapsedChannelGroups((current) => ({ ...current, direct: false }));
        await refreshChannels(direct.id);
      } else {
        const created = await apiJson<{ id: string }>("/api/channels", {
          method: "POST",
          headers: getApiHeaders(),
          body: JSON.stringify({
            name,
            description: description || undefined,
            visibility: conversationVisibility
          })
        });
        try {
        const subscriptions=await Promise.allSettled([
          username
            ? apiFetch(`/api/channels/${encodeURIComponent(created.id)}/subscribe`, {
                method: "POST",
                headers: getApiHeaders(),
                body: JSON.stringify({ subscriberType: "HUMAN", subscriberId: username })
              })
            : Promise.resolve(),
          ...selectedAgents.map((agentName) =>
            apiFetch(`/api/channels/${encodeURIComponent(created.id)}/subscribe`, {
              method: "POST",
              headers: getApiHeaders(),
              body: JSON.stringify({ subscriberType: "AGENT", subscriberId: agentName })
            })
          )
        ]);
        if(subscriptions.some(result=>result.status==='rejected'))throw Error('Participant setup failed');
        } catch {
          // This empty channel was created by this action. Do not leave a successful-looking
          // conversation without its requested participants, or duplicate it on retry.
          try { await apiFetch(`/api/channels/${encodeURIComponent(created.id)}`,{method:'DELETE'}); }
          catch { await refreshChannels(created.id);throw Error('The chat was created, but participants could not be added. Use Settings to finish setup.'); }
          throw Error('Could not add the participants. No new chat was kept; try again.');
        }
        setCollapsedChannelGroups((current) => ({ ...current, channels: false }));
        await refreshChannels(created.id);
      }
      setConversationName("");
      setConversationDescription("");
      setSelectedConversationAgents([]);
      setConversationVisibility("PRIVATE");
      setAgentSearchQuery("");
      setChannelQuery("");
      setShowConversationDialog(false);
    } catch (conversationError) {
      setError(
        conversationError instanceof Error
          ? conversationError.message
          : "Unable to start conversation"
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteChannel(channel: Channel) {
    setError(null);
    setChannelSettingsError(null);
    setLoading(true);
    try {
      await apiFetch(`/api/channels/${encodeURIComponent(channel.id)}`, { method: "DELETE" });
      setShowChannelManageDialog(false);
      // A deleted project chat leaves its project unavailable: go back to the Projects list instead of an error.
      if (projectIndex.some(project => project.channelId === channel.id)) {
        setProjectIndex(await apiJson<Project[]>("/api/projects"));
        if (view === "projects") { selectProject(null); await refreshChannels(undefined, { select: false }); return; }
      }
      await refreshChannels(activeChannelId === channel.id ? null : undefined);
    } catch (deleteError) {
      setChannelSettingsError(readableError(deleteError, "Unable to delete the chat"));
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveChannelSettings() {
    if (!activeChannel) return;
    setUpdatingChannelVisibility(true);
    setError(null);
    try {
      const currentVisibility = activeChannel.visibility === "PUBLIC" ? "PUBLIC" : "PRIVATE";
      if (channelVisibilityDraft !== currentVisibility) {
        await apiFetch(`/api/channels/${encodeURIComponent(activeChannel.id)}`, {
          method: "PATCH",
          headers: getApiHeaders(),
          body: JSON.stringify({ visibility: channelVisibilityDraft })
        });
      }
      await refreshChannels(activeChannel.id);
      setShowChannelManageDialog(false);
    } catch (updateError) {
      setChannelSettingsError(readableError(updateError, "Unable to save chat settings"));
    } finally {
      setUpdatingChannelVisibility(false);
    }
  }

  /**
   * Archive acts at once: the engine archives the chat for everyone (Nest pauses its hand-offs), or unarchives it.
   * Returns what went wrong, also shown in Chat settings when it is open, else in the page notice.
   */
  async function setChannelArchived(channel: Pick<Channel, "id">, archived: boolean): Promise<string | null> {
    setArchivingChannel(true);
    setError(null);
    setChannelSettingsError(null);
    try {
      await apiFetch(`/api/channels/${encodeURIComponent(channel.id)}/${archived ? "archive" : "unarchive"}`, { method: "POST" });
      if (archived) setShowArchivedChannels(true);
      // A project chat's project stays listed, now tagged (or no longer tagged) archived.
      if (projectIndex.some(project => project.channelId === channel.id)) {
        setProjectIndex(await apiJson<Project[]>("/api/projects"));
        setProjectReload(n => n + 1);
      }
      await refreshChannels(channel.id);
      return null;
    } catch (archiveError) {
      const message = readableError(archiveError, archived ? "Unable to archive the chat" : "Unable to unarchive the chat");
      if (showChannelManageDialog) setChannelSettingsError(message); else setError(message);
      return message;
    } finally {
      setArchivingChannel(false);
    }
  }

  async function handleAddParticipant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeChannelId || !participantValue.trim()) return;
    setParticipantSubmitting(true);
    setError(null);
    try {
      await apiFetch(`/api/channels/${encodeURIComponent(activeChannelId)}/subscribe`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({
          subscriberType: participantKind,
          subscriberId: participantValue.trim()
        })
      });
      await refreshChannels(activeChannelId);
      setParticipantValue("");
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "Unable to add participant");
    } finally {
      setParticipantSubmitting(false);
    }
  }

  async function handleRemoveParticipant(participant: ChannelParticipant) {
    if (!activeChannelId) return;
    const participantKey = `${participant.subscriberType}:${participant.subscriberId}`;
    setParticipantRemovingKey(participantKey);
    setError(null);
    try {
      await removeChatMember({
        channelId: activeChannelId,
        member: participant,
        fetch: apiFetch,
        fetchJson: apiJson
      });
      await refreshChannels(activeChannelId);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Unable to remove participant");
    } finally {
      setParticipantRemovingKey(null);
    }
  }

  async function handleAddShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeChannelId || !shareValue.trim()) return;
    setShareSubmitting(true);
    setError(null);
    try {
      await apiFetch(`/api/channels/${encodeURIComponent(activeChannelId)}/share`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({
          viewerType: shareKind,
          viewerId: shareValue.trim()
        })
      });
      await refreshChannels(activeChannelId);
      setShareValue("");
    } catch (shareError) {
      setError(shareError instanceof Error ? shareError.message : "Unable to share channel");
    } finally {
      setShareSubmitting(false);
    }
  }

  async function handleRemoveShare(share: ChannelShare) {
    if (!activeChannelId) return;
    const shareKey = `${share.viewerType}:${share.viewerId}`;
    setShareRemovingKey(shareKey);
    setError(null);
    try {
      await apiFetch(`/api/channels/${encodeURIComponent(activeChannelId)}/unshare`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({
          viewerType: share.viewerType,
          viewerId: share.viewerId
        })
      });
      await refreshChannels(activeChannelId);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Unable to remove shared viewer");
    } finally {
      setShareRemovingKey(null);
    }
  }

  async function handleCopyShareLink() {
    if (!activeChannelId) return;
    try {
      const created = await apiJson<{ token: string; channelId: string }>(
        `/api/channels/${encodeURIComponent(activeChannelId)}/share-link`,
        {
          method: "POST",
          headers: getApiHeaders()
        }
      );
      const url = new URL(window.location.href);
      url.searchParams.set("share", created.token);
      url.searchParams.set("channel", created.channelId);
      const shareLink = url.toString();
      await navigator.clipboard.writeText(shareLink);
      setShareLinkCopied(true);
      window.setTimeout(() => setShareLinkCopied(false), 2000);
    } catch {
      setError("Unable to copy link. Please copy it from the address bar.");
    }
  }


  const demoDestination = demoReturnTo(window.location.search, window.location.hash) ?? pendingDemoReturnTo();

  if (authLoading && !authenticated) {
    return <main className="loading-screen" role="status">Loading workspace…</main>;
  }

  if (!authenticated) {
    return (
      <main className="login-screen">
        <section className="login-copy">
          <InstanceBrand />
          <p>Your {branding.displayName} workspace</p>
          <h1>Great work starts here.</h1>
          <span>One workspace for your people, your agents, and what comes next.</span>
          <PoweredByNest />
        </section>

        <form className="login-card" onSubmit={handleLogin}>
          <ThemeToggle />
          <div>
            <span>Welcome back</span>
            <strong>Sign in to {branding.displayName}</strong>
          </div>
          <GoogleSignIn apiUrl={apiUrl} onStart={() => { if (demoDestination) rememberDemoReturnTo(demoDestination); else rememberWorkspaceLoginReturn(window.location.pathname + window.location.search + window.location.hash); }} />
          {error ? <div className="notice error" role="alert">{error}</div> : null}
          <label>
            Username
            <input
              value={loginUsername}
              onChange={(event) => setLoginUsername(event.target.value)}
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <input
              value={loginPassword}
              onChange={(event) => setLoginPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
            />
          </label>
          <button disabled={!loginUsername.trim() || !loginPassword || authLoading}>
            {authLoading ? "Signing in..." : "Continue"}
          </button>
        </form>
      </main>
    );
  }

  if (mustChangePassword) {
    return (
      <main className="login-screen">
        <section className="login-copy">
          <InstanceBrand />
          <p>Your {branding.displayName} workspace</p>
          <h1>Set a new password</h1>
          <span>Finish first-time setup before opening your workspace.</span>
          <PoweredByNest />
        </section>

        <form className="login-card" onSubmit={handlePasswordUpdate}>
          <ThemeToggle />
          <div>
            <span>First login</span>
            <strong>{username || branding.displayName}</strong>
          </div>
          <p className="login-hint">
            Your temporary password worked. Choose a new password with at least 8 characters.
          </p>
          {error ? <div className="notice error" role="alert">{error}</div> : null}
          <label>
            New password
            <input
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              type="password"
              autoComplete="new-password"
            />
          </label>
          <label>
            Confirm new password
            <input
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              type="password"
              autoComplete="new-password"
            />
          </label>
          <button
            disabled={
              newPassword.trim().length < 8 ||
              newPassword.trim() !== confirmPassword.trim() ||
              authLoading
            }
          >
            {authLoading ? "Updating..." : "Update password"}
          </button>
          <button className="secondary-button" type="button" onClick={() => void handleLogout()}>
            Sign out
          </button>
        </form>
      </main>
    );
  }

  /** A fork outside the canvas: made, then opened as its project's chat. */
  async function forkOutsideCanvas(source: ForkSource, parentChannelId: string) {
    try {
      const fork = await startFork({ ownerId: userId ?? "", parentChannelId, source });
      setProjectIndex(await apiJson<Project[]>("/api/projects"));
      await refreshChannels(undefined, { select: false });
      selectProject(fork.projectId, null, "chat");
    } catch (failure) { setError(flowError(failure, "Could not fork this chat. Try again.")); }
  }
  /** Flows for a chat's thread: the open chat's, and the canvas's other chat windows' (which show the same thread). */
  const flowsFor = (chatId: string | null): ChatFlows | undefined => flowsOn && serviceAgent && chatId ? {
    serviceAgent, forks: forkMap,
    onFork: item => {
      const key = item.meta.eventId;
      // One fork per message at a time: a second press while it is made does nothing.
      if (forking.current.has(key)) return;
      forking.current.add(key);
      const source: ForkSource = { eventId: key, text: item.text, author: item.meta.authorName, authorKind: item.meta.authorKind };
      const canvas = view === "canvas" ? canvasForks.current : null;
      const run: Promise<unknown> = canvas ? canvas.fork(source, chatId) : forkOutsideCanvas(source, chatId);
      void run.finally(() => { forking.current.delete(key); setForksRead(n => n + 1); });
    },
    onOpenChat: channelId => {
      const canvas = view === "canvas" ? canvasForks.current : null;
      if (canvas) canvas.open(channelId); else selectChannel(channelId);
    },
  } : undefined;
  const chatFlows = flowsFor(activeChannelId);
  // The standalone chat's header spans the chat and Participants columns, like every other page's header.
  const chatTopbar = view === "workspace" && <div className="shell-topbar"><WorkspaceTopbar
          onMenu={() => setMobileSidebarOpen(true)}
          search={<label className="dashboard-search"><DesignIcon name="search" /><input
            aria-label="Search channels" placeholder="Search…" value={channelQuery}
            onChange={event => setChannelQuery(event.target.value)}
          /></label>}
        /></div>;
  const chatWorkspace = <section className={`workspace${view === "workspace" ? " standalone-workspace" : ""}`}>
        <ChatFileDrop scope={`${userId??''}:${activeChannelId??''}`} accept={appDropAccept({canvasChatMode:view==="canvas"?canvasChat.mode:null,phone:phoneLayout,chatReady:channelSnapshot.channelId===canvasChat.channelId&&!channelSnapshot.loading})} overlay={!(view==="canvas"&&canvasChat.mode!==null)} onFiles={files=>composerRef.current?.enqueueFiles(files)} disabledReason={!activeChannel?'Choose a conversation before attaching files.':activeChannel.archivedAt?'Restore this conversation before attaching files.':!activeChannelCanPost?'This conversation is read-only.':sending?'Wait for this message to finish sending.':undefined}/>
        {activeChatAgent&&<AgentWorkspaceTabs name={activeChatAgent} tab="chat" connections={canConnectApps(agents.find(agent=>agent.name===activeChatAgent),userId)} onChat={()=>{}} onTab={tab=>selectAgent(activeChatAgent,{tab})}/>}
        <header className="workspace-header">
          <div>
            <span>Workspace</span>
            <div className="workspace-title-row">
              <h1>{channelLabel(activeChannel, username)}</h1>
            </div>
            <p>
              {activeChannel?.archivedAt
                ? "Archived channel"
                : activeChannel && !activeChannelCanPost
                  ? "Read-only shared channel"
                : activeChannel?.description || "Talk to the team and agents in plain language."}
            </p>
          </div>
        </header>

        {error ? <div className="notice error" role="alert">{error}</div> : null}
        {loading ? <div className="notice">Loading workspace…</div> : null}

        <div className={`artifact-chat-layout${demoPreview?.channel===activeChannelId ? " has-preview" : ""}`}>
        <section className="chat-stack">
          <ChatThread
            key={activeChannelId ?? ""}
            snapshot={threadSnapshot}
            core={channelEvents}
            currentUsername={username}
            agents={agents}
            soleAgent={soleChannelAgent}
            focusedMessageId={focusedMessage}
            isConversationEmpty={isConversationEmpty}
            channelLabel={activeConversationName}
            wrappedAgents={wrappedParticipants}
            appActivity={canvasAvailable === true}
            participants={view === "canvas" ? activeChannel?.participants ?? [] : undefined}
            flows={chatFlows}
            headerMore={activeChannel && activeChannelManageable && <ChatSettingsButton open={showChannelManageDialog} onOpen={() => { setChannelSettingsError(null); setShowChannelManageDialog(true); }}/>}
            headerStatus={activeChannel?.archivedAt && view !== "projects" ? <ArchivedTag canUnarchive={activeChannelManageable} busy={archivingChannel} onUnarchive={() => void setChannelArchived(activeChannel, false)}/> : null}
            headerActions={activeChannel && <HuddleButton key={activeChannel.id} channel={activeChannel} label={activeConversationName} username={username} agents={agents} events={threadSnapshot.events} canPost={activeChannelCanPost}/>}
            onPreviewDemo={path => setDemoPreview({channel: activeChannelId!, path})}
            onQuote={(target, quotedText) => {composerRef.current?.setReplyTarget(target, quotedText);composerRef.current?.focus();}}
            onFocusMessage={focusMessage}
            replyDrafts={activeReplyDrafts}
            handle={chatThreadRef}
            footer={view==='projects'&&selectedProject&&activeChannel&&<ProjectConnections key={activeChannel.id} ownerId={userId??''} projectId={selectedProject} text={events.filter(e=>e.channelId===activeChannel.id&&e.type==='message.created').slice(-4).map(e=>String((e.payload as {text?:unknown})?.text??'').slice(0,4000)).join('\n')}/>}
          />
          {view === "canvas" ? <div ref={setCanvasPromptSlot} className="canvas-prompt-slot"/> : null}
          <ChatComposer
            ref={composerRef}
            stop={stoppableTurns.length ? {
              agents: [...new Set(stoppableTurns.map(turn => turn.agent))],
              stopping: stoppableTurns.every(turn => turn.stopping),
              onStop: stopTurns,
            } : undefined}
            conversationName={activeConversationName}
            isConversationEmpty={isConversationEmpty}
            inProject={Boolean(mentionProject)}
            mentionCandidates={mentionOptions}
            canInvite={canInviteMention}
            onInvite={inviteMention}
            onAskAssistant={askAssistant}
            openInvite={() => setShowParticipantsDialog(true)}
            openFiles={() => { if (mentionProject) selectProject(mentionProject.id, null, "files"); }}
            voice={canvasAvailable === true}
          />
        </section>
        {demoPreview?.channel===activeChannelId && <DemoArtifact key={demoPreview.path} path={demoPreview.path} onClose={()=>setDemoPreview(null)} editable={!!activeChannel && !activeChannel.archivedAt && activeChannelCanPost && !sending} onEdit={()=>{composerRef.current?.insertText('Please update '+new URL(demoPreview.path,window.location.origin).href+': ');composerRef.current?.focus();}}/>}
        </div>
      </section>;
  const chatMembers = <aside className="activity-panel">
        <section className="participants-card">
          <div className="participants-header-row">
            <h2>Participants</h2>
          </div>
          <div className="participant-list">
            {activeChannel?.participants?.map((participant, index) => {
              const agent = agents.find(agent => agent.name === participant.subscriberId);
              return (
                <article key={`${participant.subscriberType}:${participant.subscriberId}:${index}`}>
                  {normalizedSubscriberType(participant) === "AGENT" ? <AgentAvatar name={participant.subscriberId} size={34} /> : <div className="participant-avatar">{participantName(participant).slice(0, 2)}</div>}
                  <div>
                    <strong>
                      {participantName(participant)}
                    </strong>
                    <span>{participantType(participant)}{normalizedSubscriberType(participant)==='AGENT' && <> · <AgentRuntimeStatus state={agent?.runtimeState}/></>}</span>
                  </div>
                </article>
              );
            })}
            {!activeChannel?.participants?.length ? (
              <p>No participants listed for this channel.</p>
            ) : null}
          </div>
          <div className="shared-viewer-list">
            <h3>Shared viewers</h3>
            {activeChannel?.shares?.map((share, index) => (
              <article key={`${share.viewerType}:${share.viewerId}:${index}`}>
                <div className="participant-avatar">{share.viewerId.slice(0, 2) || "SV"}</div>
                <div>
                  <strong>{share.viewerId}</strong>
                  <span>{shareTypeLabel(share)}</span>
                </div>
              </article>
            ))}
            {!activeChannel?.shares?.length ? <p>No shared viewers.</p> : null}
          </div>
        </section>

        <section>
          <h2>Recent Activity</h2>
          {agentIsThinking ? <p className="thinking-indicator">Agent is thinking...</p> : null}
          <div className="activity-list">
            {events.slice(-6).reverse().map((event) => (
              <article key={event.id}>
                <strong>{sourceLabel(event.source)}</strong>
                <span>{event.type.replaceAll(".", " ")}</span>
              </article>
            ))}
            {events.length === 0 ? <p>No recent activity in this channel.</p> : null}
          </div>
        </section>
      </aside>;

  // The way back into the first-day flow: the sidebar card and account menu ("finish-setup") or the menu alone ("connect-apps").
  const personalAgentName = personalSetup?.setup?.agentId ? personalSetup.setup.name : null;
  const setupWay = setupEntry(personalSetup?.flow ?? null, Boolean(personalAgentName));
  const setupCardIcon = personalAgentName ? agents.find(agent => agent.name === personalAgentName)?.icon ?? agentIcon(personalSetup!.setup!.character, personalSetup!.setup!.color) : null;

  async function openSetup(startAt?: "connect", trigger?: HTMLElement | null) {
    // Read before the fetch, while the card's button (or the menu's account button) still has focus.
    const returnFocus = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setMobileSidebarOpen(false);
    try { setSetupLayer({ state: await apiJson<OnboardingState>("/api/onboarding"), startAt, returnFocus }); }
    catch { setError("Setup can't be opened right now. Try again."); }
  }

  function closeSetup() {
    setSetupLayer(null);
    // Closing keeps progress: the card, the agent's look and a newly created agent's chat catch up.
    void Promise.all([
      apiJson<OnboardingSummary>("/api/onboarding/summary").then(setPersonalSetup),
      apiJson<Agent[]>("/api/agents").then(setAgents),
      refreshChannels(undefined, { select: false }),
    ]).catch(() => undefined);
  }

  /** Finishing (from the takeover or the layer) opens the agent's private chat, which also completes its setup. */
  async function finishedFirstDay(agentName: string) {
    firstDayLeftRef.current = true;
    setFirstDay(null);
    setSetupLayer(null);
    const setup = (await apiJson<OnboardingSummary>("/api/onboarding/summary").catch(() => null))?.setup;
    if (setup?.channelId && setup.name === agentName) {
      if (!setup.completedAt) await apiJson("/api/onboarding/complete", { method: "POST", headers: getApiHeaders(), body: "{}" }).catch(() => null);
      // Selecting the chat puts it in the URL, so the reload below keeps it open.
      await refreshChannels(setup.channelId).catch(() => setError("Could not load the conversation. Reload to try again."));
      void loadShell();
    } else void loadShell().then(() => selectAgent(agentName));
  }

  if (!entryDecided && !firstDay) return <main className="app-entry-pending" aria-busy="true" aria-label="Loading your workspace" />;
  if (firstDay) {
    return <FirstDay state={firstDay} username={username} mode="takeover" onFinished={name => void finishedFirstDay(name)} onSignOut={() => void handleLogout()} />;
  }

  return (
    <ComposerSessionProvider options={composerOptions}><CanvasChatFilesBridge chatFiles={chatFiles} clear={()=>setChatFiles(null)} canvasChannelId={canvasChat.channelId} inCanvas={view==="canvas"} activeChannelId={activeChannelId} canPost={activeChannelCanPost} archived={Boolean(activeChannel?.archivedAt)} onError={setError} cancelRef={cancelChangesRef}/><AgentAvatarChoices value={Object.fromEntries(agents.map(agent=>[agent.name, agent.icon]))}><WorkspaceHeaderProvider onTour={startTour} tourNew={!tourSeen(userId??username)} setupEntry={setupWay} onSetup={trigger=>void openSetup(setupWay==="connect-apps"?"connect":undefined,trigger)} channelLabel={(id,fallback)=>projectIndex.find(project=>project.channelId===id)?.name ?? fallback} username={username} onAgents={()=>selectAgent(null)} onSignOut={()=>void handleLogout()} onProjectAccessChanged={()=>{void refreshChannels().then(()=>loadShell()).catch(()=>setError('Could not refresh project access. Reload to try again.'));}} onMention={(channelId,eventId)=>{selectChannel(channelId);setFocusedMessage(eventId);const url=new URL(window.location.href);url.searchParams.set('message',eventId);window.history.replaceState(null,'',url);}}><main className={`app-shell product-shell ${view !== "workspace" ? "dashboard-shell" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`} style={sidebarCollapsed ? undefined : sidebarWidthStyle(sidebarWidth)}>
      <aside className={`sidebar ${mobileSidebarOpen ? "sidebar-mobile-open" : ""} ${tourOpen ? "tour-navigation" : ""}`}>
        <button
          type="button"
          className="sidebar-mobile-close"
          onClick={() => setMobileSidebarOpen(false)}
        >
          Close
        </button>
        <div className="sidebar-head">
          <InstanceBrand />
          <button type="button" className="sidebar-collapse-toggle" aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!sidebarCollapsed} title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleSidebar}>
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{transform: sidebarCollapsed ? "rotate(180deg)" : undefined}}><path d="m10 3-5 5 5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
        </div>
        <nav className="product-nav" aria-label="Main navigation">
          <button aria-current={view === "dashboard" ? "page" : undefined} title={sidebarCollapsed ? "Dashboard" : undefined} onClick={() => selectChannel(null)}><DesignIcon name="dashboard" /><span className="sidebar-label">Dashboard</span></button>
          {canvasAvailable ? <button aria-current={view === "canvas" || view === "canvases" ? "page" : undefined} title={sidebarCollapsed ? "Canvas" : undefined} onClick={() => selectCanvases({ replace: view === "canvases" })}><DesignIcon name="canvas" /><span className="sidebar-label">Canvas</span></button> : null}
          <ProjectNavigation projects={projectIndex} currentProjectId={view === "projects" ? selectedProject : null} inProjects={view === "projects" || view === "workspace"} creating={view === "projects" && !selectedProject && projectTab === "new"} unreadCounts={unreadCounts} onBrowse={() => selectProject(null)} onSelect={id => selectProject(id)} onCreate={() => selectProject(null, null, "new")} collapsed={sidebarCollapsed} />
          <AgentNavigation agents={visibleAgents} chats={agentChats} activeAgent={activeChatAgent??(view==='agents'?selectedAgent:null)} activeChannelId={activeChannelId} inAgents={view==='agents'||!!activeChatAgent} busy={agentOpening} error={agentNavigationError} unread={unreadCounts} label={c=>isHumanAgentDirectChannel(c)?'First conversation':channelLabel(c,username)} collapsed={sidebarCollapsed} onBrowse={()=>selectAgent(null)} onOpen={name=>void openAgentChat(name)} onChat={selectChannel} onNew={newAgentChat}/>
          <button data-tour="community" aria-current={view === "community" ? "page" : undefined} title={sidebarCollapsed ? "Community" : undefined} onClick={()=>selectCommunity(null)}><DesignIcon name="community" /><span className="sidebar-label">Community</span></button>
        </nav>

        {view === "workspace" && <section className="sidebar-section">
          <div className="channel-list">
            {groupedChannels.map((group) => {
              const isCollapsed = !isSearchingChannels && collapsedChannelGroups[group.id];
              return (
                <section className="channel-group" key={group.id}>
                  <button
                    type="button"
                    className="channel-group-toggle"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedChannelGroups((current) => ({
                        ...current,
                        [group.id]: !current[group.id]
                      }))
                    }
                  >
                    <span>{group.label}</span>
                    <em>{group.channels.length}</em>
                    <strong>{isCollapsed ? "+" : "-"}</strong>
                  </button>

                  {!isCollapsed ? (
                    <div className="channel-group-items">
                      {group.channels.map((channel) => (
                        <button
                          key={channel.id}
                          aria-current={channel.id === activeChannelId ? "page" : undefined}
                          className={channel.id === activeChannelId ? "active" : undefined}
                          onClick={() => selectChannel(channel.id)}
                        >
                          <span>{channelLabel(channel, username)}</span>
                          {unreadCounts[channel.id] ? <em>{unreadCounts[channel.id]}</em> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </section>
              );
            })}
            {filteredArchivedChannels.length > 0 ? (
              <section className="channel-group">
                <button
                  type="button"
                  className="channel-group-toggle"
                  aria-expanded={isSearchingChannels || showArchivedChannels}
                  onClick={() => setShowArchivedChannels((current) => !current)}
                >
                  <span>Archived</span>
                  <em>{filteredArchivedChannels.length}</em>
                  <strong>{isSearchingChannels || showArchivedChannels ? "-" : "+"}</strong>
                </button>

                {isSearchingChannels || showArchivedChannels ? (
                  <div className="channel-group-items archived-channel-items">
                    {filteredArchivedChannels.map((channel) => (
                      <button
                        key={channel.id}
                        aria-current={channel.id === activeChannelId ? "page" : undefined}
                          className={channel.id === activeChannelId ? "active" : undefined}
                        onClick={() => selectChannel(channel.id)}
                      >
                        <span>{channelLabel(channel, username)}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}
            {!loading &&
            channelQuery.trim() &&
            filteredChannels.length === 0 &&
            filteredArchivedChannels.length === 0 ? (
              <p className="channel-empty">No channels match "{channelQuery.trim()}".</p>
            ) : null}
          </div>
        </section>}

        {setupWay === "finish-setup" ? <SetupCard agentName={personalAgentName} agentIcon={setupCardIcon} collapsed={sidebarCollapsed} onOpen={() => void openSetup()} /> : null}
        <div className="instance-sidebar-footer dashboard-attribution"><span>Powered by</span><DesignIcon name="nest-mark" /><img src={`${import.meta.env.BASE_URL}design/nest-wordmark.svg`} alt="Nest" /></div>
      </aside>
      {sidebarCollapsed ? null : <SidebarResizer width={sidebarWidth} onChange={setSidebarWidth} />}
      {mobileSidebarOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          className="sidebar-mobile-backdrop"
          onClick={() => setMobileSidebarOpen(false)}
        />
      ) : null}

      {view === "canvases" ? (canvasAvailable ? <CanvasesPage viewerId={userId ?? ""} humans={humans} onOpen={id => selectCanvas(id)} onReview={id => { setNeedsFor(id); selectCanvas(id); }} onMenu={() => setMobileSidebarOpen(true)}/> : null)
        : view === "canvas" ? (canvasAvailable ? <CanvasView canvasId={selectedCanvas} humanId={userId ?? ""} username={username} channels={visibleChannels} projects={projectIndex} agents={visibleAgents} humans={humans}
        onSelectCanvas={selectCanvas} onAllCanvases={() => selectCanvases()} onMenu={() => setMobileSidebarOpen(true)}
        openNeeds={needsFor !== null && needsFor === selectedCanvas} onNeedsSeen={() => setNeedsFor(null)} sent={canvasSent} promptSlot={canvasPromptSlot}
        chat={chatWorkspace} chatChannelId={canvasChat.channelId} chatMode={canvasChat.mode}
        chatReady={channelSnapshot.channelId === canvasChat.channelId && !channelSnapshot.loading}
        onOpenChat={(channelId, mode, options) => openCanvasChat(channelId, mode, { replace: options?.replace ?? channelId === canvasChat.channelId })} onCloseChat={options => openCanvasChat(null, null, options)}
        onOpenRegular={channelId => selectChannel(channelId)} onOpenAgent={name => selectAgent(name, {tab: "settings"})} live={canvasLiveRef.current} windowCores={windowCores}
        windowChat={{flowsFor, canStop: engineCapabilities.cancelTurn === true, voice: canvasAvailable === true}}
        onChatFiles={(channelId, files, autoSend) => setChatFiles(current => mergeChatFiles(current, channelId, files, autoSend))}
        refreshChannels={async () => {
          // Projects first, so a new project chat shows in Loose chats under its project name.
          setProjectIndex(await apiJson<Project[]>("/api/projects"));
          await refreshChannels(undefined, { select: false });
        }}
        onChannels={setChannels}
        changeRequests={{arm: onSent => composerRef.current?.requestChanges(onSent) ?? false, cancel: () => cancelChangesRef.current?.()}}
        forks={canvasForks}
      /> : null) : view === "community" ? <Community skillName={selectedCommunitySkill} onSelect={selectCommunity} onMenu={()=>setMobileSidebarOpen(true)} agents={visibleAgents} userId={userId}/> : view === "projects" ? <Projects participants={activeChannel?.participants ?? []} userId={userId ?? ""} existingChats={standaloneChannels.map(channel => ({id:channel.id,name:channelLabel(channel, username),archived:!!channel.archivedAt}))} onChat={selectChannel} projectId={selectedProject} taskId={selectedTask} tab={projectTab} agents={visibleAgents} onSelect={selectProject} onLoaded={onProjectLoaded} onMenu={() => setMobileSidebarOpen(true)} chat={chatWorkspace} onMembersChanged={async()=>{await refreshChannels();}} onOpenAgent={name=>selectAgent(name)} username={username} onManage={activeChannelManageable?()=>setShowChannelManageDialog(true):undefined} voice={canvasAvailable === true} onUnarchive={channelId=>setChannelArchived({id: channelId}, false)} reload={projectReload} /> : view === "agents" ? <Agents tab={agentTab} onTab={tab=>selectAgent(selectedAgent,{tab})} onOpenChat={name=>void openAgentChat(name)} requestLocation={requestLocation} setup={personalSetup} creating={creatingPersonalAgent} onCreate={()=>selectAgent(null,{create:true})} onCreated={name=>{selectAgent(name);void loadShell();}} onChat={id=>{void refreshChannels(id).then(()=>loadShell()).catch(()=>setError('Could not load the conversation. Reload to try again.'));}} agents={visibleAgents} name={selectedAgent} userId={userId} loading={loading} error={error} onSelect={selectAgent} onMenu={() => setMobileSidebarOpen(true)} onRetry={() => void loadShell()} onSaved={updated => setAgents(current => current.map(agent => agent.name === updated.name ? { ...agent, ...updated } : agent))} /> : view === "dashboard" ? <Dashboard
        resumeProject={userId?projectIndex.find(p=>p.id===recentProject(userId)&&!p.archived):undefined} channels={visibleChannels} projects={projectIndex.filter(p=>!p.archived)} onProject={selectProject} unreadCounts={unreadCounts} onCommunity={selectCommunity}
        loading={loading} error={error} label={channel => channelLabel(channel, username)}
        onSelect={selectChannel} onCreate={() => selectProject(null, null, "new")}
        onMenu={() => setMobileSidebarOpen(true)} onRetry={() => void loadShell()}
      /> : <>{chatTopbar}{chatWorkspace}{chatMembers}</>}

      {tourOpen && <QuickTour onClose={closeTour}/> }
      {/* The setup layer fades out on close (FirstDay's exit). */}
      <AnimatePresence>
        {setupLayer ? <FirstDay key={setupLayer.startAt ?? "saved"} state={setupLayer.state} username={username} mode="layer" startAt={setupLayer.startAt} returnFocus={setupLayer.returnFocus}
          onFinished={name => void finishedFirstDay(name)} onClose={closeSetup} /> : null}
      </AnimatePresence>
      {showConversationDialog ? (
        <div className="dialog-backdrop" role="presentation" onMouseDown={() => setShowConversationDialog(false)}>
          <section
            aria-modal="true"
            className="conversation-dialog"
            role="dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <span>Start conversation</span>
                <h2>New conversation</h2>
              </div>
              <button
                aria-label="Close dialog"
                className="dialog-close"
                onClick={() => setShowConversationDialog(false)}
              >
                Close
              </button>
            </header>
            <form className="conversation-form" onSubmit={handleStartConversation}>
              <label>
                <span>Channel name</span>
                <input
                  autoFocus
                  value={conversationName}
                  onChange={(event) => setConversationName(event.target.value)}
                  placeholder="Leave blank for a DM"
                />
              </label>
              <label>
                <span>Description</span>
                <input
                  value={conversationDescription}
                  onChange={(event) => setConversationDescription(event.target.value)}
                  placeholder="Optional"
                />
              </label>
              <label>
                <span>Visibility</span>
                <select
                  value={conversationVisibility}
                  onChange={(event) =>
                    setConversationVisibility(event.target.value === "PUBLIC" ? "PUBLIC" : "PRIVATE")
                  }
                >
                  <option value="PRIVATE">Private</option>
                  <option value="PUBLIC">Public</option>
                </select>
              </label>
              <div className="agent-combobox">
                <span>Agents</span>
                {selectedConversationAgentRecords.length > 0 ? (
                  <div className="selected-agent-chips">
                    {selectedConversationAgentRecords.map((agent) => (
                      <button
                        key={agent.name}
                        onClick={() => removeConversationAgent(agent.name)}
                        type="button"
                      >
                        {agent.name}
                        <span>Remove</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="agent-picker-hint">Select one agent for a DM, or many for a channel.</p>
                )}
                <label className="agent-search-field">
                  <span>Search agents</span>
                  <input
                    value={agentSearchQuery}
                    onChange={(event) => setAgentSearchQuery(event.target.value)}
                    placeholder="Type an agent name..."
                  />
                </label>
                {visibleAgents.length === 0 ? (
                  <p className="sidebar-note">No available agents.</p>
                ) : agentSuggestions.length > 0 ? (
                  <div className="agent-suggestions">
                    {agentSuggestions.map((agent) => (
                      <button
                        key={agent.name}
                        onClick={() => addConversationAgent(agent.name)}
                        type="button"
                      >
                        <span>{agent.name}</span>
                        <em>{agent.runtimeState === "RUNNING" ? "Running" : "Off"}</em>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="agent-picker-hint">No matching agents.</p>
                )}
              </div>
              <button disabled={loading || !canStartConversation}>Start</button>
            </form>
          </section>
        </div>
      ) : null}

      {showParticipantsDialog && activeChannel && activeChannelManageable ? (
        <div
          className="dialog-backdrop"
          role="presentation"
          onMouseDown={() => setShowParticipantsDialog(false)}
        >
          <section
            aria-modal="true"
            className="conversation-dialog participants-dialog"
            role="dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <span>Channel controls</span>
                <h2>Manage participants</h2>
              </div>
              <button
                aria-label="Close dialog"
                className="dialog-close"
                onClick={() => setShowParticipantsDialog(false)}
                type="button"
              >
                Close
              </button>
            </header>

            <form className="participant-form" onSubmit={handleAddParticipant}>
              <select
                value={participantKind}
                onChange={(event) => setParticipantKind(event.target.value === "HUMAN" ? "HUMAN" : "AGENT")}
                disabled={participantSubmitting}
              >
                <option value="AGENT">Agent</option>
                <option value="HUMAN">Human</option>
              </select>
              <input
                list={participantKind === "AGENT" ? "agent-participant-options" : "human-participant-options"}
                placeholder={participantKind === "AGENT" ? "agent name" : "username"}
                value={participantValue}
                onChange={(event) => setParticipantValue(event.target.value)}
                disabled={participantSubmitting}
              />
              <button type="submit" disabled={participantSubmitting || !participantValue.trim()}>
                {participantSubmitting ? "Adding..." : "Add"}
              </button>
              <datalist id="agent-participant-options">
                {visibleAgents.map((agent) => (
                  <option key={agent.name} value={agent.name} />
                ))}
              </datalist>
              <datalist id="human-participant-options">
                {humans.map((human) => (
                  <option key={human.username} value={human.username} />
                ))}
              </datalist>
            </form>

            <div className="participants-dialog-list">
              {(activeChannel.participants ?? []).map((participant, index) => {
                const participantKey = `${participant.subscriberType}:${participant.subscriberId}`;
                return (
                  <article key={`${participant.subscriberType}:${participant.subscriberId}:${index}`}>
                    <div>
                      <strong>{participantName(participant)}</strong>
                      <span>{participantType(participant)}{normalizedSubscriberType(participant)==='AGENT' && <> · <AgentRuntimeStatus state={agents.find(agent=>agent.name===participant.subscriberId)?.runtimeState}/></>}</span>
                    </div>
                    <button
                      className="participant-remove-button"
                      onClick={() => void handleRemoveParticipant(participant)}
                      disabled={participantRemovingKey === participantKey}
                      title={`Remove ${participantName(participant)}`}
                      type="button"
                    >
                      {participantRemovingKey === participantKey ? "Removing..." : "Remove"}
                    </button>
                  </article>
                );
              })}
              {(activeChannel.participants ?? []).length === 0 ? (
                <p>No participants yet.</p>
              ) : null}
            </div>

            <header>
              <div>
                <span>Read-only sharing</span>
                <h2>Shared viewers</h2>
              </div>
            </header>

            <form className="participant-form" onSubmit={handleAddShare}>
              <select
                value={shareKind}
                onChange={(event) => setShareKind(event.target.value === "AGENT" ? "AGENT" : "HUMAN")}
                disabled={shareSubmitting}
              >
                <option value="HUMAN">Human viewer</option>
                <option value="AGENT">Agent viewer</option>
              </select>
              <input
                list={shareKind === "AGENT" ? "agent-share-options" : "human-share-options"}
                placeholder={shareKind === "AGENT" ? "agent name" : "username"}
                value={shareValue}
                onChange={(event) => setShareValue(event.target.value)}
                disabled={shareSubmitting}
              />
              <button type="submit" disabled={shareSubmitting || !shareValue.trim()}>
                {shareSubmitting ? "Sharing..." : "Share"}
              </button>
              <datalist id="agent-share-options">
                {visibleAgents.map((agent) => (
                  <option key={agent.name} value={agent.name} />
                ))}
              </datalist>
              <datalist id="human-share-options">
                {humans.map((human) => (
                  <option key={human.username} value={human.username} />
                ))}
              </datalist>
            </form>

            <div className="participants-dialog-list">
              {(activeChannel.shares ?? []).map((share, index) => {
                const shareKey = `${share.viewerType}:${share.viewerId}`;
                return (
                  <article key={`${share.viewerType}:${share.viewerId}:${index}`}>
                    <div>
                      <strong>{share.viewerId}</strong>
                      <span>{shareTypeLabel(share)}</span>
                    </div>
                    <button
                      className="participant-remove-button"
                      onClick={() => void handleRemoveShare(share)}
                      disabled={shareRemovingKey === shareKey}
                      title={`Remove shared viewer ${share.viewerId}`}
                      type="button"
                    >
                      {shareRemovingKey === shareKey ? "Removing..." : "Remove"}
                    </button>
                  </article>
                );
              })}
              {(activeChannel.shares ?? []).length === 0 ? (
                <p>No shared viewers yet.</p>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}

      {showChannelManageDialog && activeChannel && activeChannelManageable ? (
        <ChatSettingsDialog
          label={channelLabel(activeChannel, username)}
          archived={Boolean(activeChannel.archivedAt)}
          visibility={channelVisibilityDraft}
          currentVisibility={activeChannel.visibility === "PUBLIC" ? "PUBLIC" : "PRIVATE"}
          onVisibility={setChannelVisibilityDraft}
          saving={updatingChannelVisibility}
          onSave={() => void handleSaveChannelSettings()}
          archiving={archivingChannel}
          onArchive={archived => void setChannelArchived(activeChannel, archived)}
          onParticipants={() => { setShowChannelManageDialog(false); setShowParticipantsDialog(true); }}
          onCopyLink={() => void handleCopyShareLink()}
          linkCopied={shareLinkCopied}
          confirmingDelete={confirmingChannelDelete}
          onConfirmDelete={setConfirmingChannelDelete}
          onDelete={() => void handleDeleteChannel(activeChannel)}
          deleting={loading}
          onClose={() => { setShowChannelManageDialog(false); setChannelSettingsError(null); }}
          underlay={showParticipantsDialog}
          error={channelSettingsError}
        />
      ) : null}
    </main></WorkspaceHeaderProvider></AgentAvatarChoices></ComposerSessionProvider>
  );
}
