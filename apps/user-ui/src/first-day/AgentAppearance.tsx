import { useState } from "react";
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
import { startingLook } from "./PersonaliseStep";
import "./first-day.css";

export type Look = { character: AgentCharacter; color: AgentColor };

/** The look Appearance starts from: the engine icon when it parses, else the saved setup; a missing colour is Leaf green. */
export function appearanceLook(icon: string | null | undefined, setup: { character: AgentCharacter; color: AgentColor | null } | null): Look {
  return startingLook(parseAgentIcon(icon) ?? setup);
}

/** Appearance shows only on the owner's own personal agent, and only while the instance has the first-day flow on. */
export function showsAppearance(agent: { ownerHumanId?: string | null } | null, userId: string | null, summary: OnboardingSummary | null, name: string): boolean {
  return Boolean(agent && userId && agent.ownerHumanId === userId && summary?.flow && summary.setup?.agentId && summary.setup.name === name);
}

export function saveAgentAppearance(api: (path: string, init?: RequestInit) => Promise<unknown>, look: Look) {
  return api("/api/onboarding/appearance", { method: "PATCH", headers: getApiHeaders(), body: JSON.stringify(look) }) as Promise<PersonalAgentSetup>;
}

export type AgentAppearanceViewProps = {
  character: AgentCharacter;
  color: AgentColor;
  onChange: (look: Look) => void;
  status?: "saving" | "saved" | null;
  error?: string | null;
};

/** The personal agent's Appearance row in its settings: the step-1 pickers, saved on each pick. */
export function AgentAppearanceView({ character, color, onChange, status = null, error = null }: AgentAppearanceViewProps) {
  return <section className="agent-field agent-appearance" aria-labelledby="agent-appearance-title">
    <h2 id="agent-appearance-title">Appearance</h2>
    <small>Pick a look for your agent. Its name stays the same, and the look doesn't change what it can access.</small>
    <LookPickers character={character} color={color} busy={status === "saving"}
      onCharacter={next => onChange({ character: next, color })} onColor={next => onChange({ character, color: next })} />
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

  async function change(next: Look) {
    if (status === "saving" || (next.character === look.character && next.color === look.color)) return;
    const previous = look;
    setLook(next); setStatus("saving"); setError(null);
    try {
      const saved = await saveAgentAppearance(apiJson, next);
      onSaved(agentIcon(saved.character, saved.color));
      setStatus("saved");
    } catch (failure) {
      setLook(previous); setStatus(null);
      setError(readableError(failure, "The new look couldn't be saved. Try again."));
    }
  }

  return <AgentAppearanceView character={look.character} color={look.color} onChange={look => void change(look)} status={status} error={error} />;
}
