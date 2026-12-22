import { z } from 'zod';
import { INTERVAL_MESSAGE, INTERVAL_MINUTES, type CronRule, type ShownRule } from './schedule-cron';

/** A booked run that has not started this long after it was due is missed. */
export const MISSED_GRACE_MS = 600_000;
export const MAX_SCHEDULES_PER_CHAT = 10;
export const MAX_SCHEDULES_PER_CREATOR = 100;
export const MAX_SCHEDULE_PROMPT = 4_000;

/** Days run Monday = 0 … Sunday = 6, as in the mock. */
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const DAYL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const day = z.number().int().min(0).max(6);
const days = z.array(day).min(1).max(7)
  .refine(list => list.every((d, i) => i === 0 || d > list[i - 1]), { message: 'Days must be unique and in order' });

export const ScheduleRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('once'), day, time }).strict(),
  z.object({ kind: z.literal('daily'), time }).strict(),
  z.object({ kind: z.literal('weekdays'), time }).strict(),
  z.object({ kind: z.literal('weekly'), days, time }).strict(),
  z.object({ kind: z.literal('monthly'), dom: z.number().int().min(1).max(28), time }).strict(),
  z.object({ kind: z.literal('interval'), mins: z.number().int().refine(m => (INTERVAL_MINUTES as readonly number[]).includes(m), { message: INTERVAL_MESSAGE }) }).strict(),
]);
export type ScheduleRule = z.infer<typeof ScheduleRuleSchema>;
/** Task 13's webhook triggers and app-event triggers read like a rule in lists (S5). */
export type RuleLike = ScheduleRule | CronRule | { kind: 'webhook' } | { kind: 'app' };

/** An IANA time zone this runtime knows. `supportedValuesOf` is not used: it leaves out 'UTC' (S3). */
export function isTimeZone(timeZone: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone }); return true; } catch { return false; }
}

const prompt = z.string().trim().min(1).max(MAX_SCHEDULE_PROMPT);
const agent = z.string().min(1).max(200);

export const NewScheduleSchema = z.object({
  id: z.string().uuid(),
  channelId: z.string().min(1).max(200),
  agent,
  prompt,
  rule: ScheduleRuleSchema,
  timezone: z.string().min(1).max(64).refine(isTimeZone, { message: 'Unknown time zone' }),
}).strict();
export type NewSchedule = z.infer<typeof NewScheduleSchema>;

export const SchedulePatchSchema = z.object({
  prompt: prompt.optional(),
  agent: agent.optional(),
  rule: ScheduleRuleSchema.optional(),
  on: z.boolean().optional(),
  version: z.number().int().min(0),
}).strict();
export type SchedulePatch = z.infer<typeof SchedulePatchSchema>;

/** Why Nest paused a schedule; null when a person paused it. */
export type SchedulePausedReason = 'access' | 'agent-left' | 'unavailable' | null;
export type MissedReason = 'runner offline' | 'agent stopped' | 'no turn started';

export type Schedule = {
  id: string; channelId: string; agent: string; prompt: string; rule: ScheduleRule; timezone: string;
  on: boolean; pausedReason: SchedulePausedReason;
  /** The next due time while on; null when paused or when the rule never runs again. */
  nextAt: number | null;
  createdBy: string; createdAt: number; updatedAt: number; version: number;
};
export type ScheduleRun = {
  /** The trigger event's id in the engine; `eventId` repeats it. */
  id: string; scheduleId: string; dueAt: number; eventId: string | null;
  kind: 'scheduled' | 'manual';
  status: 'started' | 'missed' | 'late' | 'superseded';
  reason: MissedReason | null; createdAt: number;
};
/** A schedule as GET /api/flows/schedules lists it. canManage: pause, delete, Run now. canEdit: prompt, agent and rule. */
export type ScheduleView = Omit<Schedule, 'rule'> & {
  rule: ShownRule;
  /** `canvas`: made here; `agent`: an agent's own engine schedule; `once`: a one-off booked as an event. `createdBy` is then the agent's name. */
  source: 'canvas' | 'agent' | 'once';
  /** Who set it up, as shown in the run text. */
  setBy: string;
  lastRun: ScheduleRun | null; chatTitle: string; canEdit: boolean; canManage: boolean;
};
/** A future scheduled event an agent booked itself (engine source `agent:<name>`), listed as `set by <name>`. */
export type AgentMadeSchedule = { eventId: string; channelId: string; agent: string; at: number; text: string };

