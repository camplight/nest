# Canvas Live Presence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Live cursors, "here now" faces, streamed card/area moves with one hand per item, and instant refresh after saves, on shared Switchyard canvases.

**Architecture:** A Nest-owned WebSocket path `/ws/canvases/:id` on the existing API upgrade listener feeds an in-memory hub per canvas. The browser keeps one presence client per open canvas; the Surface publishes its existing drag preview as a hold and merges remote holds into the same offsets. Saves still go through the versioned HTTP routes; a middleware tells the hub so every open copy refreshes.

**Tech Stack:** Hono + `ws` (API), React 19 + Vite (user-ui), zod schemas in `@nest/schemas`, vitest, Playwright browser scenarios.

**Spec:** `docs/superpowers/specs/2026-12-10-canvas-live-presence-design.md`

## Global Constraints

- `vendor/orgops` untouched; no database tables or migrations.
- Behind the canvas flag (`canvasEnabled` / `NEST_ENABLE_CANVAS`).
- Payloads at most 2 KB; at most 40 messages per second per connection (extras dropped); at most 50 connections per canvas.
- Coordinates finite and within ±1,000,000; ids at most 100 characters.
- Client sends cursor and hold at most every 50 ms (last one always goes); view after 250 ms settle; reconnect backoff 1 s doubling to 30 s.
- Access re-check on every `changed` and every 30 s.
- Palette of 8 colours, picked by a hash of the person's id; legible in both themes.
- Messages never carry card titles or chat contents.
- A failed live connection leaves today's behaviour intact (5 s sync stays).
- npm, not pnpm. Browser scenarios run one file at a time: `nice -n 10 timeout 900 node --import tsx tests/browser/canvas/<file>.ts`. No full builds locally.

## Review Focus

1. A person unshared (or a deleted canvas) while connected stops receiving cursors within one `changed` or 30 s: covered in Task 2's integration test.
2. Two people grabbing the same card at once: the second gets `denied` and their drag ends without saving: Task 1 (hub) and Task 4 (surface cancel).
3. The connection drops mid-drag: the hold ends for everyone (leave clears it): Task 1.
4. A viewer sends a hold: ignored, never relayed: Task 1.
5. The same person in two tabs: no own cursor or face shown: Task 3 (client filters own humanId).

---

### Task 1: Presence protocol and hub

**Files:**
- Create: `packages/schemas/src/canvas-presence.ts` (+ export from `index.ts`), `packages/schemas/src/canvas-presence.test.ts`
- Create: `apps/api/src/canvas-presence.ts`, `apps/api/src/canvas-presence.test.ts`

**Interfaces:**
- Produces (schemas):
  - `PresenceTarget = {kind: 'card' | 'area'; id: string}`
  - `PresenceHold = {target: PresenceTarget; dx?: number; dy?: number; w?: number; h?: number}`
  - `PresencePeer = {id: string; humanId: string; name: string; colour: string; role: 'owner' | 'edit' | 'view'; cursor: {x: number; y: number} | null; view: {cx: number; cy: number; zoom: number} | null; hold: PresenceHold | null}`
  - `PresenceClientMessage` (zod `PresenceClientMessageSchema`): `{t: 'cursor'; x: number | null; y?: number}` | `{t: 'view'; cx; cy; zoom}` | `{t: 'hold'; hold: PresenceHold | null}`
  - `PresenceServerMessage`: `hello {you: string; peers: PresencePeer[]}` | `join {peer}` | `leave {id}` | `cursor {id; x: number | null; y?: number}` | `view {id; cx; cy; zoom}` | `hold {id; hold}` | `denied {target}` | `changed {}`
  - `PRESENCE_COLOURS: readonly string[]` (8 hex values), `presenceColour(humanId: string): string`
