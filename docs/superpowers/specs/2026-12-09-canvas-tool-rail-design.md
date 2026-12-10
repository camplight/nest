# Canvas tool rail

## Intent

The canvas's creation tools were a plain `Area | Chat` text box at the canvas's top left: hard to notice, and it would
look odd as more tools are added. The person asked for something better with icons and chose a left tool rail.

## Behaviour

- A slim vertical rail on the canvas's left edge (16 px in), vertically centred, in the existing floating-chrome style
  (surface 88 %, blur, border, canvas shadow, 12 px radius). Icon-only 40 × 40 buttons, one per row.
- Tools, top to bottom: **New chat** (`MessageSquarePlus`), **Draw area** (`SquareDashed`, the mockup's dashed-box
  icon for New area). More tools are added as further rows; a divider separates groups when there is more than one.
- Each button has a tooltip on hover and keyboard focus, to the right of the rail, naming the tool and its key:
  `New chat  C`, `Draw area  A`. The browser `title` is dropped so the two don't double up.
- Draw area stays lit (the existing lime pressed style) while armed. Its behaviour is unchanged: the draw hint toast,
  Esc cancels, disabled with the view-only reason for view-only members.
- Keys: `C` starts a new chat and `A` arms or disarms Draw area. Same guard as Space-to-pan: not while typing, not on a
  focused button or link, not with Ctrl, Meta or Alt, and only with focus on the canvas or (focus nowhere) the
  pointer over it.
- Accessible names: `New chat` and `Draw area`, with `aria-keyshortcuts`. The toolbar keeps `Canvas tools`, now
  `aria-orientation="vertical"`.
- The Loose chats drawer opens to the right of the rail instead of under the old box (left 16 + rail + 10 px; top
  unchanged).
- Phones keep the rail. The drawer takes the screen width there and covers it while open, as it covers the canvas.

## Approaches

The person chose the rail over a `+ New` menu in the top bar (an extra click and a crowded bar), a bottom dock shared
with zoom (it collides with the legend), and a double-click ring (hard to discover).

## Deviation

The mockup has New area as a top-bar button. This rail replaces our earlier floating box, which was already a
deviation. The person chose it on 2026-12-09.
