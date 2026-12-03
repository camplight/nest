import { useEffect, useState } from "react";
import { apiJson, getApiHeaders } from "./api";

export type AgentSkill = { name: string; description: string; enabled: boolean; managed?: "app-access" };
export type AgentSkillState = { workspace: AgentSkill[]; shared: AgentSkill[] };
type ViewProps = { agentName: string; state: AgentSkillState | null; error: string | null; busy: string | null; rowErrors: Record<string, string>; onToggle: (skill: AgentSkill) => void; onRetry: () => void };

function errorText(reason: unknown, fallback: string) {
  if (!(reason instanceof Error)) return fallback;
  try { const parsed = JSON.parse(reason.message); return typeof parsed.error === "string" ? parsed.error : fallback; }
  catch { return fallback; }
}

const isSkill = (value: unknown): value is AgentSkill => {
  const skill = value as Partial<AgentSkill> | null;
  return typeof skill?.name === "string" && typeof skill.description === "string" && typeof skill.enabled === "boolean";
};
/** The card sits on the agent page, so an unexpected response must become its own error, not break the page. */
export function readSkillState(value: unknown): AgentSkillState {
  const body = value as Partial<AgentSkillState> | null;
  if (!Array.isArray(body?.workspace) || !Array.isArray(body.shared) || !body.workspace.every(isSkill) || !body.shared.every(isSkill)) throw Error("Unexpected skills response");
  return { workspace: body.workspace, shared: body.shared };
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
      {busy && <small role="status">Updating…</small>}
      {error && <small className="agent-skill-error" role="alert">{error}</small>}
    </div>
  </li>;
}

/** Owner switches for a private native agent's skills. */
export function AgentSkillsView({ agentName, state, error, busy, rowErrors, onToggle, onRetry }: ViewProps) {
  const group = (key: string, skills: AgentSkill[]) => <ul className="agent-skill-list">
    {skills.map(skill => <SkillRow key={skill.name} group={key} skill={skill} busy={busy === skill.name} locked={busy !== null} error={rowErrors[skill.name]} onToggle={() => onToggle(skill)} />)}
  </ul>;
  return <section className="dashboard-card agent-skills" aria-labelledby="agent-skills-title">
    <h2 id="agent-skills-title">Skills</h2>
    {!state && !error && <p role="status">Loading skills…</p>}
    {!state && error && <div className="notice error" role="alert">{error} <button type="button" className="dashboard-action" onClick={onRetry}>Try again</button></div>}
    {state && state.workspace.length > 0 && <div className="agent-skill-group"><h3>Built by {agentName}</h3>{group("workspace", state.workspace)}</div>}
    {state && <div className="agent-skill-group"><h3>Shared skills</h3>{state.shared.length ? group("shared", state.shared) : <p>No shared skills are installed.</p>}</div>}
  </section>;
}

export function AgentSkills({ name }: { name: string }) {
  const [state, setState] = useState<AgentSkillState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const path = `/api/agents/${encodeURIComponent(name)}/skills`;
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
  return <AgentSkillsView agentName={name} state={state} error={error} busy={busy} rowErrors={rowErrors} onToggle={skill => void toggle(skill)} onRetry={() => setAttempt(a => a + 1)} />;
}