// ---------------------------------------------------------------------------------------------------------------------
// Webhook triggers: POST /api/hooks/<token> wakes the trigger's agent in its chat. Only a sha256 of the token is stored.

export const MAX_TRIGGERS_PER_CHAT = 5;
export const MAX_TRIGGER_LABEL = 60;
/** The largest body a webhook call may carry (64 KiB); one byte more answers 413. */
export const MAX_HOOK_BYTES = 65_536;
/** Calls per trigger in any 60 s; the next answers 429. */
export const HOOK_CALLS_PER_MINUTE = 30;
/** Payload text kept inline in the post; a longer body is attached as `webhook-payload.json` too. */
export const HOOK_INLINE_CHARS = 16_000;
export const HOOK_PAYLOAD_FILE = 'webhook-payload.json';
/** `nest_hook_` and 32 random bytes in base64url (43 characters). */
export const HOOK_TOKEN_PATTERN = /^nest_hook_[A-Za-z0-9_-]{43}$/;

export const MAX_WEBHOOK_CONFIG_CHARS = 8_000;
const webhookPath = z.string().regex(/^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/, 'Invalid payload path').max(200);
const webhookScalar = z.union([z.string().max(200), z.number(), z.boolean()]);
export const WebhookSignatureSchema = z.object({
  /** `trello-hmac-sha1`: Trello `x-trello-webhook` (base64 HMAC-SHA1 over rawBody + callbackUrl). `hmac-sha256`: HMAC-SHA256 over rawBody. */
  scheme: z.enum(['trello-hmac-sha1', 'hmac-sha256']),
  /** Engine secret key name (read via the target agent's secret context; never stored in product DB). */
  secretKey: z.string().regex(/^[A-Z0-9_]{1,100}$/, 'Secret key must use A-Z, 0-9, and _'),
  header: z.string().trim().min(1).max(100).optional(),
  prefix: z.string().max(32).optional(),
  encoding: z.enum(['hex', 'base64']).optional(),
  callbackUrl: z.string().url().max(500).optional(),
}).strict();
export const WebhookConditionSchema = z.object({
  path: webhookPath,
  op: z.enum(['eq', 'neq', 'in', 'notIn', 'exists', 'contains']),
  value: z.union([webhookScalar, z.array(webhookScalar).min(1).max(50)]).optional(),
  ignoreCase: z.boolean().optional(),
}).strict().superRefine((c, ctx) => {
  if (c.op === 'exists') return;
  if (c.op === 'in' || c.op === 'notIn') {
    if (!Array.isArray(c.value)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${c.op} requires an array value` });
    return;
  }
  if (c.value === undefined || Array.isArray(c.value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${c.op} requires a scalar value` });
  }
});
export const WebhookFilterSchema = z.object({
  all: z.array(WebhookConditionSchema).max(20).optional(),
  any: z.array(WebhookConditionSchema).max(20).optional(),
  anyOf: z.array(z.array(WebhookConditionSchema).min(1).max(10)).max(20).optional(),
}).strict();
export const WebhookConfigSchema = z.object({
  signature: WebhookSignatureSchema.optional(),
  filter: WebhookFilterSchema.optional(),
  deliveryIdPath: webhookPath.optional(),
}).strict().refine(c => JSON.stringify(c).length <= MAX_WEBHOOK_CONFIG_CHARS, { message: 'The webhook settings are too large' });
export type WebhookSignature = z.infer<typeof WebhookSignatureSchema>;
export type WebhookCondition = z.infer<typeof WebhookConditionSchema>;
export type WebhookFilter = z.infer<typeof WebhookFilterSchema>;
export type WebhookConfig = z.infer<typeof WebhookConfigSchema>;

