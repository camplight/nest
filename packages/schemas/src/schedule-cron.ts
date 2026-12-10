import type { ScheduleRule } from './schedules';

/** The repeat intervals a canvas schedule may use; each divides 1440, so runs land on the clock. */
export const INTERVAL_MINUTES = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440] as const;
export const INTERVAL_MESSAGE = 'Repeat every 5, 10, 15, 20 or 30 minutes, or every 1, 2, 3, 4, 6, 8, 12 or 24 hours';

/** A cron schedule the engine holds that no canvas rule expresses (an agent's own, or one edited elsewhere). */
export type CronRule = { kind: 'cron'; expression: string; timezone: string };
/** What a schedule row shows: a canvas rule, or the raw cron of one the canvas cannot read back. */
export type ShownRule = ScheduleRule | CronRule;

type Repeating = Exclude<ScheduleRule, { kind: 'once' }>;

const pad = (n: number) => String(n).padStart(2, '0');
const hm = (time: string): [number, number] => { const [h, m] = time.split(':').map(Number); return [h, m]; };

/** The cron expression (engine-side, evaluated in the schedule's time zone) for a repeating rule. Nest Mon=0 maps to cron Mon=1, Sun=0. */
export function ruleToCron(rule: Repeating): string {
  switch (rule.kind) {
    case 'interval':
      if (rule.mins < 60) return `*/${rule.mins} * * * *`;
      return rule.mins === 1440 ? '0 0 * * *' : `0 */${rule.mins / 60} * * *`;
    case 'daily': { const [h, m] = hm(rule.time); return `${m} ${h} * * *`; }
    case 'weekdays': { const [h, m] = hm(rule.time); return `${m} ${h} * * 1-5`; }
    case 'weekly': { const [h, m] = hm(rule.time); return `${m} ${h} * * ${rule.days.map(d => (d + 1) % 7).join(',')}`; }
    case 'monthly': { const [h, m] = hm(rule.time); return `${m} ${h} ${rule.dom} * *`; }
  }
}

const MINUTE = /^(?:[0-9]|[1-5][0-9])$/;
const HOUR = /^(?:[0-9]|1[0-9]|2[0-3])$/;
const DOM = /^(?:[1-9]|1[0-9]|2[0-8])$/;
const HOUR_STEPS = new Set([1, 2, 3, 4, 6, 8, 12]);
const clock = (h: string, m: string) => `${pad(Number(h))}:${pad(Number(m))}`;

/**
 * The canvas rule a cron expression is, or null. Only the exact shapes `ruleToCron` writes are read (days may come in
 * any order); `0 0 * * *` reads as a daily 00:00 rule, which runs identically to a 24-hour interval.
 */
export function cronToRule(expression: string): Repeating | null {
  const f = expression.split(' ');
  if (f.length !== 5) return null;
  const [min, hour, dom, mon, dow] = f;
  if (mon !== '*') return null;
  if (hour === '*' && dom === '*' && dow === '*') {
    const step = min.match(/^\*\/([1-9][0-9]?)$/);
    const mins = step ? Number(step[1]) : 0;
    return mins >= 5 && mins < 60 && (INTERVAL_MINUTES as readonly number[]).includes(mins) ? { kind: 'interval', mins } : null;
  }
  if (min === '0' && dom === '*' && dow === '*') {
    const step = hour.match(/^\*\/([1-9][0-9]?)$/);
    if (step && HOUR_STEPS.has(Number(step[1]))) return { kind: 'interval', mins: Number(step[1]) * 60 };
  }
  if (!MINUTE.test(min) || !HOUR.test(hour)) return null;
  const time = clock(hour, min);
  if (dom === '*' && dow === '*') return { kind: 'daily', time };
  if (dom === '*' && dow === '1-5') return { kind: 'weekdays', time };
  if (dom === '*' && /^[0-6](?:,[0-6])*$/.test(dow)) {
    const days = dow.split(',').map(d => (Number(d) + 6) % 7);
    if (new Set(days).size !== days.length) return null;
    return { kind: 'weekly', days: days.sort((a, b) => a - b), time };
  }
  if (dow === '*' && DOM.test(dom)) return { kind: 'monthly', dom: Number(dom), time };
  return null;
}

/** FNV-1a 32-bit over the fields people edit, so a stale edit is told apart from a fresh one without a stored counter. */
export function editVersion(fields: { rule: ShownRule; prompt: string; agent: string; on: boolean }): number {
  const text = JSON.stringify({ rule: fields.rule, prompt: fields.prompt, agent: fields.agent, on: fields.on });
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
