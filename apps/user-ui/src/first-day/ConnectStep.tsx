import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  agentColorHex,
  agentIcon,
  type AgentCharacter,
  type AgentColor,
  type ConnectionGrantSaveResult,
  type OnboardingApp,
  type OnboardingAppId,
} from "@nest/schemas";
import { apiJson, getApiHeaders, readableError } from "../api";
import { IntegrationLogo } from "../components/IntegrationLogo";
import { AppSheet } from "./AppSheet";
import { ConnectWires, isNarrow } from "./ConnectWires";
import { EASE_OUT, introChipDelay, introEnd, INTRO, planIntro, type IntroPlan } from "./first-day-motion";
import { SharedPortrait } from "./LookPickers";
import { loadAppStates } from "./app-states-loader";
import { requestLiveLooks } from "./first-look-state";
import { FINISHING_LABEL } from "./FirstLookStep";
import {
  appChips,
  forgetPending,
  grantTools,
  liveCount,
  readProviderReturn,
  rememberPending,
  startingTicks,
  type AppStates,
  type AppStatus,
  type ProviderReturn,
} from "./connect-state";

export type ConnectStepViewProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  /** The instance's apps, one per configured toolkit, in the server's order. */
  apps: OnboardingApp[];
  /** `null` while the member's connections load. */
  states: AppStates | null;
  bubble: string;
  /** A one-line reason, shown on `noticeApp`'s card, or above the list when no app is named. */
  notice: string | null;
  noticeApp: OnboardingAppId | null;
  busy: boolean;
  /** The app that went live a moment ago: its wire draws in, the avatar wiggles and its new chips pop in. */
  justConnected?: OnboardingAppId | null;
  onOpen: (app: OnboardingAppId) => void;
  /** "See what <name> found": on to the first look. With `closes`, "Done" instead. */
  onDone: () => void;
  /** After onboarding there is no first look: the primary button reads "Done" and closes the layer. */
  closes?: boolean;
  /** "Skip for now": finishes onboarding, or just closes a Connect your apps re-entry. */
  onSkip: () => void;
  /** While a skip finishes onboarding and sets up the starter canvas: Skip for now says so and can't be pressed again. */
  finishing?: boolean;
  onReload: () => void;
  /** Back to step 1, to change the agent's look (its name stays). */
  onBack?: () => void;
};

const QUIET_LINE = "I can't see any of your stuff yet. Plug something in?";
const SOME_LINE = "Plug in anything else you use, or carry on when you're ready.";
/** How long an app counts as just connected: covers the wire draw-in, the wiggle and the chip pop. */
const JUST_CONNECTED_MS = 1000;
/** Start offsets for new chips; the gaps shrink so the group reads as one wave (emil animate recipes, stagger). */
const CHIP_DELAYS_MS = [0, 50, 90, 120, 140, 150];
/** One wiggle: scale and rotate, ease-in-out between keyframes (moving on screen), 520 ms in all. */
const WIGGLE_KEYFRAMES: Keyframe[] = [
  { transform: "scale(1) rotate(0deg)", easing: "cubic-bezier(0.77, 0, 0.175, 1)" },
  { transform: "scale(1.06) rotate(-5deg)", easing: "cubic-bezier(0.77, 0, 0.175, 1)", offset: 0.3 },
  { transform: "scale(1.04) rotate(4deg)", easing: "cubic-bezier(0.77, 0, 0.175, 1)", offset: 0.62 },
  { transform: "scale(1) rotate(0deg)" },
];
const WIGGLE_MS = 520;
/** With wires, the wiggle lands as the new wire reaches the avatar (its draw-in lasts 480 ms). */
const WIGGLE_WIRED_DELAY_MS = 360;

function cardStatus(status: AppStatus | undefined): string {
  switch (status?.state) {
    case undefined: return "Checking…";
    case "unavailable": return "Not available yet";
    case "live": return "● live";
    case "connected-ungranted": return "Connected · choose abilities";
    default: return "Connect";
  }
}

