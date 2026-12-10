# Resizable Canvas Chat Windows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each floating chat window on the desktop canvas gets a bottom-right grip that resizes it, remembered with its position.

**Architecture:** The window's saved record (`ChatWindow` in `chat-windows.ts`) gains an optional size in canvas units, which `windowVars` turns into CSS variables. A `useWindowResize` hook mirrors `useWindowDrag`: local size while dragging, one save on release. Both the active window (`CanvasChat` in `CanvasView.tsx`) and passive windows (`PassiveWindow.tsx`) render the same grip.

**Tech Stack:** React 18, TypeScript, Vitest (`renderToStaticMarkup`, no DOM library), plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-09-canvas-window-resize-design.md`

## Global Constraints

- Sizes are in canvas units: width 320–900 (`WINDOW_MIN_WIDTH` 320, new `WINDOW_MAX_WIDTH` 900), height 360–1200 (new `WINDOW_MIN_HEIGHT` 360, `WINDOW_MAX_HEIGHT` 1200).
- An unresized window behaves exactly as today (width from `windowWidth(bounds)`, height from content up to `--win-max-h`).
- A resized window has a fixed height (`height: var(--win-h)`, no content growth).
- Grip: bottom-right, styled like the mockup's `.area-rs` (18 × 18, `border-right`/`border-bottom` 2.5px in the faint colour, bottom-right radius, `cursor: nwse-resize`, `opacity: 0` until the window is hovered or has focus within), `title="Resize"`. Double-click resets to the default size.
- Phones, split mode and the regular chat page are untouched. UI only.
- Focused tests only (`npx vitest run apps/user-ui/src/canvas --exclude '.claude/**'`, `npx tsc --noEmit -p apps/user-ui`); browser scenarios are typechecked, not run. Nothing is pushed. Conventional commits, explicit paths, no AI footer lines.

## Review Focus

1. **A press on the grip of a passive window:** resizes it and makes it active on release; it never starts a header drag, a canvas pan or a card drag. Test in Task 2 (`gripPressActivates`/pure guard) and the browser scenario.
2. **A stored window with a corrupt or out-of-range size (`w: "x"`, `w: 5000`, `h: -1`):** loads clamped or as default-sized, never breaks the window list. Test in Task 1 (`readWindows` cases).
3. **Resizing at a zoom other than 1:** the window follows the pointer (delta divided by the drawn scale). Test in Task 1 (`resizedSize` with scale 0.5 and 2).
4. **A resized window and `viewToShow` / `windowRect`:** a newly opened resized window is brought into view using its real size. Test in Task 1 (`windowRect` with a size).
5. **Double-click on the grip:** returns to default, and the saved record has no `w`/`h`. Test in Task 1 (`resizeWindow(list, id, null)`).

---

### Task 1: Window size in the window model

**Files:**
- Modify: `apps/user-ui/src/canvas/chat-windows.ts`
- Test: `apps/user-ui/src/canvas/chat-windows.test.ts`

**Interfaces:**
- Produces:
  - `type WindowSize = {w: number; h: number}`; `ChatWindow` becomes `{channelId: string; x: number; y: number; w?: number; h?: number}` (both or neither).
  - `WINDOW_MAX_WIDTH = 900`, `WINDOW_MIN_HEIGHT = 360`, `WINDOW_MAX_HEIGHT = 1200`.
  - `clampWindowSize(size: WindowSize): WindowSize` — rounds and clamps to the ranges.
  - `resizedSize(from: WindowSize, delta: {x: number; y: number}, scale: number): WindowSize` — `from + delta / scale`, clamped (scale ≤ 0 treated as 1).
  - `resizeWindow(list: WindowList, channelId: string, size: WindowSize | null): WindowList` — sets the clamped size, or removes `w`/`h` for null.
  - `windowVars(win, bounds)` — when sized, `--win-w` is `w` and adds `--win-h: {h}px`; unsized output unchanged.
  - `windowRect(win: Point & Partial<WindowSize>, room)` — uses `w`/`h` when present.
  - `readWindows` keeps a size only when both `w` and `h` are finite numbers, clamping them; otherwise the window loads unsized.

- [ ] **Step 1: Write the failing tests** in `chat-windows.test.ts`:
  - `clampWindowSize({w: 100, h: 5000})` → `{w: 320, h: 1200}`; `{w: 1000.4, h: 200}` → `{w: 900, h: 360}`.
  - `resizedSize({w: 440, h: 500}, {x: 50, y: 100}, 0.5)` → `{w: 540, h: 700}`; with scale 2 → `{w: 465, h: 550}`; with scale 0 → `{w: 490, h: 600}`.
  - `resizeWindow([{channelId: 'a', x: 0, y: 0}], 'a', {w: 2000, h: 400})` → `[{channelId: 'a', x: 0, y: 0, w: 900, h: 400}]`; then with `null` → `[{channelId: 'a', x: 0, y: 0}]` (no `w`/`h` keys).
  - `windowVars({channelId: 'a', x: 1, y: 2, w: 600, h: 700}, bounds)` has `--win-w: '600px'` and `--win-h: '700px'`; unsized has no `--win-h`.
  - `windowRect({x: 0, y: 0, w: 600, h: 700}, room)` → `{x: 0, y: 0, w: 600, h: 700}`.
  - `readWindows` with saved `[{channelId:'a',x:0,y:0,w:5000,h:100},{channelId:'b',x:0,y:0,w:'x',h:500},{channelId:'c',x:0,y:0,w:500}]` → a sized `{w: 900, h: 360}`, b and c unsized.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/chat-windows.test.ts --exclude '.claude/**'` — Expected: FAIL (missing exports).
