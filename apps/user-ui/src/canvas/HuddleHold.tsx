// Holds the Huddle button's spot on the active window's title row until App's chat puts the real button there (a portal
// into the header slot, once the chat has loaded). Without it the icons before the slot shift sideways and back each time
// a chat opens or a passive window becomes active. It looks like the button but is not one: no role, no focus, no press.
import {Headphones} from 'lucide-react';

export function HuddleHold() {
  return <span className="canvas-chat-icon canvas-chat-hold" aria-hidden="true"><Headphones size={16}/></span>;
}
