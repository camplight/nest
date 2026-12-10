// The Canvases page's sections, sort orders, labels and mini-map frame.
import type {Canvas, CanvasLayout} from '@nest/schemas';

export type Section = 'recent' | 'yours' | 'shared' | 'workspace';
export type SortBy = 'opened' | 'edited' | 'name';
export type Layout = 'grid' | 'list';
export const SECTIONS: readonly {id: Section; title: string}[] = [
  {id: 'recent', title: 'Recent'},
  {id: 'yours', title: 'Yours'},
  {id: 'shared', title: 'Shared with you'},
  {id: 'workspace', title: 'Workspace'},
];
export const LAYOUT_KEY = 'nest-canvases-layout';

type Sectioned = Pick<Canvas, 'openedAt' | 'role' | 'source' | 'visibility'>;
export function inSection(canvas: Sectioned, section: Section): boolean {
  if (section === 'recent') return canvas.openedAt !== null;
  if (section === 'yours') return canvas.role === 'owner';
  if (section === 'shared') return canvas.source === 'member';
  return canvas.visibility === 'workspace';
}

type Sorted = Pick<Canvas, 'name' | 'openedAt' | 'updatedAt'>;
export function sortCanvases<T extends Sorted>(list: readonly T[], by: SortBy): T[] {
  const newest = (a: number | null, b: number | null) => (b ?? -Infinity) - (a ?? -Infinity);
  return [...list].sort((a, b) =>
    by === 'name' ? a.name.localeCompare(b.name, undefined, {sensitivity: 'base'})
      : by === 'edited' ? newest(a.updatedAt, b.updatedAt) || a.name.localeCompare(b.name)
        : newest(a.openedAt, b.openedAt) || newest(a.updatedAt, b.updatedAt));
}

const PAD = 60;
const EMPTY_FRAME = {x: 0, y: 0, w: 1200, h: 800};
/** The canvas-unit box that frames every area and card of a layout, with padding. */
export function thumbBox(layout: CanvasLayout): {x: number; y: number; w: number; h: number} {
  const boxes = [...layout.areas, ...layout.cards];
  if (!boxes.length) return EMPTY_FRAME;
  const x0 = Math.min(...boxes.map(b => b.x)) - PAD, y0 = Math.min(...boxes.map(b => b.y)) - PAD;
  const x1 = Math.max(...boxes.map(b => b.x + b.w)) + PAD, y1 = Math.max(...boxes.map(b => b.y + b.h)) + PAD;
  return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}

export function badgeFor(canvas: Pick<Canvas, 'visibility' | 'role'>): string {
  if (canvas.visibility === 'private') return 'Private';
  if (canvas.visibility === 'workspace') return 'Workspace';
  return canvas.role === 'owner' ? 'Shared' : canvas.role === 'edit' ? 'Can edit' : 'Can view';
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export function ago(at: number | null, now: number): string {
  if (at === null) return 'never';
  const gap = Math.max(0, now - at);
  if (gap < MINUTE) return 'just now';
  if (gap < HOUR) return `${Math.floor(gap / MINUTE)}m ago`;
  if (gap < DAY) return `${Math.floor(gap / HOUR)}h ago`;
  return `${Math.floor(gap / DAY)}d ago`;
}

export function emptyText(section: Section, searching: boolean): string {
  if (searching) return 'No canvases match.';
  if (section === 'workspace') return 'No one has shared a canvas with the whole workspace yet.';
  if (section === 'recent') return 'Canvases you open show up here.';
  return 'Nothing here yet.';
}
