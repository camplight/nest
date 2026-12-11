// The card's ✕: a modal dialog that takes the chat off the canvas (the chat stays) or, for people who manage the chat,
// deletes it for everyone after one more question. It uses the app's dialog (backdrop + conversation-dialog) and is
// portalled to the body, so the canvas zoom can't scale or clip it. Escape, Cancel or a press on the backdrop close it.
import {useEffect,useId,useRef,useState,type KeyboardEvent as ReactKeyboardEvent,type SyntheticEvent} from 'react';
import {createPortal} from 'react-dom';
import type {BoardCard} from '@nest/schemas';

export type DeleteChat = (channelId: string) => Promise<void>;
type Step = 'choose' | 'confirm';

/** Delete is offered only on an open card whose chat the person manages (the same rule as Chat settings). */
export function deleteFor(card: BoardCard, onDelete: DeleteChat | undefined): DeleteChat | undefined {
  return card.access === 'open' && card.canManage ? onDelete : undefined;
}

export function CardRemoveButton({title, channelId, onRemove, onDelete}: {
  title: string; channelId: string; onRemove(channelId: string): void; onDelete?: DeleteChat;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('choose');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false); setStep('choose'); setError('');
    if (refocus) button.current?.focus({preventScroll: true});
  };
  const closeRef = useRef(close); closeRef.current = close;
  const busyRef = useRef(busy); busyRef.current = busy;
  useEffect(() => {
    if (!open) return;
    // Capture, so the canvas's own Escape (tool reset, closing a chat) doesn't also run.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation();
      if (!busyRef.current) closeRef.current(true);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const remove = () => { close(false); onRemove(channelId); };
  const confirmDelete = async () => {
    if (!onDelete) return;
    setBusy(true); setError('');
    try {
      await onDelete(channelId);
      setBusy(false); close(false);
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error && reason.message ? reason.message : 'Could not delete the chat.');
    }
  };
  return <>
    <button ref={button} type="button" className="canvas-card-remove" aria-label="Remove chat" title="Remove from canvas or delete the chat"
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><span aria-hidden="true">✕</span></button>
    {open ? createPortal(<CardRemoveDialog title={title} step={step} busy={busy} error={error} onRemove={remove} onDelete={onDelete}
      onAskDelete={() => setStep('confirm')} onBack={() => { setStep('choose'); setError(''); }}
      onCancel={() => { if (!busyRef.current) close(true); }} onConfirm={() => void confirmDelete()}/>, document.body) : null}
  </>;
}

// React events bubble out of a portal through the card and the canvas (open the chat, drag, pan); stop them here.
const keep = (event: SyntheticEvent) => event.stopPropagation();

/** The dialog itself: the two choices, or the Delete confirmation. */
export function CardRemoveDialog({title, step, busy, error, onRemove, onDelete, onAskDelete, onBack, onCancel, onConfirm}: {
  title: string; step: Step; busy: boolean; error: string; onRemove(): void; onDelete?: DeleteChat;
  onAskDelete(): void; onBack(): void; onCancel(): void; onConfirm?(): void;
}): JSX.Element {
  const id = useId();
  const dialog = useRef<HTMLElement>(null);
  const trap = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (event.key !== 'Tab' || !dialog.current) return;
    const buttons = [...dialog.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    event.preventDefault();
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
  };
  return <div className="dialog-backdrop card-remove-backdrop" role="presentation" onPointerDown={keep} onClick={keep} onDoubleClick={keep}
    onContextMenu={keep} onWheel={keep} onKeyDown={trap} onMouseDown={event => {
      // preventDefault: the press would otherwise move focus to the body after it went back to the ✕.
      keep(event); if (event.target === event.currentTarget) { event.preventDefault(); onCancel(); }
    }}>
    <section ref={dialog} className="conversation-dialog card-remove-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      aria-describedby={step === 'confirm' ? `${id}-warn` : undefined}>
      <header><h2 id={`${id}-title`}>{step === 'choose' ? <>Remove “{title}”?</> : <>Delete “{title}”?</>}</h2></header>
      {step === 'choose' ? <>
        <div className="card-remove-choices">
          <button type="button" className="canvas-card-remove-option" aria-label="Remove from canvas" aria-describedby={`${id}-remove`}
            autoFocus onClick={onRemove}>
            <span className="canvas-card-remove-name" aria-hidden="true">Remove from canvas</span>
            <span className="canvas-card-remove-hint" id={`${id}-remove`}>The chat stays and moves to Loose chats.</span>
          </button>
          {onDelete ? <button type="button" className="canvas-card-remove-option is-danger" aria-label="Delete chat" aria-describedby={`${id}-delete`}
            onClick={onAskDelete}>
            <span className="canvas-card-remove-name" aria-hidden="true">Delete chat</span>
            <span className="canvas-card-remove-hint" id={`${id}-delete`}>Deletes it for everyone, with its messages and files. This can't be undone.</span>
          </button> : null}
        </div>
        <div className="card-remove-footer">
          <button type="button" className="channel-manage-secondary-button" onClick={onCancel}>Cancel</button>
        </div>
      </> : <div className="channel-manage-delete-confirm">
        <p id={`${id}-warn`}>It's deleted for everyone, with its messages and files. This can't be undone.</p>
        {error ? <p className="chat-settings-error" role="alert">{error}</p> : null}
        <div>
          <button type="button" className="channel-manage-secondary-button" autoFocus disabled={busy} onClick={onBack}>Back</button>
          <button type="button" className="channel-manage-delete-button" disabled={busy} onClick={onConfirm}>{busy ? 'Deleting…' : 'Delete'}</button>
        </div>
      </div>}
    </section>
  </div>;
}