- Produces (api): `createCanvasPresence({canAccess, now?, auditInterval?}): CanvasPresence` with
  - `join(canvasId: string, person: {humanId: string; name: string; role: PresencePeer['role']}, socket: PresenceSocket): PresenceConnection | null` (null when the canvas is full)
  - `PresenceConnection = {id: string; receive(raw: string | Buffer): void; close(): void}`
  - `PresenceSocket = {send(text: string): void; close(code: number, reason: string): void}`
  - `changed(canvasId: string): Promise<void>` — broadcasts `changed`, then re-checks access
  - `audit(): Promise<void>` — re-checks every connection
  - `canAccess(canvasId: string, humanId: string): Promise<'owner' | 'edit' | 'view' | null>` (injected)
  - `stop(): void`

- [ ] **Step 1: Write failing schema tests** — `presenceColour` is stable for an id and always one of `PRESENCE_COLOURS`; `PresenceClientMessageSchema` accepts `{t:'cursor',x:1,y:2}`, `{t:'cursor',x:null}`, a hold with `kind:'area'`, `{t:'hold',hold:null}`; rejects `x: 1_000_001`, `x: Infinity` (as `Number.POSITIVE_INFINITY` passed in an object), an id of 101 characters, `kind:'link'`, and unknown `t`.
- [ ] **Step 2: Run** `npx vitest run packages/schemas/src/canvas-presence.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the schema module (zod, `.strict()` objects, finite coordinate `z.number().finite().min(-1e6).max(1e6)`, zoom `0.01–10`, sizes `0–20000`).
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Write failing hub tests** with fake sockets that record sent JSON:
  - `hello lists the others and join reaches them` — second joiner gets `hello` with the first peer; first gets `join`.
  - `relays cursor, view and hold to the others, not back to the sender`.
  - `a hold on an item someone else holds is denied and not relayed`; after the holder sends `hold null`, the same hold is relayed.
  - `a viewer's hold is ignored` (nothing relayed, no `denied`).
  - `leave clears the hold` — closing a holder's connection sends `leave`; a new hold on that item by another is relayed.
  - `drops messages past 40 per second` — 45 cursor messages in one `now()` tick relay 40.
  - `ignores invalid JSON and oversize payloads (> 2048 bytes)` without closing.
  - `refuses the 51st connection` (`join` returns null).
  - `changed broadcasts and closes connections that lost access` — `canAccess` returns null for one person; that socket gets `close(4403, …)`, others get `leave`.
  - `audit closes lost access` — same through `audit()`.
- [ ] **Step 6: Run** `npx vitest run apps/api/src/canvas-presence.test.ts` — Expected: FAIL.
- [ ] **Step 7: Implement** the hub: `Map<canvasId, Map<connId, Peer>>`; per-connection sliding one-second counter for the rate limit; holds keyed `kind:id`; the audit timer (`setInterval(audit, 30_000).unref()`) started by `createCanvasPresence` unless `auditInterval: 0`.
- [ ] **Step 8: Run** — Expected: PASS. **Commit** `feat(api): canvas presence hub and protocol`.

### Task 2: Endpoint, admission and changed notifications

**Files:**
- Modify: `apps/api/src/websocket.ts` (dispatch `/ws/canvases/:id`), `apps/api/src/app.ts` (create hub, `changed` middleware before canvas routes, return `canvasPresence`), `apps/api/src/server.ts` (pass it), `tests/browser/support/chat-harness.ts` (pass it)
- Create: `apps/api/src/canvas-presence-socket.ts` (admission + upgrade), `apps/api/src/canvas-presence-socket.test.ts`

**Interfaces:**
- Consumes: Task 1's `createCanvasPresence`, `CanvasPresence`.
- Produces: `attachEngineWebSocket(server: Server, baseUrl: string, options?: {canvasPresence?: CanvasPresenceGateway}): WebSocketServer`; `createCanvasPresenceGateway({presence, orgops, store, enabled}): CanvasPresenceGateway` with `handleUpgrade(request, socket, head, canvasId): Promise<void>`; `createApp(...)` returns `canvasPresence: CanvasPresenceGateway`.

