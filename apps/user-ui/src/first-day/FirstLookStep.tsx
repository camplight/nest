import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  agentColorHex,
  agentIcon,
  firstLookKickoff,
  type AgentCharacter,
  type AgentColor,
  type OnboardingApp,
} from "@nest/schemas";
import { apiJson, getApiHeaders, readableError } from "../api";
import { createActionSender, JsonRenderView } from "../chat/JsonRenderBlock";
import { IntegrationLogo } from "../components/IntegrationLogo";
import type { EventRow } from "../types";
import { loadAppStates } from "./app-states-loader";
import {
  FIRST_LOOK_GIVE_UP_MS,
  FIRST_LOOK_PATIENCE_MS,
  FIRST_LOOK_POLL_MS,
  ON_IT_HANDOVER_MS,
  firstLookFindings,
  firstLookTurnEnd,
  firstLookTurnsPath,
  reusableKickoff,
  type FirstLookFinding,
  type FirstLookReply,
} from "./first-look-state";
import type { AppStates } from "./connect-state";
import { SharedPortrait } from "./LookPickers";
import { RoutinesPanel } from "./RoutinesPanel";

export type FirstLookStepViewProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  channelId: string;
  /** The instance's apps that are live, in the server's order; empty shows the nothing-plugged-in card. */
  live: OnboardingApp[];
  /** While the app states load or the kickoff posts: no cards yet, so the empty state never flashes. */
  loading?: boolean;
  /** The kickoff is in the chat (posted or reused). Only then do the live apps without a card get a "Looking through" placeholder. */
  looking: boolean;
  reply: FirstLookReply;
  /** Past FIRST_LOOK_PATIENCE_MS: placeholders say the agent will post in the chat instead. */
  patient: boolean;
  /** Cards whose action was sent; they show "✓ On it". */
  doneKeys: ReadonlySet<string>;
  error: string | null;
  /** Offered with `error` when the first look itself couldn't start. */
  onRetry?: () => void;
  /** While a question or the plan request posts. */
  busy: boolean;
  /** The routines panel (it draws its own side column), or null. */
  routines: ReactNode;
  send: ReturnType<typeof createActionSender>;
  /** A card's action was sent. Cards in one reply share its message, so the card is named by its key. */
  onSent: (key: string) => void;
  onAsk: (text: string) => void;
  onPlan: () => void;
  onPlugIn: () => void;
  onBack: () => void;
  onChat: () => void;
};

const TIMEOUT_LINE = "Still looking. I'll post what I find in our chat.";
const PLAN_TEXT = "Help me plan my first week.";
const EMPTY_REPLY: FirstLookReply = { findings: [], note: null, over: false };

function FindingCard({ finding, index, props }: { finding: FirstLookFinding; index: number; props: FirstLookStepViewProps }) {
  // Findings are read against the live apps, so a finding's app is one of them or null.
  const app = props.live.find(candidate => candidate.id === finding.app) ?? null;
  const done = props.doneKeys.has(finding.key);
  const title = finding.title || app?.name || "";
  // Wrapped per card: the reply's cards share one message, so only the key tells which card was acted on.
  const send: FirstLookStepViewProps["send"] = async input => {
    const result = await props.send(input);
    if (result.status === "sent") props.onSent(finding.key);
    return result;
  };
  return <li className="first-day-finding dashboard-card" data-app={finding.app ?? undefined} style={{ "--card-index": index } as CSSProperties}>
    {app ? <span className="first-day-app-logos"><IntegrationLogo toolkit={app.id} /></span> : null}
    <div className="first-day-finding-text">
      {title ? <strong>{title}</strong> : null}
      {finding.description ? <p>{finding.description}</p> : null}
      {done ? <p className="first-day-finding-done" role="status">✓ On it</p>
        : finding.actions ? <div className="first-day-finding-actions">
          <JsonRenderView spec={finding.actions} agent={props.agentName} channelId={props.channelId} messageId={finding.messageId} send={send} framed={false} />
        </div> : null}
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
  const { live, reply, patient, looking } = props;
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
  // No kickoff (it failed to post), so nothing is being looked at: no placeholder claims otherwise.
  // Once the look is over, apps the agent didn't cover get no card instead of a spinner.
  const out: ReactNode[] = live.flatMap((app, index) => {
    const finding = reply.findings.find(candidate => candidate.app === app.id);
    return finding ? [<FindingCard key={finding.key} finding={finding} index={index} props={props} />]
      : looking && !reply.over ? [<Placeholder key={`looking-${app.id}`} app={app} index={index} patient={patient} />] : [];
  });
  const unmatched = reply.findings.filter(finding => !finding.app || !live.some(app => app.id === finding.app));
  unmatched.forEach((finding, index) => out.push(<FindingCard key={finding.key} finding={finding} index={live.length + index} props={props} />));
  return out;
}

