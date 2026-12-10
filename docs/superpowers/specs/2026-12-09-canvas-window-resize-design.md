# Resizable canvas chat windows — design

Branch: `feat/switchyard-canvas` (behind `NEST_ENABLE_CANVAS`). Approved by the person on 2026-12-09 ("yes"). This
reverses one non-goal of `2026-11-19-canvas-chat-windows-design.md` ("Resizing windows").

## Intent

With several chat windows open side by side on the canvas, the fixed 440-wide windows that grow with their content are
too narrow or too short for some chats. The person wants to size each window to what they are reading.

## Goals

- Each floating chat window on the desktop canvas (active and passive) has a resize grip at its bottom-right corner,
  styled like the mockup's area resize grip (`.area-rs`: an 18 px corner mark, `cursor: nwse-resize`, shown on hover
  or keyboard focus of the window).
- Dragging the grip sets width and height together, in canvas units (so the window still scales with zoom):
  width 320–900, height 360–1200.
- A resized window keeps its height instead of growing with its messages; an unresized window behaves as today.
- Double-clicking the grip returns the window to the default size (today's behaviour).
- The size is saved with the window's position in the per-canvas window memory, so it survives a reload; saves without
  a size load as default-sized windows.

## Non-goals

- Edge handles, minimizing, snapping or tiling.
- Phones, split mode, the regular chat page.
- Any API, engine or database change (UI only, `apps/user-ui`).

## Anti-goals

- A resize that starts a window drag, a card drag or a canvas pan.
- A window resized larger than the stage at the current view becoming impossible to reach: the grip stays usable and
  the header stays draggable.

## Approaches

1. **Corner grip with pointer capture (chosen)** — mirrors `useWindowDrag`: local state while dragging, one save on
   release, sizes in canvas units divided by the drawn scale.
2. Native CSS `resize: both` — rejected: misbehaves under the window's zoom `transform: scale`, and its size can't be
   saved cleanly.
3. Handles on every edge — rejected: more surface than the mockup's single corner grip suggests.

## Left to the builder

Exact grip markup and the accessible name (`Resize`, like the mockup's `title`); whether keyboard resizing is added
(not required).
