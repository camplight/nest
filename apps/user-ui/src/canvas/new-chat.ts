// Starting a chat from the canvas: where its card lands (known before the chat exists, so a placeholder can hold the
// spot) and what the create request asks for.
import type {Point,Rect} from './geometry';
import {startSpot,type NewChatMember} from './agent-drop';
import {clearOfCards,gridPlacement,slotInArea,type Placed} from './loose';

/**
 * The new card's top-left: a free slot in the area it was started in; else centred on the drop point, moved below any
 * card it would cover; else the view centre, moved below covered cards (the rule `place` uses for one chat).
 */
export function newChatSpot({area, at, centre, cards}: {area?: Rect; at?: Point; centre: Point; cards: Placed[]}): Point {
  if (area) return slotInArea(area, cards);
  if (at) return startSpot(at, cards);
  const {cards: [first], bounds} = gridPlacement(['new'], centre);
  return {x: first!.x, y: first!.y + clearOfCards(bounds, cards)};
}

/** A dropped agent is the chat's only agent; without one, the server adds the person's own agent if they have one. */
export function newChatRequest(agent?: string): {members: NewChatMember[]; withPersonalAgent?: true} {
  return agent ? {members: [{subscriberType: 'AGENT', subscriberId: agent}]} : {members: [], withPersonalAgent: true};
}

/**
 * `newChatSpot` against the board as it is now: the area it was started in looked up by id, so a chat started there
 * follows the area if it moved and goes to the view centre if it was deleted, and cards placed meanwhile are avoided.
 * Used at the click (for the placeholder) and again when the chat exists (for the card).
 */
export function newChatLanding({areaId, at, centre, areas, cards}: {areaId?: string; at?: Point; centre: Point; areas: readonly (Rect & {id: string})[]; cards: Placed[]}): Point {
  return newChatSpot({area: areaId ? areas.find(area => area.id === areaId) : undefined, at, centre, cards});
}
