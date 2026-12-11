// The canvas's creation tools: a slim vertical rail on the canvas's left edge, icon buttons with a tip naming each tool and
// its key. More tools are added as further rows.
import {useId} from 'react';
import {MessageSquarePlus,SquareDashed,type LucideIcon} from 'lucide-react';

export type RailTool = 'select' | 'area';
const VIEW_ONLY = 'You can view this canvas but not change it.';

/** What a key press on the canvas does with the rail: C starts a chat, A arms or disarms Draw area. */
export function railKey(event: {key: string; /** The key's place (KeyC), for layouts without Latin letters. */ code: string;
  ctrlKey: boolean; metaKey: boolean; altKey: boolean; repeat: boolean;
  /** Something else already handled it (defaultPrevented). */ handled: boolean; /** A dialog or popover is open. */ dialogOpen: boolean;
  /** Focus is in a text field. */ editable: boolean; /** Focus is on a button or link. */ onControl: boolean;
  /** See keysOnCanvas. */ onCanvas: boolean}): 'chat' | 'area' | null {
  if (event.handled || event.dialogOpen || event.editable || event.onControl || event.ctrlKey || event.metaKey || event.altKey || event.repeat || !event.onCanvas) return null;
  // A Latin layout keeps the letter wherever it sits; on others (Bulgarian, Greek) the key in C's or A's place counts.
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code === 'KeyC' ? 'c' : event.code === 'KeyA' ? 'a' : '';
  return key === 'c' ? 'chat' : key === 'a' ? 'area' : null;
}

/**
 * Whether C and A are aimed at the canvas: the pointer is over the bare canvas (not a chat window, the drawer or a
 * popover) with focus on the canvas or nowhere, or keyboard focus is on the canvas wherever the pointer is.
 */
export const keysOnCanvas = ({focusInSurface, focusIsBody, focusVisible, pointerOver}: {focusInSurface: boolean; focusIsBody: boolean;
  focusVisible: boolean; pointerOver: boolean}) => (focusInSurface || focusIsBody) && (pointerOver || (focusInSurface && focusVisible));

function RailButton({icon: Icon, label, shortcut, tip, ...button}: {icon: LucideIcon; label: string; shortcut: string; tip?: string;
  pressed?: boolean; disabled?: boolean; /** Working on it: a spinner for the icon; clicks wait (it stays focusable). */ busy?: boolean; onClick(): void}) {
  // A tip that explains why the tool is off is also the button's description.
  const tipId = useId();
  return <button type="button" aria-label={label} aria-keyshortcuts={shortcut} aria-pressed={button.pressed}
    aria-describedby={tip ? tipId : undefined} aria-busy={button.busy || undefined} disabled={button.disabled}
    onClick={button.busy ? undefined : button.onClick}>
    {button.busy ? <span className="canvas-rail-spinner" aria-hidden="true"/> : <Icon size={20} strokeWidth={1.8} aria-hidden="true"/>}
    <span id={tipId} className="canvas-rail-tip" aria-hidden="true">{tip ?? label}{tip ? null : <kbd>{shortcut}</kbd>}</span>
  </button>;
}

export function ToolRail({tool, canEdit, newChatBusy, onArea, onNewChat}: {tool: RailTool; canEdit: boolean; /** A chat is being started. */ newChatBusy?: boolean;
  onArea(): void; onNewChat?: () => void}) {
  return <div className="canvas-chrome canvas-rail" role="toolbar" aria-label="Canvas tools" aria-orientation="vertical">
    {onNewChat ? <RailButton icon={MessageSquarePlus} label="New chat" shortcut="C" busy={newChatBusy} onClick={onNewChat}/> : null}
    <RailButton icon={SquareDashed} label="Draw area" shortcut="A" pressed={tool === 'area'} disabled={!canEdit}
      tip={canEdit ? undefined : VIEW_ONLY} onClick={onArea}/>
  </div>;
}
