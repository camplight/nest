import {canEditAgent} from './agent-edit';
import {AgentWorkspaceTabs, canConnectApps, type AgentTab} from './components/agent-tabs';
import {ModelPicker} from './ModelPicker';
import {AgentChats} from './AgentChats';
import {AgentsOverview} from './AgentsOverview';
import {yourChatsWithAgent, type ChatItem} from './chat-index';
import {AgentRuntimeStatus} from './components/AgentRuntimeStatus';
import type {ChatRowActions} from './components/ChatRow';
import type {PickerShared} from './components/NewChatMenu';
import type {SetupEntry} from './components/Sidebar';
import { type AgentRequestLocation } from "./AgentRequests";
import {WorkspaceTopbar} from "./components/WorkspaceTopbar";
import { AgentSetupForm } from "./Onboarding";
import { AgentConnections } from "./AgentConnections";
import { AgentSkills } from "./AgentSkills";
import { AgentSecrets } from "./AgentSecrets";
import { AgentAppearance, showsAppearance } from "./first-day/AgentAppearance";
import type { OnboardingSummary } from "@nest/schemas";
import { useEffect, useState, type FormEvent } from "react";
import { apiJson, getApiHeaders } from "./api";
import { AgentAvatar, AgentAvatarChoices } from "./components/AgentAvatar";
import type { Agent } from "./types";
import "./agents.css";

type MemoryMode = "PER_CHANNEL_CROSS_CHANNEL" | "FULL_CHANNEL_EVENTS" | "FULL_CHANNEL_EVENTS_AUTO_COMPACT" | "OFF";
type AgentSettings = Agent & { mode?: string; modelId?: string; workspacePath?: string; assignedRunnerId?: string; systemInstructions?: string; enabledSkills?: string[]; memoryContextMode?: MemoryMode; streamReplies?: boolean };
// The engine's memory modes, in the words a person deciding between them needs.
const MEMORY_MODES: { id: MemoryMode; label: string; detail: string }[] = [
  { id: "FULL_CHANNEL_EVENTS_AUTO_COMPACT", label: "Full history, summarized when long", detail: "Reads each chat as it is. When a chat gets very long, Nest summarizes its older part in the background and recent messages stay word for word." },
  { id: "FULL_CHANNEL_EVENTS", label: "Full chat history", detail: "Reads each chat as it is, so follow-up questions are quick. In a very long chat the oldest messages drop off." },
  { id: "PER_CHANNEL_CROSS_CHANNEL", label: "Summarized memory", detail: "Condenses chats into notes in the background and remembers across chats. Adds model calls after every reply and can miss details of its recent answers." },
  { id: "OFF", label: "No memory", detail: "Sees only the message it is answering." },
];
const memoryOf = (agent: AgentSettings) => agent.memoryContextMode ?? "PER_CHANNEL_CROSS_CHANNEL";
type Props = {
  tab:AgentTab; onTab:(tab:AgentTab)=>void;
  /** The chat index, its row actions and the agents' chosen portraits, for the overview's counts and the Chats tab. */
  chats:ChatItem[]; chatActions:ChatRowActions; agentIcon?:(name:string)=>string|undefined; selectedChannelId?:string|null;
  /** Teammates' shared agents (empty when none or when the directory failed), the service agent and the personal agent. */
  shared:PickerShared[]; serviceAgent:string|null; personalAgent:string|null; setupEntry:SetupEntry;
  onNewChat:(agent:string)=>void; onPicker:(returnFocus?:HTMLElement|null)=>void; onOpenShared:(name:string)=>void; onConnectedApps:(agent:string)=>void;
  requestLocation:AgentRequestLocation; setup: OnboardingSummary | null; creating:boolean; onCreate:()=>void; onCreated:(name:string)=>void; onChat:(id:string)=>void; agents: Agent[]; name: string | null; userId: string | null; loading: boolean; error: string | null; onSelect: (name: string | null, tab?: AgentTab) => void; onMenu: () => void; onRetry: () => void; onSaved: (agent: Agent) => void };