const triggerLabel = z.string().trim().min(1).max(MAX_TRIGGER_LABEL);
export const NewTriggerSchema = z.object({
  kind: z.literal('webhook').optional(),
  id: z.string().uuid(),
  channelId: z.string().min(1).max(200),
  agent,
  prompt,
  label: triggerLabel,
  config: WebhookConfigSchema.nullable().optional(),
}).strict();
export type NewTrigger = z.infer<typeof NewTriggerSchema>;
export const TriggerPatchSchema = z.object({
  prompt: prompt.optional(),
  agent: agent.optional(),
  label: triggerLabel.optional(),
  on: z.boolean().optional(),
  config: WebhookConfigSchema.nullable().optional(),
  version: z.number().int().min(0),
}).strict();
export type TriggerPatch = z.infer<typeof TriggerPatchSchema>;

export type Trigger = {
  id: string; channelId: string; agent: string; prompt: string; label: string;
  /** `webhook`: a call to its URL runs it. `app`: an event from a connected app (through Composio) runs it. */
  kind: TriggerKind;
  /** An app trigger's toolkit (`github`), its Composio trigger type (`GITHUB_COMMIT_EVENT`) and that type's config; null for a webhook. */
  app: string | null; triggerSlug: string | null; config: Record<string, unknown> | null;
  on: boolean; pausedReason: SchedulePausedReason;
  /** The last 4 characters of the token, for the masked URL; '' for an app trigger, which has no URL. */
  tokenHint: string;
  /** When a call last posted; null before the first. */
  lastAt: number | null;
  createdBy: string; createdAt: number; rotatedAt: number; updatedAt: number; version: number;
};
/** A trigger as GET /api/flows/schedules lists it. canEdit (creator): prompt, agent, label, rotate. canManage: pause, delete. */
export type TriggerView = Trigger & { canEdit: boolean; canManage: boolean };
/** POST /api/flows/triggers: the URL is in this answer (and a rotation's) only; afterwards only its hint is known. */
export type CreatedTrigger = { trigger: TriggerView; url: string };

// ---------------------------------------------------------------------------------------------------------------------
// App-event triggers: Composio delivers a connected app's event to POST /api/hooks/composio, signed with the project's
// webhook secret, and it wakes the trigger's agent in its chat exactly as a webhook call does.

export type TriggerKind = 'webhook' | 'app';
/** The longest trigger config, in JSON characters, Nest passes on to Composio. */
export const MAX_APP_TRIGGER_CONFIG_CHARS = 8_000;
/** Seconds a Composio delivery's `webhook-timestamp` may be from now, either way. */
export const APP_EVENT_TOLERANCE_S = 300;
/** Event ids are remembered this long, so a redelivery within it posts nothing. */
export const APP_EVENT_DEDUPE_MS = 7 * 86_400_000;
const slug = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'Unknown app or event');
export const NewAppTriggerSchema = z.object({
  kind: z.literal('app'),
  id: z.string().uuid(),
  channelId: z.string().min(1).max(200),
  agent,
  prompt,
  label: triggerLabel,
  /** The toolkit slug of an app the creator has connected. */
  app: slug,
  /** A trigger type Composio offers for that app. */
  triggerSlug: slug,
  config: z.record(z.unknown()).refine(c => JSON.stringify(c).length <= MAX_APP_TRIGGER_CONFIG_CHARS, { message: 'The event settings are too large' }),
}).strict();
export type NewAppTrigger = z.infer<typeof NewAppTriggerSchema>;
/** POST /api/flows/triggers with `kind: 'app'`: no URL, since Composio delivers to Nest. */
export type CreatedAppTrigger = { trigger: TriggerView };
/** A trigger type Composio offers for an app (GET /api/flows/app-triggers/types?app=): `config` is its JSON schema. */
export type AppTriggerType = { slug: string; name: string; description: string; config: unknown };