- [ ] **Step 1: Write the failing integration test** (pattern: `apps/api/src/websocket.test.ts`, real unchanged engine, `canvasEnabled: true`): owner and a second human (invited via engine API) log in; owner creates a canvas and shares it with the second as `edit`.
  - anonymous upgrade to `/ws/canvases/<id>` is rejected (`unexpected-response` 401);
  - an `Origin: http://evil.example` upgrade with a valid cookie is rejected 403;
  - a person without access gets 404; a non-uuid id gets 404;
  - both members connect; owner gets `hello` then `join`; a cursor from one reaches the other;
  - a `PATCH /api/canvases/<id>` (rename with version) makes both receive `{t:'changed'}`;
  - `PUT /api/canvases/<id>/members` removing the second person closes their socket (code 4403).
- [ ] **Step 2: Run** `npx vitest run apps/api/src/canvas-presence-socket.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the gateway: cookie → `orgops.currentHuman` (reject `mustChangePassword` 403); `Origin` host must equal `Host`; `store.canvases.get(id, humanId)` → role; name = `username`; reply with `HTTP/1.1 <code>` and destroy on rejection; `WebSocketServer({noServer: true, maxPayload: 2048})`. `canAccess` = `store.canvases.get(...)?.role ?? null`. Middleware in `app.ts`: `app.use('/api/canvases/:id', …)` and `'/api/canvases/:id/*'`, after `next()` when method is not GET/HEAD and `c.res.status < 400` and the id is a uuid, call `presence.changed(id)` (not awaited).
- [ ] **Step 4: Run** the new test and `npx vitest run apps/api/src/websocket.test.ts apps/api/src/canvases.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): live canvas presence endpoint and change notifications`.

### Task 3: Browser presence client

**Files:**
- Create: `apps/user-ui/src/canvas/presence.ts`, `apps/user-ui/src/canvas/presence.test.ts`
- Modify: `apps/user-ui/src/config.ts` (`canvasPresenceUrl(canvasId: string): string` = `wsUrl()` + `/canvases/` + encoded id)

**Interfaces:**
- Produces: `createPresenceClient({url, humanId, socket?: (url) => WebSocketLike, timers?, now?, onChanged, onDenied}): PresenceClient` with `snapshot(): PresenceSnapshot`, `subscribe(listener): () => void`, `cursor(p: {x: number; y: number} | null)`, `view(v: {cx; cy; zoom})`, `hold(h: PresenceHold | null)`, `close()`. `PresenceSnapshot = {peers: PresencePeer[]; holds: ReadonlyMap<string, {hold: PresenceHold; peer: PresencePeer}>}` keyed `card:<id>` / `area:<id>`; peers exclude `humanId`, holds include only others'.

- [ ] **Step 1: Write failing tests** with a fake socket and fake timers:
  - `hello and join fill peers, leaving out the viewer's own tabs`;
  - `cursor sends at most every 50 ms and always sends the last`;
  - `hold null is sent at once, cancelling a pending throttled hold`;
  - `view waits 250 ms after the last change`;
  - `hold messages fill holds keyed card:<id>; leave removes the peer and its hold`;
  - `changed calls onChanged; denied calls onDenied with the target`;
  - `reconnects after 1 s, then 2 s … capped at 30 s; resets after a hello`;
  - `close stops reconnecting and sends nothing more`.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/presence.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; snapshots are new objects only when something changed (for `useSyncExternalStore`).
- [ ] **Step 4: Run** — Expected: PASS. **Commit** `feat(user-ui): canvas presence client`.

### Task 4: Live UI on the canvas

**Files:**
- Create: `apps/user-ui/src/canvas/Presence.tsx` (`CursorLayer`, `PresenceFaces`, `usePresence`), `apps/user-ui/src/canvas/Presence.test.tsx`
- Modify: `Surface.tsx`, `Card.tsx`, `Area.tsx`, `CanvasView.tsx`, `canvas.css`, `Surface`-related tests as needed

