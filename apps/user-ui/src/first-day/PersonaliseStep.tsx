import { useEffect, useRef, useState, type CSSProperties } from "react";
import { agentColorHex, agentIcon, type AgentCharacter, type AgentColor, type OnboardingState, type PersonalAgentSetup } from "@nest/schemas";
import { apiErrorStatus, apiJson, getApiHeaders, readableError } from "../api";
import { LivelyStage, LookPickers, SharedPortrait } from "./LookPickers";
import { initialLook, type Look } from "./look-state";

export type NameCheck = { available: boolean; suggestion: string; problem: string | null };
export type ExistingAgent = { name: string; character: AgentCharacter; color: AgentColor | null };

export type PersonaliseViewProps = {
  /** The member's first name for the greeting, or "" when there is none. */
  greeting: string;
  name: string;
  /** Set when the member already has an agent: appearance mode, the name is fixed. */
  existing: ExistingAgent | null;
  /** A reservation whose agent isn't created yet: the name is held, so it shows read-only. */
  nameFixed?: boolean;
  look: Look;
  nameCheck: NameCheck | null;
  busy: boolean;
  error: string | null;
  onName: (name: string) => void;
  onLook: (look: Look) => void;
  onUseSuggestion: (name: string) => void;
  onContinue: () => void;
  onRetry: () => void;
};

/** The greeting's name: the email's local part up to its first separator, capitalised. */
export function greetingName(username: string): string {
  const local = username.split("@")[0].split(/[._+-]/)[0] ?? "";
  return local.charAt(0).toUpperCase() + local.slice(1);
}

type SavedSetup = Pick<PersonalAgentSetup, "name" | "brief" | "character" | "color" | "agentId" | "channelId">;
export type AgentRequestBody = { name: string; character: AgentCharacter; color?: AgentColor; brief: string };

/**
 * What Continue posts to `/api/onboarding/agent`, or null once the agent and its chat both exist.
 * A reservation (or nothing yet) is created with the chosen look. A bound agent whose chat was never
 * created is completed with its stored look; a newly chosen look follows as a restyle.
 */
export function agentRequestBody(setup: SavedSetup | null, typedName: string, look: Pick<Look, "character" | "color">): AgentRequestBody | null {
  if (setup?.agentId && setup.channelId) return null;
  if (setup?.agentId) return { name: setup.name, character: setup.character, ...(setup.color ? { color: setup.color } : {}), brief: setup.brief };
  return { name: setup?.name ?? typedName.trim(), character: look.character, color: look.color, brief: setup?.brief ?? "" };
}

/** Whether Continue saves the shown look: it differs, or the agent has no colour yet and shows its mascot's default colour. */
export function needsRestyle(setup: Pick<PersonalAgentSetup, "character" | "color">, look: Pick<Look, "character" | "color">): boolean {
  return setup.character !== look.character || setup.color !== look.color;
}

export function PersonaliseStepView(props: PersonaliseViewProps) {
  const { greeting, name, existing, nameFixed = false, look, nameCheck, busy, error } = props;
  const editable = !existing && !nameFixed;
  const taken = editable && nameCheck && !nameCheck.problem && !nameCheck.available;
  const blocked = editable && (!name.trim() || Boolean(nameCheck && !nameCheck.available));
  return <form className="first-day-step first-day-personalise" aria-labelledby="first-day-personalise-title"
    onSubmit={event => { event.preventDefault(); if (!busy && !blocked) props.onContinue(); }}>
    <div className="onboarding-heading">
      <h1 id="first-day-personalise-title" tabIndex={-1}>{existing ? `Make ${existing.name} yours` : greeting ? `Your agent is ready, ${greeting}.` : "Your agent is ready."}</h1>
      <p>{existing ? "Pick a look for your agent. Its name stays the same." : "Nest has already prepared a private personal agent for you. Choose its mascot and colour, then keep the suggested name—or make it your own."}</p>
    </div>
    <div className="first-day-personalise-body" style={{ "--agent": agentColorHex(look.color) } as CSSProperties}>
      <div className="first-day-preview">
        <LivelyStage look={look}>
          <SharedPortrait step="personalise" icon={agentIcon(look.character, look.color)} name={look.character} imageSize={176} style={{ width: 176, height: 176 }} fade />
        </LivelyStage>
        <span className="first-day-tag"><span className="first-day-tag-dot" aria-hidden="true" />Private · ready to connect</span>
      </div>
      <div className="first-day-controls dashboard-card">
        {!editable ? <div className="first-day-name">
          <span>Agent name</span>
          <strong>{existing?.name ?? name}</strong>
        </div> : <div className="first-day-name">
          <label>Agent name
            <input value={name} required minLength={3} maxLength={48} pattern="[A-Za-z][A-Za-z0-9_\-]{2,47}" autoComplete="off"
              spellCheck={false} disabled={busy} aria-describedby="first-day-name-hint" onChange={event => props.onName(event.target.value)} />
          </label>
          <small id="first-day-name-hint">We chose this automatically from your profile.<br />You can&apos;t rename an agent later.</small>
          {nameCheck?.problem ? <p className="first-day-name-check" role="status">{nameCheck.problem}</p> : null}
          {taken ? nameCheck.suggestion !== name ? <p className="first-day-name-check" role="status">
            That name is taken — try {nameCheck.suggestion}.{" "}
            <button type="button" className="dashboard-action" disabled={busy} onClick={() => props.onUseSuggestion(nameCheck.suggestion)}>Use {nameCheck.suggestion}</button>
          </p> : <p className="first-day-name-check" role="status">That name is taken. Choose another name.</p> : null}
        </div>}
        <LookPickers look={look} busy={busy} onLook={props.onLook} />
        <p className="onboarding-privacy"><strong>Yours from the start.</strong> This changes how your agent looks, not what it can access. App access is always a separate choice.</p>
      </div>
    </div>
    {error ? <div role="alert" className="onboarding-notice first-day-error">{error}{" "}
      <button type="button" className="dashboard-action" disabled={busy} onClick={props.onRetry}>Try again</button></div> : null}
    <div className="first-day-actions">
      <button type="submit" className="onboarding-primary" disabled={busy || blocked}>
        {busy ? existing ? "Saving…" : "Setting up…" : existing ? "Continue →" : `Continue with ${name.trim() || "your agent"} →`}
      </button>
    </div>
  </form>;
}

