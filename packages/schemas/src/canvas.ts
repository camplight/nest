import { z } from 'zod';
import type { BoardLink } from './flows';

export const CanvasRole = z.enum(['owner', 'edit', 'view']);
export type CanvasRole = z.infer<typeof CanvasRole>;
export const CanvasVisibility = z.enum(['private', 'shared', 'workspace']);
export const WorkspaceRole = z.enum(['view', 'edit']);
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;
/** Where a person's access to a canvas comes from: they own it, were chosen, or it is open to the workspace. */
export type CanvasSource = 'owner' | 'member' | 'workspace';
export type CanvasVisibility = z.infer<typeof CanvasVisibility>;
export const CanvasTint = z.enum(['moss', 'puff', 'pom', 'pip', 'muff']);
export type CanvasTint = z.infer<typeof CanvasTint>;

/** Assumed rendered card height, used to find a card's centre for area membership. */
export const CARD_HEIGHT = 160;
export const DEFAULT_CARD_WIDTH = 280;
export const MAX_CANVASES_PER_OWNER = 50;
export const MAX_AREAS = 100;
export const MAX_CARDS = 500;
export const MAX_MEMBERS = 30;

const title = z.string().trim().min(1).max(120);
const coord = z.number().finite().min(-1_000_000).max(1_000_000);
const cardWidth = z.number().finite().min(200).max(640);
/** A card's height when an editor sized it; unsized cards fit their content. */
const cardHeight = z.number().finite().min(200).max(900);
const areaSize = z.number().finite().min(160).max(20_000);
const version = z.number().int().min(0);
const channelId = z.string().min(1).max(200);

export const NewCanvasSchema = z.object({ id: z.string().uuid(), name: title }).strict();
export const CanvasRenameSchema = z.object({ name: title, version }).strict();
export const CanvasSharingSchema = z.object({
  visibility: CanvasVisibility,
  workspaceRole: WorkspaceRole.optional(),
  /** People who lose access leave the chats they joined through this canvas (true) or stay in them (false, the default). */
  removeFromChats: z.boolean().optional(),
  members: z.array(z.object({ humanId: z.string().min(1).max(200), role: z.enum(['edit', 'view']) }).strict()).max(MAX_MEMBERS),
  version,
}).strict()
  .refine(v => v.visibility !== 'private' || v.members.length === 0, { message: 'Private canvases cannot have members', path: ['members'] })
  .refine(v => (v.visibility === 'workspace') === (v.workspaceRole !== undefined), { message: 'A workspace role goes with workspace sharing only', path: ['workspaceRole'] });
export const NewAreaSchema = z.object({
  id: z.string().uuid(), title, x: coord, y: coord, w: areaSize, h: areaSize, tint: CanvasTint.optional(),
}).strict();
export const AreaPatchSchema = z.object({
  title: title.optional(), x: coord.optional(), y: coord.optional(), w: areaSize.optional(), h: areaSize.optional(),
  tint: CanvasTint.optional(), version,
}).strict();
export const PlaceCardsSchema = z.object({
  cards: z.array(z.object({ channelId, x: coord, y: coord, w: cardWidth.default(DEFAULT_CARD_WIDTH) }).strict()).min(1).max(100),
  area: NewAreaSchema.optional(),
}).strict();
/** `h`: left out keeps the card's height, null clears it (the card fits its content again). */
export const CardPatchSchema = z.object({ x: coord, y: coord, w: cardWidth.optional(), h: cardHeight.nullable().optional(), version }).strict();
export const HiddenSchema = z.object({ channelIds: z.array(channelId).min(1).max(100), hidden: z.boolean() }).strict();
/** A person pins at most this many agents to their canvas tray. */
export const AGENT_PIN_MAX = 7;
export const AGENT_PIN_LIMIT_MESSAGE = `You can pin up to ${AGENT_PIN_MAX} agents. Unpin one first.`;
/** The person's whole pin list, in tray order. Agent names are engine names (1–200 characters). */
export const AgentPinsSchema = z.object({
  agentNames: z.array(z.string().min(1).max(200)).max(AGENT_PIN_MAX, { message: AGENT_PIN_LIMIT_MESSAGE })
    .refine(names => new Set(names).size === names.length, { message: 'Each agent can be pinned once' }),
  /** Sent with a seeded first save: refuse (409) when the person already has saved pins. */
  expectSaved: z.literal(false).optional(),
}).strict();

export type NewCanvas = z.infer<typeof NewCanvasSchema>;
export type CanvasSharing = z.infer<typeof CanvasSharingSchema>;
export type NewArea = z.infer<typeof NewAreaSchema>;
export type AreaPatch = z.infer<typeof AreaPatchSchema>;
export type PlaceCards = z.infer<typeof PlaceCardsSchema>;
export type CardPatch = z.infer<typeof CardPatchSchema>;
/** `saved` is false until the person first saves pins; the tray then shows its computed default. */
export type AgentPins = { agentNames: string[]; saved: boolean };

