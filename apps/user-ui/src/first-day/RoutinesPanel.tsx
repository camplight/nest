import { useEffect, useRef, useState } from "react";
import { ONBOARDING_ROUTINES, routinePrompt, type OnboardingRoutineId, type ScheduleView } from "@nest/schemas";
import { createSchedule, deleteSchedule, flowError, getAvailability, getSchedules } from "../canvas/flows-api";
import type { AppStates } from "./connect-state";
import { routineRows, type RoutineRow } from "./first-look-state";

const FAILED = "Couldn't change this routine. Try again.";

export type RoutinesPanelViewProps = {
  agentName: string;
  rows: RoutineRow[];
  pending: ReadonlySet<OnboardingRoutineId>;
  error: string | null;
  /** True while the schedules couldn't be read: every switch is off-limits. */
  locked?: boolean;
  onToggle: (row: RoutineRow) => void;
};

/** The "Teach <name> a habit" column. Calls no hooks. */
export function RoutinesPanelView({ agentName, rows, pending, error, locked, onToggle }: RoutinesPanelViewProps) {
  return <aside className="first-day-look-side">
    <section className="first-day-routines dashboard-card" aria-labelledby="first-day-routines-title">
      <h2 id="first-day-routines-title">Teach {agentName} a habit</h2>
      <p className="first-day-routines-lead">Things that happen on their own, in our chat.</p>
      {error ? <p role="alert" className="first-day-routines-error">{error}</p> : null}
      <ul className="first-day-routine-list">
        {rows.map(row => {
          const on = row.schedule !== null;
          const disabled = locked || pending.has(row.routine.id) || (row.blocked !== null && !on);
          return <li key={row.routine.id} className={`first-day-routine${row.blocked ? " is-blocked" : ""}`}>
            <div className="first-day-routine-text">
              <strong>{row.routine.title}</strong>
              <p>{row.routine.description}</p>
              {row.blocked ? <p className="first-day-routine-needs">{row.blocked}</p> : null}
            </div>
            <button type="button" role="switch" aria-checked={on} aria-label={row.routine.title} className="first-day-switch"
              disabled={disabled} onClick={() => onToggle(row)}><span className="first-day-switch-knob" aria-hidden="true" /></button>
          </li>;
        })}
      </ul>
    </section>
  </aside>;
}

export type RoutinesFlows = Pick<typeof import("../canvas/flows-api"), "getAvailability" | "getSchedules" | "createSchedule" | "deleteSchedule">;
const LIVE_FLOWS: RoutinesFlows = { getAvailability, getSchedules, createSchedule, deleteSchedule };

/** Switches one routine on or off, then re-reads the schedules so the panel shows what the server has, failed or not. */
export async function toggleRoutine(input: { flows: RoutinesFlows; row: RoutineRow; channelId: string; agentName: string }): Promise<{ schedules: ScheduleView[] | null; error: string | null }> {
  const { flows, row, channelId, agentName } = input;
  let error: string | null = null;
  try {
    if (row.schedule) await flows.deleteSchedule(row.schedule.id, row.schedule.version);
    else await flows.createSchedule({ id: crypto.randomUUID(), channelId, agent: agentName, prompt: routinePrompt(row.routine), rule: row.routine.rule,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  } catch (failure) {
    error = flowError(failure, FAILED);
  }
  try {
    return { schedules: (await flows.getSchedules()).schedules, error };
  } catch (failure) {
    return { schedules: null, error: error ?? flowError(failure, FAILED) };
  }
}

/** Whether flows are on and what schedules exist. Unavailable on any availability failure; a schedules failure keeps the panel, locked, with an error. */
export async function loadRoutinePanel(flows: RoutinesFlows): Promise<{ available: boolean; schedules: ScheduleView[] | null; error: string | null }> {
  try {
    if (!(await flows.getAvailability()).enabled) return { available: false, schedules: null, error: null };
  } catch {
    return { available: false, schedules: null, error: null };
  }
  try {
    return { available: true, schedules: (await flows.getSchedules()).schedules, error: null };
  } catch (caught) {
    return { available: true, schedules: null, error: flowError(caught, "Couldn't load your routines. Try again later.") };
  }
}

/** A switch whose change is in flight ignores further clicks. */
export const claimToggle = (inFlight: Set<OnboardingRoutineId>, id: OnboardingRoutineId): boolean => {
  if (inFlight.has(id)) return false;
  inFlight.add(id);
  return true;
};

/** The panel with its data: nothing while loading or when flows are off. */
export function RoutinesPanel({ agentName, channelId, states, flows = LIVE_FLOWS }: { agentName: string; channelId: string; states: AppStates; flows?: RoutinesFlows }) {
  const [available, setAvailable] = useState(false);
  const [schedules, setSchedules] = useState<ScheduleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<OnboardingRoutineId>>(() => new Set());
  const pendingRef = useRef<Set<OnboardingRoutineId>>(new Set());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void loadRoutinePanel(flows).then(loaded => {
      if (!alive.current || !loaded.available) return;
      setSchedules(loaded.schedules);
      setError(loaded.error);
      setAvailable(true);
    });
    return () => { alive.current = false; };
  }, []);

  if (!available) return null;
  const rows = routineRows(ONBOARDING_ROUTINES, states, schedules ?? [], channelId);

  async function toggle(row: RoutineRow) {
    const id = row.routine.id;
    if (!claimToggle(pendingRef.current, id)) return;
    setPending(new Set(pendingRef.current));
    setError(null);
    try {
      const result = await toggleRoutine({ flows, row, channelId, agentName });
      if (!alive.current) return;
      if (result.schedules) setSchedules(result.schedules);
      setError(result.error);
    } finally {
      pendingRef.current.delete(id);
      if (alive.current) setPending(new Set(pendingRef.current));
    }
  }

  return <RoutinesPanelView agentName={agentName} rows={rows} pending={pending} error={error} locked={schedules === null}
    onToggle={row => void toggle(row)} />;
}
