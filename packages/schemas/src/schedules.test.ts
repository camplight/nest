import { describe, expect, it } from 'vitest';
import {
  MAX_SCHEDULES_PER_CHAT, MAX_SCHEDULES_PER_CREATOR, MISSED_GRACE_MS, NewScheduleSchema, NewTriggerSchema, ScheduleRuleSchema, SchedulePatchSchema, TriggerPatchSchema, WebhookConfigSchema,
  atText, isTimeZone, nextRunAt, parseScheduleText, relTime, ruleText, shortRule, type RuleLike, type ScheduleRule,
} from './schedules';
import { INTERVAL_MINUTES } from './schedule-cron';

const id = '11111111-1111-4111-8111-111111111111';
const MIN = 60_000;

describe('nextRunAt', () => {
  it('runs weekly Monday 09:00 in Sofia at 07:00 UTC before DST and 06:00 UTC after (Review Focus 4)', () => {
    const rule: ScheduleRule = { kind: 'weekly', days: [0], time: '09:00' };
    expect(nextRunAt(rule, 'Europe/Sofia', Date.UTC(2026, 2, 23, 6))).toBe(Date.UTC(2026, 2, 23, 7));
    expect(nextRunAt(rule, 'Europe/Sofia', Date.UTC(2026, 2, 23, 8))).toBe(Date.UTC(2026, 2, 30, 6));
  });
  it('moves a time in the DST gap one hour later and takes the first of an ambiguous time (Review Focus 4)', () => {
    const rule: ScheduleRule = { kind: 'daily', time: '03:30' };
    expect(nextRunAt(rule, 'Europe/Sofia', Date.UTC(2026, 2, 28, 23))).toBe(Date.UTC(2026, 2, 29, 1, 30));
    expect(nextRunAt(rule, 'Europe/Sofia', Date.UTC(2026, 9, 24, 23))).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });
  it('skips the weekend for weekdays', () => {
    // Friday 2026-11-13, 18:00 UTC.
    expect(nextRunAt({ kind: 'weekdays', time: '08:00' }, 'UTC', Date.UTC(2026, 10, 13, 18))).toBe(Date.UTC(2026, 10, 16, 8));
  });
  it('runs monthly on its day of the month', () => {
    expect(nextRunAt({ kind: 'monthly', dom: 1, time: '09:00' }, 'UTC', Date.UTC(2026, 0, 31, 12))).toBe(Date.UTC(2026, 1, 1, 9));
  });
  it('aligns an interval to the clock from local midnight', () => {
    expect(nextRunAt({ kind: 'interval', mins: 15 }, 'UTC', Date.UTC(2026, 11, 7, 9, 7))).toBe(Date.UTC(2026, 11, 7, 9, 15));
    expect(nextRunAt({ kind: 'interval', mins: 120 }, 'UTC', Date.UTC(2026, 11, 7, 9, 7))).toBe(Date.UTC(2026, 11, 7, 10, 0));
    expect(nextRunAt({ kind: 'interval', mins: 15 }, 'UTC', Date.UTC(2026, 11, 7, 9, 15))).toBe(Date.UTC(2026, 11, 7, 9, 30));
    expect(nextRunAt({ kind: 'interval', mins: 1440 }, 'UTC', Date.UTC(2026, 11, 7, 9, 7))).toBe(Date.UTC(2026, 11, 8));
    // Sofia is UTC+2 in December: local 11:07 -> next quarter hour 11:15 local = 09:15 UTC.
    expect(nextRunAt({ kind: 'interval', mins: 15 }, 'Europe/Sofia', Date.UTC(2026, 11, 7, 9, 7))).toBe(Date.UTC(2026, 11, 7, 9, 15));
    expect(nextRunAt({ kind: 'interval', mins: 60 }, 'Asia/Kolkata', Date.UTC(2026, 11, 7, 9, 7))).toBe(Date.UTC(2026, 11, 7, 9, 30));
  });
  it('moves a once rule already past this week to the next week', () => {
    // Wednesday 2026-11-11, 11:00 UTC; the rule is Wednesday 10:00.
    expect(nextRunAt({ kind: 'once', day: 2, time: '10:00' }, 'UTC', Date.UTC(2026, 10, 11, 11))).toBe(Date.UTC(2026, 10, 18, 10));
    expect(nextRunAt({ kind: 'once', day: 2, time: '12:00' }, 'UTC', Date.UTC(2026, 10, 11, 11))).toBe(Date.UTC(2026, 10, 11, 12));
  });
  it('is strictly after the time it is given', () => {
    expect(nextRunAt({ kind: 'daily', time: '09:00' }, 'UTC', Date.UTC(2026, 10, 11, 9))).toBe(Date.UTC(2026, 10, 12, 9));
  });
});

