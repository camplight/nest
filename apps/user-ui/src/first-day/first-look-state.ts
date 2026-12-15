import { FIRST_LOOK_HEADING, ONBOARDING_APPS, routineOfPrompt, type OnboardingApp, type OnboardingAppId, type OnboardingRoutine, type ScheduleView } from "@nest/schemas";
import { elementProps, parseJsonRender, splitJsonRender, textProp, type JsonRenderSpec } from "../chat/json-render";
import type { EventRow } from "../types";
import { grantedAbilities, type AppStates } from "./connect-state";

export type RoutineRow = { routine: OnboardingRoutine; schedule: ScheduleView | null; blocked: string | null };

/** Why a routine can't run yet: the apps that aren't live, else the first ability the agent doesn't hold. */
function blockedReason(routine: OnboardingRoutine, states: AppStates): string | null {
  const missing: string[] = [];
  for (const need of routine.needs) {
    const app = ONBOARDING_APPS.find(candidate => candidate.id === need.app);
    if (!app) continue;
    if (states[app.id]?.state !== "live" && !missing.includes(app.name)) missing.push(app.name);
  }
  if (missing.length) return `needs ${missing.join(" + ")}`;
  for (const need of routine.needs) {
    const app = ONBOARDING_APPS.find(candidate => candidate.id === need.app);
    if (!app || grantedAbilities(app, states[app.id]).includes(need.ability)) continue;
    const label = app.abilities.find(ability => ability.id === need.ability)?.label ?? need.ability;
    return `needs ${app.name}: ${label}`;
  }
  return null;
}

/** Each routine with this chat's schedule for it (the first match) and what blocks it, if anything. */
export function routineRows(routines: readonly OnboardingRoutine[], states: AppStates, schedules: ScheduleView[], channelId: string): RoutineRow[] {
  return routines.map(routine => ({
    routine,
    schedule: schedules.find(schedule => schedule.channelId === channelId && routineOfPrompt(schedule.prompt) === routine.id) ?? null,
    blocked: blockedReason(routine, states),
  }));
}

/** How often step 3 reads the agent's chat for its reply. */
export const FIRST_LOOK_POLL_MS = 3000;
/** After this long without a card, the placeholders say the agent is still looking and will post in the chat. */
export const FIRST_LOOK_PATIENCE_MS = 90_000;
/** Step 3 stops reading the chat after this long; the reply still lands in the chat. */
export const FIRST_LOOK_GIVE_UP_MS = 600_000;
/** How long "✓ On it" shows after a card's action before the member is handed over to the chat. */
export const ON_IT_HANDOVER_MS = 700;

export type FirstLookFinding = { key: string; messageId: string; app: OnboardingAppId | null; title: string; description: string; actions: JsonRenderSpec | null };
/** `over`: the look is done (every live app has a card, or the agent's turn ended with a reply), so no placeholder stays. */
export type FirstLookReply = { findings: FirstLookFinding[]; note: string | null; over: boolean };

const ACTIONS_ROOT = "__first_look_actions";
const NOTE_LIMIT = 280;

