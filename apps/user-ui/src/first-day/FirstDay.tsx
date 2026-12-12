import { useState } from "react";
import type { OnboardingState, PersonalAgentSetup } from "@nest/schemas";
import { InstanceBrand } from "../../../nest-brand/Brand";
import { apiJson, getApiHeaders } from "../api";
import { PersonaliseStep } from "./PersonaliseStep";
import "../dashboard.css";
import "../onboarding.css";
import "./first-day.css";

export type FirstDayStep = "personalise" | "connect";

export type FirstDayProps = {
  state: OnboardingState;
  username: string;
  /** "takeover": new members, no way out but forward. "layer": Finish setup and re-entry, closable. */
  mode: "takeover" | "layer";
  onFinished: (agentName: string) => void;
  onClose?: () => void;
};

/** Saved progress resumes at connect only once the agent exists; anything earlier starts at personalise. */
export function firstDayStep(state: OnboardingState): FirstDayStep {
  const step = state.flow?.step;
  return (step === "connect" || step === "first-look") && state.setup?.agentId ? "connect" : "personalise";
}

export async function saveFirstDayStep(step: FirstDayStep | "done") {
  await apiJson("/api/onboarding/step", { method: "POST", headers: getApiHeaders(), body: JSON.stringify({ step }) });
}

/** The full-window first-day flow, without the sidebar or top bar. */
export function FirstDay({ state, username, mode, onFinished, onClose }: FirstDayProps) {
  const [setup, setSetup] = useState<PersonalAgentSetup | null>(state.setup);
  const [step, setStep] = useState<FirstDayStep>(() => firstDayStep(state));
  const current: OnboardingState = { ...state, setup };

  async function created(next: PersonalAgentSetup) {
    setSetup(next);
    await saveFirstDayStep("connect");
    setStep("connect");
  }

  const content = <>
    <header className="first-day-header">
      <InstanceBrand />
      <span className="first-day-user">{username}</span>
      {mode === "layer" ? <button type="button" className="first-day-close" aria-label="Close setup" onClick={onClose}>×</button> : null}
    </header>
    <div className="first-day-content">
      {step === "personalise"
        ? <PersonaliseStep state={current} username={username} onCreated={created} />
        // Placeholder until the connect step lands; it never strands the member.
        : <section className="first-day-step" aria-labelledby="first-day-connect-title">
          <div className="onboarding-heading">
            <h1 id="first-day-connect-title">Plug {setup?.name ?? "your agent"} into your world</h1>
            <p>Connecting apps is coming next.</p>
          </div>
          <div className="first-day-actions">
            <button type="button" className="onboarding-primary" onClick={() => onFinished(setup?.name ?? "")}>Go to your workspace →</button>
          </div>
        </section>}
    </div>
  </>;

  return mode === "layer"
    ? <div className="first-day onboarding is-layer" role="dialog" aria-modal="true" aria-label="Set up your agent">{content}</div>
    : <main className="first-day onboarding">{content}</main>;
}
