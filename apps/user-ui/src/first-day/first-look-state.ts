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
export type FirstLookReply = { findings: FirstLookFinding[]; note: string | null; replied: boolean };

const ACTIONS_ROOT = "__first_look_actions";
const NOTE_LIMIT = 280;

const messageText = (event: EventRow): string => {
  const text = (event.payload as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text : "";
};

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
  const match = apps.find(app => app.id.toLowerCase() === wanted || app.name.toLowerCase() === wanted || app.toolkits.some(toolkit => toolkit.toLowerCase() === wanted));
  return match?.id ?? null;
}

const shortNote = (text: string) => (text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT - 1)}…` : text);

/** What the agent has said since the kickoff: one finding per json-render block (the newest per app), the latest plain note. */
export function firstLookFindings(events: EventRow[], agentName: string, after: number, apps: OnboardingApp[]): FirstLookReply {
  const source = `agent:${agentName}`;
  const replies = events
    .filter(event => event.type === "message.created" && event.source === source && typeof event.createdAt === "number" && event.createdAt > after)
    .sort((a, b) => (a.createdAt as number) - (b.createdAt as number));
  let findings: FirstLookFinding[] = [];
  let note: string | null = null;
  for (const event of replies) {
    splitJsonRender(messageText(event)).forEach((part, index) => {
      if (part.kind === "text") {
        const text = part.text.trim();
        if (text) note = shortNote(text);
        return;
      }
      const parsed = parseJsonRender(part.specText);
      if (!("spec" in parsed)) return;
      const root = parsed.spec.root ? parsed.spec.elements[parsed.spec.root] : undefined;
      const props = root ? elementProps(root) : {};
      const app = appOf(typeof props.app === "string" ? props.app : "", apps);
      const next: FirstLookFinding = {
        key: `${event.id}:${index}`,
        messageId: event.id,
        app,
        title: textProp(props, "title", "label", "heading"),
        description: textProp(props, "description", "subtitle", "body", "text"),
        actions: actionsOnly(parsed.spec),
      };
      findings = [...(app ? findings.filter(existing => existing.app !== app) : findings), next];
    });
  }
  return { findings, note, replied: replies.length > 0 };
}
