import { describe, expect, it } from 'vitest';
import { INTERVAL_MINUTES, cronToRule, editVersion, ruleToCron } from './schedule-cron';
import type { ScheduleRule } from './schedules';

const SAMPLE_RULES: Exclude<ScheduleRule, { kind: 'once' }>[] = [
  { kind: 'daily', time: '09:05' },
  { kind: 'daily', time: '23:59' },
  { kind: 'weekdays', time: '18:30' },
  { kind: 'weekly', days: [0], time: '09:00' },
  { kind: 'weekly', days: [0, 2, 6], time: '09:00' },
  { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], time: '00:30' },
  { kind: 'monthly', dom: 1, time: '07:00' },
  { kind: 'monthly', dom: 28, time: '07:00' },
  ...INTERVAL_MINUTES.filter(mins => mins !== 1440).map(mins => ({ kind: 'interval' as const, mins })),
];

describe('ruleToCron / cronToRule', () => {
  it('maps every rule shape to cron', () => {
    expect(ruleToCron({ kind: 'daily', time: '09:05' })).toBe('5 9 * * *');
    expect(ruleToCron({ kind: 'weekdays', time: '18:30' })).toBe('30 18 * * 1-5');
    expect(ruleToCron({ kind: 'weekly', days: [0, 2, 6], time: '09:00' })).toBe('0 9 * * 1,3,0');
    expect(ruleToCron({ kind: 'monthly', dom: 28, time: '07:00' })).toBe('0 7 28 * *');
    expect(ruleToCron({ kind: 'interval', mins: 15 })).toBe('*/15 * * * *');
    expect(ruleToCron({ kind: 'interval', mins: 60 })).toBe('0 */1 * * *');
    expect(ruleToCron({ kind: 'interval', mins: 720 })).toBe('0 */12 * * *');
    expect(ruleToCron({ kind: 'interval', mins: 1440 })).toBe('0 0 * * *');
  });
  it('reads back what it writes, and nothing else', () => {
    for (const rule of SAMPLE_RULES) expect(cronToRule(ruleToCron(rule)), JSON.stringify(rule)).toEqual(rule);
    expect(cronToRule('0 9 * * 0,1')).toEqual({ kind: 'weekly', days: [0, 6], time: '09:00' });
    expect(cronToRule('*/7 9-17 * * 1-5')).toBeNull();
    expect(cronToRule('0 9 31 * *')).toBeNull();
    expect(cronToRule('*/45 * * * *')).toBeNull();
    expect(cronToRule('not a cron')).toBeNull();
  });
  it('refuses leading zeros, repeated days and out-of-range values', () => {
    for (const bad of ['05 9 * * *', '0 09 * * *', '60 9 * * *', '0 24 * * *', '0 9 * * 7', '0 9 * * 1,1', '0 9 0 * *', '0 9 29 * *', '0 9 * 1 *', '0 */5 * * *', '0 9 * * *  ', ''])
      expect(cronToRule(bad), bad).toBeNull();
  });
  it('reads midnight daily as a daily rule', () => {
    expect(cronToRule('0 0 * * *')).toEqual({ kind: 'daily', time: '00:00' });
  });
});

describe('editVersion', () => {
  it('changes the edit version only with what people edit', () => {
    const base = { rule: { kind: 'daily', time: '09:00' } as const, prompt: 'Recap', agent: 'Pip', on: true };
    expect(editVersion(base)).toBe(editVersion({ ...base }));
    expect(editVersion(base)).not.toBe(editVersion({ ...base, prompt: 'Recap!' }));
    expect(editVersion(base)).not.toBe(editVersion({ ...base, on: false }));
    expect(Number.isInteger(editVersion(base)) && editVersion(base) >= 0).toBe(true);
  });
});