describe('rule copy (mock excerpt 409-416)', () => {
  const cases: [RuleLike, string, string][] = [
    [{ kind: 'interval', mins: 30 }, 'Every 30 min', '30 min'],
    [{ kind: 'interval', mins: 60 }, 'Every hour', '1 h'],
    [{ kind: 'interval', mins: 120 }, 'Every 2 hours', '2 h'],
    [{ kind: 'interval', mins: 1440 }, 'Every 24 hours', '24 h'],
    [{ kind: 'daily', time: '07:30' }, 'Every day at 07:30', 'Daily 07:30'],
    [{ kind: 'weekdays', time: '08:00' }, 'Weekdays at 08:00', 'Weekdays 08:00'],
    [{ kind: 'weekly', days: [0, 4], time: '09:00' }, 'Every Monday, Friday at 09:00', 'Mon Fri 09:00'],
    [{ kind: 'monthly', dom: 3, time: '10:00' }, 'Monthly on day 3 at 10:00', 'Monthly'],
    [{ kind: 'once', day: 2, time: '10:00' }, 'Once · Wednesday 10:00', 'Once Wed 10:00'],
    [{ kind: 'webhook' }, 'When the webhook is called', 'webhook'],
    [{ kind: 'cron', expression: '0 9 * * 1', timezone: 'Europe/Sofia' }, 'Cron 0 9 * * 1 · Europe/Sofia', 'cron'],
  ];
  it.each(cases)('%j reads "%s" and "%s"', (rule, text, short) => {
    expect(ruleText(rule)).toBe(text);
    expect(shortRule(rule)).toBe(short);
  });
  it('uses the given run time for a once rule', () => {
    expect(ruleText({ kind: 'once', day: 2, time: '10:00' }, 'Wed 10:00')).toBe('Once · Wed 10:00');
    expect(shortRule({ kind: 'once', day: 2, time: '10:00' }, 'Thu 09:15')).toBe('Once Thu 09:15');
  });
  it('reads relative and absolute times like the mock', () => {
    const now = Date.UTC(2026, 10, 11, 9);
    expect(relTime(now + 5 * MIN, now)).toBe('in 5 min');
    expect(relTime(now + 3 * 60 * MIN, now)).toBe('in 3 h');
    expect(relTime(now + 22 * 60 * MIN, now)).toBe('tomorrow');
    expect(relTime(now + 3 * 1440 * MIN, now)).toBe('in 3 days');
    expect(relTime(null, now)).toBe('—');
    expect(atText(Date.UTC(2026, 2, 30, 6), 'Europe/Sofia')).toBe('Mon 09:00');
    expect(atText(Date.UTC(2026, 10, 15, 23, 5), 'UTC')).toBe('Sun 23:05');
  });
});

