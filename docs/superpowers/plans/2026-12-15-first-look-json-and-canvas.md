# First Look JSON and Starter Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Each app the member connects gets a one-app JSON look in a hidden working chat.
- The first-look screen shows those findings.
- Finishing onboarding builds a private starter canvas, with one chat per finding that opens with the agent's line.

**Architecture:**
- **Shared contract.** `packages/schemas` holds the request text and a tolerant parser of findings. Both the API and the UI use them.
- **Server.** A new `apps/api/src/onboarding-looks.ts` factory owns the working chat, the per-app requests, the canvas build and the next-visit catch-up. It uses the engine over HTTP only, with the member's headers for member actions and Nest's service identity for agent-authored openers. It stores its state in migration 027.
- **UI.** The connect step triggers the looks, the first-look screen reads findings per app, and finishing navigates to the canvas.

**Tech Stack:** Hono API, `packages/db` (better-sqlite3), React user-ui, Vitest, the Playwright script `tests/browser/first-day.ts`.

**Spec:** `docs/superpowers/specs/2026-12-15-first-look-json-and-canvas-design.md`

## Global Constraints

- **JSON object:** `{"app":"<id>","headline":"…","detail":"…","chat":{"title":"…","opener":"…"}}`. When nothing needs the member, `chat` is `null` and `headline` is `"Nothing urgent"`.
- **Field caps:** headline 120, detail 300, title 60, opener 600 characters. Strings are trimmed.
- **Done-app fallback copy:** an app that's done without an object shows `Nothing to report from <app name>`.
- **Working chat name:** `First look`. Its metadata marker is `{ nestFirstLook: <personal agent row id> }`.
- **Finding chat:** its metadata marker is `{ nestFirstLookFinding: "<row id>:<app>" }`, and its name is `chat.title`.
- **Canvas name:** `<first name>'s canvas`, where the first name is the first word of the member's display name. If there is no name, it's `My canvas`.
- **Area name:** `Me & <agent name>`.
- **Order:** the main chat card goes first, then the finding chats in the order the apps were requested.
- **Timing:**
  - One request per app per onboarding.
  - The working chat is deleted (`DELETE /api/channels/:id`), never archived. That happens once every requested app is done, or 10 minutes after the newest request.
  - Patience is 90 s and give-up is 10 minutes, both counted per app from its request time.
- **Without the canvas** (`NEST_ENABLE_CANVAS` unset), finding chats are still created; there is just no canvas or area. Without a service token, finding chats are skipped.
- **Boundaries:**
  - The engine is reached only through `packages/orgops-client`, with no engine DB reads in `apps/api`.
  - Never edit `vendor/orgops`.
  - Product types go in `packages/schemas`.
- **Process:**
  - Use conventional commits, with no AI attribution.
  - Use npm.
  - Keep `docs/SPEC.md` and `docs/PERSONAL_AGENTS.md` in sync.
  - Styling stays current Nest UI, and motion uses transform/opacity only, respecting reduced motion.

## Review Focus

- **A double click on "Start chatting", or a reload mid-build.** Expect exactly one canvas and one chat per finding. Test: `building the canvas twice returns the same canvas and chats` (Task 3).
- **A lost engine create response.** The finding chat is found again by its marker, not duplicated. Test: `recovers a finding chat whose create response was lost` (Task 3).
- **A finding that lands after "Start chatting".** It becomes a chat on the canvas on the next summary call, and the working chat goes once everything is done. Test: `a late finding joins the canvas on the next visit` (Task 3).
- **The agent posts filler, then JSON wrapped in an envelope.** Only the JSON fields show. Test: `reads an object nested in an event envelope` (Task 1) and `ignores filler and shows the parsed finding` (Task 4).
- **An app that was live before step 2**, e.g. a "Finish setup" member. It still gets a look when step 2 or 3 opens. Test: `requests a look for live apps without one` (Task 4).

---

### Task 1: Shared request and finding parser

**Files:**
- Create: `packages/schemas/src/onboarding-look.ts`, `packages/schemas/src/onboarding-look.test.ts`
- Modify: `packages/schemas/src/index.ts` (export)

