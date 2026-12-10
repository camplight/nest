// The request page (mockup screen 4): a chat that needs the person sits on a canvas they cannot open. It names who
// mentioned them, the chat and the canvas, and asks the owner for access. A sent request is polled every 5 s: approved
// opens the chat on that canvas; declined says so and lets them ask again.
import {Lock} from 'lucide-react';
import {useEffect, useId, useRef, useState} from 'react';
import {ACCESS_NOTE_MAX, type WorkspaceRole} from '@nest/schemas';
import {listAccessRequests, markRequestSeen, requestAccess} from './api';
import type {ClosedCanvas} from './chat-route';

export const GATE_POLL_MS = 5_000;
export type GateStatus = 'idle' | 'sending' | 'requested' | 'declined' | 'error';

type CardProps = {
  canvasName: string; ownerName: string; mentioner: string | null; chatTitle: string;
  note: string; role: WorkspaceRole; status: GateStatus;
  onNote(note: string): void; onRole(role: WorkspaceRole): void; onRequest(): void; onBack(): void;
};
export function AccessGateCard({canvasName, ownerName, mentioner, chatTitle, note, role, status, onNote, onRole, onRequest, onBack}: CardProps) {
  const heading = useId();
  const requested = status === 'requested';
  return <section className="canvas-gate" aria-labelledby={heading}>
    <div className="canvas-gate-card">
      <div className="canvas-gate-thumb" aria-hidden="true"><span><Lock size={15}/>{ownerName}'s canvas</span></div>
      <h2 id={heading}>You were mentioned on a canvas you can't open yet</h2>
      <p>{mentioner
        ? <><b>{mentioner}</b> mentioned you in <b>{chatTitle}</b>, on <b>{canvasName}</b>. Ask {ownerName} for access to open it.</>
        : <><b>{chatTitle}</b> is on <b>{canvasName}</b>. Ask {ownerName} for access to open it.</>}</p>
      <textarea aria-label={`Message to ${ownerName}`} placeholder="Add a note (optional)" maxLength={ACCESS_NOTE_MAX} value={note} disabled={requested}
        onChange={event => onNote(event.target.value)}/>
      <div className="canvas-gate-row">
        <select aria-label="Access to ask for" value={role} disabled={requested} onChange={event => onRole(event.target.value as WorkspaceRole)}>
          <option value="view">Ask to view</option><option value="edit">Ask to edit</option>
        </select>
        <button type="button" className="canvas-gate-back" onClick={onBack}>Back to the canvas</button>
        <button type="button" className="canvas-gate-ask" disabled={requested || status === 'sending'} onClick={onRequest}>{requested ? 'Requested' : 'Request access'}</button>
      </div>
      {requested ? <p className="canvas-gate-sent" role="status">Request sent. {ownerName} sees it under Needs you, and you'll be taken to the chat on the canvas once they say yes.</p> : null}
      {status === 'declined' ? <p className="canvas-gate-sent is-declined" role="status">{ownerName} said no for now. You can ask again.</p> : null}
      {status === 'error' ? <p className="canvas-error" role="alert">Could not send that. Try again.</p> : null}
    </div>
  </section>;
}

type GateProps = {
  canvas: ClosedCanvas; channelId: string; chatTitle: string; mentioner: string | null; ownerName: string;
  onApproved(): void; onBack(): void;
};
export function CanvasAccessGate({canvas, channelId, chatTitle, mentioner, ownerName, onApproved, onBack}: GateProps) {
  const [note, setNote] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('view');
  const [status, setStatus] = useState<GateStatus>('idle');
  const approvedRef = useRef(onApproved); approvedRef.current = onApproved;
  // A request sent earlier (this or another session) shows as sent; one already decided acts on its answer.
  useEffect(() => {
    if (status === 'sending' || status === 'error' || status === 'declined') return;
    let current = true;
    const check = async () => {
      const mine = (await listAccessRequests().catch(() => null))?.mine.filter(r => r.canvasId === canvas.id) ?? [];
      if (!current) return;
      const newest = [...mine].sort((a, b) => b.createdAt - a.createdAt)[0];
      if (!newest) return;
      if (newest.status === 'pending') { setStatus('requested'); setRole(newest.role); setNote(newest.note); }
      else {
        void markRequestSeen(newest.id).catch(() => {});
        if (newest.status === 'approved') approvedRef.current();
        else setStatus('declined');
      }
    };
    void check();
    const timer = status === 'requested' ? window.setInterval(() => void check(), GATE_POLL_MS) : undefined;
    return () => { current = false; window.clearInterval(timer); };
  }, [canvas.id, status]);
  const request = async () => {
    setStatus('sending');
    try {
      await requestAccess(canvas.id, {role, channelId, ...(note.trim() ? {note: note.trim()} : {})});
      setStatus('requested');
    } catch { setStatus('error'); }
  };
  return <AccessGateCard canvasName={canvas.name} ownerName={ownerName} mentioner={mentioner} chatTitle={chatTitle} note={note} role={role} status={status}
    onNote={setNote} onRole={setRole} onRequest={() => void request()} onBack={onBack}/>;
}