function errorMessage(reason: unknown) {
  const message = reason instanceof Error ? reason.message : "Unable to complete request";
  try { const parsed = JSON.parse(message); return typeof parsed.error === "string" ? parsed.error : message; }
  catch { return message; }
}

export function Agents({ tab,onTab,chats,chatActions,agentIcon,selectedChannelId=null,shared,serviceAgent,personalAgent,setupEntry,onNewChat,onPicker,onOpenShared,onConnectedApps,requestLocation,setup, creating, onCreate, onCreated, onChat, agents, name, userId, loading, error, onSelect, onMenu, onRetry, onSaved }: Props) {
  const agent = agents.find(item => item.name === name);
  // Someone who cannot connect apps for this agent gets no Connected apps tab; an old link to it opens Settings.
  const connections = canConnectApps(agent, userId);
  const agentChats = name ? yourChatsWithAgent(chats, name) : [];
  // An agent that is not on the person's list and shares no chat with them has only its Settings (read-only, or "Not found").
  const chatTab = Boolean(agent) || loading || agentChats.length > 0;
  const shownTab: AgentTab = tab === "connections" && !connections ? "settings" : tab === "chats" && !chatTab ? "settings" : tab;
  const add = !setup?.setup ? "add" : !setup.setup.channelId ? "resume" : null;
  return <section className={`dashboard agents-page${name && !creating ? " agent-detail-page" : ""}`} aria-label="Agents">
    <WorkspaceTopbar onMenu={onMenu} leading={creating ? <button className="dashboard-action" onClick={() => onSelect(null)}>← All agents</button> : requestLocation.active ? <span>Agents / Requests</span> : undefined}/>

    <div className="dashboard-content">
      {creating ? <><div className="dashboard-title"><h1>Agents</h1></div><AgentSetupForm onCreated={onCreated}/></> : name ? <>
        <nav className="agents-crumbs" aria-label="Breadcrumb"><button type="button" onClick={() => onSelect(null)}>Agents</button><span aria-hidden="true"> / </span><b aria-current="page">{name}</b></nav>
        <AgentAvatarChoices value={agent?.icon ? {[name]: agent.icon} : {}}><div className="agents-page-head">
          <AgentAvatar name={name} size={60}/>
          <div><h1>{name}{personalAgent === name && <span className="agents-tag">Your agent</span>}{agent && <span className="agents-status"><AgentRuntimeStatus state={agent.runtimeState}/></span>}</h1>
            {agent?.description && <p>{agent.description}</p>}</div>
          {agent && name !== serviceAgent && <button type="button" className="dashboard-action agents-primary" onClick={() => onNewChat(name)}>＋ New chat</button>}
        </div></AgentAvatarChoices>
        <AgentWorkspaceTabs name={name} tab={shownTab} connections={connections} chats={chatTab ? agentChats.filter(item => !item.archived).length : null} onTab={onTab}/>
        {shownTab === "chats" && <AgentChats key={name} agent={name} chats={chats} actions={chatActions} agentIcon={agentIcon} selectedChannelId={selectedChannelId}/>}
        <div hidden={shownTab === "chats"}><AgentDetails tab={shownTab} key={name} name={name} userId={userId} onSaved={onSaved} setup={setup} onChat={onChat} onResume={onCreate}/></div>
      </> : requestLocation.active ? <><div className="dashboard-title"><h1>Requests</h1></div><p>This request workflow has been retired. Open a conversation with an agent from All agents.</p><button className="dashboard-action" onClick={()=>onSelect(null)}>All agents</button></> : <AgentsOverview
        agents={agents} userId={userId} personalAgent={personalAgent} serviceAgent={serviceAgent} chats={chats} shared={shared} setupEntry={setupEntry}
        add={add} loading={loading} error={error} onRetry={onRetry}
        onNewChat={onNewChat} onPicker={onPicker} onSettings={agentName => onSelect(agentName, "settings")} onConnectedApps={onConnectedApps}
        onOpenShared={onOpenShared} onAdd={onCreate} onOpenChat={item => chatActions.onOpen(item, false)} onOpen={agentName => onSelect(agentName)}/>}
    </div>
  </section>;
}

