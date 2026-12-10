# Canvas popovers follow the canvas zoom

## Intent

When the person zooms or pans the canvas, a popover opened from a chat window or a card stays at its fixed screen size and
position, detached from the button it came from. The person asked for the Schedule popover to "support the zoom in/out too",
and chose all canvas popovers: Schedule, Scheduled list, Connect (link picker), the hand-off link popover, the invite step
and the context popover (an area's chip and the top bar's Canvas context open it).

## Behaviour

- A popover is drawn at the scale its opener is drawn at: a button inside a zoom-scaled chat window or card gives the
  canvas zoom; a button in the canvas chrome (toolbar, Needs you) gives 1, so those popovers look as today.
- While it is open, it stays attached to its opener (same offsets as today, measured in screen pixels at that scale) as the
  canvas pans or zooms, a window is dragged or resized, or a card moves.
- It still stays inside the viewport (16 px sides and bottom, 76 px top), using its drawn (scaled) size.
- If its opener leaves the page, it is centred near the top at scale 1, as today.
- The invite step sits beside the point where the agent was dropped on the chat. That point is kept relative to the
  target chat's card or window and follows it, at the same scale.
- Phones and split mode are unchanged (no zoom there; the scale is 1).

## Approaches

1. **Scale and follow from the opener (chosen).** The shared placement hook reads the opener's drawn scale
   (`getBoundingClientRect().width / offsetWidth`, the existing `drawnScale`) and re-measures once per animation frame
   while open, setting state only when the place or scale changed. Popovers stay rendered outside the canvas plane, so
   fixed positioning, focus and outside-press dismissal keep working. One change in `usePopPlacement` covers four
   popovers; the invite step gets the same treatment in its own placement.
2. **Render popovers inside the canvas plane.** They would scale and pan for free, but `position: fixed` breaks
   under the plane's transform, viewport clamping becomes canvas maths, and popovers would be clipped by windows and
   sit under other windows' stacking. Rejected.
3. **Re-measure on view events only (pan/zoom/drag callbacks).** No per-frame work, but every source of movement
   (view changes, window drag and resize, card moves, remote board updates, layout shifts) needs wiring and any miss
   leaves the popover behind. Rejected for fragility; a rAF loop that compares one rect is cheap and only runs while a
   popover is open.

## Decisions

- Scale range follows the canvas zoom (0.2–2) with no extra clamp: the person asked for the popover to zoom with the canvas.
  Builder's call to revisit if a 0.2 popover proves unusable; the canvas already treats < 0.8 as "zoomed out".
- CSS: `.canvas-flow-pop` gets `transform: scale(var(--flow-pop-z, 1)); transform-origin: top left` when placed; the
  invite step the same with its own variable. The opening animation keeps working at the scale.
- UI only. No API, schema or stored state changes. SPEC's popover paragraph gains one sentence.

## Left to the builder

- The exact per-frame loop shape (a `requestAnimationFrame` loop started in the layout effect, cancelled on close).
- How the invite step finds its target element (the card or window element for its channel id).