**Interfaces:**
- Consumes: Task 3's client and snapshot.
- Produces (Surface props): `remoteHolds?: PresenceSnapshot['holds']`, `onPointerAt?(p: Point | null): void` (canvas units; null on leave; mouse/pen only), `onHold?(hold: PresenceHold | null): void`, `overlay?: (view: View) => ReactNode` (drawn inside the world); `SurfaceControls.cancelHold(target: PresenceTarget): void`, `SurfaceControls.lookAt(p: {x; y}, zoom?: number): void`. Card and Area props `heldBy?: {name: string; colour: string} | null`.

- [ ] **Step 1: Write failing tests**:
  - `CursorLayer` renders one `.canvas-cursor` per peer with a cursor, at `translate(x, y) scale(1/zoom)`, labelled with the name and coloured with `--cursor`; none for peers without a cursor.
  - `PresenceFaces` renders nothing with no peers; with 6 peers shows 4 buttons named "{name} is here" and `+2`; de-duplicates peers by `humanId`.
  - A pure helper `remoteShift(holds, card | area, board)` (exported from `Presence.tsx`): a card hold gives that card `{dx, dy}`; an area hold moves its member cards and areas (via `areaMembers`); a size hold gives `{w, h}`.
  - `Card` with `heldBy` renders class `is-held`, `--held` colour and the name tag.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/Presence.test.tsx apps/user-ui/src/canvas/Card.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement**:
  - Surface: merge `remoteShift` into `cardShift`/`areaShift`/sizes and into `linkRects`; publish the preview as a hold (`card` → card dx/dy, `card-size` → card w/h, `area` → area dx/dy, `resize` → area w/h; anything else or none → null) from an effect on `preview`; pointer moves report canvas coordinates; a press whose handle's item is in `remoteHolds` starts a pan; `cancelHold` ends a matching gesture with no save.
  - CanvasView: one client per open canvas (`canvasPresenceUrl`), `onChanged` → `store.refresh()`, `onDenied` → `controls.current?.cancelHold(target)` and notice "{name} is moving this." ; faces go in the canvas heading after the Share button; a face click → `controls.current?.lookAt(cursor ?? view)`; the view is reported through the existing `onViewChange`.
  - CSS: cursor arrow + name tag in the person's colour, `pointer-events: none`, held outline; reduced motion needs nothing (no animation).
- [ ] **Step 4: Run** `nice npx vitest run apps/user-ui/src --exclude '.claude/**'` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(user-ui): live cursors, faces and moves on shared canvases`.

### Task 5: Browser scenario and docs

**Files:**
- Create: `tests/browser/canvas/presence.ts`; Modify: `tests/browser/canvas/run.ts` (add it), `docs/SPEC.md`, `docs/superpowers/specs/2026-11-08-switchyard-canvas-design.md`, `docs/ROADMAP.md` (Switchyard Phase 3 section or a short "Live presence" line)

- [ ] **Step 1: Write the scenario** (`runChatTest` with `canvas: true`, owner + `mate` sharing as `Can edit`, synthetic data):
  - both open the canvas; each sees one face "{other} is here";
  - owner moves the mouse over the canvas; mate sees `.canvas-cursor` named `owner`;
  - owner presses on a card and moves halfway without releasing; mate's card has moved (bounding box changed) and shows `is-held`; mate dragging that card pans instead (card position unchanged);
  - owner releases; mate's card ends at the saved position within 2 s (no 5 s wait);
  - mate closes the page; owner's face list empties.
- [ ] **Step 2: Run** `nice -n 10 timeout 900 node --import tsx tests/browser/canvas/presence.ts` — Expected: pass. Then the browser typecheck (`npx tsc -p <scratchpad>/tsconfig.browser.json --noEmit`; only the known chat-harness 94/102 errors).
- [ ] **Step 3: Docs**: SPEC canvas section (endpoint, admission, messages, limits, UI copy), design non-goal 2 and call 7 now point to the presence design.
- [ ] **Step 4: Commit** `test(canvas): live presence scenario` and `docs: canvas live presence`.
