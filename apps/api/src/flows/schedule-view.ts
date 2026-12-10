import { z } from 'zod';
import type { EngineEvent, EngineSchedule, Human } from '@nest/orgops-client';
import {
  MISSED_GRACE_MS, ScheduleRuleSchema, atText, cronToRule, editVersion, isTimeZone, ruleText, ruleToCron,
  type FlowNeed, type MissedReason, type ScheduleRule, type ScheduleRun, type SchedulePausedReason, type ScheduleView, type ShownRule,
} from '@nest/schemas';

/** How long after a run was posted a turn still marks it late instead of missed. */
export const LATE_WINDOW_MS = 24 * 3_600_000;
/** The engine's `lastError` when it paused a schedule because its agent left the chat. */
const AGENT_LEFT = 'is no longer an active AGENT participant';

type PauseReason = Exclude<SchedulePausedReason, null>;
/** A schedule as Nest shows it before the viewer's rights, its chat title and its newest run are known. */
export type ScheduleBase = Omit<ScheduleView, 'lastRun' | 'chatTitle' | 'canEdit' | 'canManage'>;
/**
 * What the canvas writes into an engine schedule's (and a one-off's) `payload.nest`. A one-off also keeps the time zone
 * it was made in (an engine schedule has its own); an engine schedule keeps the client's id (`id`), so a retried
 * create finds it. The prompt is not kept here: the engine's `text` holds it (see promptOf). `prompt` is only read, from
 * rows written before that.
 */
export type NestMeta = { v: 1; rule: ScheduleRule; prompt?: string; setBy: string; paused?: 'access' | 'unavailable'; timezone?: string; id?: string };
/** Runner and agent state that says why a run did not start. */
export type RunHealth = { runnerOnline: boolean; agentRunning: boolean };

const NestMetaSchema = z.object({
  v: z.literal(1), rule: ScheduleRuleSchema, prompt: z.string().optional(), setBy: z.string(),
  paused: z.enum(['access', 'unavailable']).optional(),
  timezone: z.string().optional(),
  id: z.string().optional(),
});

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** The `nest` metadata of an engine payload, or null when it is missing or not one Nest wrote. */
export function readNest(payload: unknown): NestMeta | null {
  const parsed = NestMetaSchema.safeParse(record(payload).nest);
  return parsed.success ? parsed.data as NestMeta : null;
}

const RUN_HEADER = 'Scheduled run · ';

/**
 * The prompt in a run text, the source of truth for it (an agent, or someone on the engine's own page, may rewrite
 * it): after the canvas header `Scheduled run · … · set up by …` and its blank line, else the whole text. An older row's
 * `nest.prompt` is read only when the text has a header but no prompt after it, or no text at all.
 */
export function promptOf(text: string, nest: NestMeta | null): string {
  if (text.startsWith(RUN_HEADER)) {
    const gap = text.indexOf('\n\n');
    if (gap >= 0) return text.slice(gap + 2);
    return nest?.prompt ?? text;
  }
  return text || (nest?.prompt ?? '');
}

/** How a schedule Nest or the engine paused reads in Needs you (ruling T10-R2). */
export function schedulePausedWhy(reason: PauseReason, agent: string): string {
  if (reason === 'access') return "you can't post here any more";
  if (reason === 'agent-left') return `${agent} left the chat`;
  return 'this chat is no longer available';
}

/**
 * An engine recurring schedule as Nest shows it. The engine's own fields win, since an agent or the engine's page may
 * change them: the prompt is read from `text`, and `payload.nest.rule` is shown only while it is still the schedule's
 * cron (else the cron as a canvas rule when it is one, else the raw cron). `payload.nest` gives the creator's name.
 */
export function scheduleFromEngine(s: EngineSchedule): ScheduleBase {
  const nest = readNest(s.payload);
  const kept = nest && nest.rule.kind !== 'once' && ruleToCron(nest.rule) === s.cronExpression ? nest.rule : null;
  const rule: ShownRule = kept ?? cronToRule(s.cronExpression) ?? { kind: 'cron', expression: s.cronExpression, timezone: s.timezone };
  const prompt = promptOf(s.text, nest);
  const on = s.status === 'ACTIVE';
  // Nest's own pause reason counts only while the engine holds the schedule paused (a resume elsewhere clears it).
  const nestPaused = s.status === 'PAUSED' ? nest?.paused ?? null : null;
  const engineLeft = s.status === 'PAUSED' && s.lastError != null && s.lastError.includes(AGENT_LEFT);
  return {
    id: s.id, channelId: s.channelId, agent: s.targetAgentName, prompt, rule, timezone: s.timezone,
    on, pausedReason: nestPaused ?? (engineLeft ? 'agent-left' : null), nextAt: on ? s.nextFireAt : null,
    createdBy: s.createdById ?? '', createdAt: s.createdAt, updatedAt: s.updatedAt,
    version: editVersion({ rule, prompt, agent: s.targetAgentName, on }),
    source: s.createdByType === 'HUMAN' ? 'canvas' : 'agent',
    setBy: nest?.setBy ?? s.createdById ?? '',
  };
}

