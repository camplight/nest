// A new chat that is still being created: a dashed, card-sized placeholder where its card will land, so the wait shows.
// It is local to the person starting the chat and never part of the board.
import {DEFAULT_CARD_WIDTH} from '@nest/schemas';
import type {Point} from './geometry';
import {CARD_PLACE_HEIGHT} from './loose';

export function PendingChat({at}: {at: Point}) {
  return <div className="canvas-pending-chat" role="status" aria-label="Starting a new chat"
    style={{left: at.x, top: at.y, width: DEFAULT_CARD_WIDTH, height: CARD_PLACE_HEIGHT}}>
    <span className="canvas-pending-spinner" aria-hidden="true"/>
    <span>Starting chat…</span>
  </div>;
}