**Interfaces (produces):**
- `type LookFinding = { app: string; headline: string; detail: string; chat: { title: string; opener: string } | null }`
- `firstLookRequest(app: OnboardingApp): string`. The text must contain:
  - the app id and name;
  - "read tools only" and "one or two read calls";
  - the exact JSON shape from the Global Constraints;
  - "Reply with only this JSON object, no greeting or other message";
  - that `chat.opener` must name the specific item and what needs doing, because the agent will see only that line in the new chat.
- `parseLookFindings(texts: string[], appIds: string[]): Record<string, LookFinding>`. Texts are oldest first, and the newest valid object per app wins.
  - It finds JSON objects anywhere in a text: bare, fenced, or inside prose.
  - For a parsed object with no `app` but a string `payload.text` or `text`, it parses that string recursively.
  - It applies the caps and trims, and drops objects with a missing or unknown `app` or an empty headline.
- `lookTurnEnded(events: LookEvent[], agentName: string, requestId: string, requestedAt: number): boolean`, where `LookEvent = { type: string; source: string; createdAt?: number; payload?: unknown }`.
  - This moves today's `firstLookTurnEnd` rule from `apps/user-ui/src/first-day/first-look-state.ts` into schemas, so the server and UI share it.
  - A turn ends with `agent.turn.failed` or `agent.turn.completed`, excluding completions with `payload.scheduledContinuation === true`. Only events from `agent:<agentName>` count.
  - It returns true when an ending names `requestId` as `payload.triggerEventId`.
  - It also returns true for an absorbed request: an ending created after `requestedAt` whose trigger had an `agent.turn.started` before `requestedAt`.

- [ ] **Step 1: Write failing tests:**
  - `builds a one-app request`: it contains `trello`, `Trello` and `"chat":{"title"`.
  - `reads a bare object`.
  - `reads an object in a code fence and in prose`.
  - `reads an object nested in an event envelope`: the input is the text from the real run, `I have a quick glance… {"turnStatus":"WORK_FULLY_COMPLETE","type":"message.created",…,"payload":{"text":"{\"app\":\"trello\",…}"}}`, which yields a trello finding.
  - `newest object per app wins`.
  - `drops unknown apps and empty headlines`.
  - `caps long fields`: a headline of 500 characters becomes 120.
  - `chat null stays null`.
  - `a turn naming the request ends the look`.
  - `a request absorbed into a running turn ends when that turn ends`.
  - `a scheduled continuation does not end the look`.