/** Disconnecting revokes the member's connection itself, so every agent and project loses the app. */
export function disconnectQuestion(appName: string): string {
  return `Disconnect ${appName}? This removes it for all your agents and projects.`;
}

/** A chip pops in only if it mounts while its app is new; chips already showing never replay. */
function Chip({ id, text, entering, delay, mounted }: { id: string; text: string; entering: boolean; delay: number; mounted: Set<string> }) {
  const [enter, setEnter] = useState(entering);
  useEffect(() => {
    mounted.add(id);
    return () => { mounted.delete(id); };
  }, [id, mounted]);
  return <li className={enter ? "is-entering" : undefined} style={enter ? { "--chip-delay": `${delay}ms` } as CSSProperties : undefined}
    onAnimationEnd={() => setEnter(false)}>{text}</li>;
}

type ConnectBodyProps = Pick<ConnectStepViewProps, "agentName" | "character" | "color" | "apps" | "states" | "bubble" | "notice" | "noticeApp" | "busy" | "onOpen"> & {
  shown: AppStates | null;
  justConnected: OnboardingAppId | null;
};

/** The cards, the agent and the wires between them; holds the refs and motion, so `ConnectStepView` itself calls no hooks. */
function ConnectBody({ agentName, character, color, apps, states, shown, bubble, notice, noticeApp, busy, justConnected, onOpen }: ConnectBodyProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const wiggleRef = useRef<HTMLSpanElement>(null);
  const cardRefs = useRef(new Map<OnboardingAppId, HTMLElement>());
  // One ref callback per card for the component's life: an inline callback would detach and re-attach every card on each render.
  const cardSetters = useRef(new Map<OnboardingAppId, (node: HTMLButtonElement | null) => void>());
  const cardRef = (id: OnboardingAppId) => {
    let setter = cardSetters.current.get(id);
    if (!setter) {
      setter = node => { if (node) cardRefs.current.set(id, node); else cardRefs.current.delete(id); };
      cardSetters.current.set(id, setter);
    }
    return setter;
  };
  // Chips on screen, so entrance delays count only the chips that actually mount fresh.
  const mountedChips = useRef(new Set<string>());
  const reduceMotion = useReducedMotion();
  // The opening, planned once, on the first render with connections: what is already live flows into the agent.
  const firstRender = useRef(typeof performance === "undefined" ? 0 : performance.now());
  const introPlan = useRef<IntroPlan | null | undefined>(undefined);
  if (introPlan.current === undefined && shown) {
    const live = apps.filter(app => shown[app.id]?.state === "live").map(app => app.id);
    introPlan.current = typeof window === "undefined" ? null : planIntro(live, performance.now() - firstRender.current, Boolean(reduceMotion));
  }
  const [introOver, setIntroOver] = useState(false);
  const intro = introOver ? null : introPlan.current ?? null;
  useEffect(() => {
    if (!intro) return;
    // The agent wiggles as the last wire lands; then the wires switch to their pulses.
    const node = wiggleRef.current;
    const wiggle = node && typeof node.animate === "function"
      ? node.animate(WIGGLE_KEYFRAMES, { duration: WIGGLE_MS, delay: isNarrow() ? INTRO.minStartMs : introEnd(intro) - INTRO.drawMs / 4 }) : null;
    const timer = window.setTimeout(() => setIntroOver(true), introEnd(intro) + 50);
    return () => { window.clearTimeout(timer); wiggle?.cancel(); };
  }, [intro]);
  useEffect(() => {
    const node = wiggleRef.current;
    if (!justConnected || reduceMotion || !node || typeof node.animate !== "function") return;
    const animation = node.animate(WIGGLE_KEYFRAMES, { duration: WIGGLE_MS, delay: isNarrow() ? 0 : WIGGLE_WIRED_DELAY_MS });
    return () => animation.cancel();
  }, [justConnected, reduceMotion]);
  const chips = shown ? appChips(apps, shown) : [];
  let entering = 0;
  const introChips = new Map<string, number>();
  return <div className="first-day-connect-body" ref={containerRef}>
    <div className="first-day-agent" style={{ "--agent": color ? agentColorHex(color) : "var(--nest-accent)" } as CSSProperties}>
      {/* The wires aim at the outer anchor, which nothing ever transforms: the portrait arrives from step 1 on its
          shared layout id, moved by transforms, and the inner span runs the wiggle, so a measure taken mid-wiggle
          would otherwise skew the wire ends. */}
      <span className="first-day-avatar" ref={anchorRef}>
        <span className="first-day-wiggle" ref={wiggleRef}>
          <SharedPortrait step="connect" icon={agentIcon(character, color)} name={character} imageSize={136} />
        </span>
      </span>
      <p className="first-day-bubble" role="status">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span key={bubble} className="first-day-bubble-text" initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reduceMotion ? 0 : 0.2, ease: EASE_OUT } }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.15, ease: EASE_OUT } }}>{bubble}</motion.span>
        </AnimatePresence>
      </p>
      <ul className="first-day-chips" aria-label={`What ${agentName} can do`}>
        {chips.length ? chips.map(({ app, chip }) => {
          const id = `${app}:${chip}`;
          const mounted = mountedChips.current.has(id);
          // Under reduced motion nothing pops, so no chip carries the entrance class.
          const fresh = app === justConnected && !reduceMotion && !mounted;
          const introIndex = intro && !mounted && app !== justConnected ? intro.order.indexOf(app) : -1;
          if (introIndex >= 0) {
            const nth = introChips.get(app) ?? 0;
            introChips.set(app, nth + 1);
            return <Chip key={id} id={id} text={chip} entering mounted={mountedChips.current} delay={introChipDelay(intro!, introIndex, nth)} />;
          }
          return <Chip key={id} id={id} text={chip} entering={fresh} mounted={mountedChips.current}
            delay={fresh ? CHIP_DELAYS_MS[Math.min(entering++, CHIP_DELAYS_MS.length - 1)] : 0} />;
        }) : <li className="is-empty">New abilities show up here</li>}
      </ul>
    </div>
    <ul className="first-day-apps">
      {apps.map((app, index) => {
        const status = states?.[app.id];
        const state = status?.state;
        return <li key={app.id} data-app={app.id} className={`first-day-app is-${state ?? "loading"}`} style={{ "--card-index": index } as CSSProperties}>
          <button type="button" className="dashboard-card" disabled={busy || !status || state === "unavailable"} onClick={() => onOpen(app.id)}
            ref={cardRef(app.id)}>
            <span className="first-day-app-logos"><IntegrationLogo toolkit={app.id} /></span>
            <span className="first-day-app-name"><strong>{app.name}</strong><small>{app.subtitle}</small></span>
            <span className="first-day-app-status">{cardStatus(status)}</span>
          </button>
          {notice && noticeApp === app.id ? <p role="alert" className="first-day-app-notice">{notice}</p> : null}
        </li>;
      })}
    </ul>
    {/* Last, so its after-render measure runs once the cards' refs are attached; CSS keeps it behind them. */}
    <ConnectWires apps={apps} states={states} color={color ?? null} containerRef={containerRef}
      cardRefs={cardRefs} avatarRef={anchorRef} justConnected={justConnected} intro={intro} />
  </div>;
}

