# First-day onboarding: First look and routines (Plan 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "See what <name> found" opens a third step that shows the agent's real findings as cards, with an "Ask anything" box and a "Teach <name> a habit" routines panel. The member moves to the chat only by acting on a card, asking something, or pressing "Start chatting".

**Architecture:** All in user-ui, plus product copy in `packages/schemas`. No new API routes. The step posts a fixed kickoff message to the agent's private channel (`POST /api/messages`). It polls `GET /api/events` for the agent's reply and renders each fenced `json-render` block as a finding card. Card actions go through the existing `JsonRenderView` ActionButton path. Routines are schedules created and deleted through the existing flows client (`apps/user-ui/src/canvas/flows-api.ts`). The panel is hidden when flows aren't available.

**Tech Stack:** React 18, `motion/react`, vitest with `renderToStaticMarkup`, Hono and the real engine for API and browser tests, Playwright browser script.

**Spec:** `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md`, sections "Entry and progress" (Progress, Finishing) and "Step 3: First look" (including Routines). Visual and motion rules carry over from `docs/superpowers/specs/2026-12-12-first-day-onboarding-motion-design.md`.

## Global Constraints

- Never edit `vendor/orgops`. Engine data goes over HTTP only.
- Styling uses the current Nest user-ui tokens and components (`first-day.css` patterns, `onboarding-primary`, `dashboard-action`). The prototype sets flow and copy, not look.
- **No invented data.** Finding cards come only from the agent's reply. Placeholders say what the agent is doing ("Looking through Gmail + Drive…"). They never show sample content.
- **Exact copy:**
  - Heading: `<name> already had a look around`
  - Ask box: `Or ask <name> anything…`
  - Panel title: `Teach <name> a habit`
  - Timeout line: `Still looking. I'll post what I find in our chat.`
  - Empty state: `Nothing plugged in yet, so nothing to look at`, with body `I can still help you write, plan and think. But I'm much more useful once I can see your inbox, cards and meetings.` and buttons `Plug something in` and `Help me plan my first week`.
  - Card done state: `✓ On it`
  - Dimmed routine: `needs <apps joined with " + ">`
- Every animation has a reduced-motion fallback. Animate only transform and opacity.
- No real member names, emails or hostnames in tracked files. Test data uses `robin@example.com` and the like.
- npm, not pnpm. Conventional commits with no AI trailers. Don't push. Don't symlink `node_modules`.
- The member's own feedback overrides the spec in one place. Pressing a card's action posts it (spec), shows `✓ On it` (spec), and **then hands over to the agent chat** after `ON_IT_HANDOVER_MS = 700`. ("I expect only after I click on a specific thing or 'start chat' to go to a chat.")

## Review Focus

1. **Reload or return on the first-look step.** A saved `first-look` step resumes on step 3 and reuses the kickoff already in the channel. It must not post a second kickoff. *Pinned in Task 3 (`latestKickoff`) and Task 6 (browser reload).*
2. **The agent replies with plain text, or with blocks that don't name a known app.** Unmatched blocks still render as cards (no logo). The plain text shows in the speech bubble. Placeholders don't spin forever: after `FIRST_LOOK_PATIENCE_MS` they switch to the timeout line. *Pinned in Task 3 (`firstLookFindings`) and Task 4 (view states).*
3. **A routine that is on but has since become blocked** (its app was disconnected or its ability unticked). It shows as on, with the "needs" line, and its switch still works so the member can turn it off. *Pinned in Task 2 (`routineRows`).*
4. **Flows unavailable** (canvas flag off: `/api/flows/availability` returns 404, or `enabled: false`). The routines panel is absent, not broken, and the rest of the step works. *Pinned in Task 5 (component and logic) and Task 6 (browser, default app config).*
5. **Double presses.** A routine switch is disabled while its request is in flight. A second press of "See what found", an action button or Ask can't post twice: kickoff ids are stable per mount, and the handover is guarded by FirstDay's `finishing` ref. *Pinned in Task 5 (pending switch) and Task 4 (stable kickoff id).*

---

## File Structure

- Create `packages/schemas/src/onboarding-first-look.ts`: product copy for step 3.
  - Exports `FIRST_LOOK_HEADING`, `firstLookKickoff`, `ONBOARDING_ROUTINES`, `routineHeading`, `routinePrompt`, `routineNeedsLabel`.
  - Exported from `packages/schemas/src/index.ts` next to `onboarding-apps`.