- [ ] **Step 2:** Run `npx vitest run packages/schemas/src/onboarding-look.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement. Extract objects with a brace-balanced scan that respects strings, then `JSON.parse` each candidate.
- [ ] **Step 4:** Run it again and expect PASS. Run `npm run lint --workspace @nest/schemas` and expect exit 0.
- [ ] **Step 5:** Commit `feat(onboarding): one-app look request and a tolerant findings parser`.

### Task 2: Working chat and per-app look requests (API)

**Files:**
- Create: `packages/db/migrations/027_onboarding_looks.sql` and register it in `packages/db/src/index.ts`'s list after `026_first_day_onboarding`.
- Create: `apps/api/src/onboarding-looks.ts`, `apps/api/src/onboarding-looks.test.ts`
- Modify: `apps/api/src/onboarding.ts` (route `POST /looks`), `apps/api/src/app.ts` (wiring)
- Modify: `packages/schemas/src/onboarding.ts` (response types)

Migration 027:

```sql
ALTER TABLE product_onboarding ADD COLUMN look_channel_id TEXT;
ALTER TABLE product_onboarding ADD COLUMN canvas_id TEXT;
CREATE TABLE product_onboarding_looks (
  owner_id TEXT NOT NULL, app TEXT NOT NULL, request_id TEXT NOT NULL,
  chat_channel_id TEXT, opener_posted_at INTEGER,
  created_at INTEGER NOT NULL,  -- the request time; patience, give-up and the 10-minute cleanup count from it
  PRIMARY KEY (owner_id, app)
);
```

**Interfaces (produces):**
- `createOnboardingLooks(deps: { db; orgops: OrgOpsClient; service?: ServiceClient; canvases?: CanvasStore; canvasEnabled: boolean; now?: () => number })`. It returns `{ request, buildCanvas, catchUp }`. This task implements `request`; Task 3 adds the other two.
- `request(human: Human, setup: PersonalAgentRow, app: OnboardingApp, headers: Headers): Promise<{ channelId: string; requestId: string }>`. It does three things:
  - It ensures the working chat, as the member: `POST /api/channels` with name `First look`, visibility `PRIVATE` and metadata `{ nestFirstLook: setup.id }`, then subscribes the agent. A lost create response is recovered by finding the marker, the way `channel()` finds the main chat.
  - It posts the `firstLookRequest(app)` text as the member, the same way the UI posts messages, through the member-headers engine call.
  - It stores the request in `product_onboarding_looks`. A repeat call returns the stored row without posting.
- Route `POST /api/onboarding/looks`, body `{ app }`. It answers 409 before the agent and main chat exist, 404 for an app not in the catalogue the instance offers, and `{ channelId, requestId }` otherwise.
- Types in schemas: `LookRequestResponse = { channelId: string; requestId: string }`, plus `OnboardingLook = { app: string; requestId: string; requestedAt: number; chatChannelId: string | null; openerPostedAt: number | null }`, mirroring the table row.

- [ ] **Step 1: Write failing tests** in `onboarding-looks.test.ts`, following the engine setup `onboarding.test.ts` already uses:
  - `creates the working chat once and subscribes the agent`.
  - `posts one request per app`: a second call for the same app posts nothing and returns the same `requestId`.
  - `recovers the working chat by its marker`.
  - `does not mark the working chat as the agent's main chat`: the summary's `setup.channelId` is unchanged.
  - Route tests: 409 without setup, 404 for an unknown app.
- [ ] **Step 2:** Run `npx vitest run apps/api/src/onboarding-looks.test.ts apps/api/src/onboarding.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement the migration, the factory's `request`, the route and the wiring. `service` comes from the existing service token (`connectionEngineToken ?? NEST_CONNECTION_METADATA_TOKEN ?? NEST_RUNNER_TOKEN`).
- [ ] **Step 4:** Run the Step 2 command and expect PASS. Run `npm run lint --workspace @nest/api` and expect exit 0.
- [ ] **Step 5:** Commit `feat(onboarding): request a JSON first look per app in a working chat`.

### Task 3: Starter canvas, finding chats and next-visit catch-up (API)

**Files:**
- Modify: `apps/api/src/onboarding-looks.ts` and its test, `apps/api/src/onboarding.ts` (route `POST /canvas`, and a catch-up call in `/summary`), `packages/schemas/src/onboarding.ts`
- Docs: `docs/SPEC.md` and `docs/PERSONAL_AGENTS.md`. Replace the first-look description with the per-app JSON look, the starter canvas and the catch-up, and add the new routes and tables.

**Interfaces:**
- **Consumes:** `parseLookFindings` (Task 1) and `request` storage (Task 2).
- **Produces `buildCanvas(human, setup, headers): Promise<StarterCanvas>`**, where `StarterCanvas = { canvasId: string | null; mainChannelId: string; chatIds: string[] }`. It is idempotent:
  - It reads the working chat's `message.created` events from the agent through the engine (member headers), oldest first, and parses them with the requested apps.
  - For each finding with `chat` and no stored `chat_channel_id`, it creates a chat as the member. The chat uses name `chat.title`, `PRIVATE` visibility and marker `nestFirstLookFinding`, and the agent is subscribed. A lost create response is recovered by the marker. It stores the chat id.
  - For each stored chat with no `opener_posted_at`, it posts the opener via `service.post({ type: "message.created", source: "agent:<name>", channelId, payload: { text: opener }, idempotencyKey: "first-look-opener:<chatId>" })`, then sets `opener_posted_at`. Without `service`, it skips both creating chats and posting openers.
  - When `canvasEnabled`, it reuses a stored `canvas_id` or creates the canvas: private, owned by the member, named per the Global Constraints. The area is `Me & <agent>`. Cards come from the main chat plus the finding chats that aren't on the canvas yet, in request order, through the canvas store's `create`, `createArea` and `placeCards`. It stores `canvas_id`.
  - It deletes the working chat when every requested app is done, or 10 minutes after the newest request. An app is done when it has a finding or `lookTurnEnded(...)` (Task 1) is true for its request. After deleting, it clears `look_channel_id`.
  - Each step catches its own errors and logs the error name only. The call always returns what exists.
- **Produces `catchUp(human, setup, headers): Promise<void>`.** It runs `buildCanvas` only when the onboarding row is finished or has a `canvas_id`, and `look_channel_id` is set. Otherwise it makes no engine call.
- **Route `POST /api/onboarding/canvas`** returns `StarterCanvas`, or 409 before setup. `/summary` calls `catchUp` in a try/catch after the renewal and never fails.

- [ ] **Step 1: Write failing tests:**
  - `builds a private canvas with the main chat first, then one chat per finding`: findings for trello (with chat) and miro (with `chat: null`) give one finding chat, and the area holds 2 cards in order.
  - `posts each opener once as the agent`.
  - `building the canvas twice returns the same canvas and chats`.
  - `recovers a finding chat whose create response was lost`.
  - `a late finding joins the canvas on the next visit`: the build runs before the trello JSON arrives, then `catchUp` after it arrives adds the chat and card and deletes the working chat.
  - `deletes the working chat after the turn ended without a finding`.
  - `keeps the working chat while a look is still running`.
  - `without the canvas, still creates the finding chats and answers canvasId null`.
  - `without a service token, creates no finding chats`.
  - `summary never fails when the catch-up throws`.
- [ ] **Step 2:** Run `npx vitest run apps/api/src/onboarding-looks.test.ts apps/api/src/onboarding.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Step 2 command and expect PASS. Run `npm run lint --workspace @nest/api` and expect exit 0.
- [ ] **Step 5:** Commit `feat(onboarding): build a starter canvas from the first-look findings`.

