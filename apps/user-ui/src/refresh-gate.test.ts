import { describe, expect, it, vi } from 'vitest';
import { createRefreshGate } from './refresh-gate';

describe('refresh gate', () => {
  function setup() {
    let time = 1_000;
    const load = vi.fn();
    const gate = createRefreshGate(load, 30_000, () => time);
    return { gate, load, advance: (ms: number) => { time += ms; } };
  }

  it('reloads on focus only when the data is older than the minimum age', () => {
    const { gate, load, advance } = setup();
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(1);
    advance(5_000);
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(1);
    advance(25_000);
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('always reloads for timers and actions, and their loads count as fresh data', () => {
    const { gate, load, advance } = setup();
    gate.load();
    gate.load();
    expect(load).toHaveBeenCalledTimes(2);
    advance(29_999);
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('treats data loaded elsewhere as fresh once touched', () => {
    const { gate, load, advance } = setup();
    gate.touch();
    gate.loadIfStale();
    expect(load).not.toHaveBeenCalled();
    advance(30_000);
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not count a skipped load, such as a tick in a hidden tab, as fresh data', () => {
    let time = 1_000;
    let hidden = true;
    const load = vi.fn(() => (hidden ? false : undefined));
    const gate = createRefreshGate(load, 30_000, () => time);
    gate.load();
    time += 1_000;
    hidden = false;
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(2);
    time += 1_000;
    gate.loadIfStale();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
