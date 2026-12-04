import { useEffect, useState, type KeyboardEvent } from "react";
import { apiJson, getApiHeaders } from "./api";

// `installed` is set on Community skills only: false means turning it on installs the latest version first.
export type AgentSkill = { name: string; description: string; enabled: boolean; managed?: "app-access"; installed?: boolean };
export type AgentSkillState = { workspace: AgentSkill[]; shared: AgentSkill[]; community: AgentSkill[] };
export type SkillTab = "private" | "shared" | "community";
type ViewTab = { id: SkillTab; label: string; group: keyof AgentSkillState; rowGroup: string; hint: (agent: string) => string; empty: (agent: string) => string };
// Private: skills the agent wrote in its workspace. Shared: built-in skill roots. Community: every catalog package.
const TABS: ViewTab[] = [
  { id: "private", label: "Private", group: "workspace", rowGroup: "workspace", hint: agent => `Skills ${agent} wrote in its own workspace.`, empty: agent => `${agent} has not written any skills yet.` },
  { id: "shared", label: "Shared", group: "shared", rowGroup: "shared", hint: () => "Built-in skills every agent here can use.", empty: () => "No shared skills are installed." },
  { id: "community", label: "Community", group: "community", rowGroup: "community", hint: agent => `Skills from this Nest’s Community catalog. Turning on one that is not installed installs it for ${agent}.`, empty: () => "The Community catalog has no skills yet. Share one from Community." },
];
const defaultTab = (state: AgentSkillState | null): SkillTab => state?.workspace.length ? "private" : "shared";
type ViewProps = { agentName: string; state: AgentSkillState | null; error: string | null; busy: string | null; rowErrors: Record<string, string>; tab: SkillTab | null; onTab: (tab: SkillTab) => void; onToggle: (skill: AgentSkill) => void; onRetry: () => void };

function errorText(reason: unknown, fallback: string) {
  if (!(reason instanceof Error)) return fallback;
  try { const parsed = JSON.parse(reason.message); return typeof parsed.error === "string" ? parsed.error : fallback; }
  catch { return fallback; }
}

const isSkill = (value: unknown): value is AgentSkill => {
  const skill = value as Partial<AgentSkill> | null;
  return typeof skill?.name === "string" && typeof skill.description === "string" && typeof skill.enabled === "boolean" && (skill.installed === undefined || typeof skill.installed === "boolean");
};
/** The card sits on the agent page, so an unexpected response must become its own error, not break the page. */
export function readSkillState(value: unknown): AgentSkillState {
  const body = value as Partial<AgentSkillState> | null;
  const community = body?.community === undefined ? [] : body.community;
  if (!Array.isArray(body?.workspace) || !Array.isArray(body.shared) || !Array.isArray(community) || ![...body.workspace, ...body.shared, ...community].every(isSkill)) throw Error("Unexpected skills response");
  return { workspace: body.workspace, shared: body.shared, community };
}

function SkillRow({ group, skill, busy, locked, error, onToggle }: { group: string; skill: AgentSkill; busy: boolean; locked: boolean; error?: string; onToggle: () => void }) {
  const id = `agent-skill-${group}-${skill.name}`;
  return <li className="agent-skill-row" aria-busy={busy || undefined}>
    <button type="button" role="switch" className="agent-skill-switch" aria-checked={skill.enabled} aria-labelledby={`${id}-name`} aria-describedby={`${id}-description`} disabled={locked || Boolean(skill.managed)} onClick={onToggle}>
      <span aria-hidden="true">{skill.enabled ? "On" : "Off"}</span>
    </button>
    <div className="agent-skill-text">
      <strong id={`${id}-name`}>{skill.name}</strong>
      {skill.managed === "app-access" && <small className="agent-skill-managed"> (managed by App access)</small>}
      <p id={`${id}-description`} title={skill.description}>{skill.description || "No description."}</p>
      {skill.installed === false && !busy && <small className="agent-skill-install">Not installed. Turning it on installs it.</small>}
      {busy && <small role="status">{skill.installed === false ? "Installing…" : "Updating…"}</small>}
      {error && <small className="agent-skill-error" role="alert">{error}</small>}
    </div>
  </li>;
}