// ---------------------------------------------------------------------------------------------------------------------
// Time zones. Pure: the only clock is the `after` argument.

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}
type Wall = { y: number; mo: number; d: number; h: number; mi: number };
function wallAt(t: number, timeZone: string): Wall & { s: number } {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(t)) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return { y: parts.year, mo: parts.month - 1, d: parts.day, h: parts.hour % 24, mi: parts.minute, s: parts.second };
}
/** The zone's offset from UTC at instant `t`, in ms (wall clock minus UTC). */
function offsetAt(t: number, timeZone: string): number {
  const w = wallAt(t, timeZone);
  return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in `timeZone`. Offsets are read at the guess and a day either side; of the
 * candidates that really show this wall time, the earliest wins (an ambiguous time runs at its first occurrence). A
 * time that does not exist (a DST gap) moves one hour later.
 */
function wallToUtc(w: Wall, timeZone: string, shifted = false): number {
  const guess = Date.UTC(w.y, w.mo, w.d, w.h, w.mi);
  const offsets = new Set([offsetAt(guess - 86_400_000, timeZone), offsetAt(guess, timeZone), offsetAt(guess + 86_400_000, timeZone)]);
  const valid = [...offsets].map(o => guess - o).filter(t => offsetAt(t, timeZone) === guess - t).sort((a, b) => a - b);
  if (valid.length) return valid[0];
  if (!shifted) return wallToUtc({ ...w, h: w.h + 1 }, timeZone, true);
  return guess - offsetAt(guess - 86_400_000, timeZone);
}

/** The next multiple of `mins` after local midnight in `tz`, strictly after `after`, never past the next local midnight. */
function nextIntervalRun(mins: number, tz: string, after: number): number {
  const w = wallAt(after, tz);
  const midnight = wallToUtc({ y: w.y, mo: w.mo, d: w.d, h: 0, mi: 0 }, tz);
  const next = midnight + (Math.floor((after - midnight) / (mins * 60_000)) + 1) * mins * 60_000;
  const tomorrow = wallToUtc({ y: w.y, mo: w.mo, d: w.d + 1, h: 0, mi: 0 }, tz);
  return next < tomorrow || tomorrow <= after ? next : tomorrow;
}

const MAX_DAYS = 400;
/**
 * The first run strictly after `after`, or null when none falls within 400 days. Pure and deterministic: wall-clock
 * candidates in `tz`, day by day from `after`'s local date. `interval` is the next clock-aligned multiple of its minutes from local midnight.
 */
export function nextRunAt(rule: ScheduleRule, tz: string, after: number): number | null {
  if (rule.kind === 'interval') return nextIntervalRun(rule.mins, tz, after);
  const [h, mi] = rule.time.split(':').map(Number);
  const start = wallAt(after, tz);
  for (let i = 0; i <= MAX_DAYS; i++) {
    const date = new Date(Date.UTC(start.y, start.mo, start.d + i));
    const weekday = (date.getUTCDay() + 6) % 7;
    const dom = date.getUTCDate();
    const matches = rule.kind === 'daily'
      || (rule.kind === 'weekdays' && weekday < 5)
      || (rule.kind === 'weekly' && rule.days.includes(weekday))
      || (rule.kind === 'monthly' && dom === rule.dom)
      || (rule.kind === 'once' && weekday === rule.day);
    if (!matches) continue;
    const t = wallToUtc({ y: date.getUTCFullYear(), mo: date.getUTCMonth(), d: dom, h, mi }, tz);
    if (t > after) return t;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Typed schedules: the bottom box's chip (the mock's parseSched, excerpt 481-492, made strict).

/** Day names in full or short (`mon`, `tue`/`tues`, `thu`/`thur`/`thurs`, …), optionally plural; the first three letters say which. */
const DAY_WORD = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)s?';
const SHORT_DAYS = DAYS.map(d => d.toLowerCase());
/** `2 hours`, `3 hrs`, `12 h`. */
const HOURS = '\\d+ ?(?:hours?|hrs?|h)';
const EVERY_HOURS = new RegExp(`\\bevery (?:(\\d+) ?(?:hours?|hrs?|h)|hour)\\b`);
/**
 * The minutes an `every N min`, `every N hours` or `every hour` in a text asks for, as typed (not checked against
 * INTERVAL_MINUTES), or null. `s` is lower case.
 */
export function typedIntervalMinutes(s: string): number | null {
  const mins = s.match(/\bevery (\d+) ?min(?:ute)?s?\b/);
  if (mins) return Number(mins[1]);
  const hours = s.match(EVERY_HOURS);
  return hours ? Number(hours[1] ?? 1) * 60 : null;
}
const TRIGGER = new RegExp(`\\bevery (?:day|morning|evening|weekday|${DAY_WORD}|week|month|hour|\\d+ ?min(?:ute)?s?|${HOURS})\\b|\\bdaily\\b|\\bweekdays?\\b|\\btomorrow\\b`);
const DAY_ANY = new RegExp(`\\b${DAY_WORD}\\b`, 'g');
const DAY_CUE = /\b(?:every|on)\s+$/;
const DAY_JOIN = /^\s*(?:(?:,|&|\/|and)\s*)+$/;
const DAY_RANGE = /^\s*(?:-|–|—|to|through|thru)\s*$/;
/** What must come right before a range's first day when the text also asks for every day (`every`, `on`, `every day`, `daily`). */
const RANGE_CUE = /(?:\b(?:every|on)\s+|\b(?:every day|daily)\s*,?\s*)$/;
const EVERY_DAY = /\bevery day\b|\bdaily\b/;

/**
 * The days a text names as days, Mon=0, sorted. Short names are common words (`sat`, `sun`, `c'mon`), so a day counts
 * only right after `every` or `on`, or after a list joiner (`,` `and` `&` `/`) that follows a counted day. A full name
 * also counts anywhere after `every` or `on`. A range (`mon to fri`, `monday-friday`) counts both ends and the days
 * between; when the text also says `every day` or `daily`, only right after `every`, `on`, `every day` or `daily`, so
 * a range in ordinary text (`the mon-fri team … every day`) leaves the repeat daily.
 */
function namedDays(s: string): number[] {
  const cue = s.search(/\b(?:every|on)\b/);
  const daily = EVERY_DAY.test(s);
  const found = [...s.matchAll(DAY_ANY)].map(m => ({
    day: SHORT_DAYS.indexOf(m[1].slice(0, 3)), full: m[1].endsWith('day'), start: m.index!, end: m.index! + m[0].length,
  }));
  const counted = new Set<number>(), days = new Set<number>();
  found.forEach((m, i) => {
    const prev = i > 0 ? found[i - 1] : null, gap = prev ? s.slice(prev.end, m.start) : '';
    if (prev && DAY_RANGE.test(gap) && (!daily || RANGE_CUE.test(s.slice(0, prev.start)))) {
      for (let d = prev.day; ; d = (d + 1) % 7) { days.add(d); if (d === m.day) break; }
      counted.add(i - 1).add(i);
      return;
    }
    if (DAY_CUE.test(s.slice(0, m.start)) || (m.full && cue >= 0 && m.start > cue) || (prev && counted.has(i - 1) && DAY_JOIN.test(gap))) {
      counted.add(i);
      days.add(m.day);
    }
  });
  return [...days].sort((a, b) => a - b);
}

/** The weekday (Mon=0) at instant `t` in `tz`. */
function weekdayAt(t: number, tz: string): number {
  const w = wallAt(t, tz);
  return (new Date(Date.UTC(w.y, w.mo, w.d)).getUTCDay() + 6) % 7;
}

/**
 * The repeating rule a typed message asks for, such as `every Monday at 9 …`, or null. Deterministic: `now` and `tz`
 * only fix the weekday of `tomorrow` and of a bare `every week` (today's). A result always passes ScheduleRuleSchema;
 * anything else, including an unknown time zone or an impossible time, is null. It never throws.
 */
export function parseScheduleText(text: string, now: number, tz: string): ScheduleRule | null {
  try {
    if (typeof text !== 'string') return null;
    const s = text.toLowerCase();
    if (!TRIGGER.test(s)) return null;
    const mins = typedIntervalMinutes(s);
    if (mins !== null) return valid({ kind: 'interval', mins });
    const at = s.match(/\bat (\d+)(?::(\d+))?\s*(?:([ap])\.?m\.?)?(?![a-z0-9])/);
    const evening = /\bevening\b/.test(s);
    let hh = at ? Number(at[1]) : /\bmorning\b/.test(s) ? 8 : evening ? 18 : 9;
    if (at?.[2] !== undefined && at[2].length !== 2) return null;
    const mm = at?.[2] ? Number(at[2]) : 0;
    const half = at?.[3] as 'a' | 'p' | undefined;
    if (half && (hh < 1 || hh > 12)) return null;
    if (half === 'p' && hh < 12) hh += 12;
    else if (half === 'a' && hh === 12) hh = 0;
    // `every evening at 7` is 19:00; a morning hour is already right.
    else if (at && !half && evening && hh < 12) hh += 12;
    if (hh > 23 || mm > 59) return null;
    const time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    if (/\btomorrow\b/.test(s)) return valid({ kind: 'once', day: (weekdayAt(now, tz) + 1) % 7, time });
    if (/\bweekdays?\b|\bevery morning\b/.test(s)) return valid({ kind: 'weekdays', time });
    const days = namedDays(s);
    if (days.join() === '0,1,2,3,4') return valid({ kind: 'weekdays', time });
    if (days.length) return valid({ kind: 'weekly', days, time });
    if (/\bevery week\b/.test(s)) return valid({ kind: 'weekly', days: [weekdayAt(now, tz)], time });
    if (/\bmonth\b/.test(s)) return valid({ kind: 'monthly', dom: 1, time });
    return valid({ kind: 'daily', time });
  } catch {
    return null;
  }
}
function valid(rule: ScheduleRule): ScheduleRule | null {
  const parsed = ScheduleRuleSchema.safeParse(rule);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Copy, exactly as the mock (excerpt 409-416). `at` is a once rule's run as atText; without it, the rule's own day.
// An interval of whole hours reads in hours (`Every hour`, `Every 2 hours`; short `1 h`, `2 h`).

export function ruleText(rule: RuleLike, at?: string): string {
  switch (rule.kind) {
    case 'webhook': return 'When the webhook is called';
    case 'app': return 'When the app event happens';
    case 'cron': return `Cron ${rule.expression} · ${rule.timezone}`;
    case 'interval': return rule.mins >= 60 && rule.mins % 60 === 0
      ? (rule.mins === 60 ? 'Every hour' : `Every ${rule.mins / 60} hours`)
      : `Every ${rule.mins} min`;
    case 'daily': return `Every day at ${rule.time}`;
    case 'weekdays': return `Weekdays at ${rule.time}`;
    case 'weekly': return `Every ${rule.days.map(d => DAYL[d]).join(', ') || '…'} at ${rule.time}`;
    case 'monthly': return `Monthly on day ${rule.dom} at ${rule.time}`;
    case 'once': return `Once · ${at ?? `${DAYL[rule.day]} ${rule.time}`}`;
  }
}

export function shortRule(rule: RuleLike, at?: string): string {
  switch (rule.kind) {
    case 'webhook': return 'webhook';
    case 'app': return 'app event';
    case 'cron': return 'cron';
    case 'interval': return rule.mins >= 60 && rule.mins % 60 === 0 ? `${rule.mins / 60} h` : `${rule.mins} min`;
    case 'daily': return `Daily ${rule.time}`;
    case 'weekdays': return `Weekdays ${rule.time}`;
    case 'weekly': return `${rule.days.map(d => DAYS[d]).join(' ')} ${rule.time}`;
    case 'monthly': return 'Monthly';
    case 'once': return `Once ${at ?? `${DAYS[rule.day]} ${rule.time}`}`;
  }
}

/** The mock's `rel`: `in N min`, `in N h`, `tomorrow` or `in N days`; `—` without a time. */
export function relTime(t: number | null, now: number): string {
  if (!t) return '—';
  const m = Math.round((t - now) / 60_000);
  if (m < 60) return `in ${m} min`;
  if (m < 60 * 20) return `in ${Math.round(m / 60)} h`;
  const d = Math.round(m / 1440);
  return d <= 1 ? 'tomorrow' : `in ${d} days`;
}

/** The mock's `atTxt` in a time zone: `Mon 09:00`. */
export function atText(t: number, tz: string): string {
  const w = wallAt(t, tz);
  const weekday = (new Date(Date.UTC(w.y, w.mo, w.d)).getUTCDay() + 6) % 7;
  return `${DAYS[weekday]} ${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`;
}