### Task 4: Looks start at connect; the first-look screen reads JSON findings (UI)

**Files:**
- Modify: `apps/user-ui/src/first-day/ConnectStep.tsx`, `FirstLookStep.tsx`, `first-look-state.ts`, `FirstDay.tsx` and their tests, `apps/user-ui/src/first-day/first-day.css` (only if the cards need it).

**Interfaces:**
- **Consumes:** `POST /api/onboarding/looks` (Task 2), `parseLookFindings` (Task 1), and `LookRequestResponse`.
- **Produces `requestLook(api, app): Promise<LookRequestResponse>`** in `first-look-state.ts`.
  - The connect step calls it in `connectedNow` when an app becomes live, and on mount for every live app that has no request yet this session. The server dedupes.
  - Failures are swallowed: a missing look must never block connecting.
- **Produces the step 3 behaviour:**
  - On mount, it calls `requestLook` for every live app; the server returns the stored ones.
  - It polls the working chat's agent messages and `agent.turn.*` events. It reads them with the same paths `pollFirstLook` uses today, and uses `parseLookFindings` and `lookTurnEnded` from schemas. Delete `firstLookTurnEnd` from `first-look-state.ts`.
  - It shows one card per live app: a placeholder until the app is done, then `headline` and `detail`, or `Nothing to report from <app>`.
  - An app is done when its finding arrives, its turn ended, or its give-up (10 minutes from its request) passed. Patience is 90 s per app.
  - Polling stops when every live app is done.
  - Removed: `latestKickoff`, `reusableKickoff`, the single kickoff, the fallback "Here's what I found" card, json-render card parsing, card actions and "✓ On it".
  - The Ask box, "Help me plan my first week", the routines panel and "Plug something in" stay as they are.

