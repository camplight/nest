# Canvases page, workspace sharing and access requests — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Canvases page, an "Everyone in the workspace" sharing option, and canvas access requests so a chat always opens on the canvas it belongs to.

**Architecture:** Product state only (`packages/db` migration 023 + stores, `packages/schemas` types), Nest API routes in `apps/api`, React UI in `apps/user-ui`. Workspace sharing is one extra column read by the single role rule, so every existing access check (board, writes, presence) picks it up. Chat routing is a canvas-view rule: when the open chat is not on the board, the UI asks the API where it lives and switches canvas, shows the request page, or keeps it loose.

**Tech Stack:** TypeScript, better-sqlite3, zod, Hono, React 19, vitest, Playwright browser scenarios.

**Spec:** `docs/superpowers/specs/2026-12-10-canvas-workspace-sharing-and-access-design.md` (mockup `~/Downloads/nest/latest/canvases-page-mockup.html`).

## Global Constraints

- No engine DB reads in `apps/api`; nothing in `vendor/orgops` changes. npm, not pnpm.
- Product migration `packages/db/migrations/023_canvas_workspace_access.sql`; types in `packages/schemas`.
- Visibility values: `'private' | 'shared' | 'workspace'`; roles `'owner' | 'edit' | 'view'`; workspace role `'view' | 'edit'`.
- Effective role: owner, else the higher of member role and (for workspace canvases) workspace role; `edit` beats `view`.
- Overview caps: areas 40, cards 120, here faces 5. Request note ≤ 500 characters. Requests: 10 per requester per hour. Opened upsert at most once a minute per person and canvas.
- Copy from the mockup: "Everyone in the workspace", "Can view", "Can edit", "Recent", "Yours", "Shared with you", "Workspace", "Search canvases", "Last opened" / "Last edited" / "Name", "New canvas", "Request access", "Ask to view" / "Ask to edit", "Let them edit" / "Let them view" / "Decline", "Share · can view" / "Share · can edit" / "Not now", "Ask {owner} to share", "{name} can't open this canvas", "You were mentioned on a canvas you can't open yet".
- Canvas access never changes chat access. Closed-canvas names reach only members of a chat placed on them.
- No Duplicate menu item. The switcher lists workspace canvases only once opened.
- Never touch the `switchyard.agent` setting or the Switchyard agent. No credentials in logs or commits.
- Local checks only: unit tests per file, `npx tsc --noEmit -p <app>`, browser scenarios one at a time with `nice -n 10 timeout 900 node --import tsx tests/browser/canvas/<file>.ts`. Run vitest with `--exclude '.claude/**'`.

## Review Focus

1. A request decided after the canvas was deleted, or after the requester gained access another way: decide returns 404 / closes it without adding a duplicate member, no 500.
2. A chat on two canvases, one open and one closed, for the same person: it opens on the open one; the request page never shows.
3. Workspace "Can edit" with a stored member "Can view", then back to "Shared with chosen people": that member ends at view; while workspace, the UI shows them as edit.
4. Overview of a canvas with no areas and no cards, or more than 120 cards: the thumbnail renders (no NaN viewBox) and the payload is capped.
5. A viewer (not editor) of a canvas mentions someone without access: no prompt and the reach endpoint is not called; an editor's "Ask {owner}" creates a request on the person's behalf only once.

---

### Task 1: Workspace visibility in the store, schemas and sharing route

**Files:**
- Create: `packages/db/migrations/023_canvas_workspace_access.sql`
- Modify: `packages/db/src/canvases.ts`, `packages/schemas/src/canvas.ts`, `apps/api/src/canvases.ts` (PUT/GET members)
- Test: `packages/db/src/canvases.test.ts`, `apps/api/src/canvases.test.ts`, `packages/schemas/src/canvas.test.ts` (create if absent)

**Interfaces:**
- Produces: `CanvasVisibility` with `'workspace'`; `Canvas` gains `workspaceRole: 'view' | 'edit' | null`, `source: 'owner' | 'member' | 'workspace'`, `openedAt: number | null`; `CanvasSharingSchema` `{visibility, workspaceRole?, members, version}`; `GET /api/canvases/:id/members` returns `{visibility, workspaceRole, members}`.

