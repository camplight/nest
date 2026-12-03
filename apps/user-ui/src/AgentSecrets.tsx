// Owner Secrets card in agent Settings (spec: docs/superpowers/specs/2026-12-03-agent-secrets-card-design.md).
// It uses the engine's secrets API through the Nest gateway's engine forward: GET lists names only, POST saves or
// replaces, DELETE /:id removes. The engine allows a private agent's secrets only to its owner. The card sits inside
// the agent Settings <form>, so it has no form of its own: buttons are type="button" and Enter saves the secret here.
// A value lives only in the uncontrolled password field, is read on save and cleared after it.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { apiErrorStatus, apiFetch, apiJson, getApiHeaders } from "./api";
import { KEY_RE } from "./chat/secret-input";

export type AgentSecret = { id: string; name: string; savedAt: number; managed: boolean };

// Credentials Nest installs itself; changing them by hand would silently break App access or X sign-in.
// NEST_CONTEXT_TOKEN is the Switchyard canvas context credential.
const MANAGED = new Set(["NEST_CONNECTION_TOKEN", "NEST_CONTEXT_TOKEN", "X_OAUTH_BUNDLE"]);

type Row = { id: string; name: string; scope_type: string; scope_id?: string | null; created_at: number };
const isRow = (value: unknown): value is Row => {
  const row = value as Partial<Row> | null;
  return typeof row?.id === "string" && typeof row.name === "string" && typeof row.scope_type === "string" && typeof row.created_at === "number";
};

