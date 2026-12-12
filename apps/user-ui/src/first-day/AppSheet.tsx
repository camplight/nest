import { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import type { OnboardingApp } from "@nest/schemas";
import { IntegrationLogo } from "../components/IntegrationLogo";
import { isNarrow } from "./ConnectWires";
import { EASE_DRAWER, EASE_OUT } from "./first-day-motion";
import { inertWhile } from "./layer-focus";

export type AppSheetViewProps = {
  agentName: string;
  app: OnboardingApp;
  /** Ticked ability ids. */
  ticked: string[];
  /** The app's toolkits without an ACTIVE connection; when the ticked abilities need one, the primary action signs in. */
  missingToolkits: string[];
  /** A live app can also be disconnected. */
  live: boolean;
  busy: boolean;
  error: string | null;
  onToggle: (abilityId: string) => void;
  onSubmit: () => void;
  onDisconnect: () => void;
  onClose: () => void;
  /** Phones (≤720 px): the sheet slides up from the bottom instead of scaling in from the centre. */
  narrow?: boolean;
  /** Reduced motion: the sheet and its backdrop only fade. */
  reduced?: boolean;
  /** Set while the sheet animates out: inert and click-through, so it never holds focus or blocks the page. */
  exiting?: boolean;
};

type Phase = { opacity?: number; y?: string | number; scale?: number };
type SheetPhases = { initial: Phase; animate: Phase; exit: Phase & { transition: object }; transition: object };

/**
 * Entry and exit for the sheet and its backdrop (emil animate.md: modals and drawers 200–500 ms, exits faster).
 * Desktop: scales in from 0.96 at the centre, 250 ms ease-out; out in 150 ms. Phones: slides up by its own
 * height, 400 ms on the drawer curve; down in 250 ms. Reduced motion: a 150 ms fade in, 100 ms out.
 */
export function sheetMotion(narrow: boolean, reduced: boolean): { backdrop: SheetPhases; panel: SheetPhases } {
  const [enter, leave, ease] = reduced ? [0.15, 0.1, EASE_OUT] : narrow ? [0.4, 0.25, EASE_DRAWER] : [0.25, 0.15, EASE_OUT];
  const backdrop = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0, transition: { duration: leave, ease } }, transition: { duration: enter, ease } };
  const [hidden, shown]: [Phase, Phase] = reduced ? [{ opacity: 0 }, { opacity: 1 }]
    : narrow ? [{ y: "100%" }, { y: 0 }] : [{ opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1 }];
  return { backdrop, panel: { ...backdrop, initial: hidden, animate: shown, exit: { ...hidden, transition: backdrop.exit.transition } } };
}

const toolkitNames: Record<string, string> = { gmail: "Gmail", googledrive: "Drive" };
export const toolkitShortName = (toolkit: string, app: OnboardingApp) => toolkitNames[toolkit] ?? app.name;

/** The toolkits saving these ticks signs in to first, in catalogue order. */
export function signInsNeeded(app: OnboardingApp, ticked: string[], missingToolkits: string[]): string[] {
  const needed = missingToolkits.filter(toolkit => app.abilities.some(ability => ability.toolkit === toolkit && ticked.includes(ability.id)));
  // Nothing ticked on an app that isn't connected: the action still reads as a sign-in, and stays disabled.
  return needed.length || ticked.length || missingToolkits.length < app.toolkits.length ? needed : missingToolkits;
}

function intro(app: OnboardingApp, agentName: string, signIns: string[]) {
  if (!signIns.length) return `Choose what ${agentName} can do in ${app.name}. It works as you.`;
  if (app.id === "loomio") return "Loomio doesn't have a sign-in button for apps. You'll need your API key from loomio.com/profile/api_access. Next, a secure page opens where you paste it, and you're straight back here.";
  if (signIns.length > 1) return `Next, Google's sign-in opens, once for ${signIns.map(toolkit => toolkitShortName(toolkit, app)).join(" and once for ")}. Approve both and you're straight back here.`;
  const name = app.toolkits.length > 1 ? `Google's sign-in for ${toolkitShortName(signIns[0], app)}` : `${app.name}'s own sign-in window`;
  return `Next, ${name} opens. Approve it and you're straight back here.`;
}

