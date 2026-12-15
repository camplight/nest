import { abilitiesForTools, toolsForAbilities, type OnboardingApp, type OnboardingAppId } from "@nest/schemas";

export type AppState = "available" | "unavailable" | "connected-ungranted" | "live";
export type ConnectionRow = { id: string; toolkit: string; status: string };
export type GrantRow = { connectionId: string; tools: string[] };
export type AppStatus = {
  state: AppState;
  /** The id of the app's ACTIVE connection, or null when there is none. */
  connectionId: string | null;
  /** The tools this agent holds on that connection. */
  grants: string[];
};
/** Holds an entry for each app passed to `appStates`, which is the instance's enabled list. */
export type AppStates = Record<OnboardingAppId, AppStatus>;

/** Each app's connect state from the member's connections, this agent's grants and the instance's connectable toolkits. */
export function appStates(apps: OnboardingApp[], connections: ConnectionRow[], grants: GrantRow[], connectable: Set<string>): AppStates {
  const toolsFor = new Map(grants.map(grant => [grant.connectionId, grant.tools]));
  const states = {} as AppStates;
  for (const app of apps) {
    const activeOnes = connections.filter(connection => connection.toolkit === app.id && connection.status === "ACTIVE");
    // With more than one account for a toolkit, the one this agent already uses wins.
    const chosen = activeOnes.find(connection => toolsFor.get(connection.id)?.length) ?? activeOnes[0];
    const held = chosen ? toolsFor.get(chosen.id) ?? [] : [];
    states[app.id] = {
      state: !connectable.has(app.id) ? "unavailable" : held.length ? "live" : chosen ? "connected-ungranted" : "available",
      connectionId: chosen?.id ?? null,
      grants: held,
    };
  }
  return states;
}

/** How many apps are live. */
export function liveCount(states: AppStates): number {
  return Object.values(states).filter(status => status.state === "live").length;
}

/** Ability ids the agent holds in full on this app's connection. */
export function grantedAbilities(app: OnboardingApp, status: AppStatus): string[] {
  return abilitiesForTools(app, status.grants);
}

/** The ticks a sheet starts with: every ability, except that a granted app shows what it holds. */
export function startingTicks(app: OnboardingApp, status: AppStatus | undefined): string[] {
  return status?.grants.length ? abilitiesForTools(app, status.grants) : app.abilities.map(ability => ability.id);
}

/** Chips of every granted ability with the app they come from, in the apps' order. */
export function appChips(apps: OnboardingApp[], states: AppStates): { app: OnboardingAppId; chip: string }[] {
  return apps.filter(app => states[app.id]).flatMap(app => {
    const held = new Set(grantedAbilities(app, states[app.id]));
    return app.abilities.filter(ability => held.has(ability.id)).map(ability => ({ app: app.id, chip: ability.chip }));
  });
}

/** The connection's new grant: the ticked abilities' tools, keeping tools granted outside this app's abilities. */
export function grantTools(app: OnboardingApp, abilityIds: string[], current: string[]): string[] {
  const managed = new Set(app.abilities.flatMap(ability => ability.tools));
  return [...new Set([...current.filter(tool => !managed.has(tool)), ...toolsForAbilities(app, abilityIds)])];
}

const PENDING_KEY = "nest:first-day-pending";
type PendingNote = { owner: string; app: OnboardingAppId; abilityIds: string[] };
export type ProviderReturn = { app: OnboardingAppId; abilityIds: string[]; outcome: "success" | "cancelled" };

/** Remembers which app sign-in is under way, so the return lands back on it. */
export function rememberPending(owner: string, app: OnboardingAppId, abilityIds: string[]): void {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ owner, app, abilityIds } satisfies PendingNote)); } catch { /* storage blocked: the return falls back to connected-ungranted */ }
}

function pendingNote(owner: string): PendingNote | null {
  try {
    const note = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as Partial<PendingNote> | null;
    return note?.owner === owner ? note as PendingNote : null;
  } catch { return null; }
}

/** Whether this member has a first-day sign-in under way; the project return handler leaves it alone. */
export function hasPendingFirstDay(owner: string): boolean {
  return pendingNote(owner) !== null;
}

export function forgetPending(owner: string): void {
  try { if (pendingNote(owner)) sessionStorage.removeItem(PENDING_KEY); } catch { /* nothing to forget */ }
}

/**
 * Reads and clears this member's pending note. Any `status` other than `success` counts as cancelled. A note for an
 * app not among `apps` (one no longer offered, or the combined Google card from before one card per toolkit) is null.
 */
export function readProviderReturn(owner: string, url: URL, apps: OnboardingApp[]): ProviderReturn | null {
  const note = pendingNote(owner);
  if (!note) return null;
  forgetPending(owner);
  const app = apps.find(candidate => candidate.id === note.app);
  if (!app || !Array.isArray(note.abilityIds)) return null;
  const abilityIds = note.abilityIds.filter(id => app.abilities.some(ability => ability.id === id));
  return { app: app.id, abilityIds, outcome: url.searchParams.get("status") === "success" ? "success" : "cancelled" };
}