export function ConnectStepView(props: ConnectStepViewProps) {
  const { agentName, apps, states, notice, noticeApp, busy } = props;
  // Only the cards on screen count, whatever else `states` holds.
  const shown = states && Object.fromEntries(apps.filter(app => states[app.id]).map(app => [app.id, states[app.id]])) as AppStates;
  const general = notice && !(noticeApp && apps.some(app => app.id === noticeApp)) ? notice : null;
  return <section className="first-day-step first-day-connect" aria-labelledby="first-day-connect-title">
    {props.onBack ? <button type="button" className="first-day-back" onClick={props.onBack}>
      <span aria-hidden="true">←</span> Back<span className="first-day-visually-hidden"> to {agentName}&apos;s look</span>
    </button> : null}
    <div className="onboarding-heading">
      <h1 id="first-day-connect-title" tabIndex={-1}>Plug {agentName} into your world</h1>
      <p>Every app you connect gives {agentName} new abilities. It works as you.</p>
    </div>
    {general ? <div role="alert" className="onboarding-notice first-day-error">{general}{" "}
      {!states ? <button type="button" className="dashboard-action" disabled={busy} onClick={props.onReload}>Try again</button> : null}</div> : null}
    <ConnectBody agentName={agentName} character={props.character} color={props.color} apps={apps} states={states} shown={shown}
      bubble={props.bubble} notice={notice} noticeApp={noticeApp} busy={busy} justConnected={props.justConnected ?? null} onOpen={props.onOpen} />
    <div className="first-day-connect-footer">
      <button type="button" className="first-day-skip" disabled={Boolean(props.finishing)} aria-busy={props.finishing || undefined} onClick={props.onSkip}>
        {props.finishing ? FINISHING_LABEL : "Skip for now"}
      </button>
      {/* Empty until the states load, so it never counts cards that aren't there yet. */}
      <span className="first-day-counter" role="status">{shown ? `${liveCount(shown)} of ${apps.length} apps plugged in` : null}</span>
      <button type="button" className="onboarding-primary" disabled={busy} onClick={props.onDone}>{props.closes ? "Done" : `See what ${agentName} found →`}</button>
    </div>
  </section>;
}