/** Step 3: what the agent found in the connected apps, as cards, with the routines beside them. Calls no hooks. */
export function FirstLookStepView(props: FirstLookStepViewProps) {
  const { agentName, character, color, reply, error, busy, routines } = props;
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
      {reply.note ? <p className="first-day-bubble first-day-look-note">{reply.note}</p> : null}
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
      <button type="button" className="onboarding-primary" onClick={props.onChat}>Start chatting with {agentName} →</button>
    </div>
  </section>;
}

type Api = typeof apiJson;

export type FirstLookStepProps = {
  agentName: string;
  character: AgentCharacter;
  color: AgentColor | null;
  channelId: string;
  /** The instance's apps (`loadOnboardingApps`); `null` while they load. */
  apps: OnboardingApp[] | null;
  /** "new": coming from step 2, reuse a kickoff for the same apps only while it is recent. "resume": a reload, reuse one for the same apps at any age. */
  kickoff: "new" | "resume";
  onBack: () => void;
  onChat: () => void;
  api?: Api;
  sender?: ReturnType<typeof createActionSender>;
};

/**
 * A kickoff that is known: when it landed, how long ago that was on this clock (0 for one just posted), and its event
 * id, which the agent's turn names as its trigger (null when the post returned none: then only give-up ends the look).
 */
export type FirstLookStarted = { after: number; elapsed: number; kickoffId: string | null };

const eventsPathFor = (channelId: string) => `/api/events?channelId=${encodeURIComponent(channelId)}&type=message.created&order=desc&limit=50`;

/** Posts a message to the agent's chat as the member; the id makes a retry idempotent. */
export const postToAgent = (api: Api, channelId: string, agentName: string, id: string, text: string) => api<EventRow>("/api/messages", {
  method: "POST", headers: getApiHeaders(), body: JSON.stringify({ id, channelId, text, targetAgentName: agentName }),
});

/**
 * Finds the live apps (reported through `onLive` first), then the kickoff. The newest kickoff in the chat is reused
 * when it asked about the same live apps: on a resumed look at any age, coming from step 2 only while it is younger
 * than FIRST_LOOK_GIVE_UP_MS. Otherwise one is posted with `kickoffId`. Null when nothing is live (nothing to look at),
 * or when `alive` says the step has gone, in which case nothing is posted.
 */
export async function startFirstLook(input: {
  api: Api; apps: OnboardingApp[]; agentName: string; channelId: string; kickoff: "new" | "resume"; kickoffId: string;
  onLive: (live: OnboardingApp[]) => void; onStates?: (states: AppStates) => void; now?: () => number; alive?: () => boolean;
}): Promise<FirstLookStarted | null> {
  const { api, apps, agentName, channelId, kickoff, kickoffId, onLive, onStates, now = Date.now, alive = () => true } = input;
  const states = await loadAppStates(apps, agentName, api);
  if (!alive()) return null;
  const live = apps.filter(app => states[app.id]?.state === "live");
  onStates?.(states);
  onLive(live);
  if (!live.length) return null;
  const text = firstLookKickoff(live);
  const events = await api<EventRow[]>(eventsPathFor(channelId));
  const found = reusableKickoff(events, text, now(), kickoff === "new" ? FIRST_LOOK_GIVE_UP_MS : undefined);
  if (found) return { after: found.createdAt as number, elapsed: Math.max(0, now() - (found.createdAt as number)), kickoffId: found.id };
  if (!alive()) return null;
  const event = await postToAgent(api, channelId, agentName, kickoffId, text);
  return { after: typeof event?.createdAt === "number" ? event.createdAt : now(), elapsed: 0, kickoffId: typeof event?.id === "string" ? event.id : null };
}

/**
 * Reads the chat every FIRST_LOOK_POLL_MS until the look is over: every live app has a card, or the agent's turn for
 * the kickoff ended (then whatever it said shows; with nothing said, the placeholders say it will post in the chat),
 * or give-up. Cards show as they arrive. An agent may post filler, or one message per app, in the same turn, so a
 * reply alone does not end the look. A turn the kickoff was folded into ends it only once the agent replied.
 * Each poll reads the turn before the replies: a turn's replies are in before its end, so a read that sees the end
 * also sees every reply. Giving up only stops further reads: a read already under way is still applied, so a resumed
 * look that is long past give-up still shows the reply already in the chat. Returns the cleanup for unmount.
 */