- [ ] **Step 3: Implement** the interfaces above in `chat-windows.ts`. `moveWindow` keeps `w`/`h`.
- [ ] **Step 4: Run** the same command and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(user-ui): keep a size with each canvas chat window`

### Task 2: The resize grip

**Files:**
- Create: `apps/user-ui/src/canvas/useWindowResize.ts`, `apps/user-ui/src/canvas/WindowGrip.tsx`
- Modify: `apps/user-ui/src/canvas/CanvasView.tsx` (`CanvasChat` ~1988–2160, `resizeWin` beside `moveWin` ~629, props at ~1845 and ~1871), `apps/user-ui/src/canvas/PassiveWindow.tsx`, `apps/user-ui/src/canvas/canvas.css` (window rules ~1606–1660), `docs/SPEC.md` (windows paragraph ~915)
- Test: `apps/user-ui/src/canvas/WindowGrip.test.tsx`, `apps/user-ui/src/canvas/PassiveWindow.test.tsx`, a scenario in `tests/browser/canvas/open-chat.ts`

**Interfaces:**
- Consumes: Task 1's `WindowSize`, `resizedSize`, `resizeWindow`, `windowVars`.
- Produces:
  - `useWindowResize({win, panel, onResize, onStart, onEnd}: {win?: ChatWindow; panel: RefObject<HTMLElement>; onResize?(size: WindowSize | null): void; onStart?(): void; onEnd?(): void}): {win?: ChatWindow; grip: {onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture, onDoubleClick}}` — on press, the start size is the panel's `offsetWidth`/`offsetHeight` and the scale is `drawnScale(panel.current)` (from `useWindowDrag.ts`); while moving, `win` carries the local `resizedSize`; on release `onResize(size)` once, then `onEnd`; double-click calls `onResize(null)`. Presses stop propagation so nothing behind starts.
  - `WindowGrip({handlers}: {handlers: ...}): JSX.Element` — `<span className="canvas-chat-grip" title="Resize" aria-hidden="true" {...handlers}/>`.
  - `CanvasChat` and `PassiveWindow` take `onResize?(size: WindowSize | null): void`; `CanvasView` passes `size => resizeWin(id, size)` with `resizeWin = (id, size) => setWindows(list => resizeWindow(list, id, size))`.
  - The window element gets `data-sized="true"` when its (local or saved) record has a size.

- [ ] **Step 1: Write the failing tests:** `WindowGrip.test.tsx` renders a span with class `canvas-chat-grip`, `title="Resize"` and `aria-hidden="true"`; `PassiveWindow.test.tsx` renders a sized passive window with `data-sized="true"`, `--win-h:700px` in its style and one `.canvas-chat-grip`, and an unsized one without `data-sized`; a CSS-reading test (as Task 1 of the drops plan did for the invite popover) asserts `.canvas-chat[data-sized="true"]` sets `height: var(--win-h)` and `.canvas-chat-grip` has `cursor: nwse-resize`.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas --exclude '.claude/**'` — Expected: FAIL.
- [ ] **Step 3: Implement** the hook, grip and wiring. In `PassiveWindow`, a press on `.canvas-chat-grip` does not activate at once (add it to the pointerdown exclusion beside the header); the hook's `onStart` raises the window and `onEnd` activates it, like the header drag. In `CanvasChat`, render the grip only when windowed. CSS: `.canvas-chat[data-window="true"][data-sized="true"] {height: var(--win-h); max-height: none; min-height: 0}`; the grip absolutely placed at `right: 6px; bottom: 6px` over the composer's corner, `z-index` above the body, `touch-action: none`, shown on `.canvas-chat:hover` and `:focus-within`.
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src/canvas --exclude '.claude/**'` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Browser scenario** in `tests/browser/canvas/open-chat.ts`: open two windows; drag the passive one's grip by (+120, +80) → its width and height grow by about that much (zoom 1), it becomes active, and its header did not move; reload → same size; double-click the grip → back to 440 wide. Typecheck only, with a temporary tsconfig in the scratch area.
- [ ] **Step 6: SPEC** — in the windows paragraph (~915, "440 px wide … at most 720 px tall"), add the grip, limits, fixed height once resized, double-click reset and memory.
- [ ] **Step 7: Commit** `feat(user-ui): resize canvas chat windows from their corner`
