// Live presence on a shared canvas: who is on it, their cursors and views, and the card or area each one is moving.
// Nothing here is stored; saved changes still go through the versioned canvas routes.
import { z } from 'zod';

/** Name tags are white text on these, on light and dark canvases alike. */
export const PRESENCE_COLOURS = ['#c2410c', '#1d6fb8', '#2b8a3e', '#8b3fb0', '#c0265f', '#0b7d8f', '#a35400', '#5b3fc4'] as const;

/** A person keeps one colour on every canvas and in every tab. */
export function presenceColour(humanId: string): string {
  let hash = 0;
  for (let i = 0; i < humanId.length; i++) hash = (hash * 31 + humanId.charCodeAt(i)) >>> 0;
  return PRESENCE_COLOURS[hash % PRESENCE_COLOURS.length];
}

const coord = z.number().finite().min(-1_000_000).max(1_000_000);
const size = z.number().finite().min(0).max(20_000);

export const PresenceTargetSchema = z.object({ kind: z.enum(['card', 'area']), id: z.string().min(1).max(100) }).strict();
export type PresenceTarget = z.infer<typeof PresenceTargetSchema>;
/** A card or area being moved (`dx`, `dy` in canvas units) or resized (`w`, `h`) by someone, before it is saved. */
export const PresenceHoldSchema = z.object({ target: PresenceTargetSchema, dx: coord.optional(), dy: coord.optional(), w: size.optional(), h: size.optional() }).strict();
export type PresenceHold = z.infer<typeof PresenceHoldSchema>;
export const PresenceViewSchema = z.object({ cx: coord, cy: coord, zoom: z.number().finite().min(0.01).max(10) }).strict();
export type PresenceView = z.infer<typeof PresenceViewSchema>;

export const PresenceClientMessageSchema = z.union([
  z.object({ t: z.literal('cursor'), x: coord, y: coord }).strict(),
  z.object({ t: z.literal('cursor'), x: z.null() }).strict(),
  z.object({ t: z.literal('view'), cx: coord, cy: coord, zoom: z.number().finite().min(0.01).max(10) }).strict(),
  z.object({ t: z.literal('hold'), hold: PresenceHoldSchema.nullable() }).strict(),
]);
export type PresenceClientMessage =
  | { t: 'cursor'; x: number; y: number }
  | { t: 'cursor'; x: null }
  | ({ t: 'view' } & PresenceView)
  | { t: 'hold'; hold: PresenceHold | null };

export type PresenceRole = 'owner' | 'edit' | 'view';
/** One open connection to a canvas (a person in two tabs is two peers). */
export type PresencePeer = {
  id: string; humanId: string; name: string; colour: string; role: PresenceRole;
  cursor: { x: number; y: number } | null; view: PresenceView | null; hold: PresenceHold | null;
};
export type PresenceServerMessage =
  | { t: 'hello'; you: string; peers: PresencePeer[] }
  | { t: 'join'; peer: PresencePeer }
  | { t: 'leave'; id: string }
  | { t: 'cursor'; id: string; x: number | null; y?: number }
  | ({ t: 'view'; id: string } & PresenceView)
  | { t: 'hold'; id: string; hold: PresenceHold | null }
  | { t: 'denied'; target: PresenceTarget }
  | { t: 'changed' };

/** The key a hold is known by: `card:<channelId>` or `area:<areaId>`. */
export const holdKey = (target: PresenceTarget) => `${target.kind}:${target.id}`;
