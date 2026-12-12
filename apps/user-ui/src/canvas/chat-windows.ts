// The floating chat windows on the desktop canvas: a front-to-back list, where a new one goes, and per-canvas memory.
// Windows sit on the canvas like its cards: their spots are canvas units, and pan and zoom move and scale them.
import {toCanvas,toScreen,type Point,type Rect,type View} from './geometry';
import {SHEET_GUTTER,SHEET_MAX_HEIGHT,type Bounds} from './sheet';

export const MAX_WINDOWS = 4;
export const WINDOW_WIDTH = 440;
export const WINDOW_MIN_WIDTH = 320;
/** A window resized from its corner grip stays within these, in canvas units. */
export const WINDOW_MAX_WIDTH = 900;
export const WINDOW_MIN_HEIGHT = 360;
export const WINDOW_MAX_HEIGHT = 1200;
export const CASCADE_STEP = 32;
/** A window opened below this zoom (or not fully on screen) brings the view to it, so it opens readable. */
export const WINDOW_READABLE_ZOOM = 0.8;

/** A size set from the window's corner grip, in canvas units. */
export type WindowSize = {w: number; h: number};
/**
 * `x`/`y` are the top-left in canvas units (stage px at zoom 1). `w`/`h` (both or neither) are a size set from the corner
 * grip; without them the window has the default width and grows with its messages.
 */
export type ChatWindow = {channelId: string; x: number; y: number; w?: number; h?: number};
/** Index 0 is the front window. */
export type WindowList = readonly ChatWindow[];

// Earlier saves held stage px; a new key leaves them unread rather than misplaced.
const STORAGE_PREFIX = 'nest-canvas-chat-windows:';

/** Sized from the stage's room at zoom 1, in canvas units: a window never outgrows the stage at zoom 1 or below. */
export const windowWidth = (bounds: Bounds) => Math.max(WINDOW_MIN_WIDTH, Math.min(WINDOW_WIDTH, bounds.right - bounds.left));
export const windowHeight = (bounds: Bounds) => Math.min(SHEET_MAX_HEIGHT, bounds.bottom - bounds.top);

/** A window's CSS spot and size (`--win-x/--win-y/--win-w/--win-max-h`), in canvas units; the view's `--view-*` place and scale it. */
export function windowVars(win: ChatWindow, bounds: Bounds): Record<string, string> {
  const size = sizeOf(win);
  return {'--win-x': `${Math.round(win.x)}px`, '--win-y': `${Math.round(win.y)}px`,
    '--win-w': `${Math.round(size ? size.w : windowWidth(bounds))}px`, '--win-max-h': `${Math.round(Math.max(0, windowHeight(bounds)))}px`,
    ...(size ? {'--win-h': `${size.h}px`} : {})};
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
export const clampWindowSize = (size: WindowSize): WindowSize =>
  ({w: clamp(size.w, WINDOW_MIN_WIDTH, WINDOW_MAX_WIDTH), h: clamp(size.h, WINDOW_MIN_HEIGHT, WINDOW_MAX_HEIGHT)});

/** A window's saved size, or null when it has the default size. */
export const sizeOf = (win: Partial<WindowSize>): WindowSize | null =>
  Number.isFinite(win.w) && Number.isFinite(win.h) ? {w: win.w!, h: win.h!} : null;

/** Screen px the pointer must move before a grip press counts as a resize, so a click (or its jitter) changes nothing. */
export const RESIZE_SLOP = 3;
export const resizeArmed = (delta: Point) => Math.max(Math.abs(delta.x), Math.abs(delta.y)) >= RESIZE_SLOP;

/** The size while the grip is dragged by `delta` screen px; `scale` is screen px per canvas unit (≤ 0 counts as 1). */
export function resizedSize(from: WindowSize, delta: Point, scale: number): WindowSize {
  const s = scale > 0 ? scale : 1;
  return clampWindowSize({w: from.w + delta.x / s, h: from.h + delta.y / s});
}

/**
 * Where a new window opens, in canvas units. Beside its card: right, else left when the right side would leave the
 * stage at this view. Without a card: cascaded from the front window when that spot is on screen, else at the room's
 * top-left. `room` is in stage px.
 */
export function placeWindow(card: {x: number; y: number; w: number} | null, front: ChatWindow | null, view: View, room: Bounds): Point {
  const width = windowWidth(room);
  if (card) {
    const right = card.x + card.w + SHEET_GUTTER;
    return {x: toScreen(view, {x: right + width, y: 0}).x <= room.right ? right : card.x - SHEET_GUTTER - width, y: card.y};
  }
  if (front) {
    const step = CASCADE_STEP / view.zoom;
    const at = {x: front.x + step, y: front.y + step};
    const screen = toScreen(view, at);
    if (screen.x >= room.left && screen.y >= room.top && screen.x + width * view.zoom <= room.right && screen.y < room.bottom) return at;
  }
  return toCanvas(view, {x: room.left + SHEET_GUTTER, y: room.top + SHEET_GUTTER});
}

/** A window's box in canvas units. */
/**
 * The box a reveal must show, in canvas units: the window's own size, but never more than a default window, so a resized
 * window (even one taller than the stage) never pans or zooms the canvas more than a default one would. On a stage
 * shorter than a default window, a default window is as tall as the room, yet it opens a gutter below the room's top:
 * the box leaves that gutter out, else such a window would never count as fully on screen and every activation (a reload
 * too) would move the view.
 */
export const windowRect = (win: Point & Partial<WindowSize>, room: Bounds): Rect => {
  const size = sizeOf(win), w = windowWidth(room), h = Math.max(0, Math.min(windowHeight(room), room.bottom - room.top - SHEET_GUTTER));
  return {x: win.x, y: win.y, w: size ? Math.min(size.w, w) : w, h: size ? Math.min(size.h, h) : h};
};

/**
 * The view a new window needs, or null when it already reads well: the window (with its card) fully inside the room at
 * zoom 0.8 or more. Otherwise the view that centres them in the room at zoom 1 or less.
 */
export function viewToShow(rects: readonly Rect[], view: View, room: Bounds): View | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  const box = {x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x, h: Math.max(...rects.map(r => r.y + r.h)) - y};
  const a = toScreen(view, box), b = toScreen(view, {x: box.x + box.w, y: box.y + box.h});
  if (view.zoom >= WINDOW_READABLE_ZOOM && a.x >= room.left && a.y >= room.top && b.x <= room.right && b.y <= room.bottom) return null;
  const w = room.right - room.left, h = room.bottom - room.top;
  if (w <= 0 || h <= 0 || box.w <= 0 || box.h <= 0) return null;
  const zoom = Math.min(1, w / box.w, h / box.h);
  return {zoom, x: room.left + (w - box.w * zoom) / 2 - box.x * zoom, y: room.top + Math.max(0, (h - box.h * zoom) / 2) - box.y * zoom};
}

