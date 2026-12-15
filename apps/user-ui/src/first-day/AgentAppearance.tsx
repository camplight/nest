import { useRef, useState } from "react";
import {
  agentIcon,
  parseAgentIcon,
  type AgentCharacter,
  type AgentColor,
  type OnboardingSummary,
  type PersonalAgentSetup,
} from "@nest/schemas";
import { apiJson, getApiHeaders, readableError } from "../api";
import { LookPickers } from "./LookPickers";
import { createLatestSaver } from "./look-commit";
import { initialLook, type Look } from "./look-state";
import "./first-day.css";

/** The look Appearance starts from: the engine icon when it parses, else the saved setup; a missing colour is the mascot's default colour. */
export function appearanceLook(icon: string | null | undefined, setup: { character: AgentCharacter; color: AgentColor | null } | null): Look {
  const stored = parseAgentIcon(icon) ?? setup;
  return initialLook(stored?.character, stored?.color);
}

/** Appearance shows only on the owner's own personal agent, and only while the instance has the first-day flow on. */
export function showsAppearance(agent: { ownerHumanId?: string | null } | null, userId: string | null, summary: OnboardingSummary | null, name: string): boolean {
  return Boolean(agent && userId && agent.ownerHumanId === userId && summary?.flow && summary.setup?.agentId && summary.setup.name === name);
}

export function saveAgentAppearance(api: (path: string, init?: RequestInit) => Promise<unknown>, look: Pick<Look, "character" | "color">) {
  return api("/api/onboarding/appearance", { method: "PATCH", headers: getApiHeaders(), body: JSON.stringify({ character: look.character, color: look.color }) }) as Promise<PersonalAgentSetup>;
}

export type AgentAppearanceViewProps = {
  look: Look;
  onChange: (look: Look) => void;
  status?: "saving" | "saved" | null;
  error?: string | null;
};

/** The personal agent's Appearance row in its settings: the step-1 pickers, saved on each pick. */
export function AgentAppearanceView({ look, onChange, status = null, error = null }: AgentAppearanceViewProps) {
  return <section className="agent-field agent-appearance" aria-labelledby="agent-appearance-title">
    <h2 id="agent-appearance-title">Appearance</h2>
    <small>Pick a look for your agent. Its name stays the same, and the look doesn't change what it can access.</small>
    <LookPickers look={look} busy={status === "saving"} onLook={onChange} />
    {error ? <p role="alert" className="notice error">{error}</p>
      : status ? <span role="status">{status === "saving" ? "Saving…" : "Appearance saved."}</span> : null}
  </section>;
}

/** Stateful Appearance: saves through PATCH /api/onboarding/appearance and reports the new engine icon. */
export function AgentAppearance({ icon, setup, onSaved }: {
  icon: string | null | undefined;
  setup: PersonalAgentSetup | null;
  onSaved: (icon: string) => void;
}) {
  const [look, setLook] = useState(() => appearanceLook(icon, setup));
  const [status, setStatus] = useState<"saving" | "saved" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(look);
  const saved = useRef(look);
  // Saves are serialised and latest-wins, so an older response can't land after a newer one.
  const saver = useRef(createLatestSaver<Look>(async next => {
    const result = await saveAgentAppearance(apiJson, next);
    onSavedRef.current(agentIcon(result.character, result.color));
    saved.current = next;
  }, {
    onError: failure => {
      shown.current = saved.current; setLook(saved.current); setStatus(null);
      setError(readableError(failure, "The new look couldn't be saved. Try again."));
    },
    onIdle: () => setStatus("saved"),
  }));
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  function change(next: Look) {
    if (next.character === shown.current.character && next.color === shown.current.color) return;
    shown.current = next; setLook(next); setStatus("saving"); setError(null);
    void saver.current.request(next);
  }

  return <AgentAppearanceView look={look} onChange={change} status={status} error={error} />;
}