/**
 * A canvas one-off: the single delayed trigger Switchyard posted (`payload.kind: 'once'`), known by the client's
 * `scheduleId`. Its creator is the human Switchyard posted it for (`nestSwitchyard.setBy`). It is shown in the time zone
 * it was made in (`nest.timezone`), else in UTC.
 */
export function scheduleFromOnce(e: EngineEvent): ScheduleBase {
  const nest = readNest(e.payload);
  const rule: ShownRule = nest?.rule ?? { kind: 'once', day: 0, time: '00:00' };
  const prompt = promptOf(str(e.payload?.text), nest);
  const agent = str(e.payload?.targetAgentName);
  return {
    id: str(e.payload?.scheduleId), channelId: e.channelId ?? '', agent, prompt, rule,
    timezone: nest?.timezone && isTimeZone(nest.timezone) ? nest.timezone : 'UTC',
    on: true, pausedReason: null, nextAt: e.deliverAt ?? null,
    createdBy: str(record(e.payload?.nestSwitchyard).setBy), createdAt: e.createdAt, updatedAt: e.createdAt,
    version: editVersion({ rule, prompt, agent, on: true }),
    source: 'once', setBy: nest?.setBy ?? '',
  };
}

/** When a run reached the agent: a delayed event (a one-off) counts from its delivery, anything else from its post. */
export const postedAt = (e: EngineEvent) => (typeof e.deliverAt === 'number' ? Math.max(e.createdAt, e.deliverAt) : e.createdAt);
const missedReason = (health: RunHealth): MissedReason =>
  !health.runnerOnline ? 'runner offline' : !health.agentRunning ? 'agent stopped' : 'no turn started';

/**
 * One run, settled from the first turn its agent started at or after the run reached the chat (`firstTurnAt`, null
 * when none yet). Started when that turn came within `MISSED_GRACE_MS`; after the grace, late when it came within 24 h
 * and before the schedule's next newer run (`newerAt`), else missed with the reason read now from `health`. Null while
 * the run is still inside its grace with no turn: not settled yet.
 */
export function settleRun(scheduleId: string, e: EngineEvent, firstTurnAt: number | null, newerAt: number, health: RunHealth, now: number): ScheduleRun | null {
  const at = postedAt(e);
  const graceEnd = at + MISSED_GRACE_MS;
  let status: ScheduleRun['status'];
  let reason: MissedReason | null = null;
  if (firstTurnAt !== null && firstTurnAt >= at && firstTurnAt <= graceEnd) status = 'started';
  else if (now <= graceEnd) return null;
  else {
    status = firstTurnAt !== null && firstTurnAt > graceEnd && firstTurnAt <= at + LATE_WINDOW_MS && firstTurnAt < newerAt ? 'late' : 'missed';
    reason = missedReason(health);
  }
  const scheduledFor = e.payload?.scheduledFor;
  return {
    id: e.id, eventId: e.id, scheduleId,
    dueAt: typeof scheduledFor === 'number' ? scheduledFor : typeof e.deliverAt === 'number' ? e.deliverAt : e.createdAt,
    kind: e.payload?.kind === 'manual' ? 'manual' : 'scheduled', status, reason, createdAt: e.createdAt,
  };
}

/**
 * The viewer's schedule items for Needs you: each schedule paused (or flagged) for a reason, and each schedule whose
 * newest run was missed, unless a newer run inside its grace (`superseded`) took its place. A canvas schedule's items
 * go to its creator; an agent's to every member who can manage it.
 */
export function scheduleNeeds(views: ScheduleView[], viewer: Human, superseded: ReadonlySet<string> = new Set()): FlowNeed[] {
  const mine = views.filter(s => (s.source === 'agent' ? s.canManage : s.createdBy === viewer.id));
  const paused = mine.filter(s => s.pausedReason !== null).map((s): FlowNeed => {
    const why = schedulePausedWhy(s.pausedReason!, s.agent);
    return {
      key: `schedule-paused:${s.id}`, kind: 'paused', channelId: s.channelId, at: s.updatedAt, from: null,
      short: `Schedule paused · ${why}`, reason: why,
      detail: `${ruleText(s.rule)} · ${s.agent} does not run until you resume it.`,
      gate: { kind: 'schedule-paused', scheduleId: s.id },
    };
  });
  const missed = mine.flatMap((s): FlowNeed[] => {
    const run = s.lastRun;
    if (run?.status !== 'missed' || superseded.has(s.id)) return [];
    const reason = run.reason ?? 'no turn started';
    return [{
      key: `missed:${run.id}`, kind: 'missed', channelId: s.channelId, at: run.dueAt, from: s.agent,
      short: `Missed run · ${reason}`, reason,
      detail: `Scheduled run · ${ruleText(s.rule)} · ${s.agent}. Missed ${atText(run.dueAt, s.timezone)}: ${reason}. Nothing ran.`,
      gate: { kind: 'missed', scheduleId: s.id, runId: run.id },
    }];
  });
  return [...paused, ...missed];
}