const messageText = (event: EventRow): string => {
  const text = (event.payload as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text : "";
};

/** The agent's newest turn events in a chat, without the many progress phases, so the kickoff's end stays in the page. */
export const firstLookTurnsPath = (channelId: string, agentName: string) => `/api/events?channelId=${encodeURIComponent(channelId)}`
  + `&source=${encodeURIComponent(`agent:${agentName}`)}&typePrefix=agent.turn.&excludeTypePrefix=agent.turn.phase&order=desc&limit=50`;

/** How the agent's turn for a kickoff ended: its own turn, or a turn already running that the kickoff was folded into. */
export type FirstLookTurnEnd = "kickoff" | "absorbed" | null;

/**
 * Whether `agentName`'s turn for the kickoff (landed at `after`) has ended: `agent.turn.completed` (also when stopped)
 * or `agent.turn.failed`. "kickoff" when the turn names the kickoff as its `triggerEventId`. "absorbed" when a turn
 * that had started before the kickoff landed ended after it: the runner folds new chat events into a running turn,
 * which keeps its own trigger. That turn may also have ended without reading the kickoff, so the caller counts it
 * only once the agent replied after the kickoff. A turn handed to a later scheduled continuation has not ended.
 */
export function firstLookTurnEnd(events: EventRow[], agentName: string, kickoffId: string | null, after: number): FirstLookTurnEnd {
  const source = `agent:${agentName}`;
  const trigger = (event: EventRow) => (event.payload as { triggerEventId?: unknown } | undefined)?.triggerEventId;
  const mine = events.filter(event => event.source === source);
  const ended = mine.filter(event => event.type === "agent.turn.failed"
    || (event.type === "agent.turn.completed" && (event.payload as { scheduledContinuation?: unknown } | undefined)?.scheduledContinuation !== true));
  if (kickoffId && ended.some(event => trigger(event) === kickoffId)) return "kickoff";
  const runningBefore = new Set(mine.filter(event => event.type === "agent.turn.started" && (event.createdAt ?? Infinity) < after).map(trigger));
  return ended.some(event => (event.createdAt ?? 0) > after && runningBefore.has(trigger(event))) ? "absorbed" : null;
}

/** The newest kickoff message (a human message whose first line is FIRST_LOOK_HEADING), or null. */
export function latestKickoff(events: EventRow[]): EventRow | null {
  let newest: EventRow | null = null;
  for (const event of events) {
    if (event.type !== "message.created" || !event.source.startsWith("human:")) continue;
    if (messageText(event).split("\n")[0]?.trim() !== FIRST_LOOK_HEADING) continue;
    if ((event.createdAt ?? 0) >= (newest?.createdAt ?? 0)) newest = event;
  }
  return newest;
}

/**
 * The newest kickoff when it asked for exactly `text` (so the same live apps) and is younger than `maxAgeMs`; else null,
 * and a new kickoff is due. A resumed look passes no age, so a reply long since in the chat still shows.
 */
export function reusableKickoff(events: EventRow[], text: string, now: number, maxAgeMs = Number.POSITIVE_INFINITY): EventRow | null {
  const found = latestKickoff(events);
  if (!found || typeof found.createdAt !== "number" || messageText(found).trim() !== text.trim()) return null;
  return now - found.createdAt < maxAgeMs ? found : null;
}

/** The block's ActionButton children under a synthetic untitled Page root, or null when it has none. */
export function actionsOnly(spec: JsonRenderSpec): JsonRenderSpec | null {
  const buttons = Object.entries(spec.elements).filter(([, element]) => element?.type === "ActionButton").map(([id]) => id);
  if (!buttons.length) return null;
  const elements: JsonRenderSpec["elements"] = { [ACTIONS_ROOT]: { type: "Page", children: buttons } };
  for (const id of buttons) elements[id] = spec.elements[id]!;
  return { root: ACTIONS_ROOT, elements };
}

function appOf(value: string, apps: OnboardingApp[]): OnboardingAppId | null {
  const wanted = value.trim().toLowerCase();
  if (!wanted) return null;
  const match = apps.find(app => app.id.toLowerCase() === wanted || app.name.toLowerCase() === wanted);
  return match?.id ?? null;
}

const shortNote = (text: string) => (text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT - 1)}…` : text);

const DESCRIPTION_LIMIT = 200;
const FALLBACK_TITLE = "Here's what I found";

/** A line's text without a leading list marker or bold markers. */
const plainLine = (line: string) => line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*/g, "").trim();

/** The text of a markdown heading or whole-line bold, else null. */
function headerText(line: string): string | null {
  const trimmed = line.trim();
  const heading = /^#{1,4}\s+(.+?)\s*#*$/.exec(trimmed);
  if (heading) return heading[1]!.replace(/\*\*/g, "").trim();
  const bold = /^\*\*([^*]+)\*\*:?$/.exec(trimmed);
  return bold ? bold[1]!.trim() : null;
}

/** The app a header names (id or name), ignoring a trailing colon or parenthetical; null for any other header text. */
function headerApp(text: string, apps: OnboardingApp[]): OnboardingAppId | null {
  return appOf(text.replace(/\s*\([^)]*\)\s*$/, "").replace(/:\s*$/, ""), apps);
}

type Section = { app: OnboardingAppId; title: string; description: string };

/** Plain per-app sections in a text, plus the text before the first header. Lines under a non-app header are dropped. */
function plainSections(text: string, apps: OnboardingApp[]): { sections: Section[]; intro: string } {
  const sections: Section[] = [];
  const intro: string[] = [];
  let current: { app: OnboardingAppId; lines: string[] } | null = null;
  let seenHeader = false;
  const close = () => {
    if (!current) return;
    const body = current.lines.map(plainLine).filter(Boolean);
    const description = body.slice(1, 3).join(" ");
    sections.push({
      app: current.app,
      title: body[0] ?? "",
      description: description.length > DESCRIPTION_LIMIT ? `${description.slice(0, DESCRIPTION_LIMIT - 1)}…` : description,
    });
    current = null;
  };
  for (const line of text.split("\n")) {
    const header = headerText(line);
    if (header === null && /^\s*\*\*[^*]+:\*\*\s*\S/.test(line)) {
      // A bold label with text after it ("**Incomplete:** …") is a note, not an app: it ends the section.
      close();
      seenHeader = true;
    } else if (header !== null) {
      close();
      seenHeader = true;
      const app = headerApp(header, apps);
      current = app ? { app, lines: [] } : null;
    } else if (current) current.lines.push(line);
    else if (!seenHeader) intro.push(line);
  }
  close();
  return { sections, intro: intro.join("\n").trim() };
}

/** The first meaningful lines of a reply's text, for the card that shows it when no app section was found. */
function replyGist(text: string): string {
  const prose = splitJsonRender(text).filter(part => part.kind === "text").map(part => part.text).join("\n");
  const lines = prose.split("\n").map(line => plainLine(line.replace(/^#{1,4}\s+/, ""))).filter(Boolean);
  return shortNote(lines.slice(0, 3).join(" "));
}

/**
 * What the agent has said since the kickoff. A finding comes from each json-render block or plain per-app section
 * (a heading or whole-line bold naming a live app), the newest per app winning; the note is the other text of the
 * newest reply that brought findings. An agent may post filler ("I'm up and running…") before its answer, or one
 * message per app, in the same turn. So while the turn runs only the cards for live apps show (filler never does),
 * and the look is over once every live app in `apps` has one, or once `turnEnded` and the agent replied. A turn that
 * ended with no card becomes one "Here's what I found" card from the newest reply (its answer, not the filler before
 * it), so whatever the agent said always shows.
 */
export function firstLookFindings(events: EventRow[], agentName: string, after: number, apps: OnboardingApp[], turnEnded: boolean): FirstLookReply {
  const source = `agent:${agentName}`;
  const replies = events
    .filter(event => event.type === "message.created" && event.source === source && typeof event.createdAt === "number" && event.createdAt > after)
    .sort((a, b) => (a.createdAt as number) - (b.createdAt as number));
  let findings: FirstLookFinding[] = [];
  let note: string | null = null;
  const addFinding = (next: FirstLookFinding) => {
    findings = [...(next.app ? findings.filter(existing => existing.app !== next.app) : findings), next];
  };
  for (const event of replies) {
    let found = false;
    let text: string | null = null;
    for (const [index, part] of splitJsonRender(messageText(event)).entries()) {
      if (part.kind === "text") {
        const { sections, intro } = plainSections(part.text, apps);
        sections.forEach((section, n) => addFinding({ key: `${event.id}:${index}.${n}`, messageId: event.id, app: section.app, title: section.title, description: section.description, actions: null }));
        if (sections.length) found = true;
        const rest = sections.length ? intro : part.text.trim();
        if (rest) text = shortNote(rest);
        continue;
      }
      const parsed = parseJsonRender(part.specText);
      if (!("spec" in parsed)) continue;
      const root = parsed.spec.root ? parsed.spec.elements[parsed.spec.root] : undefined;
      const props = root ? elementProps(root) : {};
      found = true;
      addFinding({
        key: `${event.id}:${index}`,
        messageId: event.id,
        app: appOf(typeof props.app === "string" ? props.app : "", apps),
        title: textProp(props, "title", "label", "heading"),
        description: textProp(props, "description", "subtitle", "body", "text"),
        actions: actionsOnly(parsed.spec),
      });
    }
    // A reply without findings (filler such as "On it") never becomes the note beside another reply's cards.
    if (found) note = text;
  }
  const covered = apps.every(app => findings.some(finding => finding.app === app.id));
  const over = (apps.length > 0 && covered) || (turnEnded && replies.length > 0);
  if (!over) {
    const cards = findings.filter(finding => finding.app !== null);
    return { findings: cards, note: cards.length ? note : null, over: false };
  }
  if (!findings.length) {
    // The newest reply with text: the turn's answer, not the filler it posted first.
    for (const reply of [...replies].reverse()) {
      const gist = replyGist(messageText(reply));
      if (!gist) continue;
      findings = [{ key: `${reply.id}:fallback`, messageId: reply.id, app: null, title: FALLBACK_TITLE, description: gist, actions: null }];
      note = null;
      break;
    }
  }
  return { findings, note, over };
}