- Create `apps/user-ui/src/first-day/app-states-loader.ts`: `loadAppStates`, moved out of `ConnectStep.tsx` (with `allPages`) so steps 2 and 3 share it.
- Create `apps/user-ui/src/first-day/first-look-state.ts`: pure logic.
  - Kickoff lookup, reply parsing into findings, actions-only sub-spec.
  - Routine rows.
  - Constants `FIRST_LOOK_POLL_MS = 3000`, `FIRST_LOOK_PATIENCE_MS = 90_000`, `FIRST_LOOK_GIVE_UP_MS = 600_000`, `ON_IT_HANDOVER_MS = 700`.
- Create `apps/user-ui/src/first-day/FirstLookStep.tsx`: `FirstLookStepView` (pure, props in) and stateful `FirstLookStep` (posting, polling, handover).
- Create `apps/user-ui/src/first-day/RoutinesPanel.tsx`: `RoutinesPanelView` (pure) and stateful `RoutinesPanel` (availability, list, create, delete).
- Modify `apps/user-ui/src/first-day/FirstDay.tsx`: the third step, resume, save `first-look`, Back.
- Modify `apps/user-ui/src/first-day/ConnectStep.tsx`: use `loadAppStates`, and `onDone(states)`.
- Modify `apps/user-ui/src/first-day/LookPickers.tsx`: `SharedPortrait` `step` also accepts `"first-look"`.
- Modify `apps/user-ui/src/first-day/first-day.css`: step-3 layout and states.
- Tests, colocated:
  - `packages/schemas/src/onboarding-first-look.test.ts`
  - `apps/user-ui/src/first-day/first-look-state.test.ts`
  - `apps/user-ui/src/first-day/FirstLookStep.test.tsx`
  - `apps/user-ui/src/first-day/RoutinesPanel.test.tsx`
  - `apps/user-ui/src/first-day/FirstDay.test.tsx`
  - `apps/api/src/onboarding.test.ts` (the routine plumbing in a personal chat)
  - `tests/browser/first-day.ts`
- Docs, in the last task: `docs/SPEC.md` (onboarding section near `:3242-3270`), `docs/PERSONAL_AGENTS.md`, `docs/ROADMAP.md`.

---

### Task 1: Routine plumbing works in a personal agent's private chat (API de-risk)

Routines need a member to create and delete a schedule in their own personal agent's PRIVATE chat (`metadata.nestPersonalAgent`). That needs the agent to be a participant and Switchyard to be able to join. Nothing tests this yet. If it fails, stop and report: the rest of the plan's routine half depends on it.

