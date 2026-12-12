import type { OnboardingApp } from "@nest/schemas";
import { IntegrationLogo } from "../components/IntegrationLogo";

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
};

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
  return <div className="dialog-backdrop" onClick={event => { if (event.target === event.currentTarget && !busy) props.onClose(); }}
    onKeyDown={event => { if (event.key === "Escape" && !busy) props.onClose(); }}>
    <form className="conversation-dialog first-day-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}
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
    </form>
  </div>;
}
