import {
  ONBOARDING_APPS,
  abilitiesForTools,
  toolsForAbilities,
  type OnboardingApp,
  type OnboardingAppId,
} from "@nest/schemas";

export type AppState = "available" | "unavailable" | "connected-ungranted" | "partial" | "live";
export type ConnectionRow = { id: string; toolkit: string; status: string };
export type GrantRow = { connectionId: string; tools: string[] };
export type AppStatus = {
  state: AppState;
  /** Toolkit → the id of its ACTIVE connection. */
  connections: Record<string, string>;
  /** The app's toolkits without an ACTIVE connection, in catalogue order. */
  missingToolkits: string[];
  /** Toolkit → the tools this agent holds on that toolkit's ACTIVE connection. */
  grants: Record<string, string[]>;
};
/** Holds an entry for each app passed to `appStates`, which is the instance's enabled list. */
export type AppStates = Record<OnboardingAppId, AppStatus>;

/** Each app's connect state from the member's connections, this agent's grants and the instance's connectable toolkits. */
export function appStates(apps: OnboardingApp[], connections: ConnectionRow[], grants: GrantRow[], connectable: Set<string>): AppStates {
  const toolsFor = new Map(grants.map(grant => [grant.connectionId, grant.tools]));
  const states = {} as AppStates;
  for (const app of apps) {
    const status: AppStatus = { state: "available", connections: {}, missingToolkits: [], grants: {} };
    for (const toolkit of app.toolkits) {
      const activeOnes = connections.filter(connection => connection.toolkit === toolkit && connection.status === "ACTIVE");
      // With more than one account for a toolkit, the one this agent already uses wins.
      const chosen = activeOnes.find(connection => toolsFor.get(connection.id)?.length) ?? activeOnes[0];
      if (!chosen) { status.missingToolkits.push(toolkit); continue; }
      status.connections[toolkit] = chosen.id;
      const tools = toolsFor.get(chosen.id);
      if (tools?.length) status.grants[toolkit] = tools;
    }
    const connected = Object.keys(status.connections).length;
    const granted = Object.keys(status.grants).length;
    status.state = app.toolkits.some(toolkit => !connectable.has(toolkit)) ? "unavailable"
      : granted === app.toolkits.length ? "live"
      : connected > 0 && connected < app.toolkits.length ? "partial"
      : connected > granted ? "connected-ungranted"
      : "available";
    states[app.id] = status;
  }
  return states;
}

const appsIn = (states: AppStates) => ONBOARDING_APPS.filter(app => states[app.id]);

/** Tools plugged in: the sum of `weight` over live apps. */
export function liveWeight(states: AppStates): number {
  return appsIn(states).filter(app => states[app.id].state === "live").reduce((sum, app) => sum + app.weight, 0);
}

/** Ability ids the agent holds in full on this app's connected toolkits. */
export function grantedAbilities(app: OnboardingApp, status: AppStatus): string[] {
  return app.toolkits.flatMap(toolkit => status.grants[toolkit] ? abilitiesForTools(app, toolkit, status.grants[toolkit]) : []);
}

/** The ticks a sheet starts with: every ability, except that a granted toolkit shows what it holds. */
export function startingTicks(app: OnboardingApp, status: AppStatus | undefined): string[] {
  return app.toolkits.flatMap(toolkit => status?.grants[toolkit]
    ? abilitiesForTools(app, toolkit, status.grants[toolkit])
    : app.abilities.filter(ability => ability.toolkit === toolkit).map(ability => ability.id));
}

/** Chips of every granted ability with the app they come from, in catalogue order. */
export function appChips(states: AppStates): { app: OnboardingAppId; chip: string }[] {
  return appsIn(states).flatMap(app => {
    const held = new Set(grantedAbilities(app, states[app.id]));
    return app.abilities.filter(ability => held.has(ability.id)).map(ability => ({ app: app.id, chip: ability.chip }));
  });
}

/** Chips of every granted ability, in catalogue order. */
export function abilityChips(states: AppStates): string[] {
  return appChips(states).map(entry => entry.chip);
}

/** The toolkit's new grant: the ticked abilities' tools, keeping tools granted outside this app's abilities. */
export function grantTools(app: OnboardingApp, toolkit: string, abilityIds: string[], current: string[]): string[] {
  const managed = new Set(app.abilities.filter(ability => ability.toolkit === toolkit).flatMap(ability => ability.tools));
  return [...new Set([...current.filter(tool => !managed.has(tool)), ...toolsForAbilities(app, toolkit, abilityIds)])];
}

/** The first toolkit that still needs a sign-in for the ticked abilities, or null when none does. */
export function toolkitToLink(app: OnboardingApp, status: AppStatus, abilityIds: string[]): string | null {
  return status.missingToolkits.find(toolkit =>
    app.abilities.some(ability => ability.toolkit === toolkit && abilityIds.includes(ability.id))) ?? null;
}

const PENDING_KEY = "nest:first-day-pending";
type PendingNote = { owner: string; app: OnboardingAppId; toolkit: string; abilityIds: string[] };
export type ProviderReturn = { app: OnboardingAppId; toolkit: string; abilityIds: string[]; outcome: "success" | "cancelled" };

/** Remembers which app sign-in is under way, so the return lands back on it. */
export function rememberPending(owner: string, app: OnboardingAppId, toolkit: string, abilityIds: string[]): void {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ owner, app, toolkit, abilityIds } satisfies PendingNote)); } catch { /* storage blocked: the return falls back to connected-ungranted */ }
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

/** Reads and clears this member's pending note. Any `status` other than `success` counts as cancelled. */
export function readProviderReturn(owner: string, url: URL): ProviderReturn | null {
  const note = pendingNote(owner);
  if (!note) return null;
  forgetPending(owner);
  const app = ONBOARDING_APPS.find(candidate => candidate.id === note.app);
  if (!app || typeof note.toolkit !== "string" || !app.toolkits.includes(note.toolkit) || !Array.isArray(note.abilityIds)) return null;
  const abilityIds = note.abilityIds.filter(id => app.abilities.some(ability => ability.id === id));
  return { app: app.id, toolkit: note.toolkit, abilityIds, outcome: url.searchParams.get("status") === "success" ? "success" : "cancelled" };
}