describe('schedule schemas', () => {
  const base = { id, channelId: 'c1', agent: 'Pip', prompt: 'Recap the week', rule: { kind: 'daily', time: '09:00' }, timezone: 'Europe/Sofia' };
  it('accepts every rule kind and UTC', () => {
    for (const rule of [
      { kind: 'once', day: 6, time: '23:59' }, { kind: 'daily', time: '00:00' }, { kind: 'weekdays', time: '08:00' },
      { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], time: '09:00' }, { kind: 'monthly', dom: 28, time: '09:00' },
      ...INTERVAL_MINUTES.map(mins => ({ kind: 'interval', mins })),
    ]) expect(ScheduleRuleSchema.safeParse(rule).success, JSON.stringify(rule)).toBe(true);
    expect(NewScheduleSchema.safeParse({ ...base, timezone: 'UTC' }).success).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
  });
  it('rejects mins 4, 24:00, dom 29, an unknown time zone and bad weekly days', () => {
    expect(ScheduleRuleSchema.safeParse({ kind: 'interval', mins: 4 }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'interval', mins: 1441 }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'interval', mins: 45 }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'daily', time: '24:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'daily', time: '9:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'monthly', dom: 29, time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'once', day: 7, time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'weekly', days: [], time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'weekly', days: [1, 1], time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'weekly', days: [2, 1], time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'weekly', days: [7], time: '09:00' }).success).toBe(false);
    expect(ScheduleRuleSchema.safeParse({ kind: 'webhook' }).success).toBe(false);
    expect(NewScheduleSchema.safeParse({ ...base, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
  it('limits the prompt and needs a version on a patch', () => {
    expect(NewScheduleSchema.safeParse({ ...base, prompt: '' }).success).toBe(false);
    expect(NewScheduleSchema.safeParse({ ...base, prompt: 'x'.repeat(4001) }).success).toBe(false);
    expect(NewScheduleSchema.safeParse({ ...base, prompt: 'x'.repeat(4000) }).success).toBe(true);
    expect(SchedulePatchSchema.safeParse({ on: false }).success).toBe(false);
    expect(SchedulePatchSchema.safeParse({ on: false, version: 0 }).success).toBe(true);
    expect(SchedulePatchSchema.safeParse({ version: 0, timezone: 'UTC' }).success).toBe(false);
  });
  it('exports the limits', () => {
    expect([MISSED_GRACE_MS, MAX_SCHEDULES_PER_CHAT, MAX_SCHEDULES_PER_CREATOR]).toEqual([600_000, 10, 100]);
  });
});

describe('parseScheduleText', () => {
  // Wednesday 2026-11-11, 12:00 in Sofia.
  const now = Date.UTC(2026, 10, 11, 10);
  const parse = (text: string, at = now, tz = 'Europe/Sofia') => parseScheduleText(text, at, tz);
  it('reads the brief\'s examples', () => {
    expect(parse('every Monday at 9 send the digest')).toEqual({ kind: 'weekly', days: [0], time: '09:00' });
    expect(parse('every 15 min check errors')).toEqual({ kind: 'interval', mins: 15 });
    expect(parse('every 2 min')).toBeNull();
    expect(parse('daily at 6pm')).toEqual({ kind: 'daily', time: '18:00' });
    expect(parse('tomorrow at 9:30am')).toEqual({ kind: 'once', day: 3, time: '09:30' });
    expect(parse('weekdays at 8')).toEqual({ kind: 'weekdays', time: '08:00' });
    expect(parse('every month')).toEqual({ kind: 'monthly', dom: 1, time: '09:00' });
    expect(parse('every day at 25:00')).toBeNull();
    expect(parse('do it every time')).toBeNull();
    expect(parse('every evening')).toEqual({ kind: 'daily', time: '18:00' });
  });
  it('needs a trigger word', () => {
    expect(parse('send the digest at 9')).toBeNull();
    expect(parse('everyone at 9')).toBeNull();
    expect(parse('')).toBeNull();
    expect(parse('@Pip every Monday at 9 post the recap')).toEqual({ kind: 'weekly', days: [0], time: '09:00' });
    expect(parse('Every Friday post the notes')).toEqual({ kind: 'weekly', days: [4], time: '09:00' });
  });
  it('keeps intervals to the allowed minutes', () => {
    expect(parse('every 5 minutes')).toEqual({ kind: 'interval', mins: 5 });
    expect(parse('every 1440 mins')).toEqual({ kind: 'interval', mins: 1440 });
    expect(parse('every 15 min')).toEqual({ kind: 'interval', mins: 15 });
    expect(parse('every 45 min')).toBeNull();
  });
  it('reads hours as an interval of whole hours, refusing lengths the clock cannot keep', () => {
    expect(parse('every 2 hours check the queue')).toEqual({ kind: 'interval', mins: 120 });
    expect(parse('every hour')).toEqual({ kind: 'interval', mins: 60 });
    expect(parse('every 1 hour')).toEqual({ kind: 'interval', mins: 60 });
    expect(parse('every 3 hrs')).toEqual({ kind: 'interval', mins: 180 });
    expect(parse('every 12 h')).toEqual({ kind: 'interval', mins: 720 });
    expect(parse('every 24 hours')).toEqual({ kind: 'interval', mins: 1440 });
    expect(parse('every 5 hours')).toBeNull();
    expect(parse('every 9 hello')).toBeNull();
    expect(parse('every 1441 min')).toBeNull();
    expect(parse('every 4min')).toBeNull();
  });
  it('reads 12am, 12pm and minutes, and refuses impossible times', () => {
    expect(parse('daily at 12am')).toEqual({ kind: 'daily', time: '00:00' });
    expect(parse('daily at 12pm')).toEqual({ kind: 'daily', time: '12:00' });
    expect(parse('daily at 7:05 pm')).toEqual({ kind: 'daily', time: '19:05' });
    expect(parse('every morning')).toEqual({ kind: 'weekdays', time: '08:00' });
    expect(parse('every weekday at 17:45')).toEqual({ kind: 'weekdays', time: '17:45' });
    expect(parse('every day at 9:60')).toBeNull();
    expect(parse('every day at 9:5')).toBeNull();
    expect(parse('every day at 123')).toBeNull();
  });
  it('takes tomorrow\'s weekday in the given time zone', () => {
    // Wednesday 23:30 UTC is already Thursday 01:30 in Sofia: tomorrow is Friday.
    expect(parse('tomorrow at 9', Date.UTC(2026, 10, 11, 23, 30))).toEqual({ kind: 'once', day: 4, time: '09:00' });
    expect(parse('tomorrow at 9', Date.UTC(2026, 10, 11, 23, 30), 'UTC')).toEqual({ kind: 'once', day: 3, time: '09:00' });
    // Sunday in Sofia: tomorrow is Monday.
    expect(parse('tomorrow', Date.UTC(2026, 10, 15, 10))).toEqual({ kind: 'once', day: 0, time: '09:00' });
  });
  it('takes a bare every week as weekly on today in the given zone (T12-R1)', () => {
    expect(parse('every week send the report')).toEqual({ kind: 'weekly', days: [2], time: '09:00' });
    // Wednesday 23:30 UTC is Thursday in Sofia.
    expect(parse('every week', Date.UTC(2026, 10, 11, 23, 30))).toEqual({ kind: 'weekly', days: [3], time: '09:00' });
    expect(parse('every week on Friday at 5pm')).toEqual({ kind: 'weekly', days: [4], time: '17:00' });
  });
  it('keeps every day named, full or short, sorted and once each', () => {
    expect(parse('every Monday and Friday')).toEqual({ kind: 'weekly', days: [0, 4], time: '09:00' });
    expect(parse('every mon, wed')).toEqual({ kind: 'weekly', days: [0, 2], time: '09:00' });
    expect(parse('every friday, tues and monday, again friday at 10')).toEqual({ kind: 'weekly', days: [0, 1, 4], time: '10:00' });
    expect(parse('every Thurs at 4pm')).toEqual({ kind: 'weekly', days: [3], time: '16:00' });
    expect(parse('every mondays')).toEqual({ kind: 'weekly', days: [0], time: '09:00' });
  });
  it('counts a short day name only in a day context, so ordinary words stay daily', () => {
    expect(parse('I sat down with Ana; every day summarise what we discussed')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('every day check the sun exposure log')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse("c'mon, every day post the build")).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('every day post the sats price')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('daily standup notes, wed is off')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('every day, on sat too')).toEqual({ kind: 'weekly', days: [5], time: '09:00' });
    expect(parse('every Monday & wed / fri')).toEqual({ kind: 'weekly', days: [0, 2, 4], time: '09:00' });
    // A full name before any `every` or `on` is just a word.
    expect(parse('Monday notes: every day add a line')).toEqual({ kind: 'daily', time: '09:00' });
  });
  it('reads Monday to Friday as weekdays, and other ranges as their days', () => {
    expect(parse('every day mon to fri at 8')).toEqual({ kind: 'weekdays', time: '08:00' });
    expect(parse('daily, monday-friday')).toEqual({ kind: 'weekdays', time: '09:00' });
    expect(parse('every Monday through Friday at 7pm')).toEqual({ kind: 'weekdays', time: '19:00' });
    expect(parse('every tue–thu')).toEqual({ kind: 'weekly', days: [1, 2, 3], time: '09:00' });
    expect(parse('every fri to mon')).toEqual({ kind: 'weekly', days: [0, 4, 5, 6], time: '09:00' });
  });
  it('with every day or daily, counts a day range only right after every, on or the daily words (T12 R1)', () => {
    expect(parse('the mon-fri team needs a digest every day')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('every day post the sat-sun rota')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('sat to sun shifts: every day remind them')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('every day: wed to fri off')).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('daily at 8, the mon-fri crew')).toEqual({ kind: 'daily', time: '08:00' });
    // A cued range still counts.
    expect(parse('every day on mon-wed at 8')).toEqual({ kind: 'weekly', days: [0, 1, 2], time: '08:00' });
    expect(parse('daily mon to fri')).toEqual({ kind: 'weekdays', time: '09:00' });
    // Without every day or daily, a range needs no cue.
    expect(parse('every week, mon to wed')).toEqual({ kind: 'weekly', days: [0, 1, 2], time: '09:00' });
  });
  it('reads evening and morning hours and a.m./p.m.', () => {
    expect(parse('every evening at 7')).toEqual({ kind: 'daily', time: '19:00' });
    expect(parse('every evening at 7am')).toEqual({ kind: 'daily', time: '07:00' });
    expect(parse('every morning at 7')).toEqual({ kind: 'weekdays', time: '07:00' });
    expect(parse('daily at 6 p.m.')).toEqual({ kind: 'daily', time: '18:00' });
    expect(parse('daily at 6 a.m. sharp')).toEqual({ kind: 'daily', time: '06:00' });
    expect(parse('daily at 6p.m.')).toEqual({ kind: 'daily', time: '18:00' });
    expect(parse('daily at 13pm')).toBeNull();
    expect(parse('daily at 0am')).toBeNull();
  });
  it('never throws: an unknown time zone or odd input is null, and every result passes the schema', () => {
    expect(parse('tomorrow at 9', now, 'Mars/Olympus')).toBeNull();
    expect(parse('every week', now, 'Mars/Olympus')).toBeNull();
    expect(parseScheduleText(undefined as unknown as string, now, 'UTC')).toBeNull();
    expect(parse('every day', Number.NaN)).toEqual({ kind: 'daily', time: '09:00' });
    expect(parse('tomorrow', Number.NaN)).toBeNull();
    for (const text of ['every week', 'every Sunday at 11pm', 'daily', 'every 30 min', 'tomorrow at 12am', 'every month at 6:15am']) {
      expect(ScheduleRuleSchema.safeParse(parse(text)).success, text).toBe(true);
    }
  });
});

