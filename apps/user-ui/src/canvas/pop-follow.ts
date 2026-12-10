// Canvas popovers follow the control that opened them: drawn at that control's scale (the canvas zoom for one inside
// a chat window, card or area; 1 in the chrome) and kept attached while the canvas pans or zooms, a window moves or a
// card moves. They stay rendered outside the canvas plane, so fixed placement, focus and dismissal work as before.
import {useEffect,useLayoutEffect,useRef} from 'react';
import {INVITE_ABOVE,INVITE_EDGE,INVITE_RIGHT_OF} from './invite';

type Rect = {left: number; top: number; right: number; bottom: number; width: number; height: number};
type Size = {width: number; height: number};
export type PopPlace = {left: number; top: number; scale: number};

/** The mock's popAt margins: 16 px from the sides and bottom, 76 px from the top. */
const SIDE = 16, TOP = 76;
const sane = (scale: number) => Number.isFinite(scale) && scale > 0 ? scale : 1;
/** The canvas's phone breakpoint (see canvas.css). */
const PHONE_MAX_WIDTH = 760;
/**
 * The scale a popover is drawn at: its opener's, except on a phone (a window `viewportWidth` px wide or less), where the
 * canvas's pinch zoom would push it off screen or shrink it past reading, so it stays at 1.
 */
export const popScale = (scale: number, viewportWidth: number) => viewportWidth <= PHONE_MAX_WIDTH ? 1 : sane(scale);

/**
 * Where a popover goes: `dx` left of its opener's left edge and `dy` under it, both scaled with the opener, kept inside
 * the window by its drawn (scaled) size. Without an opener it is centred near the top at scale 1. `size` is its layout size.
 */
export function popPlace({anchor, scale, size, viewport, dx, dy}: {anchor: Rect | null; scale: number; size: Size; viewport: Size; dx: number; dy: number}): PopPlace {
  const s = anchor ? popScale(scale, viewport.width) : 1;
  const x = anchor ? anchor.left - dx * s : (viewport.width - size.width) / 2, y = anchor ? anchor.bottom + dy * s : TOP;
  return {
    left: Math.max(SIDE, Math.min(viewport.width - size.width * s - SIDE, x)),
    top: Math.max(TOP, Math.min(viewport.height - size.height * s - SIDE, y)),
    scale: s,
  };
}

/**
 * The invite step's place inside `box` (the canvas body): the drop point, kept as a fraction of the target chat's drawn
 * box, with the mock's 18 px right and 60 px up offsets scaled, kept 16 px inside the box by its drawn size.
 */
export function scaledInvitePlace(at: {x: number; y: number}, target: Rect, scale: number, box: {left: number; top: number; width: number; height: number}, size: Size): PopPlace {
  const s = sane(scale);
  const x = target.left + at.x * target.width, y = target.top + at.y * target.height;
  return {
    left: Math.max(INVITE_EDGE, Math.min(box.width - size.width * s - INVITE_EDGE, x - box.left + INVITE_RIGHT_OF * s)),
    top: Math.max(INVITE_EDGE, Math.min(box.height - size.height * s - INVITE_EDGE, y - box.top - INVITE_ABOVE * s)),
    scale: s,
  };
}

export const samePlace = (a: PopPlace | null, b: PopPlace | null) => a === b || Boolean(a && b && a.left === b.left && a.top === b.top && a.scale === b.scale);

/** A layout effect in the browser; on the server (static markup) a plain effect, which never runs there. */
const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Runs `measure` before the first paint and then once per frame while mounted, so a popover keeps up with anything that
 * moves its opener. `measure` should set state only when the place changed. The latest `measure` is always used.
 */
export function useFollowFrame(measure: () => void, deps: readonly unknown[]): void {
  const latest = useRef(measure); latest.current = measure;
  useClientLayoutEffect(() => {
    latest.current();
    if (typeof requestAnimationFrame !== 'function') return;
    let frame = requestAnimationFrame(function tick() { latest.current(); frame = requestAnimationFrame(tick); });
    return () => cancelAnimationFrame(frame);
  }, deps);
}

/**
 * The context popover's place (the mock's openCtx): under its opener at the opener's left edge, flipped above it when
 * its drawn size has no room below, else against the bottom; 16 px inside the window; centred 64 px down without one.
 */
export function contextPlace({anchor, scale, size, viewport}: {anchor: Rect | null; scale: number; size: Size; viewport: Size}): PopPlace {
  const EDGE = 16, GAP = 8, s = anchor ? popScale(scale, viewport.width) : 1;
  const width = size.width * s, height = size.height * s, maxLeft = viewport.width - width - EDGE, maxTop = viewport.height - height - EDGE;
  const left = Math.max(EDGE, Math.min(maxLeft, anchor ? anchor.left : (viewport.width - width) / 2));
  const below = anchor ? anchor.bottom + GAP * s : EDGE * 4, above = anchor ? anchor.top - GAP * s - height : -1;
  return {left, top: below <= maxTop ? below : above >= EDGE ? above : Math.max(EDGE, maxTop), scale: s};
}