**Files:**
- Test: `apps/api/src/onboarding.test.ts` (new `it` in the existing describe; build a second `createApp` with `canvasEnabled: true` and `switchyardWorkspaceRoot` in the test's temp dir if the shared one has the flag off)

**Interfaces:**
- Consumes: `POST /api/onboarding/agent` (existing), `POST /api/flows/schedules`, `GET /api/flows/schedules`, `DELETE /api/flows/schedules/:id?version=`.
- Produces: nothing new (a passing test, or a reported blocker).

- [ ] **Step 1: Write the test** `it("lets a member add and remove a routine schedule in their personal agent's chat")`:
  - create the personal agent;
  - POST `{ id: randomUUID(), channelId: setup.channelId, agent: setup.name, prompt: "Routine · Morning briefing\n\nTest prompt", rule: { kind: "weekdays", time: "09:00" }, timezone: "Europe/Sofia" }` and expect status 201;
  - GET the list and expect one schedule with `channelId === setup.channelId` and `prompt` starting with `"Routine · Morning briefing"`;
  - DELETE with its `version` and expect a 2xx;
  - GET again and expect none in that channel.
- [ ] **Step 2: Run it**: `npx vitest run apps/api/src/onboarding.test.ts -t "routine schedule"`. Expect PASS. Investigate any failure with superpowers:systematic-debugging; never patch vendor code. If the cause is engine-side, report it as a blocker with the failing status and body.
- [ ] **Step 3: Commit**: `test(onboarding): routines can live in a personal agent's chat`

---

### Task 2: Step-3 product copy, routines catalogue and routine rows

**Files:**
- Create: `packages/schemas/src/onboarding-first-look.ts`
- Modify: `packages/schemas/src/index.ts` (export it)
- Create: `apps/user-ui/src/first-day/first-look-state.ts` (routine part only in this task)
- Test: `packages/schemas/src/onboarding-first-look.test.ts`, `apps/user-ui/src/first-day/first-look-state.test.ts`

**Interfaces:**
- Produces (schemas):
  ```ts
  export const FIRST_LOOK_HEADING = "First look: what needs me in the next few days?";
  export function firstLookKickoff(apps: OnboardingApp[]): string; // first line is FIRST_LOOK_HEADING
  export type OnboardingRoutineId = "morning-briefing" | "after-call" | "friday-wrap" | "decision-watch";
  export type OnboardingRoutine = {
    id: OnboardingRoutineId; title: string; description: string;
    needs: { app: OnboardingAppId; ability: string }[];   // ability ids from ONBOARDING_APPS
    rule: ScheduleRule;                                    // from ./schedules
    instructions: string;                                  // prompt body after the heading
  };
  export const ONBOARDING_ROUTINES: readonly OnboardingRoutine[];
  export const routineHeading = (routine: OnboardingRoutine) => `Routine · ${routine.title}`;
  export const routinePrompt = (routine: OnboardingRoutine) => `${routineHeading(routine)}\n\n${routine.instructions}`;
  /** Which routine a schedule prompt belongs to (its first line), or null. */
  export function routineOfPrompt(prompt: string): OnboardingRoutineId | null;
  ```
- Produces (user-ui `first-look-state.ts`):
  ```ts
  export type RoutineRow = { routine: OnboardingRoutine; schedule: ScheduleView | null; blocked: string | null };
  export function routineRows(routines: readonly OnboardingRoutine[], states: AppStates, schedules: ScheduleView[], channelId: string): RoutineRow[];
  ```

**Pinned values.** The routine table is from the spec. The Fathom trigger is unconfirmed, and the spec allows an hourly schedule as the fallback, so **every routine is a schedule** in v1. This is my call: it also removes the dependency on the webhook secret.

| id | title | description | needs | rule |
|---|---|---|---|---|
| morning-briefing | Morning briefing in Slack | Every weekday at 9:00 in your own Slack DM: email waiting on you, cards due, yesterday's calls. | google:read-mail, slack:post | `{kind:"weekdays",time:"09:00"}` |
| after-call | After every call | Fathom action items go onto your Trello board. | fathom:actions, trello:create | `{kind:"interval",mins:60}` |
| friday-wrap | Friday wrap-up | What you shipped and what slipped, drafted for your lead in our chat. | trello:boards | `{kind:"weekly",days:[4],time:"16:00"}` |
| decision-watch | Decision watch | A ping before a Loomio poll closes. | loomio:read | `{kind:"daily",time:"09:00"}` |

Instructions: the builder writes them. Each must state the routine's limits from the spec:
- The briefing goes to the member's own Slack DM, covers only connected apps, and never promises meetings.
- After-call looks at meetings that ended since the last run, and does nothing when there are none.
- Friday wrap-up drafts in this chat only and sends nothing.
- Decision watch posts only when a poll closes within 48 hours.

`firstLookKickoff` names the given apps by `name` and asks the agent to:
- use read tools only;
- look for things that need the member in the next few days;
- reply with exactly one fenced `json-render` block per app, of this shape (spell it out in the prompt):
  ```json
  {"root":"finding","elements":{"finding":{"type":"Section","props":{"app":"<app id>","title":"<headline>","description":"<two short lines>"},"children":["act1"]},"act1":{"type":"ActionButton","props":{"label":"<next step>","action":{"name":"<verb>","params":{}}}}}}
  ```
  with at most two ActionButtons, and no SecretInput;
- say plainly in the card's title when an app has nothing worth mentioning, with no buttons.

The prompt lists each app as `<app id> (<name>)` so the agent can copy the id.

- [ ] **Step 1: Write the failing schema tests** in `onboarding-first-look.test.ts`:
  ```ts
  it("asks for one json-render card per connected app, read-only", () => {
    const text = firstLookKickoff(ONBOARDING_APPS.filter(a => a.id === "google" || a.id === "trello"));
    expect(text.split("\n")[0]).toBe(FIRST_LOOK_HEADING);
    expect(text).toContain("google (Gmail + Drive)"); expect(text).toContain("trello (Trello)");
    expect(text).not.toContain("slack (Slack)");
    expect(text).toMatch(/read tools only/i); expect(text).toContain("```json-render");
  });
  it("names only abilities that exist and rules the schedule API accepts", () => {
    for (const r of ONBOARDING_ROUTINES) {
      expect(ScheduleRuleSchema.safeParse(r.rule).success).toBe(true);
      for (const n of r.needs) expect(ONBOARDING_APPS.find(a => a.id === n.app)!.abilities.some(b => b.id === n.ability)).toBe(true);
      expect(routineOfPrompt(routinePrompt(r))).toBe(r.id);
      expect(routinePrompt(r).length).toBeLessThanOrEqual(MAX_SCHEDULE_PROMPT);
    }
    expect(routineOfPrompt("Something else\nRoutine · Friday wrap-up")).toBeNull();
  });
  ```
- [ ] **Step 2: Write the failing `routineRows` tests** in `first-look-state.test.ts`. Build states with `appStates` as `ConnectStep.test.tsx` does, and a minimal `ScheduleView` factory.
  ```ts
  it("dims a routine whose apps aren't live, naming them", () => {
    // only Trello live
    expect(rows.find(r => r.routine.id === "morning-briefing")!.blocked).toBe("needs Gmail + Drive + Slack");
    expect(rows.find(r => r.routine.id === "friday-wrap")!.blocked).toBeNull();
  });
  it("names the unticked ability when the apps are live", () => {
    // Gmail+Drive and Slack live, Slack granted without SLACK_SEND_MESSAGE
    expect(rows.find(r => r.routine.id === "morning-briefing")!.blocked).toBe("needs Slack: Post as you");
  });
  it("finds a routine's schedule in this chat only, and keeps it on when blocked", () => {
    // schedule with routinePrompt(friday) in channel "c1" and another in "c2"; Trello not live
    const row = routineRows(ONBOARDING_ROUTINES, states, schedules, "c1").find(r => r.routine.id === "friday-wrap")!;
    expect(row.schedule?.channelId).toBe("c1"); expect(row.blocked).toBe("needs Trello");
  });
  ```
- [ ] **Step 3: Run them**: `npx vitest run packages/schemas/src/onboarding-first-look.test.ts apps/user-ui/src/first-day/first-look-state.test.ts`. Expect FAIL (missing modules).
- [ ] **Step 4: Implement** the schema module and `routineRows`.
  - `blocked` checks apps first: an app whose state isn't `"live"` contributes its `name`.
  - Then it checks abilities: `grantedAbilities(app, status)` (from `connect-state.ts`) must include the ability id, else `needs <App name>: <ability label>`.
- [ ] **Step 5: Run the tests again.** Expect PASS. Then `npm run lint`.
- [ ] **Step 6: Commit**: `feat(onboarding): first-look kickoff and routine catalogue`

---

### Task 3: Reading the agent's reply

**Files:**
- Modify: `apps/user-ui/src/first-day/first-look-state.ts`
- Test: `apps/user-ui/src/first-day/first-look-state.test.ts`

**Interfaces:**
- Consumes: `EventRow` (`apps/user-ui/src/types.ts`); `splitJsonRender`, `parseJsonRender`, `elementProps`, `childIds` and the `JsonRenderSpec` type (`apps/user-ui/src/chat/json-render.ts`); `FIRST_LOOK_HEADING`.
- Produces:
  ```ts
  export type FirstLookFinding = { key: string; messageId: string; app: OnboardingAppId | null; title: string; description: string; actions: JsonRenderSpec | null };
  export type FirstLookReply = { findings: FirstLookFinding[]; note: string | null; replied: boolean };
  /** The newest kickoff message (a human message whose first line is FIRST_LOOK_HEADING), or null. */
  export function latestKickoff(events: EventRow[]): EventRow | null;
  export function firstLookFindings(events: EventRow[], agentName: string, after: number, apps: OnboardingApp[]): FirstLookReply;
  /** The block's ActionButton children under a synthetic untitled Page root, or null when it has none. */
  export function actionsOnly(spec: JsonRenderSpec): JsonRenderSpec | null;
  ```

Rules:
- Only `message.created` events whose `source` is `agent:<agentName>`, with `createdAt > after`, oldest first.
- Each json-render part with a valid parse becomes one finding (`key = messageId + ":" + index`).
- The root's `app` prop matches an app when it equals the app id, one of its `toolkits`, or its `name`, case-insensitively. Otherwise `app` is null.
- A later finding for the same app replaces the earlier one.
- `note` is the newest agent text part (trimmed, at most 280 chars, ellipsis when cut), or null.
- `replied` is true once any agent message has arrived.
- The ActionButton root id for `actionsOnly` is `"__first_look_actions"`.

- [ ] **Step 1: Write the failing tests:**
  - `it("reuses the newest kickoff and ignores other messages")`: two kickoffs, newest wins; a human message without the heading is ignored.
  - `it("turns each json-render block into a card for its app")`: one agent message with blocks for `gmail` (matches `google`) and `Trello`. Expect `findings.map(f => f.app)` to equal `["google", "trello"]`; titles and descriptions come from props.
  - `it("keeps unmatched blocks and plain text")`: a block with `app: "notion"` gives `app: null`. A message `"On it — give me a minute."` gives `note` equal to that text and `replied` true with no findings.
  - `it("ignores messages before the kickoff and from other authors")`.
  - `it("keeps only the action buttons for the card body")`: `actionsOnly` of a block with a Question and two ActionButtons has exactly the two ActionButton children under `"__first_look_actions"`. A block with no buttons gives null.
- [ ] **Step 2: Run them**: `npx vitest run apps/user-ui/src/first-day/first-look-state.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run again.** Expect PASS.
- [ ] **Step 5: Commit**: `feat(onboarding): read the first-look reply into cards`

