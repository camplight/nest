# New chat feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Starting a chat on the canvas shows a ghost card and a busy New chat button at once, and one round trip is gone: the server adds the person's own agent.

**Architecture:**
- **Server:** `POST /api/projects` accepts `withPersonalAgent`. The personal-agent lookup moves into a helper that it shares with `/api/projects/members`.
- **Canvas:** `newChat()` computes the landing spot first, using a pure `newChatSpot` helper, and shows a local `pendingChat` ghost in Surface. The ghost is never written to the board. When the chat exists, its card is placed at that same spot and flashed.

**Tech Stack:** Hono API, React 18, Vitest, Playwright browser scenarios (node:assert).

**Spec:** `docs/superpowers/specs/2026-12-11-new-chat-feedback-design.md`

## Global Constraints

- **Copy:**
  - The ghost text is `Starting chat…` (with the ellipsis character).
  - The ghost's accessible name is `Starting a new chat`.
  - The busy button keeps its label `New chat`.
- **Motion:** only under `@media (prefers-reduced-motion: no-preference)`. The ghost pulse reuses `canvas-card-pulse` colours (`--nest-lime`). The landed card uses the existing `flashCard`.
- **Ghost size:** `DEFAULT_CARD_WIDTH` × `CARD_PLACE_HEIGHT`.
- **Request shape:**
  - `withPersonalAgent` is optional and only ever `true`.
  - It goes into the reservation's `request_json` only when true, so older retries stay byte-compatible.
- **Boundaries:**
  - No engine DB reads in `apps/api`.
  - Engine calls go through the orgops client.
  - Never edit `vendor/orgops`.
- **Commits:** conventional style, with no AI attribution trailers.

## Review Focus

1. **Failed create:** a 500 or 403 from `POST /api/projects` removes the ghost, clears the busy button and shows `startFailed(agent)`. Tested in Task 4's browser scenario.
2. **Failed placement:** the ghost goes away and today's "Could not put the new chat on the canvas" toast shows. Tested in Task 3's unit test of `newChatSpot` plus the existing code path. The ghost is cleared in `finally`.
3. **No personal agent or a stale mapping:** `withPersonalAgent` creates a chat with no agent and a 201, never a 400 or 403. Tested in Task 1.
4. **A dropped agent:** the request sends the dropped agent and no `withPersonalAgent`, and gets no personal agent added. Tested in Task 1 (server) and Task 3 (`newChatRequest`).
5. **Switching canvas while a chat is starting:** the ghost belongs to the canvas it started on and disappears when the canvas changes. Tested in Task 3: `newChatSpot` is pure, and CanvasView clears `pendingChat` on canvas change. Covered by inspection, with the `finally` clearing it.

---

### Task 1: The server adds the person's own agent

**Files:**
- Modify: `packages/schemas/src/projects.ts` (NewProjectSchema)
- Modify: `apps/api/src/projects.ts` (helper `personalAgentFor`, the `/api/projects/members` route, `POST /api/projects`)
- Test: `apps/api/src/projects.test.ts`

**Interfaces:**
- **Produces:**
  - `NewProjectSchema` gains `withPersonalAgent: z.literal(true).optional()`.
  - `POST /api/projects` with `{withPersonalAgent: true, members: []}` returns a project whose engine channel includes the person's own agent when they have a valid one.

- [ ] **Step 1: Write the failing test.** In the personal-agent `describe` block, add `it('adds the person’s own agent when asked, and nothing when they have none')`:
  - Register `Builder` as the personal agent (same setup as the existing test).
  - POST `/api/projects` with `{id, name:'New chat', members:[], collaboration:'team', withPersonalAgent:true}`.
  - Expect a 201, and the channel's participants contain `{subscriberType:'AGENT', subscriberId:'Builder'}` exactly once.
  - Repost the same body. Expect a 200 with the same `channelId` (idempotent).
  - Set the mapping's `agent_id` to a random UUID, then POST a new id with the flag. Expect a 201 and no AGENT participant.
  - POST with `members:[{subscriberType:'AGENT', subscriberId:'Builder'}], withPersonalAgent:true` (a dropped agent). Expect a 201 with Builder once.
