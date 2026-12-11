// The card's ✕: a small menu that takes the chat off the canvas (the chat stays) or, for people who manage the chat,
// deletes it for everyone after one more question. Escape or a press outside closes it and does nothing.
import {useEffect,useId,useRef,useState} from 'react';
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
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false); setStep('choose'); setError('');
    if (refocus) button.current?.focus({preventScroll: true});
  };
  const closeRef = useRef(close); closeRef.current = close;
  const busyRef = useRef(busy); busyRef.current = busy;
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation();
      if (!busyRef.current) closeRef.current(true);
    };
    const outside = (event: PointerEvent) => { if (!busyRef.current && !wrap.current?.contains(event.target as Node | null)) closeRef.current(false); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', outside, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', outside, true); };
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
  return <span ref={wrap} className="canvas-card-remove-wrap">
    <button ref={button} type="button" className="canvas-card-remove" aria-label="Remove chat" title="Remove from canvas or delete the chat"
      aria-haspopup="menu" aria-expanded={open} onClick={() => open ? close(false) : setOpen(true)}><span aria-hidden="true">✕</span></button>
    {open ? <CardRemoveMenu title={title} step={step} busy={busy} error={error} onRemove={remove} onDelete={onDelete}
      onAskDelete={() => setStep('confirm')} onCancel={() => close(true)} onConfirm={() => void confirmDelete()}/> : null}
  </span>;
}

/** The menu itself: the two choices, or the Delete confirmation. */
export function CardRemoveMenu({title, step, busy, error, onRemove, onDelete, onAskDelete, onCancel, onConfirm}: {
  title: string; step: Step; busy: boolean; error: string; onRemove(): void; onDelete?: DeleteChat;
  onAskDelete(): void; onCancel(): void; onConfirm?(): void;
}): JSX.Element {
  const id = useId();
  return <div className="canvas-chat-menu canvas-card-remove-menu" role="group" aria-label={`Remove “${title}”`}>
    <p className="canvas-card-remove-title" aria-hidden="true">Remove “{title}”</p>
    {step === 'choose' ? <>
      <button type="button" className="canvas-chat-menu-item canvas-card-remove-option" aria-label="Remove from canvas" aria-describedby={`${id}-remove`}
        autoFocus onClick={onRemove}>
        <span className="canvas-card-remove-name" aria-hidden="true">Remove from canvas</span>
        <span className="canvas-card-remove-hint" id={`${id}-remove`}>The chat stays and moves to Loose chats.</span>
      </button>
      {onDelete ? <button type="button" className="canvas-chat-menu-item canvas-card-remove-option is-danger" aria-label="Delete chat" aria-describedby={`${id}-delete`}
        onClick={onAskDelete}>
        <span className="canvas-card-remove-name" aria-hidden="true">Delete chat</span>
        <span className="canvas-card-remove-hint" id={`${id}-delete`}>Deletes it for everyone.</span>
      </button> : null}
    </> : <>
      <p className="canvas-card-remove-warn">Delete for everyone? Its messages and files can't be recovered.</p>
      {error ? <p className="canvas-card-remove-error" role="alert">{error}</p> : null}
      <div className="canvas-card-remove-actions">
        <button type="button" className="canvas-card-remove-action" autoFocus disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="canvas-card-remove-action is-danger" disabled={busy} onClick={onConfirm}>{busy ? 'Deleting…' : 'Delete'}</button>
      </div>
    </>}
  </div>;
}