---

### Task 4: The First look step (view and behaviour) wired into FirstDay

**Files:**
- Create: `apps/user-ui/src/first-day/app-states-loader.ts` (move `allPages` and the toolkits/connections/grants load out of `ConnectStep.load`)
- Create: `apps/user-ui/src/first-day/FirstLookStep.tsx`
- Modify: `ConnectStep.tsx`, `FirstDay.tsx`, `LookPickers.tsx`, `first-day.css`
- Test: `apps/user-ui/src/first-day/FirstLookStep.test.tsx`, `apps/user-ui/src/first-day/FirstDay.test.tsx`

**Interfaces:**
- Consumes: Task 2 and Task 3 exports; `JsonRenderView` and `createActionSender` (`apps/user-ui/src/chat/JsonRenderBlock.tsx`); `IntegrationLogo` (as `ConnectStep` uses it); `SharedPortrait`.
- Produces:
  ```ts
  // app-states-loader.ts
  export async function loadAppStates(apps: OnboardingApp[], agentName: string, api?: typeof apiJson): Promise<AppStates>;
  // ConnectStep: onDone now receives the states it last loaded
  onDone: (states: AppStates) => void;
  // FirstDay.tsx
  export type FirstDayStep = "personalise" | "connect" | "first-look";
  export function firstDayStep(state: OnboardingState): FirstDayStep; // saved "first-look" + setup complete → "first-look"
  // FirstLookStep.tsx
  export type FirstLookStepViewProps = {
    agentName: string; character: AgentCharacter; color: AgentColor | null; channelId: string;
    live: OnboardingApp[]; reply: FirstLookReply; patient: boolean;           // patient: past FIRST_LOOK_PATIENCE_MS
    doneKeys: ReadonlySet<string>; error: string | null; busy: boolean;
    routines: ReactNode;                                                       // the panel from Task 5, or null
    send: ReturnType<typeof createActionSender>;
    onAsk: (text: string) => void; onPlan: () => void; onPlugIn: () => void; onBack: () => void; onChat: () => void;
  };
  export function FirstLookStepView(props: FirstLookStepViewProps): JSX.Element;
  export function FirstLookStep(props: { agentName: string; character: AgentCharacter; color: AgentColor | null; channelId: string;
    appIds: OnboardingAppId[]; kickoff: "new" | "resume"; onBack: () => void; onChat: () => void }): JSX.Element;
  ```