Migration 023 (one file for the whole plan): `ALTER TABLE product_canvases ADD COLUMN workspace_role TEXT CHECK (workspace_role IN ('view','edit'))`; `product_canvas_opens(human_id TEXT NOT NULL, canvas_id TEXT NOT NULL REFERENCES product_canvases(id) ON DELETE CASCADE, opened_at INTEGER NOT NULL, PRIMARY KEY(human_id, canvas_id))`; `product_canvas_access_requests(id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES product_canvases(id) ON DELETE CASCADE, human_id, requested_by, role CHECK view/edit, note TEXT NOT NULL DEFAULT '', channel_id, status CHECK pending/approved/declined, created_at, decided_at, decided_by, seen_at)` with a unique partial index on `(canvas_id, human_id) WHERE status='pending'`. The DB `visibility` CHECK is not widened: a workspace canvas stores `visibility='shared'` plus a non-null `workspace_role`, and selects report `'workspace'`.

- [ ] **Step 1: Failing store tests** in `packages/db/src/canvases.test.ts`:
  - `lists a workspace canvas for everyone with its workspace role` — owner shares `{visibility:'workspace', workspaceRole:'view', members:[], version}`; `list('stranger')` contains it with `role:'view', source:'workspace', visibility:'workspace'`; `get(id,'stranger')?.role === 'view'`.
  - `takes the higher of member and workspace role` — workspace `edit` + member `view` → `get(id,'m').role === 'edit'`, `source === 'member'`; switching to `{visibility:'shared', members:[{humanId:'m', role:'view'}]}` → `'view'`; to private → `get(id,'m') === null`.
  - `workspace editors can write and viewers cannot` — `createArea` by a workspace-edit stranger succeeds; by a workspace-view stranger throws `CanvasForbiddenError`.
- [ ] **Step 2: Failing schema test** — `CanvasSharingSchema` rejects `{visibility:'workspace', members:[], version:0}` (no role), rejects `workspaceRole` with `'shared'` or `'private'`, rejects members with `'private'`, accepts `{visibility:'workspace', workspaceRole:'edit', members:[{humanId:'a',role:'view'}], version:0}`.
- [ ] **Step 3: Run** `npx vitest run packages/db/src/canvases.test.ts packages/schemas/src --exclude '.claude/**'` — Expected: the new tests FAIL.
- [ ] **Step 4: Implement** migration 023; `roleSql` as the Global Constraints rule; `canvasSelect` adds `workspace_role AS workspaceRole`, the reported visibility, `source`, `o.opened_at AS openedAt` (LEFT JOIN `product_canvas_opens o ON o.canvas_id=c.id AND o.human_id=@h`); `list`/`get` WHERE adds `OR c.workspace_role IS NOT NULL`; `setSharing` writes `visibility` (`'shared'` for workspace) and `workspace_role`, keeps members for shared and workspace, audits `workspaceRole`.
- [ ] **Step 5: Failing API test** in `apps/api/src/canvases.test.ts`: `PUT members with workspace makes the canvas visible to every signed-in person` — after PUT `{visibility:'workspace', workspaceRole:'view', members:[], version}`, a second person's `GET /api/canvases` includes it and `GET /api/canvases/:id/board` is 200; GET members returns `workspaceRole:'view'`; PUT `{visibility:'shared', workspaceRole:'view', …}` is 400.
- [ ] **Step 6: Implement** members routes; **run** both test files and `npx tsc --noEmit -p apps/api` — Expected: PASS.
- [ ] **Step 7: Commit** `feat(canvas): share a canvas with everyone in the workspace`.

### Task 2: Opened canvases and the overview endpoint

**Files:**
- Modify: `packages/db/src/canvases.ts`, `packages/schemas/src/canvas.ts`, `apps/api/src/canvases.ts`, `apps/api/src/canvas-presence.ts`, `apps/api/src/canvas-presence-socket.ts`, `apps/api/src/app.ts`
- Test: `packages/db/src/canvases.test.ts`, `apps/api/src/canvases.test.ts`, `apps/api/src/canvas-presence.test.ts`