- [ ] **Step 2: Run it and watch it fail.**
  Run: `npx vitest run apps/api/src/projects.test.ts -t "own agent when asked"`
  Expected: FAIL with a 400 (the strict schema rejects `withPersonalAgent`).
- [ ] **Step 3: Implement.**
  - Extract `async function personalAgentFor(headers, human): Promise<string|null>` from the members route. It uses the mapping row and the engine agent detail check (`id`, `ownerHumanId`, `PRIVATE`, `CLASSIC|RLM`), and returns the agent name.
  - The members route uses it only when the name is in `members`, as today.
  - In POST:
    - Add `withPersonalAgent:true` to `request` only when set.
    - When set and `members` has no AGENT, resolve `personalAgentFor`. If found, append it to the subscribe list.
    - Skip the `memberOptions` and `availableAgent` checks for that verified agent. Only the explicitly sent members still go through them.
- [ ] **Step 4: Run it.**
  Run: `npx vitest run apps/api/src/projects.test.ts`
  Expected: all pass.
- [ ] **Step 5: Commit.** `feat(projects): add the person's own agent while creating a chat`

### Task 2: Ghost card and busy rail button

**Files:**
- Create: `apps/user-ui/src/canvas/PendingChat.tsx`
- Test: `apps/user-ui/src/canvas/PendingChat.test.tsx`
- Modify: `apps/user-ui/src/canvas/ToolRail.tsx`
- Test: `apps/user-ui/src/canvas/ToolRail.test.tsx`
- Modify: `apps/user-ui/src/canvas/Surface.tsx` (prop `pendingChat?: {x:number;y:number} | null`, rendered in `.canvas-world` after the cards, plus `newChatBusy?: boolean` passed to ToolRail)
- Modify: `apps/user-ui/src/canvas/canvas.css`

**Interfaces:**
- **Produces:**
  - `PendingChat({at}: {at: {x:number;y:number}})`: `<div className="canvas-pending-chat" role="status" aria-label="Starting a new chat" style={{left, top, width: DEFAULT_CARD_WIDTH, height: CARD_PLACE_HEIGHT}}>`, containing a spinner span and the text `Starting chat…`.
  - `ToolRail` prop `newChatBusy?: boolean`.
  - Surface props `pendingChat` and `newChatBusy`.

- [ ] **Step 1: Write the failing tests.**
  - `PendingChat.test.tsx` › `it('is a card-sized status at the landing spot')`. Render `<PendingChat at={{x:40, y:60}}/>`, then:
    - `getByRole('status', {name:'Starting a new chat'})` has text `Starting chat…`;
    - its style is `left:40px; top:60px; width:${DEFAULT_CARD_WIDTH}px`.
  - `ToolRail.test.tsx` › `it('shows New chat busy while a chat is starting')`. With `newChatBusy`:
    - the button named `New chat` has `aria-busy="true"`;
    - it contains `.canvas-rail-spinner`;
    - clicking it does not call `onNewChat`.
- [ ] **Step 2: Run them and watch them fail.**
  Run: `npx vitest run apps/user-ui/src/canvas/PendingChat.test.tsx apps/user-ui/src/canvas/ToolRail.test.tsx`
  Expected: FAIL (the module is missing, and `aria-busy` is null).
- [ ] **Step 3: Implement.**
  - **RailButton** gets `busy`, which sets `aria-busy`. When busy, it swaps the icon for `<span className="canvas-rail-spinner" aria-hidden="true"/>` and ignores clicks. It is not `disabled`, so focus stays.
  - **CSS:**
    - `.canvas-pending-chat`: absolute; dashed 1.5px `var(--nest-border)` border; card radius; muted text centred.
    - `.canvas-rail-spinner` and the ghost's spinner: a 16px ring that rotates.
    - Under reduced-motion `no-preference`, add the ghost pulse with the `canvas-card-pulse` keyframes on the border box.