- [ ] **Step 1: Write failing tests:**
  - `requests a look when an app goes live`.
  - `requests a look for live apps without one`.
  - `ignores filler and shows the parsed finding`: a filler message followed by an enveloped JSON message shows the trello card's headline and detail, with no filler text.
  - `marks an app done when its turn ends without a finding`: the card shows `Nothing to report from Trello`.
  - `stops polling once every live app is done`.
  - `gives up per app after ten minutes from its request`.
  - Delete or rewrite the tests for the removed single-kickoff behaviour.
- [ ] **Step 2:** Run `npx vitest run apps/user-ui/src/first-day` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Step 2 command and expect PASS. Run `npm run lint --workspace @nest/user-ui` and expect exit 0.
- [ ] **Step 5:** Commit `feat(onboarding): start each app's look at connect and show JSON findings`.

### Task 5: Finishing lands on the starter canvas (UI)

**Files:**
- Modify: `apps/user-ui/src/first-day/FirstDay.tsx` (`finishFirstDay`), `apps/user-ui/src/App.tsx` (`finishedFirstDay`) and their tests.

**Interfaces:**
- **Consumes:** `POST /api/onboarding/canvas` → `StarterCanvas` (Task 3), and the existing `selectCanvas(canvasId, { chat: { channelId, mode } })` in `App.tsx`. Check the `CanvasChatMode` value that opens a chat docked beside the board, and use it.
- **Produces `finishFirstDay(api, agentName, onFinished: (agentName: string, starter: StarterCanvas | null) => void)`.**
  - It saves step `done`, then calls `POST /canvas`. A failure gives `null`.
  - Every finish path uses it: Start chatting, Ask, "Help me plan my first week", Skip, and the "Finish setup" route back into onboarding. Closing the layer with × or Escape doesn't.
- **`finishedFirstDay(agentName, starter)`** keeps today's completion and refresh.
  - When `starter?.canvasId` is set, it selects that canvas with the main chat open.
  - Otherwise it opens the main chat as today.

- [ ] **Step 1: Write failing tests:**
  - `finishing builds the canvas and passes it on`.
  - `a failed canvas build still finishes and opens the chat`.
  - `skip also builds the canvas`.
  - In the App test, if there is one, `lands on the starter canvas with the main chat open`.
- [ ] **Step 2:** Run `npx vitest run apps/user-ui/src/first-day apps/user-ui/src/App` (whichever App tests exist) and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the Step 2 command and expect PASS. Run `npm run lint --workspace @nest/user-ui` and expect exit 0.
- [ ] **Step 5:** Commit `feat(onboarding): finish on a starter canvas with the agent's chats`.

### Task 6: Browser flow end to end

**Files:**
- Modify: `tests/browser/first-day.ts`

- [ ] **Step 1:** Update the desktop new-member flow.
  - After each app goes live, assert that a `First look` working chat exists for the member, and that a request mentioning the app was posted into it. Read this through the engine API with the test's helpers.
  - As the agent (`runnerHeaders`), post into the working chat:
    - a filler message;
    - an enveloped trello JSON object with a `chat`;
    - a gmail object with `chat: null`;
    - `agent.turn.completed` events naming each request.
  - Assert the cards show the headlines and that no filler or JSON text is visible.
- [ ] **Step 2:** Click "Start chatting" and assert all of the following:
  - The URL has `view=canvas&canvas=<id>`.
  - The canvas is named `Robin's canvas` (or the fixture's name).
  - Its area `Me & Robin-Agent` holds exactly 2 cards: the main chat and the trello finding chat.
  - The trello chat's first message is from the agent, with the opener text.
  - The working chat is gone.
  - Clicking again, or reloading, adds nothing.
- [ ] **Step 3: Add a late-finding variant.** Click "Start chatting" before the miro JSON arrives, post it, and reload. Assert the miro chat joins the canvas and the working chat is gone.
- [ ] **Step 4: Keep the mobile run and the reduced-motion checks passing.** Update the fixtures the old kickoff flow used.
- [ ] **Step 5:** Run `npm run test:ui:first-day` and expect `first-day browser checks passed`. Then run `npx vitest run apps/api apps/user-ui packages/schemas` and expect PASS.
- [ ] **Step 6:** Commit `test(onboarding): per-app JSON looks and the starter canvas end to end`.
