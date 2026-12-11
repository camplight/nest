// Dragging a chat window (or anything else drawn at a canvas spot, such as the Loose chats drawer) by its header. The window follows the pointer from local state, so only the window re-renders
// while it moves; the owner gets the final top-left (canvas units) once, on release, and saves it.
import {useRef,useState,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import type {Point} from './geometry';

/** What a press on a window's header may start a drag from: anything but its controls. */
export const NOT_A_HANDLE = 'button, a, input, select, textarea, label, [contenteditable="true"], .canvas-chat-menu';

/** `scale`: screen px per canvas unit while this drag runs (the window is drawn at the canvas zoom). */
type Drag = {id: number; x: number; y: number; scale: number; from: Point; to: Point | null};

/**
 * `win` is where the window is drawn (the dragged spot while a drag runs). `onStart` runs when a press starts a drag
 * (a passive window comes to the front then). `onEnd` follows every press that started a
 * drag, moved or not, after `onMove`. `focusOnStart` moves focus into the panel when a drag starts (the press's own focus
 * change is prevented, so no text gets selected), so Escape then reaches the window that was just dragged.
 */
export function useWindowDrag<W extends Point>({win, panel, onMove, onStart, onEnd, focusOnStart = false}: {
  win?: W; panel: RefObject<HTMLElement>;
  onMove?(at: Point): void; onStart?(): void; onEnd?(): void; focusOnStart?: boolean;
}) {
  const drag = useRef<Drag | null>(null);
  const [at, setAt] = useState<Point | null>(null);
  const latest = useRef({win, onMove, onStart, onEnd}); latest.current = {win, onMove, onStart, onEnd};
  const shown = win && at ? {...win, ...at} : win;
  const end = (event: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.id !== event.pointerId) return;
    drag.current = null;
    if (d.to) latest.current.onMove?.(d.to);
    setAt(null);
    latest.current.onEnd?.();
  };
  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      // Only presses on the header's own DOM: a dialog portaled from its slots (the Huddle) bubbles here through React too.
      const from = latest.current.win, target = event.target;
      if (event.button !== 0 || !from || !latest.current.onMove || !(target instanceof Element) || !event.currentTarget.contains(target) || target.closest(NOT_A_HANDLE)) return;
      event.preventDefault();
      if (focusOnStart && !panel.current?.contains(document.activeElement)) panel.current?.focus({preventScroll: true});
      drag.current = {id: event.pointerId, x: event.clientX, y: event.clientY, scale: drawnScale(panel.current), from: {x: from.x, y: from.y}, to: null};
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      latest.current.onStart?.();
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const d = drag.current;
      if (d?.id !== event.pointerId) return;
      d.to = {x: d.from.x + (event.clientX - d.x) / d.scale, y: d.from.y + (event.clientY - d.y) / d.scale};
      setAt(d.to);
    },
    onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
  };
  return {win: shown, handlers};
}

/** The scale a computed `transform` value draws at: the length of its x axis (1 for none or anything unreadable). */
export function transformScale(transform: string): number {
  const values = /^matrix(3d)?\(([^)]*)\)$/.exec(transform.trim());
  if (!values) return 1;
  const m = values[2].split(',').map(Number);
  const scale = Math.hypot(m[0], m[1]);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * How large an element is drawn: the product of its own and its ancestors' transform scales (the canvas zoom for one
 * inside the canvas, 1 in the chrome). On-screen width over offsetWidth is not used: offsetWidth is rounded to whole
 * pixels, so a 64.56 px label read as 0.993 and its popover was placed and drawn a little small.
 */
export function drawnScale(element: Element | null): number {
  if (!element || typeof getComputedStyle !== 'function') return 1;
  let scale = 1;
  for (let node: Element | null = element; node; node = node.parentElement) scale *= transformScale(getComputedStyle(node).transform);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}
