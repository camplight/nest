import {
  lookTurnEnded,
  ONBOARDING_APPS,
  parseLookFindings,
  routineOfPrompt,
  type LookFinding,
  type LookRequestResponse,
  type OnboardingApp,
  type OnboardingAppId,
  type OnboardingRoutine,
  type ScheduleView,
} from "@nest/schemas";
import { getApiHeaders } from "../api";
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

/** How often step 3 reads each app's working chat for the agent's answer. */
export const FIRST_LOOK_POLL_MS = 3000;
/** After this long from an app's own request without its answer, its placeholder says the agent is still looking. */
export const FIRST_LOOK_PATIENCE_MS = 90_000;
/** An app still unanswered this long after its own request is done, with nothing to report. */
export const FIRST_LOOK_GIVE_UP_MS = 600_000;

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Asks the member's agent for a first look at one app. The server asks once per app and returns the stored request after that. */
export const requestLook = (api: Api, app: OnboardingApp) => api<LookRequestResponse>("/api/onboarding/looks", {
  method: "POST", headers: getApiHeaders(), body: JSON.stringify({ app: app.id }),
});

/** The apps asked about this session, by agent, so step 2 asks once per app per page load. */
const askedThisSession = new Set<string>();

/**
 * Asks for a look at each app in `apps` that is live in `states` and not asked yet this session (step 2: when an app
 * goes live, and for the apps already live when it opens). A failure is swallowed, so a missing look never blocks
 * connecting; that app is asked again on the next call.
 */
export async function requestLiveLooks(api: Api, agentName: string, apps: OnboardingApp[], states: AppStates, asked: Set<string> = askedThisSession): Promise<void> {
  await Promise.all(apps.filter(app => states[app.id]?.state === "live").map(async app => {
    const key = `${agentName}\n${app.id}`;
    if (asked.has(key)) return;
    asked.add(key);
    try {
      await requestLook(api, app);
    } catch {
      asked.delete(key);
    }
  }));
}

/** The agent's newest turn events in a chat, without the many progress phases, so a request's turn end stays in the page. */
export const firstLookTurnsPath = (channelId: string, agentName: string) => `/api/events?channelId=${encodeURIComponent(channelId)}`
  + `&source=${encodeURIComponent(`agent:${agentName}`)}&typePrefix=agent.turn.&excludeTypePrefix=agent.turn.phase&order=desc&limit=50`;

/**
 * A request step 3 holds: the app's own working chat (null once the look is done and the chat deleted), its event id,
 * and when step 3 got it (on `now`'s clock), for when the chat doesn't show the request.
 */
export type LookRequest = { channelId: string | null; requestId: string; seenAt: number };

/** One app's card: still looking (past patience, it says so), its finding, or done without one. */
export type AppLook = { state: "pending"; patient: boolean } | { state: "found"; finding: LookFinding } | { state: "done" };

const messageText = (event: EventRow): string => {
  const text = (event.payload as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text : "";
};

/**
 * Each requested app's look, from a working chat's messages and the agent's turn events (step 3 passes one app's own
 * chat at a time). The agent's newest valid
 * JSON object for an app is its finding; filler and prose never are. Without one, the app is done once the agent's
 * turn for its request ended, or FIRST_LOOK_GIVE_UP_MS after its request. Both clocks count from the request event's
 * engine time (`now` is the engine's clock), or from when step 3 got the request when the chat doesn't show it.
 */
export function appLooks(input: {
  requests: Partial<Record<OnboardingAppId, LookRequest>>; messages: EventRow[]; turns: EventRow[]; agentName: string; now: number;
}): Partial<Record<OnboardingAppId, AppLook>> {
  const { requests, messages, turns, agentName, now } = input;
  const source = `agent:${agentName}`;
  const ids = Object.keys(requests) as OnboardingAppId[];
  const texts = messages
    .filter(event => event.type === "message.created" && event.source === source)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map(messageText);
  const findings = parseLookFindings(texts, ids);
  const looks: Partial<Record<OnboardingAppId, AppLook>> = {};
  for (const id of ids) {
    const request = requests[id]!;
    const finding = findings[id];
    if (finding) { looks[id] = { state: "found", finding }; continue; }
    const requestedAt = messages.find(event => event.id === request.requestId)?.createdAt;
    // Without the request's engine time only a turn naming the request counts (an absorbed one can't be told).
    const ended = lookTurnEnded(turns, agentName, request.requestId, requestedAt ?? Number.POSITIVE_INFINITY);
    const age = now - (requestedAt ?? request.seenAt);
    looks[id] = ended || age >= FIRST_LOOK_GIVE_UP_MS ? { state: "done" } : { state: "pending", patient: age >= FIRST_LOOK_PATIENCE_MS };
  }
  return looks;
}

/** Whether every look is done (found, ended or given up), so nothing more needs reading. */
export const looksDone = (looks: Partial<Record<OnboardingAppId, AppLook>>) => Object.values(looks).every(look => look?.state !== "pending");
