# Canvas Drops, Invite Step and Participant Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make four canvas interactions behave like the vision mockup: an invite step on agent drops, a face dropped on another chat invites instead of removing, a loose chat dropped on a chat is placed and linked, and a participant filter in an open chat.

**Architecture:** Pure helpers (labels, placement, job message, timeline filter) carry the logic and the unit tests; `Surface.tsx` reports the drop target, `CanvasView.tsx` owns the invite popover state and calls the existing `add`, `connect` and message send paths; `ChatThread.tsx` gets a participant filter beside its app filter. No API or engine change.

**Tech Stack:** React, TypeScript, Vitest (pure tests and `renderToStaticMarkup`; no DOM library), Playwright browser scenarios in `tests/browser/canvas` (CI only).

**Spec:** `docs/superpowers/specs/2026-12-07-canvas-prototype-drops-design.md`

## Global Constraints

- The mockup decides look and copy. Mockup excerpts (markup, CSS, JS) are in the plan workspace file `mockup-excerpts.md`; follow its classes (`.invite`, `.iv-*`, `.filters`, `.chip`, `.chip.txt`, `.chip.on`, `.dragghost .gl`, `.gl.rm`), mapped onto Nest's existing tokens in `canvas.css`.
- Exact copy: `Also invite {agent} to "{title}"`, `Keep {agent} here`, `Remove {agent} from "{title}"` (existing), `Place and link to "{title}"`, `Invite {agent}`, `to "{title}"`, `Its job here`, `What should {agent} do here?`, `Review what's here`, `Summarize where this stands`, `Take the next step`, `It will see`, `This chat's history`, `{area} context`, `Linked: {title}`, `Cancel`, `Everyone`.
- Inviting needs `manageable(card)` (else the existing `CANT_ADD` toast); an agent already in the chat gets the existing `{agent} is already in this chat` toast and no popover.
- The job is posted through `POST /api/messages` as the signed-in person, shaped like `nudgeMessage` in `canvas/live.ts`. A blank job posts nothing.
- Nothing is pushed. Conventional commits, explicit paths, no AI footer lines. Focused `npx vitest run apps/user-ui/src/...` and `npx tsc --noEmit -p apps/user-ui` only; browser scenarios are typechecked, not run (CI runs them).
- Each task updates `docs/SPEC.md` (Switchyard canvas sections) for the behaviour it changes.

## Review Focus

1. **An agent dropped on a chat it is already in, or on a chat the person cannot manage:** a toast, no popover, no message. Test in Task 1 (`inviteBlock` cases).
2. **Esc or a click outside while typing a job:** cancels with nothing added or posted; Enter with a blank job adds only. Test in Task 1 (`invite flow` cases on the pure reducer/helper).
3. **A face dropped on its own card, or released over chrome (top bar, drawer):** never removes the agent unless released over empty canvas or an area. Test in Task 2 (`faceDropAction` cases).
4. **A loose chat dropped on a card the viewer cannot link (view-role canvas, chat not open to them):** placed without a link, no error toast. Test in Task 3 (`looseDropAction` cases).
5. **Participant filter on a chat whose chosen participant leaves or has no messages loaded:** falls back to Everyone instead of showing a blank thread. Test in Task 4 (`participantFilterStays`).

---

### Task 1: The invite step for agents dropped on a chat

**Files:**
- Create: `apps/user-ui/src/canvas/InvitePopover.tsx`, `apps/user-ui/src/canvas/invite.ts`
- Modify: `apps/user-ui/src/canvas/CanvasView.tsx` (`dropAgent` ~1150 opens the popover instead of calling `add`), `apps/user-ui/src/canvas/Surface.tsx` (`onDropAgent` also passes the client point of the drop), `apps/user-ui/src/canvas/canvas.css`, `docs/SPEC.md`
- Test: `apps/user-ui/src/canvas/invite.test.ts`, `apps/user-ui/src/canvas/InvitePopover.test.tsx`, a scenario in `tests/browser/canvas/agents.ts`

