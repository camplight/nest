// A loose chat dragged from the drawer onto the canvas: what dropping it does (the mock's `place` with `linkTo`).
import type {BoardCard} from '@nest/schemas';
import {cardTitle} from './Card';
import type {Point} from './geometry';

export type LooseDrop = {kind: 'place'} | {kind: 'placeAndLink'; from: string};

/** One chat dropped on an open card is placed and linked from it (an editor only); anything else is placed where it lands. */
export function looseDropAction(ids: string[], onto: BoardCard | undefined, canLink: boolean): LooseDrop {
  return ids.length === 1 && onto?.access === 'open' && canLink ? {kind: 'placeAndLink', from: onto.channelId} : {kind: 'place'};
}

/** Whether a loose chat dropped on a card may be linked: links need flows on (else the API answers 503) and an editor. */
export const canLinkLoose = (flowsOn: boolean, role: string | undefined): boolean => flowsOn && role !== 'view';

/** Where a chat linked from a card is placed: below-right of it, with the mock's `place` offsets (the card's top-left). */
export const besideCard = (rect: {x: number; y: number; w: number; h: number}): Point => ({x: rect.x + rect.w / 2 + 40 - 132, y: rect.y + rect.h + 110 - 40});

/** The drag label over a card, when dropping would link; null otherwise (the canvas and areas keep their own cues). */
export function looseLabel(count: number, onto: BoardCard | undefined, canLink: boolean): string | null {
  const action = looseDropAction(Array.from({length: count}, () => ''), onto, canLink);
  return action.kind === 'placeAndLink' && onto ? `Place and link to "${cardTitle(onto)}"` : null;
}

// A drag's data is unreadable until the drop, so the drawer records how many chats it carries when the drag starts.
let dragged = 0;
export const setDraggedChats = (count: number) => { dragged = count; };
export const draggedChats = () => dragged;

/** The cue a chat drag shows: a linking drop lights its card and names it; any other drop keeps the area under the pointer. */
export function looseCue(label: string | null, cardId: string | undefined, areaId: string | null): {card: string | null; area: string | null; label: string | null} {
  return label ? {card: cardId ?? null, area: null, label} : {card: null, area: areaId, label: null};
}