Behaviour of `FirstLookStep`:
- **On mount:** `loadAppStates`. The live apps are those in state `"live"`.
- **Kickoff:**
  - No live apps: post nothing.
  - `kickoff: "resume"`: fetch `/api/events?channelId=…&type=message.created&order=desc&limit=50` and use `latestKickoff`; post only if none is found.
  - `kickoff: "new"`: always post.
  - Post with `POST /api/messages` `{ id, channelId, text: firstLookKickoff(live), targetAgentName: agentName }`. The `id` comes from a `useRef(crypto.randomUUID())`, so a retry or StrictMode re-run is idempotent.
  - `after` is the kickoff's `createdAt`.
- **Polling:**
  - Every `FIRST_LOOK_POLL_MS`, the same events query feeds `firstLookFindings`.
  - It stops once every live app has a finding, or after `FIRST_LOOK_GIVE_UP_MS`.
  - `patient` turns true at `FIRST_LOOK_PATIENCE_MS` after the kickoff.
  - Timers are cleared on unmount.
- **Card actions:**
  - `send` wraps `createActionSender()`. On `status: "sent"` it adds the card key to `doneKeys` and calls `onChat` after `ON_IT_HANDOVER_MS`.
  - A failed send leaves the card as it is (JsonRenderView shows the error).
