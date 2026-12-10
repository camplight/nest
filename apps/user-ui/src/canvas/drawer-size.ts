// The Loose chats drawer's size and place. Its size is dragged from its corner grip and remembered in this browser only
// (a per-person layout choice, not the board's); unsized, it is 370 px wide and as tall as its content allows. On a
// desktop it opens under its top-bar button and then sits on the canvas like a chat window: a canvas spot that the
// view's --view-* variables move and scale, dragged by its header.
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type MutableRefObject,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import type {Point} from './geometry';
import {drawnScale,useWindowDrag} from './useWindowDrag';

export const DRAWER_SIZE_KEY = 'nest.canvas.looseDrawer.size';
export const DRAWER_MIN_W = 300, DRAWER_MAX_W = 640, DRAWER_MIN_H = 240, DRAWER_MAX_H = 2000;
export type DrawerSize = {w: number; h: number};
/** A press becomes a resize once the pointer moves this far, so a click changes nothing. */
const SLOP = 3;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const clampSize = ({w, h}: DrawerSize): DrawerSize => ({w: clamp(w, DRAWER_MIN_W, DRAWER_MAX_W), h: clamp(h, DRAWER_MIN_H, DRAWER_MAX_H)});

/** The size after the pointer moved `delta` screen px from the press, the drawer drawn at `scale` (the canvas zoom). */
export const resizedDrawer = (from: DrawerSize, delta: {x: number; y: number}, scale = 1): DrawerSize =>
  clampSize({w: from.w + delta.x / scale, h: from.h + delta.y / scale});

/** A stored size, clamped; null for nothing stored or anything that is not two finite numbers. */
export function readDrawerSize(raw: string | null): DrawerSize | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const {w, h} = value as {w?: unknown; h?: unknown};
    return typeof w === 'number' && typeof h === 'number' && Number.isFinite(w) && Number.isFinite(h) ? clampSize({w, h}) : null;
  } catch { return null; }
}

export const drawerSizeVars = (size: DrawerSize | null) =>
  size ? {'--drawer-w': `${size.w}px`, '--drawer-h': `${size.h}px`} as CSSProperties : undefined;

const load = () => { try { return readDrawerSize(localStorage.getItem(DRAWER_SIZE_KEY)); } catch { return null; } };
const store = (size: DrawerSize | null) => {
  try { if (size) localStorage.setItem(DRAWER_SIZE_KEY, JSON.stringify(size)); else localStorage.removeItem(DRAWER_SIZE_KEY); } catch {}
};

/**
 * The drawer's size and its grip's handlers. While dragging the size is local; it is saved once on release. A
 * double-click returns the drawer to its default size.
 */
export function useDrawerResize(panel: RefObject<HTMLElement>) {
  const [size, setSize] = useState<DrawerSize | null>(() => typeof window === 'undefined' ? null : load());
  const press = useRef<{id: number; x: number; y: number; scale: number; from: DrawerSize; to: DrawerSize | null} | null>(null);
  const end = useCallback(() => {
    const r = press.current; press.current = null;
    if (r?.to) store(r.to);
  }, []);
  const grip = {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      const element = panel.current;
      if (event.button !== 0 || !element) return;
      event.preventDefault(); event.stopPropagation();
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      press.current = {id: event.pointerId, x: event.clientX, y: event.clientY, scale: drawnScale(element), from: {w: element.offsetWidth, h: element.offsetHeight}, to: null};
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const r = press.current;
      if (!r || r.id !== event.pointerId) return;
      const delta = {x: event.clientX - r.x, y: event.clientY - r.y};
      if (!r.to && Math.max(Math.abs(delta.x), Math.abs(delta.y)) < SLOP) return;
      r.to = resizedDrawer(r.from, delta, r.scale);
      setSize(r.to);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onDoubleClick() { setSize(null); store(null); },
  };
  return {size, grip};
}

/** The drawer's gap under its button, and its margin inside the canvas side. */
const UNDER = 8, EDGE = 16;
export type DrawerPlace = {left: number; top: number};

/**
 * Where the open drawer sits in its parent (the canvas body), all in the parent's coordinates: 8 px under its Loose
 * chats button at the button's left edge, kept 16 px inside the canvas side (`room`, narrower beside a split-screen
 * chat) and never left of `minLeft` (clear of the tool rail), which wins when there is no room either way.
 */
export function drawerPlace({button, room, width, minLeft}: {button: {left: number; bottom: number}; room: {left: number; top: number; right: number};
  width: number; minLeft: number}): DrawerPlace {
  const least = Math.max(room.left + EDGE, minLeft), most = room.right - width - EDGE;
  return {left: Math.round(Math.max(least, Math.min(most, button.left))), top: Math.round(Math.max(room.top + UNDER, button.bottom + UNDER))};
}