**Interfaces:**
- Produces:
  - `INVITE_SUGGESTIONS = ["Review what's here", 'Summarize where this stands', 'Take the next step'] as const`
  - `jobMessage(channelId: string, agent: string, job: string, id?: string): SendMessage` — text `@{agent} {job.trim()}`, one AGENT mention at 0..agent.length+1, `targetAgentName: agent`, no attachments (same shape as `nudgeMessage`).
  - `inviteBlock(card: BoardCard | undefined, agent: string, canManage: boolean): string | null` — the toast that stops the invite (`CANT_ADD`, `{agent} is already in this chat`), or null.
  - `inviteSees({areaTitle, linkedTitles}: {areaTitle: string | null; linkedTitles: string[]}): string[]` — `["This chat's history", "{area} context"?, ...linkedTitles.map(t => "Linked: " + t)]`.
  - `type InviteTarget = {channelId: string; agent: string; at: {x: number; y: number}}` (client px of the drop).
  - `InvitePopover({target, title, sees, onCancel, onConfirm}: {target: InviteTarget; title: string; sees: string[]; onCancel(): void; onConfirm(job: string): void})`.
  - `Surface` prop `onDropAgent?(channelId: string, agent: string, at: {x: number; y: number}): void`.
  - In CanvasView: `inviteAgent(channelId: string, agent: string, at: {x: number; y: number}): void` (checks `inviteBlock`, then opens the popover), and on confirm `await add(channelId, agent)` then, if the job is non-empty, `POST /api/messages` with `jobMessage`. Task 2 calls `inviteAgent`.

- [ ] **Step 1: Write the failing tests.** `invite.test.ts`: `jobMessage('c1','Pip','  Review the PR ')` equals `{id, channelId:'c1', text:'@Pip Review the PR', mentions:[{kind:'AGENT',name:'Pip',start:0,end:4}], attachments:[], targetAgentName:'Pip'}`; `inviteBlock` returns `CANT_ADD` when `canManage` is false, `'Pip is already in this chat'` when Pip is an AGENT participant, null otherwise; `inviteSees({areaTitle:'Billing', linkedTitles:['Refunds']})` is `["This chat's history", 'Billing context', 'Linked: Refunds']` and without an area omits the context line. `InvitePopover.test.tsx` (`renderToStaticMarkup`): header `Invite Pip` with `to "Q4 plan"`, label `Its job here`, input placeholder `What should Pip do here?`, the three suggestion buttons in order, the `It will see` lines with no checkbox inputs, buttons `Cancel` and `Invite Pip`.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/invite.test.ts apps/user-ui/src/canvas/InvitePopover.test.tsx` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `invite.ts`, `InvitePopover.tsx` (absolute popover inside the canvas view, 340 px wide, kept 16 px inside the viewport and below the top bar as the mockup's `showInvite` does; input focused on open; Enter confirms; Esc and a pointer press outside cancel; a suggestion fills the input), the CSS, the `Surface` point, and `inviteAgent` in CanvasView replacing the direct `add` in `dropAgent`. Confirm closes the popover first, then adds; if `add` fails the job is not posted.
- [ ] **Step 4: Run** the same tests plus `npx vitest run apps/user-ui/src/canvas` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Browser scenario** in `tests/browser/canvas/agents.ts`: drop a tray agent on a card → the popover shows; type a job and press Enter → the agent is a participant and a message `@{agent} {job}` from the person is in the chat; a second drop of the same agent → the `already in this chat` toast and no popover. Typecheck it (temporary tsconfig outside the repo, as earlier tasks did); do not run it.
- [ ] **Step 6: SPEC** — describe the invite step in the Switchyard canvas section (replace "adds at once"), and add a mockup deviation line: no grants or runner lines, no visibility checkboxes, generic suggestions, blank job posts nothing.
- [ ] **Step 7: Commit** `feat(user-ui): ask for an agent's job when it is dropped on a chat`

### Task 2: A face dropped on another chat invites the agent there