export function bringToFront(list: WindowList, channelId: string): WindowList {
  const win = list.find(w => w.channelId === channelId);
  return win ? [win, ...list.filter(w => w !== win)] : list;
}

/** Opens at `at` (an open chat only comes forward). Beyond MAX_WINDOWS the back-most window other than `activeId` closes. */
export function openWindow(list: WindowList, channelId: string, at: Point, activeId: string | null): WindowList {
  if (list.some(w => w.channelId === channelId)) return bringToFront(list, channelId);
  const next = [{channelId, x: at.x, y: at.y}, ...list];
  if (next.length <= MAX_WINDOWS) return next;
  for (let i = next.length - 1; i > 0; i--) {
    if (next[i].channelId !== activeId) return next.filter((_, j) => j !== i);
  }
  return next.slice(0, MAX_WINDOWS);
}

export function closeWindow(list: WindowList, channelId: string): {list: WindowList; next: string | null} {
  const rest = list.filter(w => w.channelId !== channelId);
  return {list: rest, next: rest[0]?.channelId ?? null};
}

export function moveWindow(list: WindowList, channelId: string, at: Point): WindowList {
  return list.map(w => (w.channelId === channelId ? {...w, x: at.x, y: at.y} : w));
}

/** Sets a window's size (clamped), or with null returns it to the default size. */
export function resizeWindow(list: WindowList, channelId: string, size: WindowSize | null): WindowList {
  return list.map(w => {
    if (w.channelId !== channelId) return w;
    const {channelId: id, x, y} = w;
    return size ? {channelId: id, x, y, ...clampWindowSize(size)} : {channelId: id, x, y};
  });
}

export function pruneWindows(list: WindowList, allowed: ReadonlySet<string>): WindowList {
  return list.filter(w => allowed.has(w.channelId));
}

const isWindow = (v: unknown): v is ChatWindow => {
  if (!v || typeof v !== 'object') return false;
  const w = v as Record<string, unknown>;
  return typeof w.channelId === 'string' && w.channelId !== '' && Number.isFinite(w.x) && Number.isFinite(w.y);
};

export function readWindows(canvasId: string): WindowList {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_PREFIX + canvasId) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: ChatWindow[] = [];
    for (const item of parsed) {
      if (!isWindow(item) || seen.has(item.channelId)) continue;
      seen.add(item.channelId);
      const size = sizeOf(item);
      list.push({channelId: item.channelId, x: item.x, y: item.y, ...(size ? clampWindowSize(size) : {})});
      if (list.length === MAX_WINDOWS) break;
    }
    return list;
  } catch {
    return [];
  }
}

export function writeWindows(canvasId: string, list: WindowList): void {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + canvasId, JSON.stringify(list));
  } catch {
    // Storage is optional: without it the windows just do not survive a reload.
  }
}
