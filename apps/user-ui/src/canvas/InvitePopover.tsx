// The invite step (the mockup's #invite): an agent dropped on a chat asks for its job there before it joins. Opens at
// the drop point inside the canvas body; the input takes focus, a suggestion fills it, Enter or `Invite {agent}`
// confirms, and Escape, Cancel or a press outside cancel. `It will see` is plain lines: the engine cannot hide part of
// a chat from one agent, so there are no checkboxes, and the canvas has no grant or runner data to show.
import {useEffect,useId,useRef,useState,type CSSProperties} from 'react';
import {AgentAvatar} from '../components/AgentAvatar';
import {usePopDismiss} from './HandoffPopover';
import {INVITE_SUGGESTIONS,invitePlace,type InviteTarget} from './invite';
import {popScale,samePlace,scaledInvitePlace,useFollowFrame,type PopPlace} from './pop-follow';
import {drawnScale} from './useWindowDrag';

export type InvitePopoverProps = {
  target: InviteTarget;
  /** The chat's title. */
  title: string;
  /** The `It will see` lines (inviteSees). */
  sees: string[];
  onCancel(): void;
  /** The job as typed (possibly blank). */
  onConfirm(job: string): void;
};

const NO_ANCHOR = {current: null};
/** The chat the agent was dropped on: its card, else its window. */
const targetElement = (root: HTMLElement, channelId: string) => {
  const id = CSS.escape(channelId);
  return root.querySelector<HTMLElement>(`.canvas-card[data-channel-id="${id}"]`) ?? root.querySelector<HTMLElement>(`.canvas-chat[data-channel-id="${id}"]`);
};

export function InvitePopover({target, title, sees, onCancel, onConfirm}: InvitePopoverProps) {
  const {agent, at} = target;
  const [job, setJob] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();

  // Placed against the canvas body it sits in, beside the drop point on the target chat. The point is kept as a fraction
  // of the chat's card (or window), so the step follows it as the canvas pans or zooms, at the chat's scale.
  const [place, setPlace] = useState<PopPlace | null>(null);
  const spot = useRef<{x: number; y: number} | null>(null);
  useFollowFrame(() => {
    const element = ref.current;
    const parent = element?.offsetParent;
    if (!element || !(parent instanceof HTMLElement)) return;
    const r = parent.getBoundingClientRect(), box = {left: r.left, top: r.top, width: r.width, height: r.height};
    const size = {width: element.offsetWidth, height: element.offsetHeight};
    const chat = targetElement(parent, target.channelId), rect = chat?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) spot.current ??= {x: (at.x - rect.left) / rect.width, y: (at.y - rect.top) / rect.height};
    const next = rect && spot.current ? scaledInvitePlace(spot.current, rect, popScale(drawnScale(chat ?? null), window.innerWidth), box, size) : {...invitePlace(at, box, size), scale: 1};
    setPlace(current => samePlace(current, next) ? current : next);
  }, [at.x, at.y, target.channelId]);

  // The job input takes focus; on close focus goes back to the canvas surface.
  useEffect(() => {
    input.current?.focus({preventScroll: true});
    const view = ref.current?.closest<HTMLElement>('.canvas-view');
    return () => { view?.querySelector<HTMLElement>('.canvas-surface')?.focus({preventScroll: true}); };
  }, []);
  usePopDismiss(ref, NO_ANCHOR, onCancel);

  const confirm = () => onConfirm(job);
  const style = place ? {'--invite-left': `${place.left}px`, '--invite-top': `${place.top}px`, '--flow-pop-z': String(place.scale)} as CSSProperties : undefined;
  return <div ref={ref} role="dialog" aria-label={`Invite ${agent}`} className={`canvas-flow-pop canvas-invite invite${place ? ' is-placed' : ''}`} style={style}>
    <div className="iv-h"><AgentAvatar name={agent} size={38}/><div>{`Invite ${agent}`}<small>{`to "${title}"`}</small></div></div>
    <label className="iv-l" htmlFor={inputId}>Its job here</label>
    <input ref={input} id={inputId} className="iv-in" placeholder={`What should ${agent} do here?`} autoComplete="off" value={job}
      onChange={event => setJob(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); confirm(); } }}/>
    <div className="iv-sugg">{INVITE_SUGGESTIONS.map(text =>
      <button key={text} type="button" onClick={() => { setJob(text); input.current?.focus({preventScroll: true}); }}>{text}</button>)}</div>
    <div className="iv-l">It will see</div>
    {sees.map((line, i) => <div key={i} className="iv-row">{line}</div>)}
    <div className="iv-foot">
      <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      <button type="button" className="btn pri" onClick={confirm}>{`Invite ${agent}`}</button>
    </div>
  </div>;
}
