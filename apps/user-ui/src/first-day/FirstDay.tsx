import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from "motion/react";
import type { AgentColor, OnboardingApp, OnboardingState, PersonalAgentSetup, StarterCanvas } from "@nest/schemas";
import { InstanceBrand } from "../../../nest-brand/Brand";
import { apiJson, getApiHeaders } from "../api";
import { SheetHostContext } from "./AppSheet";
import { backdropColor, FirstDayBackdrop } from "./Backdrop";
import { ConnectStep } from "./ConnectStep";
import { EASE_OUT, HATCH, stepTransition, WELCOME, type StepTransition } from "./first-day-motion";
import { FirstLookStep } from "./FirstLookStep";
import { escapeCloses, FOCUSABLE, focusTrapTarget, inertWhile, outsideInert } from "./layer-focus";
import { initialLook } from "./look-state";
import { loadOnboardingApps } from "./onboarding-apps-loader";
import { greetingName, PersonaliseStep } from "./PersonaliseStep";
import { showsWelcome, WelcomeView } from "./Welcome";
import "../dashboard.css";
import "../onboarding.css";
import "./first-day.css";

export type FirstDayStep = "personalise" | "connect" | "first-look";

export { stepTransition };

export type FirstDayProps = {
  state: OnboardingState;
  username: string;
  /** "takeover": new members, no way out but forward (or Sign out). "layer": Finish setup and re-entry, closable. */
  mode: "takeover" | "layer";
  /** "Connect your apps" opens straight at step 2, whatever step was saved. */
  startAt?: "connect";
  /** Layer only: where focus goes back to on close (the sidebar card, or the account menu's button). */
  returnFocus?: HTMLElement | null;
  onFinished: (agentName: string, starter: StarterCanvas | null) => void;
  onClose?: () => void;
  /** Takeover only: its one way out when setup can't go forward (for example a lasting engine error). */
  onSignOut?: () => void;
};

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Whether the agent and its private chat both exist; until then step 1 completes the setup. */
const setupComplete = (state: OnboardingState) => Boolean(state.setup?.agentId && state.setup.channelId);

/** Saved progress resumes at connect or the first look only once the agent and its chat exist; anything earlier starts at personalise. */
export function firstDayStep(state: OnboardingState): FirstDayStep {
  const step = state.flow?.step;
  if (!setupComplete(state)) return "personalise";
  return step === "connect" || step === "first-look" ? step : "personalise";
}

export async function saveFirstDayStep(step: FirstDayStep | "done") {
  await apiJson("/api/onboarding/step", { method: "POST", headers: getApiHeaders(), body: JSON.stringify({ step }) });
}

type Api = (path: string, init?: RequestInit) => Promise<unknown>;

/**
 * "Skip for now" and the first look's way into the chat both finish: the step is saved as done (which
 * never clears an earlier finish), then the flow hands over to the agent's chat. A failed save still
 * leaves the flow; Finish setup is offered again on the next load. The starter canvas is built next (the call
 * is idempotent); when that fails the hand-over has no canvas and opens the chat alone.
 */
export async function finishFirstDay(api: Api, agentName: string, onFinished: (agentName: string, starter: StarterCanvas | null) => void) {
  await api("/api/onboarding/step", { method: "POST", headers: getApiHeaders(), body: JSON.stringify({ step: "done" }) }).catch(() => undefined);
  const starter = await api("/api/onboarding/canvas", { method: "POST", headers: getApiHeaders(), body: "{}" }).then(value => value as StarterCanvas).catch(() => null);
  onFinished(agentName, starter);
}

/** Where finishing lands: a built starter canvas always wins; otherwise the agent's own chat, else the agent's page. */
export function finishDestination(ownSetup: Pick<PersonalAgentSetup, "channelId"> | null | undefined, starter: StarterCanvas | null): "canvas" | "chat" | "agent" {
  if (starter?.canvasId) return "canvas";
  return ownSetup?.channelId ? "chat" : "agent";
}

/**
 * What "Skip for now" does: a Connect your apps re-entry (onboarding already finished) just closes
 * the layer; Finish setup and the takeover finish onboarding.
 */
export function skipAction(mode: FirstDayProps["mode"], startAt: FirstDayProps["startAt"], flow: OnboardingState["flow"]): "close" | "finish" {
  return mode === "layer" && startAt === "connect" && flow && !flow.offerFinish && !flow.eligible ? "close" : "finish";
}

/**
 * Whether the flow may ask for first looks: during onboarding (a new member's takeover or Finish setup), never once it
 * has finished (a Connect your apps re-entry), since looks are not re-run after onboarding.
 */
export function looksAllowed(flow: OnboardingState["flow"]): boolean {
  return !flow || flow.eligible || flow.offerFinish;
}

