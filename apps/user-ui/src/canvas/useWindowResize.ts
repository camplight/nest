// Resizing a chat window from its corner grip. Like the header drag, the window follows the pointer from local state, so
// only the window re-renders while it changes; the owner gets the final size (canvas units) once, on release, and saves
// it. A double-click on the grip returns the window to the default size.
import {useRef,useState,type MouseEvent as ReactMouseEvent,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import {resizeArmed,resizedSize,sizeOf,type ChatWindow,type WindowSize} from './chat-windows';
import {drawnScale} from './useWindowDrag';

/** `scale`: screen px per canvas unit while this resize runs; `from` is the window's laid-out size when it started. */
type Resize = {id: number; x: number; y: number; scale: number; from: WindowSize; to: WindowSize | null};

/**
 * `win` is where and how large the window is drawn (the header drag's spot while one runs). A press becomes a resize once
 * the pointer moves `RESIZE_SLOP` px: `onStart` runs then (a passive window comes to the front), and `onEnd` after
 * `onResize` on release. A press that never got that far (a click, half of a double-click) changes nothing. Presses stop
 * here: nothing behind starts a drag or pan.
 */
export function useWindowResize({win, panel, onResize, onStart, onEnd}: {
  win?: ChatWindow; panel: RefObject<HTMLElement>;
  onResize?(size: WindowSize | null): void; onStart?(): void; onEnd?(): void;
}) {
  const resize = useRef<Resize | null>(null);
  const [size, setSize] = useState<WindowSize | null>(null);
  const latest = useRef({win, onResize, onStart, onEnd}); latest.current = {win, onResize, onStart, onEnd};
  const shown = win && size ? {...win, ...size} : win;
  const end = (event: ReactPointerEvent<HTMLElement>) => {
    const r = resize.current;
    if (r?.id !== event.pointerId) return;
    resize.current = null;
    setSize(null);
    if (!r.to) return;
    latest.current.onResize?.(r.to);
    latest.current.onEnd?.();
  };
  const grip = {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      const element = panel.current;
      if (event.button !== 0 || !latest.current.win || !latest.current.onResize || !element) return;
      event.preventDefault();
      event.stopPropagation();
      resize.current = {id: event.pointerId, x: event.clientX, y: event.clientY, scale: drawnScale(element),
        from: {w: element.offsetWidth, h: element.offsetHeight}, to: null};
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const r = resize.current;
      if (r?.id !== event.pointerId) return;
      const delta = {x: event.clientX - r.x, y: event.clientY - r.y};
      if (!r.to && !resizeArmed(delta)) return;
      if (!r.to) latest.current.onStart?.();
      r.to = resizedSize(r.from, delta, r.scale);
      setSize(r.to);
    },
    onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
    onDoubleClick(event: ReactMouseEvent<HTMLElement>) {
      event.stopPropagation();
      const current = latest.current.win;
      if (current && sizeOf(current)) latest.current.onResize?.(null);
    },
  };
  return {win: shown, grip};
}
