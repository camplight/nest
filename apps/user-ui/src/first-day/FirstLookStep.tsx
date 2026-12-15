import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  agentColorHex,
  agentIcon,
  type AgentCharacter,
  type AgentColor,
  type OnboardingApp,
  type OnboardingAppId,
} from "@nest/schemas";
import { apiErrorStatus, apiJson, getApiHeaders, readableError } from "../api";
import { IntegrationLogo } from "../components/IntegrationLogo";
import { serverClock } from "../server-clock";
import type { EventRow } from "../types";
import { loadAppStates } from "./app-states-loader";
import {
  FIRST_LOOK_POLL_MS,
  appLooks,
  firstLookTurnsPath,
  looksDone,
  requestLook,
  type AppLook,
  type LookRequest,
} from "./first-look-state";
import type { AppStates } from "./connect-state";
import { SharedPortrait } from "./LookPickers";
import { RoutinesPanel } from "./RoutinesPanel";

type Looks = Partial<Record<OnboardingAppId, AppLook>>;

export type FirstLookStepViewProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  /** The instance's apps that are live, in the server's order; empty shows the nothing-plugged-in card. */
  live: OnboardingApp[];
  /** While the app states load or the looks are requested: no cards yet, so the empty state never flashes. */
  loading?: boolean;
  /** Each live app's look. An app without one (its request failed) gets no card, so nothing claims a look that isn't running. */
  looks: Looks;
  error: string | null;
  /** Offered with `error` when a look couldn't be requested. */
  onRetry?: () => void;
  /** While a question or the plan request posts. */
  busy: boolean;
  /** While finishing sets up the starter canvas: Start chatting says so and can't be pressed again. */
  finishing?: boolean;
  /** The routines panel (it draws its own side column), or null. */
  routines: ReactNode;
  onAsk: (text: string) => void;
  onPlan: () => void;
  onPlugIn: () => void;
  onBack: () => void;
  onChat: () => void;
};

const TIMEOUT_LINE = "Still looking. I'll start a chat about anything I find.";
const PLAN_TEXT = "Help me plan my first week.";
/** What a finishing control says while the starter canvas is built (shared with step 2's Skip for now). */
export const FINISHING_LABEL = "Setting up your canvas…";

/** A done app's card: its finding's headline and detail, or that there is nothing to report. Text only. */
function FindingCard({ app, look, index }: { app: OnboardingApp; look: Extract<AppLook, { state: "found" | "done" }>; index: number }) {
  return <li className="first-day-finding dashboard-card" data-app={app.id} style={{ "--card-index": index } as CSSProperties}>
    <span className="first-day-app-logos"><IntegrationLogo toolkit={app.id} /></span>
    <div className="first-day-finding-text">
      <strong>{look.state === "found" ? look.finding.headline : `Nothing to report from ${app.name}`}</strong>
      {look.state === "found" && look.finding.detail ? <p>{look.finding.detail}</p> : null}
    </div>
  </li>;
}

function Placeholder({ app, index, patient }: { app: OnboardingApp; index: number; patient: boolean }) {
  return <li className={`first-day-finding dashboard-card is-placeholder${patient ? " is-patient" : ""}`} data-app={app.id} aria-busy={!patient}
    style={{ "--card-index": index } as CSSProperties}>
    <span className="first-day-app-logos"><IntegrationLogo toolkit={app.id} /></span>
    <div className="first-day-finding-text">
      <p className="first-day-finding-looking">{patient ? TIMEOUT_LINE : `Looking through ${app.name}…`}</p>
      {patient ? null : <span className="first-day-finding-bars" aria-hidden="true"><span /><span /></span>}
    </div>
  </li>;
}

function cards(props: FirstLookStepViewProps): ReactNode[] {
  const { live, looks } = props;
  if (props.loading) return [];
  if (!live.length) {
    return [<li key="empty" className="first-day-finding dashboard-card is-empty" style={{ "--card-index": 0 } as CSSProperties}>
      <div className="first-day-finding-text">
        <strong>Nothing plugged in yet, so nothing to look at</strong>
        <p>I can still help you write, plan and think. But I&apos;m much more useful once I can see your inbox, cards and meetings.</p>
        <div className="first-day-finding-buttons">
          <button type="button" className="dashboard-action" onClick={props.onPlugIn}>Plug something in</button>
          <button type="button" className="dashboard-action" disabled={props.busy} onClick={props.onPlan}>Help me plan my first week</button>
        </div>
      </div>
    </li>];
  }
  return live.flatMap((app, index) => {
    const look = looks[app.id];
    if (!look) return [];
    return look.state === "pending" ? [<Placeholder key={`looking-${app.id}`} app={app} index={index} patient={look.patient} />]
      : [<FindingCard key={`found-${app.id}`} app={app} look={look} index={index} />];
  });
}