/** Step 1, stateful: checks the name, then creates the agent (or saves its look) and hands the setup to `onCreated`. */
export function PersonaliseStep({ state, username, onCreated, onLook }: { state: OnboardingState; username: string; onCreated: (setup: PersonalAgentSetup) => Promise<void> | void; onLook?: (look: Look) => void }) {
  // Appearance mode only once the engine agent exists. A reservation without one (its create
  // failed, for example on an offline runner) is retried with its held name and the chosen look.
  const existing = state.setup?.agentId ? state.setup : null;
  const reserved = state.setup && !state.setup.agentId ? state.setup : null;
  const [name, setName] = useState(reserved?.name ?? state.suggestedName);
  const [look, setLook] = useState<Look>(() => initialLook(state.setup?.character, state.setup?.color));
  // Reported on mount and on every change, so the backdrop follows the look.
  useEffect(() => { onLook?.(look); }, [look]);
  const [nameCheck, setNameCheck] = useState<NameCheck | null>(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The agent this step made or found; a retry after a later failure restyles it instead of creating again.
  // An agent whose chat was never created is completed first (see agentRequestBody).
  const saved = useRef<PersonalAgentSetup | null>(existing);

  useEffect(() => {
    // The check counts reservations as taken, including this member's own held name.
    if (existing || reserved) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      apiJson<NameCheck>(`/api/onboarding/name?value=${encodeURIComponent(name)}`, { signal: abort.signal })
        .then(result => { if (!abort.signal.aborted) setNameCheck(result); })
        .catch(() => { if (!abort.signal.aborted) setNameCheck(null); });
    }, 300);
    setNameCheck(null);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [name, checkAttempt]);

  async function finish() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const current = saved.current ?? state.setup;
      const body = agentRequestBody(current, name, look);
      // Without a body, `current` is a complete setup.
      let setup = body ? await apiJson<PersonalAgentSetup>("/api/onboarding/agent", {
        method: "POST", headers: getApiHeaders(), body: JSON.stringify(body),
      }) : current!;
      saved.current = setup;
      if (needsRestyle(setup, look)) {
        setup = await apiJson<PersonalAgentSetup>("/api/onboarding/appearance", {
          method: "PATCH", headers: getApiHeaders(), body: JSON.stringify({ character: look.character, color: look.color }),
        });
        saved.current = setup;
      }
      await onCreated(setup);
    } catch (failure) {
      const status = apiErrorStatus(failure);
      setError(readableError(failure, status === 503 ? "Your agent can't be set up right now. Try again shortly." : "Something went wrong. Try again."));
      if (status === 409 && !saved.current) setCheckAttempt(n => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return <PersonaliseStepView greeting={greetingName(username)} name={existing?.name ?? name} existing={existing} nameFixed={Boolean(reserved)}
    look={look} nameCheck={nameCheck} busy={busy} error={error}
    onName={value => { setName(value); setError(null); }} onLook={setLook} onUseSuggestion={value => { setName(value); setError(null); }}
    onContinue={() => void finish()} onRetry={() => void finish()} />;
}