- **Ask:** `onAsk(text)` posts the text (trimmed, non-empty) the same way as the kickoff, with a fresh id, then calls `onChat`. While it posts, `busy` disables the box. A failure shows `error` and stays.
- **Plan:** `onPlan` posts `Help me plan my first week.`, then calls `onChat`.
- **Plug in:** `onPlugIn` calls `onBack`.

`FirstLookStepView` renders:
- **Header:** `SharedPortrait step="first-look"` at 72 px; a kicker line `While you were plugging in…`; the `h1` heading `<name> already had a look around` (`tabIndex={-1}`, like the other steps' headings); and `reply.note` in the speech bubble style when present.
- **Left column, cards in this order:**
  - one card per live app: its finding, or a placeholder;
  - then the unmatched findings;
  - with no live apps, the empty-state card only.
- **Card contents:**
  - **Finding card:** `IntegrationLogo` for the app's first toolkit (none when `app` is null), then `title` and `description`. Then either `<JsonRenderView spec={actions} agent={agentName} channelId={channelId} messageId={finding.messageId} send={send} />`, or `✓ On it` when its key is in `doneKeys`.
  - **Placeholder:** `Looking through <app name>…` with a shimmer, or the timeout line when `patient`.
- **Ask:** a labelled form under the cards: input placeholder `Or ask <name> anything…`, and an `Ask` button.
- **Right column:** `routines`.
- **Footer:** `← Back` (same `first-day-back` style) and the primary `Start chatting with <name> →` (`onChat`).
- **Mobile (≤720 px):** a single column with the routines panel after the cards.
- **Motion:** cards enter with the existing `first-day-card-in` cascade. The shimmer is an opacity pulse. Both are off under reduced motion.

FirstDay wiring:
- `ConnectStep onDone={states => …}` saves `"first-look"` with `saveFirstDayStep`, then `setStep("first-look")` with `kickoff: "new"`. A failed save still moves on, and the step stays `connect` on the server.
- The initial step from `firstDayStep` gives `kickoff: "resume"`.
- `onChat` calls the existing `finish(setup.name)`, so it saves done and opens the agent chat; the `finishing` ref guards it.
- `onBack` goes to `"connect"` without saving.
- "Skip for now" on step 2 is unchanged.
- `startAt="connect"` still opens on step 2.
- `shown` covers the three steps.

- [ ] **Step 1: Write the failing view tests** in `FirstLookStep.test.tsx`, with `renderToStaticMarkup` and a no-op `send`:
  - `it("shows a placeholder per live app until its card arrives")`: live google and trello; a reply with a trello finding. Expect `Looking through Gmail + Drive…`, the trello title, and no `Looking through Trello…`.
  - `it("says it is still looking once patience runs out")`: `patient: true` shows the timeout line instead of placeholders.
  - `it("shows the empty state with nothing live")`: both buttons. No `Looking through`, and no ask placeholder is required.
  - `it("marks an acted-on card")`: a finding key in `doneKeys` gives `✓ On it`, and that card has no buttons.
  - `it("renders the routines slot and the chat button")`: contains `Start chatting with Robin-Agent` and the passed routines node's text.
- [ ] **Step 2: Write the failing FirstDay tests** in `FirstDay.test.tsx`:
  - `firstDayStep` of a state with saved step `"first-look"` and a complete setup is `"first-look"`.
  - With an incomplete setup it is `"personalise"`.
- [ ] **Step 3: Run them**: `npx vitest run apps/user-ui/src/first-day`. Expect the new tests to FAIL.
- [ ] **Step 4: Implement** the loader move, `FirstLookStepView`, `FirstLookStep`, and the FirstDay, ConnectStep and LookPickers changes, plus the CSS. Pass `routines={null}` until Task 5.
- [ ] **Step 5: Run** `npx vitest run apps/user-ui/src/first-day apps/user-ui/src/components` and `npm run lint`. Expect PASS.
- [ ] **Step 6: Commit**: `feat(onboarding): show what the agent found before the chat`

---

### Task 5: Routines panel

**Files:**
- Create: `apps/user-ui/src/first-day/RoutinesPanel.tsx`
- Modify: `FirstLookStep.tsx` (render `<RoutinesPanel …/>` into the `routines` slot), `first-day.css`
- Test: `apps/user-ui/src/first-day/RoutinesPanel.test.tsx`

**Interfaces:**
- Consumes: `getAvailability`, `getSchedules`, `createSchedule` and `deleteSchedule` (`apps/user-ui/src/canvas/flows-api.ts`); `routineRows`, `routinePrompt`, `ONBOARDING_ROUTINES`; the `AppStates` already loaded by `FirstLookStep` (pass it in; don't load twice).
- Produces:
  ```ts
  export type RoutinesPanelViewProps = { agentName: string; rows: RoutineRow[]; pending: ReadonlySet<OnboardingRoutineId>; error: string | null;
    onToggle: (row: RoutineRow) => void };
  export function RoutinesPanelView(props: RoutinesPanelViewProps): JSX.Element;
  export function RoutinesPanel(props: { agentName: string; channelId: string; states: AppStates }): JSX.Element | null;
  ```

Behaviour:
- **Availability:**
  - `getAvailability()` throwing (404 when the canvas flag is off), or `enabled: false`, renders `null`.
  - While loading, render `null` too, so the column doesn't flash.
- **Rows:** `routineRows(ONBOARDING_ROUTINES, states, (await getSchedules()).schedules, channelId)`.
- **Switch on:** `createSchedule({ id: crypto.randomUUID(), channelId, agent: agentName, prompt: routinePrompt(routine), rule: routine.rule, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })`.
- **Switch off:** `deleteSchedule(schedule.id, schedule.version)`.
- **After either:** re-read the list, so the panel reflects the server.
- **While a toggle is in flight:** its id is in `pending`, and its switch is disabled.
- **Errors:** a failure keeps the row as the server has it and shows a one-line `error` (use `flowError(error, "Couldn't change this routine. Try again.")`).
- **View:**
  - Title `Teach <name> a habit`, and the line `Things that happen on their own, in our chat.`
  - Each row has its title, its description, and (when blocked) the `needs …` line.
  - The switch is a `button role="switch" aria-checked`, labelled with the routine title.
  - A blocked row is dimmed. Its switch is disabled unless the routine is on.
  - The switch uses the agent colour (`--agent`) when on, and animates its knob with transform (none under reduced motion).

- [ ] **Step 1: Write the failing tests** with `renderToStaticMarkup`:
  - `it("dims a blocked routine and disables its switch")`: `aria-disabled` or `disabled` on that switch, plus the `needs Gmail + Drive + Slack` text.
  - `it("lets a blocked routine that is on be switched off")`: a row with a schedule and `blocked` set renders `aria-checked="true"` and is not disabled.
  - `it("disables a switch while its change is pending")`.
  - `it("shows the error line")`.
- [ ] **Step 2: Run them**: `npx vitest run apps/user-ui/src/first-day/RoutinesPanel.test.tsx`. Expect FAIL.
- [ ] **Step 3: Implement** `RoutinesPanel` and wire it into `FirstLookStep`.
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src/first-day` and `npm run lint`. Expect PASS.
- [ ] **Step 5: Commit**: `feat(onboarding): teach your agent a habit from the first look`

---

### Task 6: Browser coverage, docs, and the whole-branch check

**Files:**
- Modify: `tests/browser/first-day.ts`
- Modify: `docs/SPEC.md`, `docs/PERSONAL_AGENTS.md`, `docs/ROADMAP.md`

**Interfaces:**
- Consumes: the gateway's `/api/events` with the runner token (`x-nest-runner-token: test-runner`) to post the agent's reply, as `tests/browser/chat.ts:29` does.

Browser assertions (desktop and mobile, where the script already runs both). Turn on `canvasEnabled: true` and `switchyardWorkspaceRoot: join(dir, "switchyard")` in the script's `createApp`. If that breaks earlier assertions, keep a second app instance only for the routines checks.

The new-member run, after `4-connected` (Gmail + Drive and Trello live):

1. Press `See what <name> found`.
   - Assert the heading `<name> already had a look around` is visible.
   - Assert `/api/onboarding` reports `flow.step === "first-look"`.
   - Assert the page is still the first-day flow, not a chat.
   - Assert placeholders `Looking through Gmail + Drive…` and `Looking through Trello…` are visible.
2. Read the kickoff from `/api/events` (a human message whose first line is the heading).
   - Assert exactly one kickoff.
   - Reload the page. Assert the flow resumes on step 3, and there is still exactly one kickoff.
3. Post an agent `message.created` as `agent:<name>` with two `json-render` blocks (`app: "gmail"` with one ActionButton, `app: "trello"` with none).
   - Assert both titles replace their placeholders within `FIRST_LOOK_POLL_MS * 2 + 1000`.
   - Capture `5-first-look`.
4. Routines (desktop):
   - Switch on `Friday wrap-up`. Assert `GET /api/flows/schedules` holds a schedule in the personal channel whose prompt starts with `Routine · Friday wrap-up`.
   - Reload. Assert the switch reads on.
   - Switch it off. Assert the schedule is gone.
   - Assert `Morning briefing in Slack` shows `needs Slack` (Gmail + Drive is live, so Slack is the only missing app).
5. Press the Gmail card's action button.
   - Assert `✓ On it`.
   - Assert the agent chat opens (the existing chat assertion used after finishing).
   - Assert the action message reached the channel as a reply to the agent's message.
   - Assert `/api/onboarding` reports `done`.
6. Reduced-motion run: step 3 renders with no running finite animations (`__still()` immediately).

A second member, or the existing appearance-mode member, with nothing connected: `See what … found` shows the empty-state card, and no kickoff is posted.

With the default app config (canvas off), on the existing run that checks the layer: step 3 has no routines panel (`Teach … a habit` absent).

Docs:
- `docs/SPEC.md`, onboarding section: step 3. Cover:
  - the kickoff in the private channel (fixed prompt, read-only, json-render cards);
  - resume reusing the latest kickoff;
  - the poll interval, patience and give-up times;
  - card actions handing over to the chat;
  - routines as schedules marked by a `Routine · <title>` first line, hidden without flows;
  - "after every call" as an hourly schedule.
- `docs/PERSONAL_AGENTS.md`: the member path now ends on the first look. Routines need the canvas flag and a working Switchyard agent.
- `docs/ROADMAP.md`: mark the first-look and routines entries built. Keep the Fathom trigger as a follow-up: "switch After every call to Composio's Fathom trigger once one exists".

- [ ] **Step 1: Add the browser assertions above.**
- [ ] **Step 2: Run** `npm run test:ui:first-day` twice. Expect both runs to finish with no `AssertionError`. Look at `5-first-look` desktop, mobile and dark-theme captures, and check them against the Global Constraints copy.
- [ ] **Step 3: Update the docs.**
- [ ] **Step 4: Run** `npx vitest run apps/user-ui/src packages/schemas/src`, `npx vitest run apps/api/src/onboarding.test.ts`, `npm run lint` and `npm run build`. Expect all to pass. Report `npm test` timeouts under load separately; re-run the affected files alone.
- [ ] **Step 5: Commit**: `feat(onboarding): cover the first look end to end and document it`

---

## Calls made here (check these)

- **Card actions hand over to the chat** after showing `✓ On it`, because you asked for that. The spec had the step stay put.
- **All four routines are schedules.** "After every call" runs hourly, because the Fathom trigger is unconfirmed and the spec allows this fallback. Routines therefore need the canvas flag but not the webhook secret.
- **No new API or migration.**
  - The kickoff is found again by its fixed first line in the private channel, which only the member and the agent use.
  - Routines are recognised by their schedule prompt's first line.
- The step **polls every 3 s**, says "Still looking" after 90 s, and stops polling after 10 minutes. The reply still lands in the chat.
- **The agent learns the card format from the kickoff prompt itself.** The personal agent has no json-render skill enabled, and adding one would change every personal agent.