/** Step 3: what the agent found in the connected apps, as cards, with the routines beside them. Calls no hooks. */
export function FirstLookStepView(props: FirstLookStepViewProps) {
  const { agentName, character, color, error, busy, routines } = props;
  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("ask") ?? "").trim();
    if (text) props.onAsk(text);
  }
  return <section className="first-day-step first-day-look" aria-labelledby="first-day-look-title"
    style={{ "--agent": color ? agentColorHex(color) : "var(--nest-accent)" } as CSSProperties}>
    <div className="first-day-look-header">
      <span className="first-day-look-avatar">
        <SharedPortrait step="first-look" icon={agentIcon(character, color)} name={character} imageSize={72} />
      </span>
      <div className="onboarding-heading">
        <p className="first-day-look-kicker">While you were plugging in…</p>
        <h1 id="first-day-look-title" tabIndex={-1}>{agentName} already had a look around</h1>
      </div>
    </div>
    {error ? <div role="alert" className="onboarding-notice first-day-error">{error}{" "}
      {props.onRetry ? <button type="button" className="dashboard-action" onClick={props.onRetry}>Try again</button> : null}</div> : null}
    <div className="first-day-look-body">
      <div className="first-day-look-main">
        <ul className="first-day-findings" aria-label={`What ${agentName} found`} aria-busy={props.loading || undefined}>{cards(props)}</ul>
        <form className="first-day-ask" onSubmit={ask}>
          <label htmlFor="first-day-ask-input" className="first-day-visually-hidden">Ask {agentName}</label>
          <input id="first-day-ask-input" name="ask" autoComplete="off" placeholder={`Or ask ${agentName} anything…`} disabled={busy} />
          <button type="submit" className="dashboard-action" disabled={busy}>Ask</button>
        </form>
      </div>
      {routines}
    </div>
    <div className="first-day-connect-footer first-day-look-footer">
      <button type="button" className="first-day-back" onClick={props.onBack}>
        <span aria-hidden="true">←</span> Back<span className="first-day-visually-hidden"> to your apps</span>
      </button>
      <button type="button" className="onboarding-primary" disabled={props.finishing} aria-busy={props.finishing || undefined} onClick={props.onChat}>
        {props.finishing ? FINISHING_LABEL : `Start chatting with ${agentName} →`}
      </button>
    </div>
  </section>;
}

type Api = typeof apiJson;

export type FirstLookStepProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  /** The agent's main chat: the Ask box and the routines post there. */
  channelId: string;
  /** The instance's apps (`loadOnboardingApps`); `null` while they load. */
  apps: OnboardingApp[] | null;
  /** Whether to ask for looks; false once onboarding has finished, when the step shows no finding cards. */
  looks?: boolean;
  /** While finishing sets up the starter canvas. */
  finishing?: boolean;
  onBack: () => void;
  onChat: () => void;
  api?: Api;
  /** The engine's clock, which the request events' times are on. */
  now?: () => number;
};

const eventsPathFor = (channelId: string) => `/api/events?channelId=${encodeURIComponent(channelId)}&type=message.created&order=desc&limit=50`;

/** Posts a message to the agent's chat as the member; the id makes a retry idempotent. */
export const postToAgent = (api: Api, channelId: string, agentName: string, id: string, text: string) => api<EventRow>("/api/messages", {
  method: "POST", headers: getApiHeaders(), body: JSON.stringify({ id, channelId, text, targetAgentName: agentName }),
});

/** The looks step 3 asked for: each app's request in its own working chat, and the apps whose request failed and may be retried. */
export type StartedLooks = { requests: Partial<Record<OnboardingAppId, LookRequest>>; failed: OnboardingApp[] };

/** Requests a look at each live app. The server asks once per app, so an app asked at connect returns its stored request. */
export async function requestLooks({ api, live, now }: { api: Api; live: OnboardingApp[]; now: () => number }): Promise<StartedLooks> {
  const answers = await Promise.allSettled(live.map(app => requestLook(api, app)));
  const started: StartedLooks = { requests: {}, failed: [] };
  answers.forEach((answer, index) => {
    const app = live[index]!;
    // An app the instance no longer offers (404) can never be looked at: no card and nothing to retry, as on step 2.
    if (answer.status === "rejected") { if (apiErrorStatus(answer.reason) !== 404) started.failed.push(app); return; }
    started.requests[app.id] = { channelId: answer.value.channelId, requestId: answer.value.requestId, seenAt: now() };
  });
  return started;
}

/**
 * Reads each requested app's own working chat every FIRST_LOOK_POLL_MS and reports each app's look, until every one is
 * done (its finding arrived, its turn ended, or its give-up passed). An app that is done is not read again, and one
 * whose chat is already gone is done without a read. The first read always happens, so a resumed look long past
 * give-up still shows the finding already in its chat. Each read takes the turns before the messages: a turn's
 * messages are in before its end, so a read that sees the end also sees the answer. A failed read keeps that chat's
 * last events and is retried on the next tick, so patience and give-up still move on. Returns the cleanup for unmount.
 */
