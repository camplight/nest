import { describe, expect, it } from 'vitest';
import { areaFor, cardCentre, CanvasSharingSchema, CardPatchSchema, PlaceCardsSchema, type CanvasArea } from './canvas';

const area = (id: string, x: number, y: number, w: number, h: number): CanvasArea => ({ id, canvasId: 'c', title: id, x, y, w, h, tint: 'moss', version: 0 });

describe('cardCentre', () => {
  it('is fixed from the card\'s top-left corner, so resizing a card never changes its area', () => {
    expect(cardCentre({ x: 100, y: 40 })).toEqual({ x: 240, y: 120 });
    expect(cardCentre({ x: 100, y: 40, w: 640, h: 900 } as { x: number; y: number })).toEqual({ x: 240, y: 120 });
  });
});

describe('areaFor', () => {
  it('returns the inner of two nested areas', () => {
    expect(areaFor({ x: 150, y: 150 }, [area('outer', 0, 0, 1000, 1000), area('inner', 100, 100, 200, 200)])?.id).toBe('inner');
  });
  it('returns null outside every area', () => {
    expect(areaFor({ x: 5000, y: 5000 }, [area('a', 0, 0, 1000, 1000)])).toBeNull();
  });
  it('breaks equal sizes by lowest id', () => {
    expect(areaFor({ x: 10, y: 10 }, [area('b', 0, 0, 200, 200), area('a', 0, 0, 200, 200)])?.id).toBe('a');
  });
});

describe('canvas schemas', () => {
  it('rejects 101 cards and a card width of 199', () => {
    const card = { channelId: 'c', x: 0, y: 0, w: 280 };
    expect(PlaceCardsSchema.safeParse({ cards: Array(100).fill(card) }).success).toBe(true);
    expect(PlaceCardsSchema.safeParse({ cards: Array(101).fill(card) }).success).toBe(false);
    expect(PlaceCardsSchema.safeParse({ cards: [{ ...card, w: 199 }] }).success).toBe(false);
  });
  it('takes a card height of 200 to 900 on a card patch, or null to clear it', () => {
    const move = { x: 0, y: 0, w: 320, version: 0 };
    expect(CardPatchSchema.parse({ ...move, h: 200 }).h).toBe(200);
    expect(CardPatchSchema.parse({ ...move, h: 900 }).h).toBe(900);
    expect(CardPatchSchema.parse({ ...move, h: null }).h).toBeNull();
    expect('h' in CardPatchSchema.parse(move)).toBe(false);
    expect(CardPatchSchema.safeParse({ ...move, h: 199 }).success).toBe(false);
    expect(CardPatchSchema.safeParse({ ...move, h: 901 }).success).toBe(false);
    expect(PlaceCardsSchema.safeParse({ cards: [{ channelId: 'c', x: 0, y: 0, h: 300 }] }).success).toBe(false);
  });
  it('defaults card width to 280', () => {
    expect(PlaceCardsSchema.parse({ cards: [{ channelId: 'c', x: 0, y: 0 }] }).cards[0].w).toBe(280);
  });
  it('rejects members on a private canvas', () => {
    const members = [{ humanId: 'h', role: 'view' as const }];
    expect(CanvasSharingSchema.safeParse({ visibility: 'private', members, version: 0 }).success).toBe(false);
    expect(CanvasSharingSchema.safeParse({ visibility: 'shared', members, version: 0 }).success).toBe(true);
  });
});

describe('workspace sharing', () => {
  const ok = (v: unknown) => CanvasSharingSchema.safeParse(v).success;
  it('needs a workspace role for workspace and refuses it otherwise', () => {
    expect(ok({ visibility: 'workspace', members: [], version: 0 })).toBe(false);
    expect(ok({ visibility: 'shared', workspaceRole: 'view', members: [], version: 0 })).toBe(false);
    expect(ok({ visibility: 'private', workspaceRole: 'view', members: [], version: 0 })).toBe(false);
    expect(ok({ visibility: 'private', members: [{ humanId: 'a', role: 'view' }], version: 0 })).toBe(false);
    expect(ok({ visibility: 'workspace', workspaceRole: 'edit', members: [{ humanId: 'a', role: 'view' }], version: 0 })).toBe(true);
    expect(ok({ visibility: 'workspace', workspaceRole: 'owner', members: [], version: 0 })).toBe(false);
  });
});
