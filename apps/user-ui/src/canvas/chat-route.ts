// Where a chat opens from the canvas view: the canvas it belongs to. On this canvas, stay; on another canvas the person
// can open, switch there (the most recently opened); only on canvases they cannot open, ask for access; on none, loose.
import type {CanvasLocation} from '@nest/schemas';

export type ClosedCanvas = CanvasLocation['closed'][number];
export type ChatRoute = {kind: 'here'} | {kind: 'switch'; canvasId: string} | {kind: 'gate'; canvas: ClosedCanvas} | {kind: 'loose'};

export function chatRoute(location: CanvasLocation, currentId: string, prefer?: {ownerId: string | null}): ChatRoute {
  if (location.open.some(canvas => canvas.id === currentId)) return {kind: 'here'};
  const newest = [...location.open].sort((a, b) => (b.openedAt ?? -Infinity) - (a.openedAt ?? -Infinity))[0];
  if (newest) return {kind: 'switch', canvasId: newest.id};
  const gate = location.closed.find(canvas => prefer?.ownerId && canvas.ownerId === prefer.ownerId) ?? location.closed[0];
  return gate ? {kind: 'gate', canvas: gate} : {kind: 'loose'};
}