function AgentDetails({ tab,name, userId, onSaved, setup, onChat, onResume }: { tab:AgentTab; name: string; userId: string | null; onSaved: (agent: Agent) => void; setup:OnboardingSummary|null; onChat:(id:string)=>void; onResume:()=>void }) {
  const [agent, setAgent] = useState<AgentSettings | null>(null);
  const [model, setModel] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [memory, setMemory] = useState<MemoryMode>("PER_CHANNEL_CROSS_CHANNEL");
  const [stream, setStream] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void apiJson<AgentSettings>(`/api/agents/${encodeURIComponent(name)}`, { signal: controller.signal }).then(value => {
      setAgent(value); setModel(value.modelId ?? ""); setDescription(value.description ?? ""); setInstructions(value.systemInstructions ?? ""); setMemory(memoryOf(value)); setStream(value.streamReplies === true);
    }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [name, attempt]);
  const editable = canEditAgent(agent, userId);
  const wrapped = agent?.mode === "WRAPPED";
  // Live reply streaming is a per-agent engine setting; an engine that does not report it offers no toggle.
  const streamable = Boolean(agent && !wrapped && typeof agent.streamReplies === "boolean");
  // Owners of private native agents switch skills on and off; others see the read-only list.
  const ownsNative = Boolean(agent && !wrapped && agent.visibility === "PRIVATE" && userId && agent.ownerHumanId === userId);
  // Only the owner's own personal agent changes its look here (flow on), through the same pickers as setup.
  const personal = showsAppearance(agent, userId, setup, name);
  const dirty = Boolean(agent && (description !== (agent.description ?? "") || (!wrapped && (instructions !== (agent.systemInstructions ?? "") || model !== (agent.modelId ?? "") || memory !== memoryOf(agent) || (streamable && stream !== (agent.streamReplies === true))))));
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!agent || !editable || busy) return;
    setBusy(true); setSaved(false); setError(null);
    try {
      const changes = { description, ...(!wrapped ? { systemInstructions: instructions, ...(model !== (agent.modelId ?? "") ? {modelId:model} : {}), ...(memory !== memoryOf(agent) ? {memoryContextMode:memory} : {}), ...(streamable && stream !== (agent.streamReplies === true) ? {streamReplies:stream} : {}) } : {}) };
      await apiJson(`/api/agents/${encodeURIComponent(name)}`, { method: "PATCH", headers: getApiHeaders(), body: JSON.stringify(changes) });
      const next = { ...agent, ...changes }; setAgent(next); onSaved(next); setSaved(true);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  async function openConversation() {
    if(!setup?.setup?.channelId || busy)return;
    setBusy(true);setError(null);
    try {
      if(!setup.setup.completedAt) await apiJson('/api/onboarding/complete',{method:'POST',headers:getApiHeaders(),body:'{}'});
      onChat(setup.setup.channelId);
    }catch(reason){setError(errorMessage(reason));}finally{setBusy(false);}
  }
  return <>
    <div className="dashboard-title"><h1>{tab==='connections'?'Agent connections':'Agent details'}</h1>{setup?.setup?.name === name && setup.setup.channelId && <button className="dashboard-action" disabled={busy} onClick={()=>void openConversation()}>Open private chat</button>}</div>
    {setup?.setup?.name === name && !setup.setup.channelId && <p role="status">Your agent was created, but its private chat still needs setup. <button className="dashboard-action" onClick={onResume}>Resume agent setup</button></p>}
    {error && <div className="notice error" role="alert">{error}{!agent && <button onClick={() => setAttempt(a => a + 1)}>Try again</button>}</div>}
    {!agent && !error && <p role="status">Loading agent settings…</p>}
    {agent && <form hidden={tab!=='settings'} className="agent-settings" onSubmit={save}>
      <aside><h2>Avatar</h2><AgentAvatar name={name} size={144} /><p>Your agent’s character in the team.</p></aside>
      <div className="agent-settings-fields">
        <div className="agent-field"><span>Name</span><strong className="agent-immutable-name">{name}</strong></div>
        {personal && agent && <AgentAppearance icon={agent.icon} setup={setup?.setup ?? null} onSaved={icon => { const next = { ...agent, icon }; setAgent(next); onSaved(next); }}/>}
        <div className="agent-field"><label htmlFor="agent-description">About this agent</label><textarea id="agent-description" rows={3} value={description} disabled={!editable || busy} onChange={e => { setDescription(e.target.value); setSaved(false); }} /><small>A short description shown in your team.</small></div>
        {ownsNative && <AgentSkills name={name}/>}
        {ownsNative && <AgentSecrets name={name}/>}
        <details className="agent-advanced">
          <summary>Advanced <span>Model, memory, instructions and runtime</span></summary>
          <div className="agent-advanced-content">
        {!wrapped && <ModelPicker agentName={name} value={model} disabled={!editable || busy} onChange={value=>{setModel(value);setSaved(false);}}/>}
        {!wrapped && <fieldset className="agent-memory" disabled={!editable || busy}>
          <legend>Conversation memory</legend>
          {MEMORY_MODES.filter(option => option.id !== "OFF" || memoryOf(agent) === "OFF").map(option => <label key={option.id} className="agent-memory-option">
            <input type="radio" name="agent-memory" value={option.id} checked={memory === option.id} onChange={() => { setMemory(option.id); setSaved(false); }} />
            <span><strong>{option.label}</strong><small>{option.detail}</small></span>
          </label>)}
        </fieldset>}
        {streamable && <label className="agent-field agent-stream-replies">
          <span><input type="checkbox" checked={stream} disabled={!editable || busy} onChange={e => { setStream(e.target.checked); setSaved(false); }} /> Stream replies</span>
          <small>Show replies while the agent writes them, instead of once they are finished. Works with most model providers.</small>
        </label>}

        <section><h2>Runtime details</h2><dl className="agent-resources">
          <dt>Runtime</dt><dd>{agent.mode ?? "CLASSIC"} · {agent.runtimeState ?? "Unknown"}</dd>
          <dt>Model</dt><dd>{wrapped ? "Managed by external runtime" : agent.modelId || "Not configured"}</dd>
          <dt>Workspace</dt><dd>{agent.workspacePath || "Not configured"}</dd>
          <dt>Runner</dt><dd>{agent.assignedRunnerId || "Unassigned"}</dd>
          {!ownsNative && <><dt>Skills</dt><dd>{wrapped ? "Managed by external runtime" : agent.enabledSkills?.join(", ") || "None enabled"}</dd></>}
        </dl></section>
        {wrapped ? <p className="dashboard-card agent-runtime-note">This wrapped agent manages its instructions, model and skills in its external runtime. Nest’s description is editable here; execution configuration remains in administration.</p> : <div className="agent-field"><label htmlFor="agent-instructions">Additional instructions</label><textarea id="agent-instructions" rows={6} value={instructions} disabled={!editable || busy} onChange={e => { setInstructions(e.target.value); setSaved(false); }} /></div>}
          </div>
        </details>
        {!editable && <p>These settings are read-only. Only this private agent’s owner can edit them.</p>}
        <div className="agent-save-row">{saved && <span role="status">Settings saved.</span>}{dirty && <span>Unsaved changes</span>}<button className="dashboard-action" type="submit" disabled={!editable || !dirty || busy}>{busy ? "Saving…" : "Save settings"}</button></div>
      </div>
    </form>}

    {tab==='connections' && agent && !wrapped && agent.visibility === "PRIVATE" && userId && agent.ownerHumanId === userId && <AgentConnections name={name}/>}

  </>;
}