/** This agent's private secrets from the engine listing, which also holds other scopes and agents. */
export function readAgentSecrets(body: unknown, agent: string): AgentSecret[] {
  if (!Array.isArray(body) || !body.every(isRow)) throw Error("Unexpected secrets response");
  return body.filter(row => row.scope_type === "private" && row.scope_id === agent)
    .map(row => ({ id: row.id, name: row.name, savedAt: row.created_at, managed: MANAGED.has(row.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function secretNameProblem(name: string): string | null {
  if (!KEY_RE.test(name)) return "Use letters, numbers, dots, dashes or underscores.";
  if (MANAGED.has(name)) return "Nest manages this secret.";
  return null;
}

// The engine answers {"error":"…"}; it never includes a value.
function failure(error: unknown, agent: string, fallback: string): string {
  if (apiErrorStatus(error) === 403) return `Only ${agent}'s owner can change its secrets.`;
  const detail = error instanceof Error ? error.message : "";
  try { const parsed = JSON.parse(detail) as { error?: unknown }; if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim(); }
  catch { /* plain text body */ }
  return fallback;
}

const savedDate = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export type AgentSecretsViewProps = {
  agent: string; secrets: AgentSecret[] | null; error: string | null; busy: boolean; confirming: string | null;
  formOpen: boolean; draftName: string; nameLocked: boolean; filled: boolean; formError: string | null; rowError: string | null;
  valueRef?: RefObject<HTMLInputElement>;
  onRetry(): void; onAdd(): void; onReplace(secret: AgentSecret): void; onCancelForm(): void;
  onDraftName(name: string): void; onFilled(filled: boolean): void; onSave(): void;
  onDelete(secret: AgentSecret): void; onConfirmDelete(secret: AgentSecret): void; onCancelDelete(): void;
};

export function AgentSecretsView(props: AgentSecretsViewProps) {
  const { agent, secrets, error, busy, confirming, formOpen, draftName, nameLocked, filled, formError, rowError, valueRef } = props;
  const id = useId();
  const name = draftName.trim();
  const problem = name ? secretNameProblem(name) : null;
  const ready = !busy && filled && !secretNameProblem(name);
  const replaces = !nameLocked && Boolean(secrets?.some(secret => secret.name === name));
  // Enter inside the card saves here instead of submitting the surrounding Settings form.
  const enter = (event: KeyboardEvent) => { if (event.key !== "Enter") return; event.preventDefault(); if (ready) props.onSave(); };
  return <section className="dashboard-card agent-skills agent-secrets" aria-labelledby="agent-secrets-title">
    <details className="agent-collapsible"><summary><h2 id="agent-secrets-title">Secrets</h2>{secrets && <span className="agent-collapsible-count">{secrets.length} saved</span>}</summary>
    <div className="agent-collapsible-body">
    <p className="agent-secrets-intro">Keys only {agent} can use. A value is never shown again after you save it.</p>
    {!secrets && !error && <p role="status">Loading secrets…</p>}
    {!secrets && error && <div className="notice error" role="alert">{error} <button type="button" className="dashboard-action" onClick={props.onRetry}>Try again</button></div>}
    {secrets && (secrets.length ? <ul className="agent-skill-list">
      {secrets.map(secret => <li key={secret.id} className="agent-skill-row agent-secret-row">
        <div className="agent-skill-text">
          <strong className="agent-secret-name">{secret.name}</strong>
          <p>{secret.managed ? "Managed by Nest" : `Saved ${savedDate(secret.savedAt)}`}</p>
          {confirming === secret.id && <div className="agent-secret-confirm" role="group" aria-label={`Confirm deleting ${secret.name}`}>
            <span>Delete {secret.name}? The agent loses access to it.</span>
            <button type="button" className="dashboard-action danger" disabled={busy} onClick={() => props.onConfirmDelete(secret)}>{busy ? "Deleting…" : "Delete"}</button>
            <button type="button" className="dashboard-action" disabled={busy} onClick={props.onCancelDelete}>Cancel</button>
          </div>}
          {confirming === secret.id && rowError && <small className="agent-skill-error" role="alert">{rowError}</small>}
        </div>
        {!secret.managed && confirming !== secret.id && <div className="agent-secret-actions">
          <button type="button" className="dashboard-action" aria-label={`Replace ${secret.name}`} disabled={busy} onClick={() => props.onReplace(secret)}>Replace</button>
          <button type="button" className="dashboard-action" aria-label={`Delete ${secret.name}`} disabled={busy} onClick={() => props.onDelete(secret)}>Delete</button>
        </div>}
      </li>)}
    </ul> : <p>No secrets saved for {agent} yet.</p>)}
    {secrets && !formOpen && <div><button type="button" className="dashboard-action" disabled={busy} onClick={props.onAdd}>Add secret</button></div>}
    {secrets && formOpen && <div className="agent-secret-form" role="group" aria-label={nameLocked ? `Replace ${name}` : "Add a secret"}>
      <label htmlFor={`${id}-name`}>Name</label>
      <input id={`${id}-name`} type="text" autoComplete="off" spellCheck={false} placeholder="e.g. X_API_KEY" value={draftName}
        readOnly={nameLocked || busy} aria-invalid={Boolean(problem)} aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={event => props.onDraftName(event.target.value)} onKeyDown={enter} />
      {problem && <small id={`${id}-problem`} className="agent-skill-error">{problem}</small>}
      <label htmlFor={`${id}-value`}>Value</label>
      <input ref={valueRef} id={`${id}-value`} type="password" autoComplete="new-password" spellCheck={false} placeholder="Paste the secret value"
        readOnly={busy} onChange={event => props.onFilled(event.target.value.length > 0)} onKeyDown={enter} />
      {replaces && <small>Replaces the saved value.</small>}
      <div className="agent-secret-form-actions">
        <button type="button" className="dashboard-action primary" disabled={!ready} onClick={props.onSave}>{busy ? "Saving…" : "Save secret"}</button>
        <button type="button" className="dashboard-action" disabled={busy} onClick={props.onCancelForm}>Cancel</button>
        {formError && <small className="agent-skill-error" role="alert">{formError}</small>}
      </div>
    </div>}
    </div>
    </details>
  </section>;
}

export function AgentSecrets({ name }: { name: string }) {
  const [secrets, setSecrets] = useState<AgentSecret[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [nameLocked, setNameLocked] = useState(false);
  const [filled, setFilled] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const valueRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void apiJson<unknown>("/api/secrets", { signal: controller.signal })
      .then(body => { if (!controller.signal.aborted) setSecrets(readAgentSecrets(body, name)); })
      .catch(reason => { if (!controller.signal.aborted) { setSecrets(null); setError(failure(reason, name, "Could not load secrets.")); } });
    return () => controller.abort();
  }, [name, attempt]);
  useEffect(() => { setSecrets(null); setFormOpen(false); setConfirming(null); }, [name]);
  const openForm = (fixed?: string) => {
    setDraftName(fixed ?? ""); setNameLocked(Boolean(fixed)); setFilled(false); setFormError(null); setConfirming(null); setFormOpen(true);
  };
  async function save() {
    const key = draftName.trim(), value = valueRef.current?.value ?? "";
    if (!value || secretNameProblem(key)) return;
    setBusy(true); setFormError(null);
    try {
      await apiFetch("/api/secrets", { method: "POST", headers: getApiHeaders(), body: JSON.stringify({ name: key, scopeType: "private", scopeId: name, value }) });
      if (valueRef.current) valueRef.current.value = "";
      setFormOpen(false); setFilled(false); setAttempt(a => a + 1);
    } catch (reason) { setFormError(failure(reason, name, "Could not save this secret. Please retry.")); }
    finally { setBusy(false); }
  }
  async function remove(secret: AgentSecret) {
    setBusy(true); setRowError(null);
    try {
      await apiFetch(`/api/secrets/${encodeURIComponent(secret.id)}`, { method: "DELETE", headers: getApiHeaders() });
      setConfirming(null); setAttempt(a => a + 1);
    } catch (reason) { setRowError(failure(reason, name, "Could not delete this secret. Please retry.")); }
    finally { setBusy(false); }
  }
  return <AgentSecretsView agent={name} secrets={secrets} error={error} busy={busy} confirming={confirming} formOpen={formOpen}
    draftName={draftName} nameLocked={nameLocked} filled={filled} formError={formError} rowError={rowError} valueRef={valueRef}
    onRetry={() => setAttempt(a => a + 1)} onAdd={() => openForm()} onReplace={secret => openForm(secret.name)}
    onCancelForm={() => { if (valueRef.current) valueRef.current.value = ""; setFormOpen(false); setFilled(false); }}
    onDraftName={setDraftName} onFilled={setFilled} onSave={() => void save()}
    onDelete={secret => { setFormOpen(false); setRowError(null); setConfirming(secret.id); }} onConfirmDelete={secret => void remove(secret)}
    onCancelDelete={() => { setConfirming(null); setRowError(null); }} />;
}