/** The canvas view in the canvas body's px: where the canvas origin is drawn, and the zoom (what --view-* carry). */
export type BodyView = {x: number; y: number; zoom: number};

/** The canvas spot that draws the drawer at `place` (body px) in `view`: it opens there, then pans and zooms with the canvas. */
export const drawerSpot = (place: DrawerPlace, view: BodyView): Point => {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {x: round((place.left - view.x) / view.zoom), y: round((place.top - view.y) / view.zoom)};
};

/** Whether the drawer at `spot` is drawn within a pixel of `place`, under its button. */
export const drawerAtHome = (spot: Point, place: DrawerPlace, view: BodyView) =>
  Math.abs(view.x + spot.x * view.zoom - place.left) <= 1 && Math.abs(view.y + spot.y * view.zoom - place.top) <= 1;

/** Its spot (canvas units) and the body top it opened at (for its height cap), as the CSS reads them. */
export const drawerSpotVars = (spot: Point | null, top: number | null) => {
  if (!spot && top === null) return undefined;
  return {...(spot ? {'--drawer-x': `${spot.x}px`, '--drawer-y': `${spot.y}px`} : {}), ...(top !== null ? {'--drawer-top': `${top}px`} : {})} as CSSProperties;
};

/** What the top bar's button asks the open drawer: whether it is under the button, and to go back there. */
export type DrawerControl = {atHome(): boolean; goHome(): void};

const PHONE = '(max-width: 760px)';
const isPhone = () => typeof matchMedia === 'function' && matchMedia(PHONE).matches;

/**
 * The drawer's spot on the canvas. Each open places it under `button` at the current view (`view()`, null before the
 * canvas is up); its header drags it at the canvas zoom; `control` lets the button bring it back. On a phone there is no
 * spot: it stays a screen-width panel under the top bar.
 */
export function useDrawerSpot({panel, button, open, view, control}: {panel: RefObject<HTMLElement>; button?: RefObject<HTMLElement | null>;
  open: boolean; view?: () => BodyView | null; control?: MutableRefObject<DrawerControl | null>}) {
  const [spot, setSpot] = useState<Point | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const spotRef = useRef(spot); spotRef.current = spot;
  const viewRef = useRef(view); viewRef.current = view;
  /** Where the drawer goes under its button now, and the view it is measured in. */
  const home = useCallback((): {place: DrawerPlace; view: BodyView | null} | null => {
    const element = panel.current, anchor = button?.current, parent = element?.offsetParent;
    if (!element || !anchor?.isConnected || !(parent instanceof HTMLElement)) return null;
    const v = isPhone() ? null : viewRef.current?.() ?? null;
    const p = parent.getBoundingClientRect(), b = anchor.getBoundingClientRect();
    const side = (parent.querySelector('.canvas-surface') ?? parent).getBoundingClientRect();
    const rail = parent.querySelector('.canvas-rail')?.getBoundingClientRect();
    const place = drawerPlace({button: {left: b.left - p.left, bottom: b.bottom - p.top}, room: {left: side.left - p.left, top: side.top - p.top, right: side.right - p.left},
      width: element.offsetWidth * (v?.zoom ?? 1), minLeft: rail?.width ? rail.right - p.left + 10 : 0});
    return {place, view: v};
  }, [panel, button]);
  const goHome = useCallback(() => {
    const h = home();
    if (!h) return;
    setTop(h.place.top);
    if (!h.view) { setSpot(null); return; }
    setSpot(drawerSpot(h.place, h.view));
    // Drawn at the view at once: CanvasView's followView keeps these current from the next pan or zoom on.
    const element = panel.current!;
    element.style.setProperty('--view-x', `${h.view.x}px`);
    element.style.setProperty('--view-y', `${h.view.y}px`);
    element.style.setProperty('--view-z', String(h.view.zoom));
  }, [home, panel]);
  useLayoutEffect(() => { if (open) goHome(); else setSpot(null); }, [open, goHome]);
  useEffect(() => {
    if (!control) return;
    control.current = {
      atHome: () => { const h = home(), s = spotRef.current; return !h || !h.view || !s || drawerAtHome(s, h.place, h.view); },
      goHome,
    };
    return () => { control.current = null; };
  }, [control, home, goHome]);
  const drag = useWindowDrag({win: spot ?? undefined, panel, onMove: spot ? setSpot : undefined});
  return {spot: drag.win ?? null, top, drag: drag.handlers};
}