- [ ] **Step 4: Run them.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(canvas): a ghost card and a busy New chat while a chat starts`

### Task 3: newChat shows the ghost, sends the flag and lands on the spot

**Files:**
- Create: `apps/user-ui/src/canvas/new-chat.ts`
- Test: `apps/user-ui/src/canvas/new-chat.test.ts`
- Modify: `apps/user-ui/src/canvas/CanvasView.tsx` (`newChat`, `placeInArea` and `placeAt` take a precomputed spot; state `pendingChat`; pass `pendingChat` and `newChatBusy` to Surface)

**Interfaces:**
- **Consumes:** Task 1's `withPersonalAgent`, Task 2's Surface props.
- **Produces:**
  - `newChatSpot({area, at, centre, cards}: {area?: CanvasArea; at?: Point; centre: Point; cards: Placed[]}): Point`. Order of precedence:
    1. area → `slotInArea(area, cards, DEFAULT_CARD_WIDTH, CARD_PLACE_HEIGHT)`;
    2. at → `startSpot(at, cards)`;
    3. otherwise → the top-left of `gridPlacement([id], centre)` moved down by `clearOfCards`. This is the same rule `place` uses for one chat.
  - `newChatRequest(agent?: string): {members: NewChatMember[]; withPersonalAgent?: true}`. A dropped agent gives `{members:[agent]}`; otherwise `{members:[], withPersonalAgent:true}`.

- [ ] **Step 1: Write the failing tests.** In `new-chat.test.ts`:
  - `it('uses the area slot, then the drop point, then the view centre')`: the three cases match `slotInArea`, `startSpot` and the `place` rule for the same inputs.
  - `it('asks the server for the own agent only without a dropped agent')`:
    - `newChatRequest('Moss')` equals `{members:[{subscriberType:'AGENT', subscriberId:'Moss'}]}`;
    - `newChatRequest()` equals `{members:[], withPersonalAgent:true}`.
- [ ] **Step 2: Run them and watch them fail.**
  Run: `npx vitest run apps/user-ui/src/canvas/new-chat.test.ts`
  Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement the helpers, then wire `newChat`.**
  - Before any request: compute the spot and call `setPendingChat({canvasId, at: clampPoint(spot)})`.
  - Drop the `/api/projects/members` call. POST with `newChatRequest(agent)`.
  - Place with `applyTracked({kind:'placeCards', cards:[{channelId, ...spot}]})`. Grow the area as today.
  - `setPendingChat(null)` in `finally`, and when `canvasId` changes.
  - After placing: once the card mounts, `flashCard` it (same pattern as the fork flow at `CanvasView.tsx` ~1564), then open the chat as today.
  - Pass `newChatBusy={pendingChat !== null}`.
  - Remove `newChatMembers` from `agent-drop.ts` once unused, together with its test.
- [ ] **Step 4: Run.**
  Run: `npx vitest run apps/user-ui/src/canvas && npx tsc -p apps/user-ui --noEmit`
  Expected: pass, and tsc clean.
- [ ] **Step 5: Commit.** `feat(canvas): show where a new chat lands while it is created, without the roster round trip`

### Task 4: Browser scenario, docs, PR

**Files:**
- Create: `tests/browser/canvas/new-chat.ts`, registered in `tests/browser/canvas/run.ts` after `./surface.ts`
- Modify: `docs/SPEC.md` (the canvas New chat behaviour and the POST `withPersonalAgent` field)

- [ ] **Step 1: Write the scenario** `runChatTest('canvas new chat: a ghost holds the spot and New chat is busy until the chat opens, and a failure clears both', ..., {canvas:true})`.
  - **Success:**
    - `page.route('**/api/projects', ...)` holds the POST until a promise is released.
    - Click New chat. Assert the `status` named `Starting a new chat` is visible, and the New chat button has `aria-busy="true"`.
    - Assert no request to `/api/projects/members` was made.
    - Release the POST. Then the ghost detaches, and the new card's box is within 2px of the ghost's last box.
    - The button is no longer busy, and the chat window opens.
  - **Failure:** route the next POST to `fulfill({status:500})`. Then:
    - the ghost detaches;
    - the busy state clears;
    - the toast `Could not start the chat. Try again.` shows. Use the exact `startFailed()` text; read it from `agent-drop.ts`.
- [ ] **Step 2: Run it locally once,** headless, against fresh servers (one scenario, not the suite).
  Run: `node --import tsx tests/browser/canvas/new-chat.ts`
  Expected: PASS.
- [ ] **Step 3: Update `docs/SPEC.md`, then commit.** `test(canvas): new chat ghost and busy button`, and `docs: new chat feedback and withPersonalAgent`
- [ ] **Step 4: Push and open the PR.** Required CI must be green.