/** Owner switches for a private native agent's skills, in a collapsed card with one tab per source. */
export function AgentSkillsView({ agentName, state, error, busy, rowErrors, tab, onTab, onToggle, onRetry }: ViewProps) {
  const active = TABS.find(t => t.id === (tab ?? defaultTab(state)))!;
  const on = state ? [...state.workspace, ...state.shared, ...state.community].filter(skill => skill.enabled).length : 0;
  // Arrow keys move between tabs, as in the WAI-ARIA tabs pattern.
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(active) + step + TABS.length) % TABS.length];
    onTab(next.id);
    (event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#agent-skills-tab-${next.id}`))?.focus();
  };
  const skills = state ? state[active.group] : [];
  return <section className="dashboard-card agent-skills" aria-labelledby="agent-skills-title">
    <details className="agent-collapsible"><summary>
      <h2 id="agent-skills-title">Skills</h2>
      {state && <span className="agent-collapsible-count">{on} on</span>}
    </summary>
    <div className="agent-collapsible-body">
      {!state && !error && <p role="status">Loading skills…</p>}
      {!state && error && <div className="notice error" role="alert">{error} <button type="button" className="dashboard-action" onClick={onRetry}>Try again</button></div>}
      {state && <>
        <div className="agent-skill-tabs" role="tablist" aria-label="Skill sources">
          {TABS.map(t => <button key={t.id} type="button" role="tab" id={`agent-skills-tab-${t.id}`} aria-selected={t.id === active.id} aria-controls="agent-skills-panel"
            tabIndex={t.id === active.id ? 0 : -1} onClick={() => onTab(t.id)} onKeyDown={move}>
            {t.label} <span className="agent-skill-tab-count" aria-label={`${state[t.group].filter(s => s.enabled).length} of ${state[t.group].length} on`}>{state[t.group].filter(s => s.enabled).length}/{state[t.group].length}</span>
          </button>)}
        </div>
        <div id="agent-skills-panel" role="tabpanel" aria-labelledby={`agent-skills-tab-${active.id}`}>
          <p className="agent-skill-hint">{active.hint(agentName)}</p>
          {skills.length ? <ul className="agent-skill-list">
            {skills.map(skill => <SkillRow key={skill.name} group={active.rowGroup} skill={skill} busy={busy === skill.name} locked={busy !== null} error={rowErrors[skill.name]} onToggle={() => onToggle(skill)} />)}
          </ul> : <p>{active.empty(agentName)}</p>}
        </div>
      </>}
    </div>
    </details>
  </section>;
}

export function AgentSkills({ name }: { name: string }) {
  const [state, setState] = useState<AgentSkillState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<SkillTab | null>(null);
  const path = `/api/agents/${encodeURIComponent(name)}/skills`;
  useEffect(() => setTab(null), [name]);
  useEffect(() => {
    const controller = new AbortController();
    setState(null); setError(null);
    void apiJson<unknown>(path, { signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) setState(readSkillState(body)); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason, "Could not load skills.")); });
    return () => controller.abort();
  }, [path, attempt]);
  async function toggle(skill: AgentSkill) {
    if (busy || skill.managed) return;
    setBusy(skill.name);
    setRowErrors(({ [skill.name]: _cleared, ...rest }) => rest);
    try {
      setState(readSkillState(await apiJson<unknown>(`${path}/${encodeURIComponent(skill.name)}`, { method: "PUT", headers: getApiHeaders(), body: JSON.stringify({ enabled: !skill.enabled }) })));
    } catch (reason) {
      setRowErrors(current => ({ ...current, [skill.name]: errorText(reason, "Could not update this skill. Please retry.") }));
    } finally { setBusy(null); }
  }
  return <AgentSkillsView agentName={name} state={state} error={error} busy={busy} rowErrors={rowErrors} tab={tab} onTab={setTab} onToggle={skill => void toggle(skill)} onRetry={() => setAttempt(a => a + 1)} />;
}
