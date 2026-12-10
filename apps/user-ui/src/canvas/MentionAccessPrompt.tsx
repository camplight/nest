// After a message mentions someone who cannot open the canvas the chat is on (mockup screen 3): the owner shares it
// with them, an editor asks the owner to. Shown above the message box; it never blocks sending.
import type {WorkspaceRole} from '@nest/schemas';

type Props = {
  name: string; mode: 'share' | 'ask'; ownerName: string; canvasName: string;
  busy: boolean; error: string;
  onShare(role: WorkspaceRole): void; onAsk(): void; onDismiss(): void;
};

export function MentionAccessPrompt({name, mode, ownerName, canvasName, busy, error, onShare, onAsk, onDismiss}: Props) {
  return <section className="canvas-mention-prompt" aria-label={`${name} can't open this canvas`}>
    <p className="canvas-mention-prompt-head">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>
      {name} can't open this canvas
    </p>
    <p>{mode === 'share' ? `They get the mention, but the chat opens on ${canvasName}. Share it with them?` : `Only ${ownerName} (the owner) can share it. Ask them?`}</p>
    {error ? <p className="canvas-error" role="alert">{error}</p> : null}
    <div className="canvas-mention-prompt-actions">
      {mode === 'share' ? <>
        <button type="button" className="canvas-button" disabled={busy} onClick={() => onShare('view')}>Share · can view</button>
        <button type="button" className="canvas-modal-cancel" disabled={busy} onClick={() => onShare('edit')}>Share · can edit</button>
      </> : <button type="button" className="canvas-button" disabled={busy} onClick={onAsk}>Ask {ownerName} to share</button>}
      <button type="button" className="canvas-modal-cancel" disabled={busy} onClick={onDismiss}>Not now</button>
    </div>
  </section>;
}