/** The "What <name> gets in <app>" sheet: default abilities as checkboxes, then sign in or save. */
export function AppSheetView(props: AppSheetViewProps) {
  const { agentName, app, ticked, missingToolkits, live, busy, error } = props;
  const signIns = signInsNeeded(app, ticked, missingToolkits);
  const signIn = signIns.length > 0;
  const titleId = `first-day-sheet-${app.id}`;
  const { backdrop, panel } = sheetMotion(props.narrow ?? false, props.reduced ?? false);
  return <motion.div className="dialog-backdrop first-day-sheet-backdrop" {...backdrop} {...inertWhile(Boolean(props.exiting))}
    style={props.exiting ? { pointerEvents: "none" } : undefined}
    onClick={event => { if (event.target === event.currentTarget && !busy) props.onClose(); }}
    onKeyDown={event => { if (event.key === "Escape" && !busy) props.onClose(); }}>
    <motion.form className="conversation-dialog first-day-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} {...panel}
      onSubmit={event => { event.preventDefault(); if (!busy && (ticked.length || !signIn)) props.onSubmit(); }}>
      <header>
        <div className="first-day-sheet-title">
          <span className="first-day-app-logos">{app.toolkits.map(toolkit => <IntegrationLogo key={toolkit} toolkit={toolkit} />)}</span>
          <h2 id={titleId}>What {agentName} gets in {app.name}</h2>
        </div>
        <button type="button" className="dialog-close" disabled={busy} onClick={props.onClose}>Close</button>
      </header>
      <p className="first-day-sheet-intro">{intro(app, agentName, signIns)}</p>
      <fieldset className="first-day-abilities" disabled={busy}>
        <legend className="first-day-visually-hidden">Abilities</legend>
        {app.abilities.map((ability, index) => <label key={ability.id} className="first-day-ability">
          <input type="checkbox" autoFocus={index === 0} checked={ticked.includes(ability.id)} onChange={() => props.onToggle(ability.id)} />
          <span>{ability.label}</span>
          {app.toolkits.length > 1 ? <small>{toolkitShortName(ability.toolkit, app)}</small> : null}
        </label>)}
      </fieldset>
      {error ? <p role="alert" className="first-day-sheet-error">{error}</p> : null}
      <div className="first-day-sheet-actions">
        {live ? <button type="button" className="dashboard-action first-day-disconnect" disabled={busy} onClick={props.onDisconnect}>Disconnect</button> : null}
        <button type="button" className="dashboard-action" disabled={busy} onClick={props.onClose}>Not now</button>
        <button type="submit" className="onboarding-primary" disabled={busy || (signIn && !ticked.length)}>
          {busy ? signIn ? "Opening…" : "Saving…" : signIn ? `Continue to ${app.name}` : "Save"}
        </button>
      </div>
    </motion.form>
  </motion.div>;
}

/**
 * Where the sheet renders: the first-day flow's root element. Inside the step, a step still rising in
 * (a transform) would contain the sheet's fixed backdrop; the root isn't transformed, and its Escape and
 * Tab handling find the sheet there.
 */
export const SheetHostContext = createContext<HTMLElement | null>(null);

/** The sheet inside `AnimatePresence`: picks phone or desktop motion when it opens, and goes inert while it leaves. */
export function AppSheet(props: AppSheetViewProps) {
  const present = useIsPresent();
  const reduced = useReducedMotion() ?? false;
  const [narrow] = useState(isNarrow);
  const host = useContext(SheetHostContext);
  const view = <AppSheetView {...props} narrow={narrow} reduced={reduced} exiting={!present} />;
  return host ? createPortal(view, host) : view;
}