type WelcomeFrameMotion = Pick<HTMLMotionProps<"div">, "initial" | "animate" | "exit">;

/** The greeting's frame: it is just there (its words animate themselves), then lifts away as step 1 rises in. */
const WELCOME_FRAME: WelcomeFrameMotion = {
  initial: { opacity: 1 }, animate: { opacity: 1 },
  exit: { opacity: 0, y: WELCOME.liftY, transition: { duration: WELCOME.exitS, ease: EASE_OUT } },
};

/**
 * One step's body under `AnimatePresence mode="popLayout"`: forwards its ref (popLayout positions the
 * leaving step absolutely through it), and while leaving it is inert and click-through, so motion never
 * holds focus or input.
 */
const StepFrame = forwardRef<HTMLDivElement, { step: FirstDayStep | "welcome"; motionProps: StepTransition | WelcomeFrameMotion; children: ReactNode }>(
  function StepFrame({ step, motionProps, children }, ref) {
    const present = useIsPresent();
    return <motion.div ref={ref} className="first-day-step-frame" data-first-day-step={step} {...motionProps} {...inertWhile(!present)}
      style={present ? undefined : { pointerEvents: "none" }}>{children}</motion.div>;
  });

/** The full-window first-day flow, without the sidebar or top bar. */
export function FirstDay({ state, username, mode, startAt, returnFocus, onFinished, onClose, onSignOut }: FirstDayProps) {
  const [setup, setSetup] = useState<PersonalAgentSetup | null>(state.setup);
  const [step, setStep] = useState<FirstDayStep>(() => startAt === "connect" && setupComplete(state) ? "connect" : firstDayStep(state));
  // The colour picked on step 1, for the backdrop glow (step 1 reports it again whenever it remounts).
  const [picked, setPicked] = useState<AgentColor | null>(null);
  // A new member's first sign-in opens on a greeting, decided once; a click or key press (or 2.6 s) hands over to step 1.
  const [welcoming, setWelcoming] = useState(() => showsWelcome(mode, state, startAt));
  const greeted = useRef(welcoming).current;
  // Let's begin hatches the agent first (reduced motion hands over at once); a second press meanwhile does nothing.
  const [hatching, setHatching] = useState(false);
  const hatchTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(hatchTimer.current), []);
  // Finishing waits for the starter canvas; its control says so meanwhile, and a second press does nothing.
  const finishing = useRef(false);
  const [finishingShown, setFinishingShown] = useState(false);
  // The connect step's cards, loaded once when the flow opens, so they are in by the time step 2 shows.
  const [apps, setApps] = useState<OnboardingApp[] | null>(null);
  const appsRequested = useRef(false);
  useEffect(() => {
    // Once, including StrictMode's second effect run; the loader falls back to the catalogue instead of failing.
    if (appsRequested.current) return;
    appsRequested.current = true;
    void loadOnboardingApps(state.flow?.apps ?? []).then(setApps);
  }, []);
  const root = useRef<(HTMLElement & HTMLDivElement) | null>(null);
  // The root element also hosts the app sheets (see SheetHostContext), so it is kept as state too.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const rootRef = useCallback((node: (HTMLElement & HTMLDivElement) | null) => { root.current = node; setHost(node); }, []);
  const current: OnboardingState = { ...state, setup };
  const shown: FirstDayStep = step === "personalise" || !setup ? "personalise" : step === "first-look" && setup.channelId ? "first-look" : "connect";
  const reduced = useReducedMotion() ?? false;
  function begin() {
    if (hatchTimer.current) return;
    if (reduced) { setWelcoming(false); return; }
    setHatching(true);
    hatchTimer.current = setTimeout(() => setWelcoming(false), HATCH.handoverMs);
  }
  // A closing layer fades out (App keeps it in AnimatePresence); meanwhile it is inert and click-through.
  const present = useIsPresent();

  // Each step's heading takes focus, so screen readers start there and Tab starts inside the flow.
  // By step: the leaving step's heading is still in the page while it fades out. Before paint, so the
  // scroll that focus brings (a phone scrolled down to Continue) happens before Motion measures where
  // the portrait lands; afterwards it would shift the portrait's whole flight by the scrolled distance.
  const displayed = welcoming ? "welcome" : shown;
  const previous = useRef<string | null>(null);
  useClientLayoutEffect(() => {
    const from = previous.current;
    previous.current = displayed;
    // Leaving the greeting moves focus on only from the greeting itself (its heading or Let's begin), never from, say, Sign out.
    if (from === "welcome") {
      const active = document.activeElement;
      if (active && active !== document.body && !root.current?.querySelector('[data-first-day-step="welcome"]')?.contains(active)) return;
    }
    root.current?.querySelector<HTMLElement>(`[data-first-day-step="${displayed}"] h1`)?.focus();
  }, [displayed]);
  // Closing the layer hands focus back to whatever opened it: as it starts fading out, and again on unmount.
  useEffect(() => mode === "layer" ? () => { if (returnFocus?.isConnected) returnFocus.focus(); } : undefined, []);
  useEffect(() => { if (!present && mode === "layer" && returnFocus?.isConnected) returnFocus.focus(); }, [present]);

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (mode !== "layer" || !root.current) return;
    // A sheet or step that is animating out is inert: it no longer counts for Escape or the focus trap.
    const sheet = [...root.current.querySelectorAll<HTMLElement>(".first-day-sheet")].find(outsideInert) ?? null;
    if (event.key === "Escape") {
      if (escapeCloses(mode, Boolean(sheet)) && onClose) { event.preventDefault(); onClose(); }
      return;
    }
    if (event.key !== "Tab") return;
    const items = [...(sheet ?? root.current).querySelectorAll<HTMLElement>(FOCUSABLE)].filter(outsideInert);
    const target = focusTrapTarget(items, document.activeElement, event.shiftKey);
    if (target) { event.preventDefault(); target.focus(); }
  }

  async function created(next: PersonalAgentSetup) {
    // The step is saved first, then the setup and step change together: setting the setup alone would
    // re-render step 1 in appearance mode (new heading, no name field) for as long as the save takes.
    // A failed save leaves step 1 as it was; its retry reuses the agent it already made.
    await saveFirstDayStep("connect");
    setSetup(next);
    setStep("connect");
  }

  function finish(agentName: string) {
    if (finishing.current) return;
    finishing.current = true;
    setFinishingShown(true);
    void finishFirstDay(apiJson, agentName, onFinished);
  }

  async function lookAround() {
    // A failed save still moves on; the server keeps step 2, so a reload opens there.
    await saveFirstDayStep("first-look").catch(() => undefined);
    setStep("first-look");
  }

  const skip = skipAction(mode, startAt, state.flow) === "close" && onClose ? onClose : () => finish(setup?.name ?? "");
  const content = <>
    <FirstDayBackdrop hex={backdropColor(welcoming ? "welcome" : shown, picked, setup)} />
    <header className="first-day-header">
      <InstanceBrand />
      <span className="first-day-user">{username}</span>
      {mode === "layer" ? <button type="button" className="first-day-close" aria-label="Close setup" onClick={onClose}>×</button>
        : onSignOut ? <button type="button" className="dashboard-action first-day-sign-out" onClick={onSignOut}>Sign out</button> : null}
    </header>
    {/* The old step fades out as the new one rises in; the agent portrait travels between them on its shared layout id. */}
    <div className="first-day-content">
      <AnimatePresence mode="popLayout" initial={greeted}>
        {welcoming ? <StepFrame key="welcome" step="welcome" motionProps={WELCOME_FRAME}><WelcomeView name={greetingName(username)} onBegin={begin} hatching={hatching} look={initialLook(current.setup?.character, current.setup?.color)} /></StepFrame>
        : <StepFrame key={shown} step={shown} motionProps={stepTransition(reduced)}>
          {shown === "personalise" || !setup
            ? <PersonaliseStep state={current} username={username} onCreated={created} onLook={look => setPicked(look.color)} />
            : shown === "first-look" && setup.channelId
              ? <FirstLookStep agentName={setup.name} character={setup.character} color={setup.color} channelId={setup.channelId}
                apps={apps} looks={looksAllowed(state.flow)} finishing={finishingShown} onBack={() => setStep("connect")} onChat={() => finish(setup.name)} />
              : <ConnectStep owner={username} agentName={setup.name} character={setup.character} color={setup.color}
                apps={apps} looks={looksAllowed(state.flow)}
                // After onboarding there is no first look to show: Done leaves the way Skip does.
                onDone={looksAllowed(state.flow) ? () => void lookAround() : skip}
                onSkip={skip} finishing={finishingShown}
                onBack={() => setStep("personalise")} />}
        </StepFrame>}
      </AnimatePresence>
    </div>
  </>;

  // "user": under reduced motion Motion also drops transforms and layout moves, so the portrait jumps.
  return <MotionConfig reducedMotion="user"><LayoutGroup id="first-day"><SheetHostContext.Provider value={host}>
    {mode === "layer"
      ? <motion.div ref={rootRef} className="first-day onboarding is-layer" role="dialog" aria-modal="true" aria-label="Set up your agent" onKeyDown={keyDown}
        exit={{ opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }} {...inertWhile(!present)} style={present ? undefined : { pointerEvents: "none" }}>{content}</motion.div>
      : <main ref={rootRef} className="first-day onboarding">{content}</main>}
  </SheetHostContext.Provider></LayoutGroup></MotionConfig>;
}
