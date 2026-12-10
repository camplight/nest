import { describe, expect, it } from 'vitest';
import { PRESENCE_COLOURS, PresenceClientMessageSchema, presenceColour } from './canvas-presence';

describe('presenceColour', () => {
  it('is stable for a person and always from the palette', () => {
    expect(PRESENCE_COLOURS).toHaveLength(8);
    for (const id of ['a', 'b', 'human-1', '5f0c9c1e-2a43-4b07-9b0e-1d2f3a4b5c6d', '']) {
      expect(presenceColour(id)).toBe(presenceColour(id));
      expect(PRESENCE_COLOURS).toContain(presenceColour(id));
    }
    // Not every person gets the same colour.
    expect(new Set(Array.from({ length: 40 }, (_, n) => presenceColour(`person-${n}`))).size).toBeGreaterThan(4);
  });
});

describe('PresenceClientMessageSchema', () => {
  const ok = (value: unknown) => PresenceClientMessageSchema.safeParse(value).success;
  it('accepts cursors, a cursor leaving, views and holds', () => {
    expect(ok({ t: 'cursor', x: 1, y: 2 })).toBe(true);
    expect(ok({ t: 'cursor', x: null })).toBe(true);
    expect(ok({ t: 'view', cx: 10, cy: -20, zoom: 0.5 })).toBe(true);
    expect(ok({ t: 'hold', hold: { target: { kind: 'area', id: 'a1' }, dx: 4, dy: 5 } })).toBe(true);
    expect(ok({ t: 'hold', hold: { target: { kind: 'card', id: 'c1' }, w: 300, h: 240 } })).toBe(true);
    expect(ok({ t: 'hold', hold: null })).toBe(true);
  });
  it('rejects coordinates out of range or not finite, long ids, other kinds and unknown messages', () => {
    expect(ok({ t: 'cursor', x: 1_000_001, y: 0 })).toBe(false);
    expect(ok({ t: 'cursor', x: Number.POSITIVE_INFINITY, y: 0 })).toBe(false);
    expect(ok({ t: 'cursor', x: 1 })).toBe(false);
    expect(ok({ t: 'hold', hold: { target: { kind: 'card', id: 'x'.repeat(101) } } })).toBe(false);
    expect(ok({ t: 'hold', hold: { target: { kind: 'link', id: 'l1' } } })).toBe(false);
    expect(ok({ t: 'view', cx: 0, cy: 0, zoom: 0 })).toBe(false);
    expect(ok({ t: 'wave' })).toBe(false);
    expect(ok({ t: 'cursor', x: 1, y: 2, name: 'spoofed' })).toBe(false);
  });
});
