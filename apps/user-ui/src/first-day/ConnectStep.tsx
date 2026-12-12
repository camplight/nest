import { useEffect, useRef, useState } from "react";
import {
  ONBOARDING_APPS,
  agentIcon,
  type AgentCharacter,
  type AgentColor,
  type ConnectionGrantSaveResult,
  type OnboardingApp,
  type OnboardingAppId,
} from "@nest/schemas";
import { apiJson, getApiHeaders, readableError } from "../api";
import { avatarSource } from "../components/AgentAvatar";
import { IntegrationLogo } from "../components/IntegrationLogo";
import { AppSheetView, toolkitShortName } from "./AppSheet";
import {
  abilityChips,
  appStates,
  forgetPending,
  grantTools,
  liveWeight,
  readProviderReturn,
  rememberPending,
  startingTicks,
  toolkitToLink,
  type AppStates,
  type AppStatus,
  type ConnectionRow,
  type GrantRow,
  type ProviderReturn,
} from "./connect-state";

export type ConnectStepViewProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  /** The instance's enabled apps, in catalogue order. */
  apps: OnboardingApp[];
  /** `null` while the member's connections load. */
  states: AppStates | null;
  bubble: string;
  /** A one-line reason, shown on `noticeApp`'s card, or above the list when no app is named. */
  notice: string | null;
  noticeApp: OnboardingAppId | null;
  busy: boolean;
  onOpen: (app: OnboardingAppId) => void;
  onDone: () => void;
  /** "Skip for now", when it differs from finishing (a Connect your apps re-entry just closes). */
  onSkip?: () => void;
  onReload: () => void;
};

const QUIET_LINE = "I can't see any of your stuff yet. Plug something in?";
const SOME_LINE = "Plug in anything else you use, or carry on when you're ready.";

function cardStatus(app: OnboardingApp, status: AppStatus | undefined): string {
  switch (status?.state) {
    case undefined: return "Checking…";
    case "unavailable": return "Not available yet";
    case "live": return "● live";
    case "partial": return `${status.missingToolkits.map(toolkit => toolkitShortName(toolkit, app)).join(" and ")} still needs a sign-in`;
    case "connected-ungranted": return "Connected · choose abilities";
    default: return "Connect";
  }
}

/** Disconnecting revokes the member's connection itself, so every agent and project loses the app. */
export function disconnectQuestion(appName: string): string {
  return `Disconnect ${appName}? This removes it for all your agents and projects.`;
}

export function ConnectStepView(props: ConnectStepViewProps) {
  const { agentName, character, color, apps, states, bubble, notice, noticeApp, busy } = props;
  const total = apps.reduce((sum, app) => sum + app.weight, 0);
  // Only the cards on screen count, whatever else `states` holds.
  const shown = states && Object.fromEntries(apps.filter(app => states[app.id]).map(app => [app.id, states[app.id]])) as AppStates;
  const plugged = shown ? liveWeight(shown) : 0;
  const chips = shown ? abilityChips(shown) : [];
  const general = notice && !(noticeApp && apps.some(app => app.id === noticeApp)) ? notice : null;
  return <section className="first-day-step first-day-connect" aria-labelledby="first-day-connect-title">
    <div className="onboarding-heading">
      <h1 id="first-day-connect-title" tabIndex={-1}>Plug {agentName} into your world</h1>
      <p>Every app you connect gives {agentName} new abilities. It works as you.</p>
    </div>
    {general ? <div role="alert" className="onboarding-notice first-day-error">{general}{" "}
      {!states ? <button type="button" className="dashboard-action" disabled={busy} onClick={props.onReload}>Try again</button> : null}</div> : null}
    <div className="first-day-connect-body">
      <div className="first-day-agent">
        <span className="agent-portrait" aria-hidden="true">
          <img src={`${import.meta.env.BASE_URL}${avatarSource(agentIcon(character, color), character)}`} width={136} height={136} alt="" decoding="async" />
        </span>
        <p className="first-day-bubble" role="status">{bubble}</p>
        <ul className="first-day-chips" aria-label={`What ${agentName} can do`}>
          {chips.length ? chips.map(chip => <li key={chip}>{chip}</li>) : <li className="is-empty">New abilities show up here</li>}
        </ul>
      </div>
      <ul className="first-day-apps">
        {apps.map(app => {
          const status = states?.[app.id];
          const state = status?.state;
          return <li key={app.id} data-app={app.id} className={`first-day-app is-${state ?? "loading"}`}>
            <button type="button" className="dashboard-card" disabled={busy || !status || state === "unavailable"} onClick={() => props.onOpen(app.id)}>
              <span className="first-day-app-logos">{app.toolkits.map(toolkit => <IntegrationLogo key={toolkit} toolkit={toolkit} />)}</span>
              <span className="first-day-app-name"><strong>{app.name}</strong><small>{app.subtitle}</small></span>
              <span className="first-day-app-status">{cardStatus(app, status)}</span>
            </button>
            {notice && noticeApp === app.id ? <p role="alert" className="first-day-app-notice">{notice}</p> : null}
          </li>;
        })}
      </ul>
    </div>
    <div className="first-day-connect-footer">
      <button type="button" className="first-day-skip" onClick={props.onSkip ?? props.onDone}>Skip for now</button>
      <span className="first-day-counter" role="status">{`${plugged} of ${total} tools plugged in`}</span>
      <button type="button" className="onboarding-primary" onClick={props.onDone}>See what {agentName} found →</button>
    </div>
  </section>;
}

