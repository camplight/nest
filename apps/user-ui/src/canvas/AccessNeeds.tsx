// Canvas access in Needs you (mockup screen 5): the owner lets a person edit or view, or declines, in place; the
// requester sees the outcome once. The Canvases page sidebar says how many requests wait, with Review.
import {useState} from 'react';
import type {AccessDecision,CanvasAccessRequest} from '@nest/schemas';
import {ago} from './Card';
import type {NeedsItem} from './needs';

type RowProps = {
  item: NeedsItem; now: number;
  /** The owner's answer; the row stays until the requests are read again. */
  onDecide(requestId: string, decision: AccessDecision): Promise<void>;
  /** The requester acknowledged an outcome: mark it seen, and open the canvas on a yes. */
  onOutcome(item: NeedsItem): void;
};

/** One access item: a request to decide, or the outcome of the person's own request. */
export function AccessNeedRow({item, now, onDecide, onOutcome}: RowProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const gate = item.gate;
  if (gate?.kind === 'access-outcome') {
    return <button type="button" className="canvas-needs-item canvas-needs-access" onClick={() => onOutcome(item)}>
      <span className="canvas-needs-title">{item.detail}</span>
      <span className="canvas-needs-detail">{item.reason}</span>
      <span className="canvas-needs-age">{ago(item.at, now)}</span>
    </button>;
  }
  if (gate?.kind !== 'access') return null;
  const decide = (decision: AccessDecision) => {
    if (busy) return;
    setBusy(true); setFailed(false);
    onDecide(gate.requestId, decision).catch(() => setFailed(true)).finally(() => setBusy(false));
  };
  return <div className="canvas-needs-request">
    <div className="canvas-needs-item canvas-needs-access" data-inert="true">
      <span className="canvas-needs-title">{item.detail}</span>
      {item.reason ? <span className="canvas-needs-detail">{item.reason}</span> : null}
      <span className="canvas-needs-age">{ago(item.at, now)}</span>
    </div>
    <div className="canvas-needs-decide" role="group" aria-label={item.detail}>
      <button type="button" className="canvas-button" disabled={busy} onClick={() => decide('edit')}>Let them edit</button>
      <button type="button" className="canvas-modal-cancel" disabled={busy} onClick={() => decide('view')}>Let them view</button>
      <button type="button" className="canvas-modal-cancel" disabled={busy} onClick={() => decide('decline')}>Decline</button>
    </div>
    {failed ? <p className="canvas-error" role="alert">Could not answer. Try again.</p> : null}
  </div>;
}

/** The Canvases page sidebar's note: requests to open the person's canvases, with Review (opens the first one's Needs you). */
export function RequestsAside({incoming, names, onReview}: {incoming: readonly CanvasAccessRequest[]; names: ReadonlyMap<string, string>; onReview(request: CanvasAccessRequest): void}) {
  const pending = incoming.filter(request => request.status === 'pending');
  if (!pending.length) return null;
  const [first] = pending;
  const more = pending.length - 1;
  return <div className="canvases-requests" role="status">
    <b>{pending.length} {pending.length === 1 ? 'request' : 'requests'}</b> waiting on you: {names.get(first.humanId) ?? 'Someone'} asked to open <b>{first.canvasName}</b>{more ? `, and ${more} more` : ''}.{' '}
    <button type="button" className="canvases-requests-review" onClick={() => onReview(first)}>Review</button>
  </div>;
}
