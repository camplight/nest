# The Loose chats drawer sits on the canvas

## Intent

The person asked for the Loose chats popup to be movable and affected by the canvas zoom, and for a press on the
`Loose chats` button to bring a moved popup back to where it first opened.

## Behaviour (desktop)

- It opens under its button (8 px below, at its left edge, kept inside the canvas side and clear of the tool rail),
  drawn at the canvas zoom, and from then on sits on the canvas like a chat window: pan and zoom move and scale it.
- Its header (`Loose chats · n`, not the ✕) drags it; the spot follows the pointer at the canvas zoom.
- The button, while the drawer is open: when the drawer is no longer under it (dragged, or the canvas panned or zoomed),
  the drawer goes back under it at the current zoom and stays open; when it is already there, the button closes it.
- Every fresh open starts under the button (the person's choice); the moved spot is not remembered.
- Its height cap is measured from where it opened, divided by the zoom, so at that spot it stops above the bottom box
  and tray at any zoom. The corner grip resizes it in layout px (the pointer's travel divided by the zoom); the saved
  size stays per browser.
- Phones (760 px and narrower) are unchanged: a screen-width panel under the top bar, no zoom, no drag.

## Approaches

1. **Reuse the chat-window mechanism (chosen).** A canvas spot (`--drawer-x/--drawer-y`) and the view's `--view-*`
   variables, which `followView` already writes on chat windows, place and scale it; `useWindowDrag` drags it. No
   per-frame work: it moves with the view variables.
2. **Scale only, fixed on screen.** Rejected by the person: they chose "sit on the canvas like a chat window".
3. **Render it inside the canvas plane.** It would be culled with the cards and stack under them; rejected.

## Left to the builder

How the button asks the drawer whether it is home (an imperative handle from the drawer).