export function pollLooks(input: {
  api: Api; agentName: string; requests: Partial<Record<OnboardingAppId, LookRequest>>;
  onLooks: (looks: Looks) => void; now: () => number;
}): () => void {
  const { api, agentName, requests, onLooks, now } = input;
  const ids = Object.keys(requests) as OnboardingAppId[];
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const read: Partial<Record<OnboardingAppId, { messages: EventRow[]; turns: EventRow[] }>> = {};
  let looks: Looks = {};
  const readChat = async (id: OnboardingAppId, channelId: string) => {
    try {
      const turns = await api<EventRow[]>(firstLookTurnsPath(channelId, agentName));
      if (disposed) return;
      const messages = await api<EventRow[]>(eventsPathFor(channelId));
      if (disposed) return;
      read[id] = { messages, turns };
    } catch {
      // Keeps the last events; the next tick reads again.
    }
  };
  const poll = async () => {
    await Promise.all(ids.map(id => {
      const channelId = requests[id]!.channelId;
      return channelId && looks[id]?.state !== "found" && looks[id]?.state !== "done" ? readChat(id, channelId) : undefined;
    }));
    if (disposed) return;
    const next: Looks = {};
    for (const id of ids) {
      const request = requests[id]!;
      const last = looks[id];
      if (last && last.state !== "pending") next[id] = last;
      else if (!request.channelId) next[id] = { state: "done" };
      else next[id] = appLooks({ requests: { [id]: request }, ...(read[id] ?? { messages: [], turns: [] }), agentName, now: now() })[id];
    }
    looks = next;
    onLooks(next);
    if (!looksDone(next)) timer = setTimeout(() => void poll(), FIRST_LOOK_POLL_MS);
  };
  void poll();
  return () => {
    disposed = true;
    if (timer !== null) clearTimeout(timer);
  };
}

/** Step 3, stateful: loads the live apps, requests their looks (the server keeps one per app) and polls each app's own working chat for the agent's finding. */
export function FirstLookStep({ agentName, character, color, channelId, apps, looks: looking = true, finishing, onBack, onChat, api = apiJson, now = serverClock.serverNow }: FirstLookStepProps) {
  const [live, setLive] = useState<OnboardingApp[] | null>(null);
  const [states, setStates] = useState<AppStates | null>(null);
  const [started, setStarted] = useState<StartedLooks | null>(null);
  const [looks, setLooks] = useState<Looks>({});
  const [startError, setStartError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useRef(false);
  const alive = useRef(true);

  /** Requests the looks for `wanted`, merging into the ones already started (a retry asks only for the failed apps). */
  async function request(wanted: OnboardingApp[]) {
    setStartError(null);
    const next = await requestLooks({ api, live: wanted, now });
    if (!alive.current) return;
    setStarted(current => ({ requests: { ...current?.requests, ...next.requests }, failed: next.failed }));
    if (next.failed.length) setStartError(`${agentName} couldn't start looking. Try again.`);
  }

  async function start(offered: OnboardingApp[]) {
    setStartError(null);
    try {
      const loaded = await loadAppStates(offered, agentName, api);
      if (!alive.current) return;
      const nowLive = offered.filter(app => loaded[app.id]?.state === "live");
      setStates(loaded);
      setLive(nowLive);
      if (looking && nowLive.length) await request(nowLive);
    } catch (failure) {
      if (alive.current) setStartError(readableError(failure, `${agentName} couldn't start looking. Try again.`));
    }
  }

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    // Once the apps are in; the live apps stay null (loading) until then.
    if (!apps || once.current) return;
    once.current = true;
    void start(apps);
  }, [apps]);

  const requests = started?.requests;
  useEffect(() => {
    if (!requests || !Object.keys(requests).length) return;
    return pollLooks({ api, agentName, requests, now, onLooks: setLooks });
  }, [requests]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setAskError(null);
    try {
      await postToAgent(api, channelId, agentName, crypto.randomUUID(), trimmed);
      onChat();
    } catch (failure) {
      if (!alive.current) return;
      setAskError(readableError(failure, "That didn't send. Try again."));
      setBusy(false);
    }
  }

  const retry = !startError || askError || !apps ? undefined
    : started?.failed.length ? () => void request(started.failed) : () => void start(apps);
  return <FirstLookStepView agentName={agentName} character={character} color={color}
    live={live ?? []} looks={looks} error={askError ?? startError} onRetry={retry} busy={busy} finishing={finishing}
    loading={live === null || (looking && live.length > 0 && !started && !startError)}
    routines={states ? <RoutinesPanel agentName={agentName} channelId={channelId} states={states} /> : null}
    onAsk={text => void ask(text)} onPlan={() => void ask(PLAN_TEXT)} onPlugIn={onBack} onBack={onBack} onChat={onChat} />;
}
