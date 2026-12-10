// A chat card an editor resized from its corner: the size is saved on the board for everyone. Unsized cards keep their
// default width and fit their content, as before.
import {CARD_PLACE_HEIGHT} from './loose';
import {MAX_ROWS} from './rows';

export const CARD_MIN_W = 200, CARD_MAX_W = 640, CARD_MIN_H = 200, CARD_MAX_H = 900;
/** A sized card's rows: a participant row is 24 px plus a 7 px gap; up to 240 px tall it shows the usual MAX_ROWS. */
const ROW_PX = 31, ROW_GAP = 7, ROWS_BASE_H = 240;
export type CardSize = {w: number; h: number};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
export const clampCardSize = ({w, h}: CardSize): CardSize => ({w: clamp(w, CARD_MIN_W, CARD_MAX_W), h: clamp(h, CARD_MIN_H, CARD_MAX_H)});

/** The size after the pointer moved `delta` screen px from the press, at canvas zoom `zoom`. */
export const resizedCard = (from: CardSize, delta: {x: number; y: number}, zoom: number): CardSize =>
  clampCardSize({w: from.w + delta.x / zoom, h: from.h + delta.y / zoom});

/** How many participant rows a card shows before `+N more`: more as a sized card gets taller. */
export const cardRowsFor = (h: number | null | undefined): number => h ? MAX_ROWS + Math.max(0, Math.floor((h - ROWS_BASE_H) / ROW_PX)) : MAX_ROWS;

/** A card's height for layout and culling: its saved size, else its last measured height, else the placement default. */
export const cardBoxHeight = (card: {h?: number | null}, measured: number | undefined): number => card.h ?? measured ?? CARD_PLACE_HEIGHT;

/**
 * How many of `total` participant rows fit in `room` px of a sized card's people list (24 px rows, 7 px gaps), keeping
 * one row's room for `+N more` when some are left out so it is never clipped; at least one row.
 */
export function rowsThatFit(room: number, total: number): number {
  if (total * ROW_PX - ROW_GAP <= room) return total;
  return Math.max(1, Math.floor((room + ROW_GAP) / ROW_PX) - 1);
}