**Interfaces:**
- Consumes: Task 1 `Canvas` fields.
- Produces: store `markOpened(canvasId, humanId, now = Date.now()): void`, `layout(canvasId): CanvasLayout`; schemas `CanvasLayout = {areas: {x,y,w,h,tint}[]; cards: {x,y,w,h}[]}`, `CanvasOverview = Canvas & {layout: CanvasLayout; here: {humanIds: string[]; count: number}}`, constants `OVERVIEW_MAX_AREAS = 40`, `OVERVIEW_MAX_CARDS = 120`, `OVERVIEW_MAX_HERE = 5`; hub/gateway `here(canvasId): string[]` (distinct human ids); routes `POST /api/canvases/:id/opened` → 204, `GET /api/canvases/overview` → `CanvasOverview[]`; `registerCanvasRoutes` dep `here?: (canvasId: string) => string[]`.

- [ ] **Step 1: Failing tests:** store `markOpened records once a minute` (two calls 30 s apart keep the first `openedAt`; 61 s later it moves); `layout caps areas at 40 and cards at 120` (insert 45 areas/130 cards directly); hub `here lists each person once` (two sockets of `ana`, one of `ben` → `['ana','ben']` sorted); API `overview returns layout boxes, here faces without the viewer, and no chat ids` (assert `JSON.stringify(overview)` does not contain the card's channel id; `here.humanIds` excludes the caller, `count` counts others).
- [ ] **Step 2: Run** them — Expected: FAIL.
- [ ] **Step 3: Implement.** `opened` 404s for a canvas the person cannot open. Register `/api/canvases/overview` so it is not shadowed. Wire `here` from `canvasPresence` in `app.ts`.
- [ ] **Step 4: Run** the three test files + `npx tsc --noEmit -p apps/api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(canvas): overview of the canvases a person can open`.

### Task 3: Locate, reach and access requests (store + API)

**Files:**
- Create: `packages/db/src/canvas-access.ts` (+ `canvas-access.test.ts`), `apps/api/src/canvas-access.ts` (+ `canvas-access.test.ts`)
- Modify: `packages/db/src/index.ts` (store `canvasAccess`), `packages/schemas/src/canvas.ts`, `apps/api/src/app.ts`

**Interfaces:**
- Consumes: Task 1 role rule (`store.canvases.get`).
- Produces: schemas `CanvasLocation = {open: {id, name, role}[]; closed: {id, name, ownerId}[]}`, `AccessRequestInputSchema {humanId?, role, note? (≤500), channelId}`, `AccessDecisionSchema {decision: 'edit' | 'view' | 'decline'}`, `ReachSchema {humanIds: string[] (≤30)}`, `CanvasAccessRequest = {id, canvasId, canvasName, humanId, requestedBy, role, note, channelId, status, createdAt, decidedAt, decidedBy, seenAt}`, `CanvasAccessRequests = {incoming: CanvasAccessRequest[]; mine: CanvasAccessRequest[]}`. Store `canvasAccess.{locate(channelId, humanId, member: boolean), request(input & {requestedBy}), list(humanId), decide(id, decision, actor), seen(id, humanId)}`. Routes: `GET /api/canvases/locate/:channelId`, `POST /api/canvases/:id/reach`, `POST /api/canvases/:id/access-requests`, `GET /api/canvases/access-requests`, `POST /api/canvases/access-requests/:requestId/decide`, `POST /api/canvases/access-requests/:requestId/seen`; registered via `registerCanvasAccessRoutes(app, {store, orgops, enabled, changed})`.

- [ ] **Step 1: Failing store tests** (`canvas-access.test.ts`):
  - `locate splits open and closed canvases and hides closed ones from non-members` — chat on owner's private canvas A and on stranger's own canvas B: `locate(ch,'stranger',true)` → open `[B]`, closed `[A]` with `ownerId`; with `member=false` closed is `[]`.
  - `a repeat request updates the pending one` — second request changes role/note, same id, one pending row.
  - `decide edit adds a member, turns a private canvas shared and never lowers` — existing member `edit` + decide `view` keeps `edit`; private canvas becomes `visibility:'shared'`.
  - `decide on a deleted canvas or an already-decided request throws not found`.
  - `list returns pending incoming for the owner and the requester's own, decided ones until seen`.
- [ ] **Step 2: Failing API tests** (`apps/api/src/canvas-access.test.ts`, real engine like `canvas-presence-socket.test.ts`):
  - request rules: 404 when the target can already open the canvas, when `channelId` is not a card on it, when the target is not a chat member, and when the caller asks for someone else without edit; 201 otherwise; the 11th request in an hour is 429.
  - `reach returns only the people who cannot open the canvas` and is 404 for someone who cannot open it.
  - `decide is owner-only (403 for an editor), adds the member and calls changed(canvasId)`.
  - `locate is 404 for a chat the person cannot see`.
- [ ] **Step 3: Run** — Expected: FAIL. **Step 4: Implement**; audits `audit.canvas.access.requested` / `audit.canvas.access.decided` with ids and roles only. Chat membership = a HUMAN participant whose `subscriberId` is the person in `c.get('channels')` (reuse the canvas routes' channel loading middleware pattern).
- [ ] **Step 5: Run** both files + `npx tsc --noEmit -p apps/api` — Expected: PASS. **Step 6: Commit** `feat(canvas): locate chats and request canvas access`.

### Task 4: Share dialog — workspace option, fresh people, requests

**Files:**
- Modify: `apps/user-ui/src/canvas/ShareDialog.tsx`, `apps/user-ui/src/canvas/api.ts`, `apps/user-ui/src/canvas/canvas.css`
- Create: `apps/user-ui/src/canvas/share.ts` (+ `share.test.ts`)

**Interfaces:**
- Consumes: Task 1 members shape; Task 3 `GET /api/canvases/access-requests`.
- Produces: api `listHumans(): Promise<SharePerson[]>`, `getMembers` returning `workspaceRole`, `putMembers` input with `workspaceRole?`; pure `effectiveRole(stored: 'view' | 'edit', workspace: 'view' | 'edit' | null): 'view' | 'edit'` and `losingEdit(stored: Map<string, Role>, from: 'view' | 'edit' | null): string[]` in `share.ts`.

- [ ] **Step 1: Failing tests** `share.test.ts`: `effectiveRole('view','edit') === 'edit'`, `effectiveRole('edit','view') === 'edit'`, `effectiveRole('view',null) === 'view'`; `losingEdit` lists the stored-view members when leaving workspace edit, none when leaving workspace view. Markup test (renderToStaticMarkup): the dialog with `visibility='workspace'` shows "Everyone in the workspace" checked and a member stored as view rendered "Can edit (everyone can)".
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas/share.test.ts` — FAIL. **Step 3: Implement** per mockup screen 2; the dialog calls `listHumans()` on open and merges it with App's `humans`; pending requests for this canvas show "asked to view/edit" beside the person.
- [ ] **Step 4: Run** + `npx tsc --noEmit -p apps/user-ui` — PASS. **Step 5: Commit** `feat(user-ui): share a canvas with the workspace`.

### Task 5: The Canvases page

**Files:**
- Create: `apps/user-ui/src/canvas/CanvasesPage.tsx`, `apps/user-ui/src/canvas/canvases-page.ts` (+ `canvases-page.test.ts`), `tests/browser/canvas/canvases-page.ts`
- Modify: `apps/user-ui/src/App.tsx` (view `'canvases'`, rail item, popstate, initial view), `apps/user-ui/src/canvas/CanvasSwitcher.tsx` ("All canvases"; workspace canvases only when `openedAt`), `apps/user-ui/src/canvas/CanvasView.tsx` (call `markOpened` once per canvas mount), `apps/user-ui/src/canvas/api.ts`, `apps/user-ui/src/canvas/canvas.css`, `tests/browser/canvas/run.ts`

**Interfaces:**
- Consumes: Task 2 `CanvasOverview`, `POST /opened`.
- Produces: api `getOverview(): Promise<CanvasOverview[]>`, `markOpened(id): Promise<void>`; pure `type Section = 'recent' | 'yours' | 'shared' | 'workspace'`, `inSection(c, section): boolean`, `sortCanvases(list, by: 'opened' | 'edited' | 'name')`, `thumbBox(layout): {x, y, w, h}` (with an empty layout returns `{x:0,y:0,w:1200,h:800}`); App `selectCanvases()`.

- [ ] **Step 1: Failing tests** `canvases-page.test.ts`: section membership (recent = `openedAt != null`; yours = `role==='owner'`; shared = `source==='member'`; workspace = `visibility==='workspace'`), sort orders (never-opened last), `thumbBox` for an empty layout and for boxes (padding 60), and a markup test that a tile renders name, owner name, badge and "2 here now".
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** per mockup screen 1 (desktop and phone); layout choice remembered in `localStorage` key `nest-canvases-layout` (try/catch); tile menu Open, Open in new tab, Copy link; owner adds Rename, Share…, Delete (reuse switcher dialogs); "New canvas" creates and opens. Rail's canvas item calls `selectCanvases()`; a canvas URL still opens the canvas.
- [ ] **Step 4: Browser scenario** `canvases-page.ts`: owner creates two canvases, shares one with the workspace; mate's page shows it under Workspace, search narrows to it, list layout shows it, clicking opens the canvas and it then appears under Recent; screenshots desktop and 390×844. Add to `run.ts` after `sharing.ts`.
- [ ] **Step 5: Run** unit + `tsc -p apps/user-ui` + the scenario — PASS. **Step 6: Commit** `feat(user-ui): Canvases page`.

### Task 6: A chat opens on its canvas, or asks for access

**Files:**
- Create: `apps/user-ui/src/canvas/chat-route.ts` (+ test), `apps/user-ui/src/canvas/CanvasAccessGate.tsx`, `tests/browser/canvas/access.ts`
- Modify: `apps/user-ui/src/canvas/CanvasView.tsx`, `apps/user-ui/src/App.tsx` (`selectCanvas(id, {replace?, chat?: {channelId, mode}})`), `apps/user-ui/src/canvas/loose.ts` (+ test), `apps/user-ui/src/canvas/api.ts`, `apps/api/src/canvas-access.ts` (`GET /api/canvases/placed`)

**Interfaces:**
- Consumes: Task 3 `locate`, requests.
- Produces: `chatRoute(location: CanvasLocation, currentId: string, prefer?: {ownerId: string | null}) → {kind:'switch', canvasId} | {kind:'gate', canvas: {id,name,ownerId}} | {kind:'loose'}` (open canvases first, most recently opened per `openedAt` from `listCanvases`; closed: the one owned by `prefer.ownerId`, else the first); `GET /api/canvases/placed` → `{channelIds}` (cards on canvases the person can open or, as a chat member, cannot); `LooseInput.placedElsewhere: ReadonlySet<string>`.

- [ ] **Step 1: Failing tests:** `chat-route.test.ts` — open beats closed; no canvases → loose; closed prefers the mentioner's canvas. `loose.test.ts` — a chat in `placedElsewhere` is not listed. API test — `placed` omits closed canvases' chats for non-members.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement:** when `chatChannelId` is set, the board has loaded and the chat is not a card on it, CanvasView calls `locateChat` once per (canvas, chat) and acts: switch keeps the chat and mode; gate renders `CanvasAccessGate` in place of the canvas body (mockup screen 4, polling `GET /api/canvases/access-requests` every 5 s while requested; approved → `selectCanvas(id, {chat})`; declined → "admin said no" + ask again); loose → today's behaviour. The mentioner for `prefer` is the newest Needs you mention's sender resolved to a human id via `humans`.
- [ ] **Step 4: Browser scenario** `access.ts` (part 1): owner places a chat on a private canvas and mentions mate in it via `POST /api/messages`; mate opens Needs you, clicks the item → sees "You were mentioned on a canvas you can't open yet", picks Ask to edit, Request access → "Requested". (Approval comes in Task 7.)
- [ ] **Step 5: Run** unit + tsc + scenario — PASS. **Step 6: Commit** `feat(user-ui): chats open on their canvas, or ask for access`.

### Task 7: Needs you for requests, and the mention prompt

**Files:**
- Create: `apps/user-ui/src/canvas/access.ts` (+ test), `apps/user-ui/src/canvas/MentionAccessPrompt.tsx`
- Modify: `apps/user-ui/src/canvas/needs.ts` (+ test), `NeedsYou.tsx`, `PhoneList.tsx`, `CanvasView.tsx`, `apps/user-ui/src/chat/ChatComposer.tsx` (`onSent(sent?: {channelId: string; mentions: SelectedMention[]})`), `apps/user-ui/src/App.tsx` (forward `sent` to the canvas), `tests/browser/canvas/access.ts`

**Interfaces:**
- Consumes: Task 3 routes; Task 6 gate.
- Produces: `useAccessRequests(enabled): {requests: CanvasAccessRequests; reload(): void}` (30 s poll + focus); `NeedsItem.kind` adds `'access'` and `'access-outcome'`, `NeedsGate` adds `{kind:'access', requestId: string}`; `needsYouItems` input `access?: CanvasAccessRequests`; pure `promptFor(role: CanvasRole, missing: string[], shown: ReadonlySet<string>): {humanId, mode: 'share' | 'ask'}[]`.

- [ ] **Step 1: Failing tests:** `needs.test.ts` — an incoming request becomes an `access` item ("blagoi asks to edit Forum Business") with the gate; a decided unseen own request becomes `access-outcome`; `access.test.ts` — `promptFor('view', …)` → `[]`, `'edit'` → mode `ask`, `'owner'` → `share`, already-shown people skipped.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement:** NeedsYou and PhoneList render Let them edit / Let them view / Decline for `access` (decide, then `reload`); `access-outcome` click marks seen and opens the canvas. After a send in a chat that is a card on the open canvas, map HUMAN mention names to ids via `humans`, call `reach` unless the viewer only views, and show `MentionAccessPrompt` above the composer in the chat window (mockup screen 3): owner shares via `putMembers` (adding the person, keeping visibility unless private → shared), editor creates a request with `humanId`; "Not now" closes; shown once per person per canvas per session. The Canvases page sidebar shows incoming requests ("1 request waiting on you…") with a Review link that opens the canvas's Needs you.
- [ ] **Step 4: Browser scenario** `access.ts` (part 2): owner's Needs you shows mate's request → Let them edit → mate's request page lands on the canvas with the chat open; then owner mentions a third person in that chat → prompt → Share · can view → that person's `GET /api/canvases` includes the canvas. Screenshots of screens 3–5.
- [ ] **Step 5: Run** unit + tsc + `access.ts`, `sharing.ts`, `presence.ts`, `open-chat.ts` scenarios — PASS. **Step 6: Commit** `feat(user-ui): canvas access requests in Needs you and a share prompt after mentions`.

### Task 8: Docs

**Files:** Modify `docs/SPEC.md` (canvas sharing, overview, opened, locate, placed, reach, requests, migration 023), `docs/superpowers/specs/2026-11-08-switchyard-canvas-design.md` (sharing now includes workspace; chats open on their canvas), `docs/ROADMAP.md` (entry, implemented on the branch).

- [ ] **Step 1:** Update the three docs to match the final API. **Step 2:** `npx vitest run packages apps/api/src apps/user-ui/src --exclude '.claude/**'` and both `tsc` — PASS. **Step 3: Commit** `docs: canvases page, workspace sharing and access requests`.

### Task 9: Canvas access opens its chats (added 2026-12-10, user decision)

**Files:**
- Create: `packages/db/migrations/024_canvas_chat_grants.sql`, `apps/api/src/canvas-chat-access.ts` (+ test)
- Modify: `packages/db/src/canvases.ts` (grants), `packages/orgops-client/src/service.ts` (HUMAN subscribe/unsubscribe), `apps/api/src/canvases.ts` (share, opened, cards), `apps/api/src/canvas-access.ts` (decide), `apps/api/src/app.ts` (service token), `apps/user-ui/src/canvas/ShareDialog.tsx` (removal question), `packages/schemas/src/canvas.ts` (`removeFromChats`, members `joined`)

**Interfaces:**
- Produces: `joinCanvasChats(canvasId, humanIds)` and `leaveCanvasChats(canvasId, humanIds)` in a `createCanvasChatAccess({store, orgops, token})` factory; `CanvasSharingSchema.removeFromChats?: boolean`; `GET /members` adds `joined: string[]` (human ids holding grants on the canvas).

- [ ] **Step 1: Failing tests** (API, in-process engine with runner token): owner shares with mate → mate is a member of every chat on the canvas, including one owned by ben placed by ben; grants recorded only for chats mate was not already in. Workspace canvas: cat opens it (`POST /opened`) → cat joins. A card placed later joins the canvas's chosen people. Unshare with `removeFromChats: true` removes mate only from granted chats, never from a chat mate owns or was already in; `false` keeps them. Without a token, only the sharer's own chats are joined.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: UI**: Share dialog asks "Also remove {names} from the chats they joined through this canvas?" with Remove from chats / Keep them in the chats when saving drops someone in `joined`. Static-markup test.
- [ ] **Step 5: Run** unit + API tests + `sharing.ts` — PASS. **Step 6: Commit** `feat(canvas): canvas access opens its chats`.