type Sheet = { app: OnboardingAppId; ticked: string[]; error: string | null };

async function allPages<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  // A bounded walk: the catalogue starts with what can be connected, so a few pages cover it.
  for (let page = 0; page < 20; page++) {
    const separator = path.includes("?") ? "&" : "?";
    const result: { items: T[]; nextCursor: string | null } = await apiJson(path + (cursor ? `${separator}cursor=${encodeURIComponent(cursor)}` : ""));
    items.push(...result.items);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return items;
}

function safeRedirect(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw Error("Invalid connection URL");
  return url.toString();
}

/** Removes the provider's return parameters, so a reload doesn't replay the return. */
function cleanReturnUrl() {
  const clean = new URL(window.location.href);
  clean.searchParams.delete("status");
  clean.searchParams.delete("connected_account_id");
  if (clean.href !== window.location.href) window.history.replaceState(null, "", clean);
}

export type ConnectStepProps = {
  /** Who started a sign-in; a return for anyone else in this tab is ignored. */
  owner: string;
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  /** The instance's enabled app ids (`flow.apps`). */
  appIds: OnboardingAppId[];
  onDone: () => void;
  onSkip?: () => void;
};

/** Step 2, stateful: loads the member's connections and this agent's grants, signs in, saves abilities and handles the provider return. */
export function ConnectStep({ owner, agentName, character, color, appIds, onDone, onSkip }: ConnectStepProps) {
  const apps = ONBOARDING_APPS.filter(app => appIds.includes(app.id));
  const [states, setStates] = useState<AppStates | null>(null);
  const [bubble, setBubble] = useState(QUIET_LINE);
  const [notice, setNotice] = useState<{ app: OnboardingAppId | null; text: string } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  // Set once the page is leaving for a provider sign-in; the controls stay disabled until it goes.
  const leaving = useRef(false);
  const grantsPath = `/api/integrations/agents/${encodeURIComponent(agentName)}/grants`;

  async function load(): Promise<AppStates> {
    const [toolkits, connections, grants] = await Promise.all([
      allPages<{ slug: string; connectable: boolean }>("/api/integrations/toolkits"),
      allPages<ConnectionRow>("/api/integrations/connections"),
      apiJson<GrantRow[]>(grantsPath),
    ]);
    const connectable = new Set(toolkits.filter(kit => kit.connectable).map(kit => kit.slug));
    const next = appStates(apps, connections, grants, connectable);
    setStates(next);
    return next;
  }

  async function saveGrants(app: OnboardingApp, status: AppStatus, abilityIds: string[], toolkits: string[]) {
    let appAccessError: string | null = null;
    for (const toolkit of toolkits) {
      const id = status.connections[toolkit];
      if (!id) continue;
      const result = await apiJson<ConnectionGrantSaveResult>(`${grantsPath}/${encodeURIComponent(id)}`, {
        method: "PUT", headers: getApiHeaders(),
        body: JSON.stringify({ tools: grantTools(app, toolkit, abilityIds, status.grants[toolkit] ?? []) }),
      });
      appAccessError ??= result.appAccess?.error ?? null;
    }
    return appAccessError;
  }

  /** Signs in to `toolkit`: notes the pending return, then leaves for the provider's page. */
  async function signIn(app: OnboardingApp, toolkit: string, abilityIds: string[]) {
    rememberPending(owner, app.id, toolkit, abilityIds);
    try {
      const result = await apiJson<{ redirectUrl: string }>("/api/integrations/connections/link", {
        method: "POST", headers: getApiHeaders(), body: JSON.stringify({ toolkit }),
      });
      const target = safeRedirect(result.redirectUrl);
      leaving.current = true;
      window.location.assign(target);
    } catch (failure) {
      forgetPending(owner);
      throw failure;
    }
  }

  function connectedNow(app: OnboardingApp, next: AppStates, appAccessError: string | null) {
    if (next[app.id]?.state === "live") setBubble(app.connectedLine);
    setNotice(appAccessError ? { app: app.id, text: `Saved, but app access didn't turn on: ${appAccessError}` } : null);
  }

  /** After a provider sign-in: saves the noted abilities on that connection, then signs in to Drive or goes live. */
  async function finishReturn(back: ProviderReturn, loaded: AppStates) {
    const app = apps.find(candidate => candidate.id === back.app);
    if (!app) return;
    if (back.outcome === "cancelled") { setNotice({ app: app.id, text: "Sign-in was cancelled. Try again." }); return; }
    const status = loaded[app.id];
    if (!status?.connections[back.toolkit]) { setNotice({ app: app.id, text: "The sign-in didn't finish. Try again." }); return; }
    const appAccessError = await saveGrants(app, status, back.abilityIds, [back.toolkit]);
    const next = await load();
    const nextToolkit = toolkitToLink(app, next[app.id], back.abilityIds);
    // Gmail + Drive is one guided sequence: the second sign-in starts straight away.
    if (nextToolkit) await signIn(app, nextToolkit, back.abilityIds);
    else connectedNow(app, next, appAccessError);
  }

  async function start() {
    setBusy(true);
    try {
      const back = readProviderReturn(owner, new URL(window.location.href));
      if (back) cleanReturnUrl();
      const loaded = await load();
      if (back) {
        await finishReturn(back, loaded).catch(failure =>
          setNotice({ app: back.app, text: readableError(failure, "Something went wrong. Try again.") }));
      } else {
        if (apps.some(app => loaded[app.id]?.state === "live")) setBubble(SOME_LINE);
        // A connection that came back without its note (new tab, cleared storage) asks for its abilities.
        const waiting = apps.find(app => loaded[app.id]?.state === "connected-ungranted");
        if (waiting) setSheet({ app: waiting.id, ticked: startingTicks(waiting, loaded[waiting.id]), error: null });
      }
    } catch (failure) {
      setNotice({ app: null, text: readableError(failure, "Your apps can't be checked right now. Try again.") });
    } finally {
      if (!leaving.current) setBusy(false);
    }
  }

  useEffect(() => {
    // Once per mount, including StrictMode's second effect run: the pending note is read only once.
    if (started.current) return;
    started.current = true;
    void start();
  }, []);

  function open(appId: OnboardingAppId) {
    const app = apps.find(candidate => candidate.id === appId);
    if (!app || !states) return;
    setNotice(null);
    setSheet({ app: appId, ticked: startingTicks(app, states[appId]), error: null });
  }

  async function submit() {
    const app = sheet && apps.find(candidate => candidate.id === sheet.app);
    const status = app && states?.[app.id];
    if (!sheet || !app || !status || busy) return;
    setBusy(true);
    try {
      // Abilities on toolkits that are already connected are saved first, so a second sign-in keeps them.
      const appAccessError = await saveGrants(app, status, sheet.ticked, Object.keys(status.connections));
      const toolkit = toolkitToLink(app, status, sheet.ticked);
      if (toolkit) { await signIn(app, toolkit, sheet.ticked); return; }
      const next = await load();
      setSheet(null);
      connectedNow(app, next, appAccessError);
    } catch (failure) {
      setSheet(current => current && { ...current, error: readableError(failure, "Something went wrong. Try again.") });
    } finally {
      if (!leaving.current) setBusy(false);
    }
  }

  async function disconnect() {
    const app = sheet && apps.find(candidate => candidate.id === sheet.app);
    const status = app && states?.[app.id];
    if (!app || !status || busy) return;
    if (!window.confirm(disconnectQuestion(app.name))) return;
    setBusy(true);
    try {
      for (const id of Object.values(status.connections))
        await apiJson(`/api/integrations/connections/${encodeURIComponent(id)}/revoke`, { method: "POST", headers: getApiHeaders(), body: "{}" });
      const next = await load();
      setSheet(null);
      setNotice(null);
      if (!apps.some(candidate => next[candidate.id]?.state === "live")) setBubble(QUIET_LINE);
    } catch (failure) {
      setSheet(current => current && { ...current, error: readableError(failure, "Something went wrong. Try again.") });
    } finally {
      setBusy(false);
    }
  }

  const sheetApp = sheet && apps.find(candidate => candidate.id === sheet.app);
  const sheetStatus = sheetApp && states?.[sheetApp.id];
  return <>
    <ConnectStepView agentName={agentName} character={character} color={color} apps={apps} states={states} bubble={bubble}
      notice={notice?.text ?? null} noticeApp={notice?.app ?? null} busy={busy}
      onOpen={open} onDone={onDone} onSkip={onSkip} onReload={() => { setNotice(null); setBusy(true); void load().catch(failure =>
        setNotice({ app: null, text: readableError(failure, "Your apps can't be checked right now. Try again.") })).finally(() => setBusy(false)); }} />
    {sheet && sheetApp && sheetStatus ? <AppSheetView agentName={agentName} app={sheetApp} ticked={sheet.ticked}
      missingToolkits={sheetStatus.missingToolkits} live={sheetStatus.state === "live"} busy={busy} error={sheet.error}
      onToggle={id => setSheet(current => current && { ...current, error: null,
        ticked: current.ticked.includes(id) ? current.ticked.filter(tick => tick !== id) : [...current.ticked, id] })}
      onSubmit={() => void submit()} onDisconnect={() => void disconnect()} onClose={() => setSheet(null)} /> : null}
  </>;
}
