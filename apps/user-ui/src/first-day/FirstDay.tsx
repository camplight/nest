import { useRef, useState } from "react";
import type { OnboardingState, PersonalAgentSetup } from "@nest/schemas";
import { InstanceBrand } from "../../../nest-brand/Brand";
import { apiJson, getApiHeaders } from "../api";
import { ConnectStep } from "./ConnectStep";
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
  /** "Connect your apps" opens straight at step 2, whatever step was saved. */
  startAt?: "connect";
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

type Api = (path: string, init?: RequestInit) => Promise<unknown>;

/**
 * "Skip for now" and "See what <name> found" both finish: the step is saved as done (which never
 * clears an earlier finish), then the flow hands over to the agent's chat. A failed save still
 * leaves the flow; Finish setup is offered again on the next load.
 */
export async function finishFirstDay(api: Api, agentName: string, onFinished: (agentName: string) => void) {
  await api("/api/onboarding/step", { method: "POST", headers: getApiHeaders(), body: JSON.stringify({ step: "done" }) }).catch(() => undefined);
  onFinished(agentName);
}

/** The full-window first-day flow, without the sidebar or top bar. */
export function FirstDay({ state, username, mode, startAt, onFinished, onClose }: FirstDayProps) {
  const [setup, setSetup] = useState<PersonalAgentSetup | null>(state.setup);
  const [step, setStep] = useState<FirstDayStep>(() => startAt === "connect" && state.setup?.agentId ? "connect" : firstDayStep(state));
  const finishing = useRef(false);
  const current: OnboardingState = { ...state, setup };

  async function created(next: PersonalAgentSetup) {
    setSetup(next);
    await saveFirstDayStep("connect");
    setStep("connect");
  }

  function finish(agentName: string) {
    if (finishing.current) return;
    finishing.current = true;
    void finishFirstDay(apiJson, agentName, onFinished);
  }

  const content = <>
    <header className="first-day-header">
      <InstanceBrand />
      <span className="first-day-user">{username}</span>
      {mode === "layer" ? <button type="button" className="first-day-close" aria-label="Close setup" onClick={onClose}>×</button> : null}
    </header>
    <div className="first-day-content">
      {step === "personalise" || !setup
        ? <PersonaliseStep state={current} username={username} onCreated={created} />
        : <ConnectStep owner={username} agentName={setup.name} character={setup.character} color={setup.color}
          appIds={state.flow?.apps ?? []} onDone={() => finish(setup.name)} />}
    </div>
  </>;

  return mode === "layer"
    ? <div className="first-day onboarding is-layer" role="dialog" aria-modal="true" aria-label="Set up your agent">{content}</div>
    : <main className="first-day onboarding">{content}</main>;
}