export function pollFirstLook(input: {
  api: Api; channelId: string; agentName: string; live: OnboardingApp[]; started: FirstLookStarted;
  onReply: (reply: FirstLookReply) => void; onPatient: () => void;
}): () => void {
  const { api, channelId, agentName, live, started, onReply, onPatient } = input;
  let disposed = false;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const poll = async () => {
    try {
      const end = firstLookTurnEnd(await api<EventRow[]>(firstLookTurnsPath(channelId, agentName)), agentName, started.kickoffId, started.after);
      if (disposed) return;
      const next = firstLookFindings(await api<EventRow[]>(eventsPathFor(channelId)), agentName, started.after, live, end !== null);
      if (disposed) return;
      onReply(next);
      // The kickoff's own turn ended: nothing more is coming. A turn it was folded into counts only with a reply (`over`).
      if (next.over || end === "kickoff") done = true;
      if (end === "kickoff" && !next.over) onPatient();
    } catch {
      // A failed read is retried on the next tick.
    }
    if (!disposed && !done) timer = setTimeout(() => void poll(), FIRST_LOOK_POLL_MS);
  };
  void poll();
  const patience = setTimeout(onPatient, Math.max(0, FIRST_LOOK_PATIENCE_MS - started.elapsed));
  const giveUp = setTimeout(() => { done = true; if (timer !== null) clearTimeout(timer); }, Math.max(0, FIRST_LOOK_GIVE_UP_MS - started.elapsed));
  return () => {
    disposed = true;
    if (timer !== null) clearTimeout(timer);
    clearTimeout(patience);
    clearTimeout(giveUp);
  };
}

/** Step 3, stateful: loads the live apps, posts the kickoff (once), polls the chat for the agent's cards and hands over to the chat. */
export function FirstLookStep({ agentName, character, color, channelId, apps, kickoff, onBack, onChat, api = apiJson, sender }: FirstLookStepProps) {
  const [live, setLive] = useState<OnboardingApp[] | null>(null);
  const [states, setStates] = useState<AppStates | null>(null);
  const [started, setStarted] = useState<FirstLookStarted | null>(null);
  const [reply, setReply] = useState<FirstLookReply>(EMPTY_REPLY);
  const [patient, setPatient] = useState(false);
  const [doneKeys, setDoneKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [startError, setStartError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One id per kickoff: a retry, or StrictMode running the effect twice, posts the same message again, which the API dedupes.
  const kickoffId = useRef(crypto.randomUUID());
  const once = useRef(false);
  const alive = useRef(true);
  const handover = useRef<number | null>(null);
  const send = useMemo(() => sender ?? createActionSender(), [sender]);

  async function start(offered: OnboardingApp[]) {
    setStartError(null);
    try {
      const next = await startFirstLook({ api, apps: offered, agentName, channelId, kickoff, kickoffId: kickoffId.current, alive: () => alive.current,
        onLive: nowLive => { if (alive.current) setLive(nowLive); },
        onStates: loaded => { if (alive.current) setStates(loaded); } });
      if (next && alive.current) setStarted(next);
    } catch (failure) {
      if (alive.current) setStartError(readableError(failure, `${agentName} couldn't start looking. Try again.`));
    }
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (handover.current !== null) window.clearTimeout(handover.current);
    };
  }, []);

  useEffect(() => {
    // Once the apps are in; the live apps stay null (loading) until then.
    if (!apps || once.current) return;
    once.current = true;
    void start(apps);
  }, [apps]);

  useEffect(() => {
    if (!started || !live?.length) return;
    return pollFirstLook({ api, channelId, agentName, live, started, onReply: setReply, onPatient: () => setPatient(true) });
  }, [started, live]);

  function sent(key: string) {
    setDoneKeys(current => new Set(current).add(key));
    // "✓ On it" shows for a moment, then the member follows the result in the chat.
    if (handover.current === null) handover.current = window.setTimeout(onChat, ON_IT_HANDOVER_MS);
  }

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

  return <FirstLookStepView agentName={agentName} character={character} color={color} channelId={channelId}
    live={live ?? []} reply={reply} patient={patient} doneKeys={doneKeys} error={askError ?? startError}
    onRetry={startError && !askError && apps ? () => void start(apps) : undefined} busy={busy}
    loading={live === null || (live.length > 0 && !started && !startError)} looking={started !== null}
    routines={states ? <RoutinesPanel agentName={agentName} channelId={channelId} states={states} /> : null}
    send={send} onSent={sent} onAsk={text => void ask(text)} onPlan={() => void ask(PLAN_TEXT)} onPlugIn={onBack} onBack={onBack} onChat={onChat} />;
}