export const OVERVIEW_MAX_AREAS = 40;
export const OVERVIEW_MAX_CARDS = 120;
export const OVERVIEW_MAX_HERE = 5;
/** A canvas's areas and cards as plain boxes, for a mini-map: no titles and no chat ids. */
export type CanvasLayout = { areas: { x: number; y: number; w: number; h: number; tint: string }[]; cards: { x: number; y: number; w: number; h: number }[] };
/** One tile of the Canvases page: who else is on it now (at most OVERVIEW_MAX_HERE ids, the viewer left out) and how many. */
export type CanvasOverview = Canvas & { layout: CanvasLayout; here: { humanIds: string[]; count: number } };
export type Canvas = {
  id: string; ownerId: string; name: string; visibility: CanvasVisibility; version: number; createdAt: number; updatedAt: number; role: CanvasRole;
  /** Everyone's role when the canvas is open to the workspace, else null. */
  workspaceRole: WorkspaceRole | null;
  source: CanvasSource;
  /** When this person last opened it (null: never). */
  openedAt: number | null;
};
export type CanvasArea = { id: string; canvasId: string; title: string; x: number; y: number; w: number; h: number; tint: CanvasTint; version: number };
/** `h`: the height an editor gave the card (null or absent: it fits its content). */
export type CanvasCardRow = { canvasId: string; channelId: string; projectId: string | null; x: number; y: number; w: number; h?: number | null; version: number; placedBy: string; placedAt: number; ownerLabel: string };

/** Smallest-area region containing the point (edges inclusive); ties go to the lowest id. */
/**
 * The point that decides which area a card belongs to: a default-size card's centre, measured from its top-left
 * corner. A resized card keeps the same point, so changing its size never moves it into or out of an area.
 */
export const cardCentre = (card: { x: number; y: number }) => ({ x: card.x + DEFAULT_CARD_WIDTH / 2, y: card.y + CARD_HEIGHT / 2 });

export function areaFor(point: { x: number; y: number }, areas: CanvasArea[]): CanvasArea | null {
  let best: CanvasArea | null = null;
  for (const a of areas) {
    if (point.x < a.x || point.x > a.x + a.w || point.y < a.y || point.y > a.y + a.h) continue;
    if (!best || a.w * a.h < best.w * best.h || (a.w * a.h === best.w * best.h && a.id < best.id)) best = a;
  }
  return best;
}

/**
 * A card as one viewer may see it. Locked and unavailable cards deliberately carry no
 * title, participants, project id or kind: the viewer cannot see that chat in the engine.
 */
type BoardCardBase = Omit<CanvasCardRow, 'ownerLabel' | 'projectId'>;
export type BoardCard = BoardCardBase & (
  | { access: 'open'; title: string; kind?: string; projectId: string | null; participants: { subscriberType: string; subscriberId: string }[]; archived: boolean; canManage: boolean; home?: { isHere: boolean; label: string | null; available?: false } | null;
      /** The chat this one was forked from; the title is 'another chat' when the viewer cannot read the parent. */
      forkOf: { channelId: string; title: string } | null }
  | { access: 'locked'; ownerLabel: string }
  | { access: 'unavailable' }
);
/**
 * `etag` hashes the board as this viewer sees it, so engine-side changes (renames, access) and link
 * changes alter it too. `links` are the links whose two chats both have a card on this canvas.
 */
export type CanvasBoard = { canvas: Canvas; areas: CanvasArea[]; cards: BoardCard[]; links: BoardLink[]; etag: string };

// Canvas access: where a chat lives, and asking the owner to open a canvas.
export const ACCESS_NOTE_MAX = 500;
/** Where a chat is placed: canvases the person can open, and (only for members of the chat) the ones they cannot. */
export type CanvasLocation = {
  open: { id: string; name: string; role: CanvasRole; openedAt: number | null }[];
  closed: { id: string; name: string; ownerId: string }[];
};
export const AccessRequestInputSchema = z.object({
  humanId: z.string().min(1).max(200).optional(),
  role: WorkspaceRole,
  note: z.string().max(ACCESS_NOTE_MAX).optional(),
  channelId: z.string().min(1).max(200),
}).strict();
export type AccessRequestInput = z.infer<typeof AccessRequestInputSchema>;
export const AccessDecisionSchema = z.object({ decision: z.enum(['edit', 'view', 'decline']) }).strict();
export type AccessDecision = z.infer<typeof AccessDecisionSchema>['decision'];
/** A canvas editor in a chat on the canvas adds an agent they can use (the engine lets only the chat's owner do it). */
export const CardAgentSchema = z.object({ agentName: z.string().min(1).max(200) }).strict();
export const ReachSchema = z.object({ humanIds: z.array(z.string().min(1).max(200)).max(30) }).strict();
export type CanvasAccessRequest = {
  id: string; canvasId: string; canvasName: string; humanId: string; requestedBy: string; role: WorkspaceRole; note: string; channelId: string;
  status: 'pending' | 'approved' | 'declined'; createdAt: number; decidedAt: number | null; decidedBy: string | null; seenAt: number | null;
};
/** Incoming: pending requests on canvases the person owns. Mine: their own, pending or decided and not yet seen. */
export type CanvasAccessRequests = { incoming: CanvasAccessRequest[]; mine: CanvasAccessRequest[] };