describe('WebhookConfigSchema', () => {
  it('accepts signature, filter and deliveryIdPath config on create and patch', () => {
    const config = {
      signature: { scheme: 'trello-hmac-sha1' as const, secretKey: 'TRELLO_API_SECRET' },
      filter: {
        all: [{ path: 'action.memberCreator.username', op: 'neq' as const, value: 'nestdev', ignoreCase: true }],
        anyOf: [[
          { path: 'action.type', op: 'eq' as const, value: 'updateCard' },
          { path: 'action.data.listAfter.id', op: 'in' as const, value: ['list1', 'list2'] },
        ]],
      },
      deliveryIdPath: 'action.id',
    };
    expect(WebhookConfigSchema.safeParse(config).success).toBe(true);
    expect(NewTriggerSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111', channelId: 'c1', agent: 'Pip', prompt: 'Handle', label: 'Trello', config,
    }).success).toBe(true);
    expect(TriggerPatchSchema.safeParse({ config: null, version: 0 }).success).toBe(true);
  });

  it('rejects bad secret keys, mismatched condition values, and unsafe paths', () => {
    expect(WebhookConfigSchema.safeParse({ signature: { scheme: 'trello-hmac-sha1', secretKey: 'lowercase' } }).success).toBe(false);
    expect(WebhookConfigSchema.safeParse({ filter: { all: [{ path: 'a.b', op: 'in', value: 'scalar' }] } }).success).toBe(false);
    expect(WebhookConfigSchema.safeParse({ filter: { all: [{ path: 'a.b', op: 'eq', value: ['array'] }] } }).success).toBe(false);
    expect(WebhookConfigSchema.safeParse({ deliveryIdPath: 'a..b' }).success).toBe(false);
  });
});