type Sheet = { app: OnboardingAppId; ticked: string[]; error: string | null };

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
  /** The instance's apps (`loadOnboardingApps`); `null` while they load. */
  apps: OnboardingApp[] | null;
  /** Whether connecting starts the agent's first look at each live app; false once onboarding has finished. */
  looks: boolean;
  /** On to the first look (which loads the app states itself); without `looks`, closes the layer. */
  onDone: () => void;
  onSkip: () => void;
  /** While a skip finishes onboarding. */
  finishing?: boolean;
  onBack?: () => void;
};

/** Step 2, stateful: loads the member's connections and this agent's grants, signs in, saves abilities and handles the provider return. */
export function ConnectStep({ owner, agentName, character, color, apps: loadedApps, looks, onDone, onSkip, finishing, onBack }: ConnectStepProps) {
  // Until the apps load there are no cards; the step shows its loading state.
  const apps = loadedApps ?? [];
  const [states, setStates] = useState<AppStates | null>(null);
  const [bubble, setBubble] = useState(QUIET_LINE);
  const [notice, setNotice] = useState<{ app: OnboardingAppId | null; text: string } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [justConnected, setJustConnected] = useState<OnboardingAppId | null>(null);
  // The last loaded states, read across awaits to tell when an app goes live.
  const latest = useRef<AppStates | null>(null);
  const started = useRef(false);
  // Set once the page is leaving for a provider sign-in; the controls stay disabled until it goes.
  const leaving = useRef(false);
  const grantsPath = `/api/integrations/agents/${encodeURIComponent(agentName)}/grants`;

  useEffect(() => {
    if (!justConnected) return;
    // Another app going live first replaces this timer through the cleanup.
    const timer = window.setTimeout(() => setJustConnected(null), JUST_CONNECTED_MS);
    return () => window.clearTimeout(timer);
  }, [justConnected]);

  /** Loads the states; with `connecting`, marks that app just connected if this load is the one that turns it live. */
  async function load(connecting?: OnboardingAppId): Promise<AppStates> {
    const next = await loadAppStates(apps, agentName);
    const before = latest.current;
    latest.current = next;
    setStates(next);
    // Set in the same tick as the states, so the new chips mount already marked.
    if (connecting && before?.[connecting]?.state !== "live" && next[connecting]?.state === "live") setJustConnected(connecting);
    return next;
  }

  /** Saves the ticked abilities on the app's connection, which holds `held` now; resolves to the app access error, if any. */
  async function saveGrants(app: OnboardingApp, connectionId: string, held: string[], abilityIds: string[]) {
    const result = await apiJson<ConnectionGrantSaveResult>(`${grantsPath}/${encodeURIComponent(connectionId)}`, {
      method: "PUT", headers: getApiHeaders(),
      body: JSON.stringify({ tools: grantTools(app, abilityIds, held) }),
    });
    return result.appAccess?.error ?? null;
  }

  /** Signs in to the app's toolkit: notes the pending return, then leaves for the provider's page. */
  async function signIn(app: OnboardingApp, abilityIds: string[]) {
    rememberPending(owner, app.id, abilityIds);
    try {
      const result = await apiJson<{ redirectUrl: string }>("/api/integrations/connections/link", {
        method: "POST", headers: getApiHeaders(), body: JSON.stringify({ toolkit: app.id }),
      });
      const target = safeRedirect(result.redirectUrl);
      leaving.current = true;
      window.location.assign(target);
    } catch (failure) {
      forgetPending(owner);
      throw failure;
    }
  }

  /** The app's abilities were saved: once it is live, the agent starts its first look at it (a failed request never blocks connecting). */
  function connectedNow(app: OnboardingApp, next: AppStates, appAccessError: string | null) {
    if (next[app.id]?.state === "live") setBubble(app.connectedLine);
    if (looks) void requestLiveLooks(apiJson, agentName, [app], next);
    setNotice(appAccessError ? { app: app.id, text: `Saved, but app access didn't turn on: ${appAccessError}` } : null);
  }

  /** After a provider sign-in: saves the noted abilities on the new connection, then goes live. */
  async function finishReturn(back: ProviderReturn, loaded: AppStates) {
    const app = apps.find(candidate => candidate.id === back.app);
    if (!app) return;
    if (back.outcome === "cancelled") { setNotice({ app: app.id, text: "Sign-in was cancelled. Try again." }); return; }
    const status = loaded[app.id];
    if (!status?.connectionId) { setNotice({ app: app.id, text: "The sign-in didn't finish. Try again." }); return; }
    const appAccessError = await saveGrants(app, status.connectionId, status.grants, back.abilityIds);
    connectedNow(app, await load(app.id), appAccessError);
  }

  async function start() {
    setBusy(true);
    try {
      const back = readProviderReturn(owner, new URL(window.location.href), apps);
      if (back) cleanReturnUrl();
      const loaded = await load();
      // Apps already live (an earlier session, Finish setup, connected in settings) get their look too.
      if (looks) void requestLiveLooks(apiJson, agentName, apps, loaded);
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
    // Once the apps are in, and once per mount, including StrictMode's second effect run: the pending note is read only once.
    if (!loadedApps || started.current) return;
    started.current = true;
    void start();
  }, [loadedApps]);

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
      if (!status.connectionId) { await signIn(app, sheet.ticked); return; }
      const appAccessError = await saveGrants(app, status.connectionId, status.grants, sheet.ticked);
      const next = await load(app.id);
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
      if (status.connectionId)
        await apiJson(`/api/integrations/connections/${encodeURIComponent(status.connectionId)}/revoke`, { method: "POST", headers: getApiHeaders(), body: "{}" });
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
      notice={notice?.text ?? null} noticeApp={notice?.app ?? null} busy={busy} justConnected={justConnected} closes={!looks}
      onOpen={open} onDone={onDone} onSkip={onSkip} finishing={finishing} onBack={onBack} onReload={() => { setNotice(null); setBusy(true); void load().catch(failure =>
        setNotice({ app: null, text: readableError(failure, "Your apps can't be checked right now. Try again.") })).finally(() => setBusy(false)); }} />
    <AnimatePresence>{sheet && sheetApp && sheetStatus ? <AppSheet key={sheetApp.id} agentName={agentName} app={sheetApp} ticked={sheet.ticked}
      needsSignIn={!sheetStatus.connectionId} live={sheetStatus.state === "live"} busy={busy} error={sheet.error}
      onToggle={id => setSheet(current => current && { ...current, error: null,
        ticked: current.ticked.includes(id) ? current.ticked.filter(tick => tick !== id) : [...current.ticked, id] })}
      onSubmit={() => void submit()} onDisconnect={() => void disconnect()} onClose={() => setSheet(null)} /> : null}</AnimatePresence>
  </>;
}