**Files:**
- Modify: `apps/user-ui/src/canvas/Surface.tsx` (face gesture ~641, preview ~684, release ~712, ghost ~929, `removeLabel` ~140), `apps/user-ui/src/canvas/CanvasView.tsx` (pass `inviteAgent`), `apps/user-ui/src/canvas/canvas.css`, `docs/SPEC.md`
- Create: `apps/user-ui/src/canvas/face-drop.ts`
- Test: `apps/user-ui/src/canvas/face-drop.test.ts`, a scenario in `tests/browser/canvas/agents.ts`

**Interfaces:**
- Consumes: Task 1's `inviteAgent(channelId, agent, at)`.
- Produces:
  - `type FaceRelease = {kind: 'own'} | {kind: 'card'; channelId: string} | {kind: 'empty'} | {kind: 'chrome'}`
  - `faceDropAction(from: string, release: FaceRelease): {kind: 'keep'} | {kind: 'invite'; channelId: string} | {kind: 'remove'}` — own card or chrome → keep; another card → invite; empty canvas (an area's inside counts as empty) → remove.
  - `faceLabel(agent: string, from: BoardCard | undefined, release: FaceRelease, over: BoardCard | undefined): string` — `Keep {agent} here`, `Also invite {agent} to "{title}"`, or today's `removeLabel`.
  - `Surface` prop `onInviteAgent?(channelId: string, agent: string, at: {x: number; y: number}): void`.

- [ ] **Step 1: Write the failing tests** (`face-drop.test.ts`): `faceDropAction('a', {kind:'own'})` → keep; `{kind:'card', channelId:'b'}` → invite b; `{kind:'empty'}` → remove; `{kind:'chrome'}` → keep; `faceLabel` gives the three copies exactly, with the card title from `cardTitle`.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/face-drop.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `face-drop.ts`; in `Surface` classify the release with the same hit-testing `releaseAt` uses for links, show `faceLabel` on the ghost (the removal style only for the remove case, like the mockup's `.gl.rm`), and on release call `onInviteAgent` for invite, `removeAgentRef` for remove, nothing for keep. The target card gets the drop highlight while the face is over it. A target card the person cannot manage still goes through `inviteAgent`, which shows the toast.
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src/canvas` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Browser scenario:** drag a face from card A onto card B → the invite popover for B; confirm → the agent is in both chats. Drag a face onto empty canvas → removed from A (existing behaviour kept). Typecheck only.
- [ ] **Step 6: SPEC** — update the face-drag paragraph.
- [ ] **Step 7: Commit** `feat(user-ui): a face dropped on another chat invites the agent there`

### Task 3: A loose chat dropped on a chat is placed and linked

**Files:**
- Modify: `apps/user-ui/src/canvas/Surface.tsx` (`onDropChat` reports the card under the drop and the drag label), `apps/user-ui/src/canvas/CanvasView.tsx` (`dropChat` ~373 and `connect` ~1309), `docs/SPEC.md`
- Create: `apps/user-ui/src/canvas/loose-drop.ts`
- Test: `apps/user-ui/src/canvas/loose-drop.test.ts`, a scenario in `tests/browser/canvas/links.ts`

**Interfaces:**
- Produces:
  - `looseDropAction(ids: string[], onto: BoardCard | undefined, canLink: boolean): {kind: 'place'} | {kind: 'placeAndLink'; from: string}` — link only for exactly one id, a target card with `access === 'open'`, and `canLink` (canvas role is not `view`).
  - `besideCard(rect: {x: number; y: number; w: number; h: number}): Point` — the placed card's top-left: `{x: rect.x + rect.w / 2 + 40 - 132, y: rect.y + rect.h + 110 - 40}` (the mockup's `place` offsets).
  - `Surface` prop `onDropChat?(channelIds: string[], at: Point, onto?: string): void` (`onto` = the card's channel id under the drop).
  - The drag label `Place and link to "{title}"` while one chat is over a card.

- [ ] **Step 1: Write the failing tests:** `looseDropAction(['x'], openCard, true)` → placeAndLink from the card; two ids → place; a card with `access !== 'open'` → place; `canLink` false → place; no card → place. `besideCard({x:100,y:200,w:280,h:120})` → `{x:148, y:390}`.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/loose-drop.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement:** for placeAndLink, place the card at `besideCard(card rect)` (clamped, area growth as today), then `connect(from, placedId)`; if `connect` fails its existing toast shows and the card stays placed. The label shows during a drawer drag over a card (the drawer uses native drag events, `CHAT_DRAG_TYPE`): read how the drawer drag preview works today and add the label there in the mockup's `.gl` style.
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src/canvas` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Browser scenario:** drag a loose chat onto a card → it is placed below-right and a link from the card to it exists, with its popover open. Typecheck only.
- [ ] **Step 6: SPEC** — update the Loose chats drop paragraph.
- [ ] **Step 7: Commit** `feat(user-ui): place and link a loose chat dropped on a chat`

### Task 4: Participant filter in an open chat, and roadmap corrections

**Files:**
- Create: `apps/user-ui/src/chat/filter-participant.ts`
- Modify: `apps/user-ui/src/chat/ChatThread.tsx` (beside the app filter ~303-312; a canvas-only prop enables it), the canvas chat that renders it (`apps/user-ui/src/App.tsx` / `CanvasView.tsx`, wherever `appActivity` is passed), `apps/user-ui/src/canvas/canvas.css` or the chat CSS, `docs/SPEC.md`, `docs/ROADMAP.md`
- Test: `apps/user-ui/src/chat/filter-participant.test.ts`, a scenario in `tests/browser/canvas/open-chat.ts`

**Interfaces:**
- Produces:
  - `type Participant = {type: 'HUMAN' | 'AGENT'; name: string}`
  - `filterTimelineByParticipant(items: TimelineItem[], who: Participant | null): TimelineItem[]` — null returns items unchanged; otherwise message items whose `event.source` is `human:{name}` / `agent:{name}`, and for an agent also its `activity` items whose events come from `agent:{name}`. Switchyard lines are left out while filtering.
  - `participantFilterStays(who: Participant | null, participants: Participant[]): boolean` — false when the chosen participant is no longer in the chat.
  - `showsParticipantFilter(participants: Participant[]): boolean` — true when more than two (the service agent excluded by the caller).

- [ ] **Step 1: Write the failing tests:** filter by `{type:'HUMAN', name:'ada'}` keeps only ada's messages; by `{type:'AGENT', name:'Pip'}` keeps Pip's messages and Pip's activity items, drops other agents' activity and Switchyard lines; null returns the same array; `participantFilterStays` false after the participant left; `showsParticipantFilter` false for two, true for three.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/chat/filter-participant.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement:** chips row (`Everyone` as `.chip.txt`, one `.chip` per participant with avatar and name, `.on` on the chosen one) between the setup line and the messages, only in the canvas chat and only when `showsParticipantFilter`; state not saved, cleared on chat change; applied after the app filter (they combine); falls back to Everyone when `participantFilterStays` is false. Find the chat's participants where the canvas chat already has them (the card's `participants`), excluding the Switchyard service agent.
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src` and `npx tsc --noEmit -p apps/user-ui` — Expected: PASS.
- [ ] **Step 5: Browser scenario:** a chat with two people and an agent → chips show; choosing the agent shows only its messages; Everyone restores. Typecheck only.
- [ ] **Step 6: Docs:** SPEC describes the filter. ROADMAP: mark engine recurrence (U3) done in the Phase 3 follow-ups; remove items from "Smaller differences … left as follow-ups" that are built (verify each in code first: double-click rename, `z z`, compact last activity, app-logo row, single toast, icon-only mic); add these four drops/filter items as done under Phase 5 or the mockup rework. SPEC deviation 15.1: correct it (the Schedule popover does offer app events, labelled `App event`).
- [ ] **Step 7: Commit** `feat(user-ui): filter an open chat by participant` and `docs: correct canvas roadmap and deviations` (two commits).
