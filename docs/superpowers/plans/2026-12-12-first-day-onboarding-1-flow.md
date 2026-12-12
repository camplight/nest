# First-day onboarding, plan 1 of 3: entry, personalise, connect

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New Camplight members land in a full-screen first-day flow. They
personalise their auto-suggested personal agent (name, mascot, colour), then
connect Gmail + Drive, Slack, Trello, Miro, Fathom and Loomio with sensible
default abilities in one action per app.

**Architecture:** Nest-only. There is a new product migration for onboarding
progress, agent colour and launch time. `/api/onboarding` gains eligibility,
progress and colour. A shared ability catalogue in `@nest/schemas` maps
plain-language abilities to exact Composio tool slugs. A new
`apps/user-ui/src/first-day/` view replaces the workspace for eligible members.
Grants and app access use the existing integrations routes unchanged:
`PUT /api/integrations/agents/:name/grants/:id` plus `autoEnableAppAccess`.
The engine (`vendor/orgops`) is untouched.

**Tech Stack:** TypeScript, Hono, better-sqlite3 product DB, Zod, React 18 with
Vite, Vitest (colocated), Playwright browser scripts in `tests/browser`.

**Spec:** `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md`.
The prototype at `~/prototypes/nest-onboarding/claude-v1/index.html` sets flow
and copy only. Styling follows the current Nest user-ui.

Plans 2 (first look and routines) and 3 (app access renewal) follow. Until plan
2 lands, "See what <name> found" finishes onboarding and opens the agent's
private chat (Task 6).

## Global Constraints

- Never edit `vendor/orgops`. Reach engine data only through `@nest/orgops-client`.
- Use npm, not pnpm. Tests are colocated Vitest files. Browser scripts run with `node --import tsx tests/browser/<file>`.
- Product DB changes go in a new numbered migration: `packages/db/migrations/025_first_day_onboarding.sql`.
- The flow is per instance. It is on only when `NEST_ONBOARDING_APPS` is a non-empty, comma-separated list of the app ids `google,slack,trello,miro,fathom,loomio`. Unset means today's behaviour, everywhere.
- Copy never mentions approvals: no "asks you first" anywhere (spec: *Write actions (decided)*).
- Styling uses existing user-ui tokens and components (`styles.css`, `agents.css`, `onboarding.css`, `components/*`). Do not import the prototype's CSS, dark full-bleed stage or fonts.
- Agent names follow `PersonalAgentSchema`: `^[A-Za-z][A-Za-z0-9_-]{2,47}$`. Engine agents can't be renamed.
- The six colours, exactly: `lime #91d767` "Leaf green", `sky #59b6e8` "Sky blue", `coral #ff7354` "Warm coral", `violet #a98af5` "Violet", `sun #e4ef5a` "Sun yellow", `pearl #e5ebe8` "Pearl".
- Conventional commits. No AI attribution trailers. No push and no PR until the person has tried the flow locally.
- A sidebar redesign (`docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md`) is planned in parallel and strips the top bar. Add no new top-bar buttons: setup entries are the sidebar `SetupCard` and account-menu items only. Whichever change lands second rebases onto the other.
- Never log or render credentials. No values in URLs other than the provider's own redirect.

## Review Focus

1. **A provider sign-in that is cancelled or denied** returns without `status=success`. The card stays unconnected with "Sign-in was cancelled. Try again." Nothing is saved. *Test: Task 5, `readProviderReturn` cases.*
2. **Returning from a provider with the pending note gone** (new tab, cleared storage). The step still notices any ACTIVE connection of a flow app that has no grants yet, and opens its sheet to confirm abilities instead of showing it as live with zero tools. *Test: Task 5, `appStates` "connected-ungranted".*
3. **The name is taken between the check and Continue.** POST returns 409. Step 1 shows the message inline with a fresh suggestion and creates no second reservation. *Test: Task 2, the "name race" API test.*
4. **The runner goes offline after the page loaded.** Continue returns 503. Step 1 shows the message with Retry and stays on step 1. A later retry succeeds through the existing reservation logic. *Test: Task 2, the "offline runner" API test.*
5. **A member who already has a personal agent** (an existing member using Finish setup, or a new member who used the old Agents path). Step 1 opens in appearance mode: the name is read-only, mascot and colour start from the current icon, and Continue changes only the appearance and never tries to create a second agent. *Tests: Task 2, "a member with an existing agent starts at personalise and can restyle it"; Task 4, "appearance mode keeps the name and the current look".*

---

### Task 1: Shared catalogue — colours, icon codec, onboarding types, abilities

**Files:**
- Modify: `packages/schemas/src/onboarding.ts`
- Create: `packages/schemas/src/onboarding-apps.ts`
- Modify: `packages/schemas/src/index.ts` (export the new file)
- Test: `packages/schemas/src/onboarding-apps.test.ts`

**Interfaces:**
- Produces, in `onboarding.ts`:
  - `AgentColorSchema = z.enum(["lime","sky","coral","violet","sun","pearl"])` and `type AgentColor`.
  - `AGENT_COLORS: readonly {id: AgentColor; hex: string; label: string}[]`, holding the six values in Global Constraints.
  - `PersonalAgentSchema` gains `color: AgentColorSchema.optional()` (final-review ruling: no default, so a request without a colour stores NULL and keeps the plain mascot icon).
  - `PersonalAgentSetup` gains `color: AgentColor | null`.
  - `agentIcon(character: AgentCharacter, color: AgentColor | null): string` returns `"puff:lime"`, or `"puff"` when the colour is null.
  - `parseAgentIcon(icon: string | null | undefined): {character: AgentCharacter; color: AgentColor | null} | null`.
  - `OnboardingStepSchema = z.enum(["personalise","connect","first-look","done"])` and `type OnboardingStep`.
  - `OnboardingState` gains `flow: {eligible: boolean; offerFinish: boolean; step: OnboardingStep; apps: OnboardingAppId[]} | null`, where `null` means the instance has the flow off. `eligible` means the full-screen takeover for new members. `offerFinish` means the "Finish setup" button for existing members. They are never both true.
- Produces, in `onboarding-apps.ts`:
  - `type OnboardingAppId = "google"|"slack"|"trello"|"miro"|"fathom"|"loomio"`.
  - `type OnboardingAbility = {id: string; label: string; chip: string; toolkit: string; tools: string[]}`.
  - `type OnboardingApp = {id: OnboardingAppId; name: string; subtitle: string; toolkits: string[]; weight: number; connectedLine: string; abilities: OnboardingAbility[]}`.
  - `ONBOARDING_APPS: readonly OnboardingApp[]`, in the order google, slack, trello, miro, fathom, loomio.
  - `onboardingAppsFromEnv(value: string | undefined): OnboardingAppId[]`. It keeps known ids in catalogue order, drops unknown ids and duplicates, and returns `[]` when the value is unset or empty.
  - `toolsForAbilities(app: OnboardingApp, toolkit: string, abilityIds: string[]): string[]`. It returns the de-duplicated union of the ticked abilities' tools for that toolkit.
  - `abilitiesForTools(app: OnboardingApp, toolkit: string, tools: string[]): string[]`. It returns the ids of abilities on that toolkit whose tools are all granted.

The catalogue values are pinned. Tool slugs were checked against the live
Composio catalogue on 2026-12-12:

| app | name / subtitle | weight | ability id → label (chip) → toolkit: tools |
|---|---|---|---|
| google | "Gmail + Drive" / "One Google sign-in" | 2 | `read-mail` → Search & read your email (reads email) → gmail: GMAIL_FETCH_EMAILS, GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID, GMAIL_FETCH_MESSAGE_BY_THREAD_ID, GMAIL_LIST_THREADS · `draft-mail` → Draft replies (drafts replies) → gmail: GMAIL_CREATE_EMAIL_DRAFT, GMAIL_LIST_DRAFTS · `send-mail` → Send email (sends email) → gmail: GMAIL_SEND_EMAIL, GMAIL_REPLY_TO_THREAD, GMAIL_SEND_DRAFT · `read-drive` → Find & read Docs and Sheets (finds docs) → googledrive: GOOGLEDRIVE_FIND_FILE, GOOGLEDRIVE_LIST_FILES, GOOGLEDRIVE_GET_FILE_METADATA, GOOGLEDRIVE_PARSE_FILE, GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE, GOOGLEDRIVE_GET_DOCUMENT, GOOGLEDRIVE_GET_SPREADSHEET_VALUES · `create-drive` → Create files (creates files) → googledrive: GOOGLEDRIVE_CREATE_FILE_FROM_TEXT, GOOGLEDRIVE_CREATE_FOLDER |
| slack | "Slack" / "Messages & channels" | 1 | `search` → Search messages (searches Slack) → slack: SLACK_SEARCH_MESSAGES · `read` → Read channels & DMs (catches up on channels) → slack: SLACK_LIST_CONVERSATIONS, SLACK_FETCH_CONVERSATION_HISTORY, SLACK_FIND_CHANNELS, SLACK_FIND_USERS · `threads` → Summarise threads (summarises threads) → slack: SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION · `post` → Post as you (posts as you) → slack: SLACK_SEND_MESSAGE, SLACK_OPEN_DM |
| trello | "Trello" / "Boards & cards" | 1 | `boards` → Read your boards (tracks your cards) → trello: TRELLO_GET_MEMBERS_ME_BOARDS, TRELLO_GET_BOARDS_LISTS_BY_ID_BOARD, TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD, TRELLO_GET_CARDS_BY_ID_CARD · `mine` → Find cards assigned to you (finds your cards) → trello: TRELLO_GET_MEMBERS_ME, TRELLO_GET_MEMBERS_CARDS_BY_ID_MEMBER · `create` → Create cards (creates cards) → trello: TRELLO_ADD_CARDS · `move` → Move or archive cards (moves cards) → trello: TRELLO_UPDATE_CARDS_ID_LIST_BY_ID_CARD, TRELLO_UPDATE_CARDS_CLOSED_BY_ID_CARD |
| miro | "Miro" / "Whiteboards" | 1 | `read` → Read boards (reads whiteboards) → miro: MIRO_GET_BOARDS, MIRO_GET_SPECIFIC_BOARD, MIRO_GET_BOARD_ITEMS, MIRO_GET_ITEMS_WITHIN_FRAME · `add` → Add stickies & frames (adds stickies) → miro: MIRO_CREATE_STICKY_NOTE_ITEM, MIRO_CREATE_FRAME_ITEM · `edit` → Edit existing items (edits boards) → miro: MIRO_UPDATE_STICKY_NOTE_ITEM, MIRO_UPDATE_ITEM_POSITION_OR_PARENT |
| fathom | "Fathom" / "Meeting recordings" | 1 | `summaries` → Read meeting summaries (remembers meetings) → fathom: FATHOM_LIST_MEETINGS, FATHOM_GET_RECORDING_SUMMARY · `transcripts` → Search transcripts (searches transcripts) → fathom: FATHOM_LIST_MEETINGS, FATHOM_GET_RECORDING_TRANSCRIPT · `actions` → Pull out action items (finds action items) → fathom: FATHOM_LIST_MEETINGS, FATHOM_GET_RECORDING_SUMMARY |
| loomio | "Loomio" / "Team decisions" | 1 | `read` → Read groups & polls (follows decisions) → loomio: LOOMIO_LIST_GROUPS, LOOMIO_SHOW_GROUP, LOOMIO_LIST_POLLS, LOOMIO_SHOW_POLL |

`connectedLine` is fixed copy that can't claim anything about the member's data:
- google: "Your inbox and Drive! I can read, draft and find documents now."
- slack: "Slack! I can catch you up on any channel now."
- trello: "Found my way into Trello. I can see what's on your boards."
- miro: "Miro boards are like snacks to me."
- fathom: "I can remember your meetings now."
- loomio: "I can follow team decisions now."

- [ ] **Step 1: Write the failing tests**

```ts
// packages/schemas/src/onboarding-apps.test.ts
import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, onboardingAppsFromEnv, toolsForAbilities, abilitiesForTools } from "./onboarding-apps";
import { agentIcon, parseAgentIcon, PersonalAgentSchema, AGENT_COLORS } from "./onboarding";

describe("onboarding app catalogue", () => {
  it("lists the six apps in order, with Google weighing two", () => {
    expect(ONBOARDING_APPS.map(a => a.id)).toEqual(["google","slack","trello","miro","fathom","loomio"]);
    expect(ONBOARDING_APPS.reduce((n, a) => n + a.weight, 0)).toBe(7);
    expect(ONBOARDING_APPS.find(a => a.id === "google")!.toolkits).toEqual(["gmail","googledrive"]);
  });
  it("never promises approvals in any copy", () => {
    expect(JSON.stringify(ONBOARDING_APPS)).not.toMatch(/ask(s)? you first/i);
  });
  it("keeps every ability on one of its app's toolkits with toolkit-prefixed slugs", () => {
    for (const app of ONBOARDING_APPS) for (const ability of app.abilities) {
      expect(app.toolkits).toContain(ability.toolkit);
      for (const tool of ability.tools) expect(tool.startsWith(ability.toolkit.toUpperCase() + "_")).toBe(true);
    }
  });
  it("parses the env list in catalogue order and ignores unknown ids", () => {
    expect(onboardingAppsFromEnv(" loomio,google,nope,google ")).toEqual(["google","loomio"]);
    expect(onboardingAppsFromEnv(undefined)).toEqual([]);
    expect(onboardingAppsFromEnv("")).toEqual([]);
  });
  it("maps ticked abilities to a de-duplicated tool list per toolkit and back", () => {
    const fathom = ONBOARDING_APPS.find(a => a.id === "fathom")!;
    expect(toolsForAbilities(fathom, "fathom", ["summaries","actions"])).toEqual(["FATHOM_LIST_MEETINGS","FATHOM_GET_RECORDING_SUMMARY"]);
    const google = ONBOARDING_APPS.find(a => a.id === "google")!;
    expect(toolsForAbilities(google, "googledrive", ["read-mail","create-drive"])).toEqual(["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT","GOOGLEDRIVE_CREATE_FOLDER"]);
    expect(abilitiesForTools(google, "gmail", ["GMAIL_CREATE_EMAIL_DRAFT","GMAIL_LIST_DRAFTS","GMAIL_SEND_EMAIL"])).toEqual(["draft-mail"]);
  });
});

describe("agent icon and colour", () => {
  it("round-trips character and colour through the engine icon", () => {
    expect(agentIcon("pom", "violet")).toBe("pom:violet");
    expect(agentIcon("pom", null)).toBe("pom");
    expect(parseAgentIcon("pom:violet")).toEqual({ character: "pom", color: "violet" });
    expect(parseAgentIcon("moss")).toEqual({ character: "moss", color: null });
    for (const bad of ["dragon", "pom:plaid", "", null, undefined]) expect(parseAgentIcon(bad)).toBeNull();
  });
  it("defaults new personal agents to Leaf green and keeps exact swatches", () => {
    expect(PersonalAgentSchema.parse({ name: "Maria-Agent" }).color).toBe("lime");
    expect(AGENT_COLORS.map(c => `${c.id} ${c.hex}`)).toEqual(["lime #91d767","sky #59b6e8","coral #ff7354","violet #a98af5","sun #e4ef5a","pearl #e5ebe8"]);
  });
});
```

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run packages/schemas/src/onboarding-apps.test.ts`
Expected: FAIL because the module `./onboarding-apps` can't be resolved.

- [ ] **Step 3: Implement the exports listed in Interfaces, using the pinned catalogue table**

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run packages/schemas/src/onboarding-apps.test.ts && npm run lint`
Expected: PASS, with no type errors. Callers that build a `PersonalAgentSetup` will now fail the type check until Task 2 adds `color`. If they do, add `color: null` at those call sites in the same commit.

- [ ] **Step 5: Commit**

```bash
git add packages/schemas/src
git commit -m "feat(onboarding): shared app ability catalogue and agent colours"
```

---

### Task 2: Product state and `/api/onboarding` — eligibility, progress, colour, name check

**Files:**
- Create: `packages/db/migrations/025_first_day_onboarding.sql`
- Modify: `apps/api/src/onboarding.ts`
- Modify: `apps/api/src/app.ts:50` (createApp config) and `:128` (registerOnboardingRoutes call)
- Modify: `.env.example` (document `NEST_ONBOARDING_APPS`)
- Test: `apps/api/src/onboarding.test.ts` (add a `describe("first-day flow")` block that reuses the file's real-engine setup)

**Interfaces:**
- Consumes: `AgentColorSchema`, `agentIcon`, `OnboardingStepSchema`, `onboardingAppsFromEnv` and `OnboardingAppId` from Task 1.
- Produces:
  - `createApp({... onboardingApps?: OnboardingAppId[]})`. The default is `onboardingAppsFromEnv(process.env.NEST_ONBOARDING_APPS)`.
  - `registerOnboardingRoutes(app, {..., onboardingApps: OnboardingAppId[]})`.
  - `GET /api/onboarding` → `OnboardingState`, with `flow` and `setup.color`.
  - `POST /api/onboarding/step` with body `{step: OnboardingStep}` → `{step, finishedAt: number | null}`.
  - `GET /api/onboarding/name?value=<name>` → `{available: boolean; suggestion: string; problem: string | null}`.
  - `POST /api/onboarding/agent` now also accepts `color` and creates the engine agent with `icon: agentIcon(character, color)`.
  - `PATCH /api/onboarding/appearance` with body `{character: AgentCharacter; color: AgentColor}` → `PersonalAgentSetup`. It changes the caller's own personal agent. It writes the engine `icon` through `PATCH /api/agents/:name` with the human's session, and stores `character` and `color` on the `product_personal_agents` row. Without a personal agent it returns 404. Engine first, then product row: if the engine call fails, nothing is stored.

Migration contents:
```sql
ALTER TABLE product_personal_agents ADD COLUMN color TEXT;
CREATE TABLE product_onboarding (
  owner_id TEXT PRIMARY KEY,
  step TEXT NOT NULL CHECK (step IN ('personalise','connect','first-look','done')),
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
INSERT INTO product_settings(key,value_json)
  VALUES ('onboarding.launchedAt', CAST(CAST(strftime('%s','now') AS INTEGER) * 1000 AS TEXT))
  ON CONFLICT(key) DO NOTHING;
```

Rules (`flow`, computed in `GET /`):
- The flow is `null` when `onboardingApps` is empty.
- `eligible` is true when all of these hold:
  - the member's engine `createdAt` (from `orgops.humanJson("/api/humans")`, matched by `id`, in milliseconds) is ≥ `onboarding.launchedAt`;
  - the member has no `product_onboarding` row with `finished_at`;
  - either a personal agent row exists, or `provisioningAvailable` is true (the never-a-dead-end rule).
- `offerFinish` is true when the member was created before launch, has no `finished_at`, and either has a personal agent or `provisioningAvailable` is true. It is always false when `eligible` is true.
- `step` comes from `product_onboarding.step`. With no row, it is `"personalise"`. When a personal agent exists, step 1 runs in appearance mode (Task 4), so it is never skipped.
- `suggestedName` becomes the email's local part with non-alphanumerics removed, the first letter upper-cased, cut to 30 characters, plus `-Agent`. For example `maria.k@camplight.net` → `Mariak-Agent`. An empty local part gives `Teammate-Agent`.
- `POST /step` upserts the row. `done` sets `finished_at = COALESCE(finished_at, now)`. Steps may go back from `first-look` to `connect` (re-entry) and to `personalise` (appearance mode).
- `GET /name` checks the value with `PersonalAgentSchema.shape.name`, then checks the engine with `GET /api/agents/:name`, where a 404 means free. `suggestion` is the value if it is free, otherwise the value with `-2`, `-3` and so on appended (the first free one, up to 20 tries).

- [ ] **Step 1: Write the failing API tests** in `apps/api/src/onboarding.test.ts`. Use the existing engine harness and pass `onboardingApps: ["google","trello"]` to `createApp`. Set `onboarding.launchedAt` directly in the product DB where a test needs the member to count as new or old. Test names and assertions:
  - `"flow is null when the instance has no onboarding apps"`: `createApp` with `onboardingApps: []` → `(await GET /api/onboarding).flow === null`.
  - `"existing members are offered finish setup, never taken over"`: launchedAt = now + 60_000 → `flow.eligible === false` and `flow.offerFinish === true`. After POST `/step {step:"done"}` → `offerFinish === false`.
  - `"new members start at personalise with a handle-shaped suggestion"`: launchedAt = 0 → `flow` deep-equals `{eligible: true, offerFinish: false, step: "personalise", apps: ["google","trello"]}`, and `suggestedName` matches `/^[A-Z][A-Za-z0-9]*-Agent$/` and passes `PersonalAgentSchema.shape.name`.
  - `"creating the agent stores colour and writes the icon"`: POST `/agent` `{name:"Owner-Agent",character:"pom",color:"violet",brief:""}` → 200 and `setup.color === "violet"`. Engine `GET /api/agents/Owner-Agent` has `icon === "pom:violet"`.
  - `"a member with an existing agent starts at personalise and can restyle it"`: create the agent with `character:"puff"` and no colour (the old path: omit `color` from a direct `product_personal_agents` row, or create it before migration 025's column is used) → `flow.step === "personalise"`, `setup.color === null`. PATCH `/appearance {character:"pip",color:"sun"}` → 200, engine `icon === "pip:sun"` and `setup.color === "sun"`. The name is unchanged.
  - `"appearance is only for your own personal agent"`: a member without a personal agent → PATCH `/appearance` → 404. A body with an unknown colour → 400.
  - `"progress resumes and done finishes for good"`: POST `/step {step:"first-look"}`, then GET → `step === "first-look"`. POST `/step {step:"done"}`, then GET → `eligible === false`.
  - `"name check suggests the next free handle"`: create `Owner-Agent`, then `GET /name?value=Owner-Agent` → `{available:false, suggestion:"Owner-Agent-2", problem:null}`. `GET /name?value=no spaces` → `available:false` and `problem` is the schema message.
  - `"name race returns 409 without a second reservation"`: the engine already has an agent named `Taken-Agent` (create it as another member) → POST `/agent` with that name → 409. `SELECT COUNT(*) FROM product_personal_agents WHERE owner_id=?` is 0.
  - `"offline runner refuses creation and keeps the member on personalise"`: mark the runner offline the way the existing test `"refuses creation when the default model is disabled…"` breaks configuration → POST `/agent` → 503. GET → `flow.step === "personalise"` and `flow.eligible === false`.

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run apps/api/src/onboarding.test.ts -t "first-day flow"`
Expected: FAIL. `flow` is undefined, and the routes `/step` and `/name` return 404.

- [ ] **Step 3: Write migration 025 and implement the rules above** in `apps/api/src/onboarding.ts`. Thread `onboardingApps` through `app.ts`. Add `color` to the `INSERT`, the reservation comparison (a different colour on retry counts as a different request, the same as character) and `publicSetup`.

- [ ] **Step 4: Run the whole onboarding suite**

Run: `npx vitest run apps/api/src/onboarding.test.ts`
Expected: PASS. Existing tests stay green. Update only the old `suggestedName` expectation (`Puff…` → `…-Agent`).

- [ ] **Step 5: Commit**

```bash
git add packages/db/migrations/025_first_day_onboarding.sql apps/api/src/onboarding.ts apps/api/src/onboarding.test.ts apps/api/src/app.ts .env.example
git commit -m "feat(onboarding): first-day eligibility, progress and agent colour"
```

---

### Task 3: Coloured avatars everywhere

**Files:**
- Add: 30 images `apps/user-ui/public/design/avatars/{puff,moss,muff,pom,pip}-{lime,sky,coral,violet,sun,pearl}.png`
- Modify: `apps/user-ui/src/components/AgentAvatar.tsx`
- Test: `apps/user-ui/src/components/AgentAvatar.test.tsx` (new)

**Interfaces:**
- Consumes: `parseAgentIcon` from Task 1.
- Produces: `avatarSource(choice: string | null | undefined, name: string): string`, exported from `AgentAvatar.tsx`. It returns the path under `design/avatars/` with no base URL. `AgentAvatar` uses it, and the props are unchanged.

Asset sources are in `~/prototypes/nest-onboarding/claude-v1/files/`. For puff
and pom use `puff-fixed-<colour>.png` and `pom-fixed-<colour>.png`. For moss,
muff and pip use `<mascot>-<colour>.png`. Copy them under the target names.
Before committing, show the person a contact sheet of all 30 images (a temporary
HTML page in the scratchpad, opened in the browser). The spec requires a quality
pass, so wait for an OK or replacements before Step 5.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { avatarSource } from "./AgentAvatar";
describe("avatarSource", () => {
  it("uses the coloured render when the icon carries a colour", () => {
    expect(avatarSource("pom:violet", "Anything")).toBe("design/avatars/pom-violet.png");
  });
  it("keeps today's art for plain characters and unknown icons", () => {
    expect(avatarSource("moss", "Anything")).toBe("design/avatars/moss.png");
    expect(avatarSource("pom:plaid", "Puff")).toBe("design/avatars/puff.png");
    expect(avatarSource(null, "Puff")).toBe("design/avatars/puff.png");
  });
});
```

- [ ] **Step 2: Run the test and check it fails**: `npx vitest run apps/user-ui/src/components/AgentAvatar.test.tsx`. It should fail because `avatarSource` is not exported.
- [ ] **Step 3: Implement `avatarSource` and use it in `AgentAvatar`.** When `parseAgentIcon` returns null, fall back to `agentCharacter(name)`. Copy the 30 assets and get the person's OK on the contact sheet.
- [ ] **Step 4: Run the test**: same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/user-ui/public/design/avatars apps/user-ui/src/components/AgentAvatar.tsx apps/user-ui/src/components/AgentAvatar.test.tsx
git commit -m "feat(ui): coloured agent avatars from the engine icon"
```

---

### Task 4: First-day shell, entry and step 1 (Personalise)

**Files:**
- Create: `apps/user-ui/src/first-day/FirstDay.tsx` (loads state, routes steps, handles a full-screen layout without the sidebar or top bar)
- Create: `apps/user-ui/src/first-day/PersonaliseStep.tsx`
- Create: `apps/user-ui/src/first-day/first-day.css` (layout only, built from existing tokens)
- Modify: `apps/user-ui/src/App.tsx` (the first-login branch at `:967`, and the top-level render)
- Test: `apps/user-ui/src/first-day/PersonaliseStep.test.tsx`

**Interfaces:**
- Consumes: `OnboardingState`, `AGENT_COLORS` and `AgentCharacterSchema` (Task 1), plus the routes from Task 2.
- Produces:
  - `FirstDay({state, username, mode, onFinished, onClose}: {state: OnboardingState; username: string; mode: "takeover" | "layer"; onFinished: (agentName: string) => void; onClose?: () => void})`. `"takeover"` is for eligible new members and has no close control. `"layer"` is for Finish setup and re-entry: it has a close (×) control that calls `onClose` without changing progress.
  - `PersonaliseStepView(props: PersonaliseViewProps)`, a pure view whose callbacks are props, so it can be statically rendered (the same pattern as `AgentSecretsView`).
  - `PersonaliseStep({state, onCreated})`, the stateful wrapper.
  - `onCreated(setup: PersonalAgentSetup)`, which moves to the connect step after `POST /step {step:"connect"}`.

Behaviour (spec *Step 1*):
- Heading: "Your agent is ready, <Name>." Name is the email's local part, capitalised.
- Line: "Nest has already prepared a private personal agent for you. Choose its mascot and colour, then keep the suggested name—or make it your own."
- The avatar preview has a "Private · ready to connect" tag.
- The name field shows the hint "We chose this automatically from your profile." and the extra line "You can't rename an agent later."
- The name is checked with debounced `GET /name`. A taken name shows "That name is taken — try <suggestion>." with a button that applies the suggestion.
- The mascot picker shows five unlabelled buttons with `aria-label` "Mascot <n>". The colour picker shows six swatches labelled with the colour labels.
- The note: "Yours from the start. This changes how your agent looks, not what it can access. App access is always a separate choice."
- The button reads "Continue with <name> →". It calls `POST /api/onboarding/agent` and shows "Setting up…" while that runs. Show 409 and 503 errors inline with "Try again", without leaving the step.
- **Appearance mode**, used when `state.setup?.agentId` exists:
  - The heading is "Make <name> yours", with the line "Pick a look for your agent. Its name stays the same."
  - The name shows as text, not an input, and there is no name check.
  - Mascot and colour start from `state.setup.character` and `state.setup.color`. A null colour starts as `lime`.
  - The button reads "Continue →". It calls `PATCH /api/onboarding/appearance` only when the mascot or colour changed. Then it does `POST /step {step:"connect"}`.
- `App.tsx` renders `<FirstDay mode="takeover">` instead of the shell when `state.flow?.eligible`. It also keeps the existing project-return and shared-link branches ahead of it, so shared links still win.

- [ ] **Step 1: Write the failing view tests**: render `PersonaliseStepView` statically and assert:
  - `"shows the suggested name, mascots and six colours"`: the markup contains the suggested name in the input's `value`, five `aria-label="Mascot ` buttons, and six swatch buttons labelled "Leaf green"…"Pearl".
  - `"explains looks are separate from access and that names are final"`: the markup contains "not what it can access" and "can't rename an agent later", and doesn't match `/ask(s)? you first/i`.
  - `"shows a taken name with the suggestion"`: with `nameCheck={available:false,suggestion:"Maria-Agent-2",problem:null}` → it contains "try Maria-Agent-2".
  - `"shows a creation error with retry and keeps the form"`: with `error="An administrator needs to configure…"` → it contains that text and "Try again", and the input is still rendered.
  - `"appearance mode keeps the name and the current look"`: with `existing={name:"Robin-Agent",character:"moss",color:null}` → it contains "Make Robin-Agent yours", has no name `<input`, marks the moss mascot and the Leaf green swatch `aria-pressed="true"`, and the button reads "Continue →".
- [ ] **Step 2: Run the tests and check they fail**: `npx vitest run apps/user-ui/src/first-day/PersonaliseStep.test.tsx`. Expected: FAIL because the module is missing.
- [ ] **Step 3: Implement** `FirstDay`, `PersonaliseStep(View)` and the `App.tsx` entry described above.
- [ ] **Step 4: Run the tests and the type check**: `npx vitest run apps/user-ui/src/first-day && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/user-ui/src/first-day apps/user-ui/src/App.tsx
git commit -m "feat(onboarding): first-day shell and personalise step"
```

---

### Task 5: Step 2 (Connect your apps)

**Files:**
- Create: `apps/user-ui/src/first-day/ConnectStep.tsx` (`ConnectStepView` + `ConnectStep`)
- Create: `apps/user-ui/src/first-day/AppSheet.tsx` (`AppSheetView`)
- Create: `apps/user-ui/src/first-day/connect-state.ts` (pure logic)
- Test: `apps/user-ui/src/first-day/connect-state.test.ts`, `apps/user-ui/src/first-day/ConnectStep.test.tsx`

**Interfaces:**
- Consumes:
  - `ONBOARDING_APPS`, `toolsForAbilities` and `abilitiesForTools` (Task 1).
  - Existing routes: `GET /api/integrations/connections`, `POST /api/integrations/connections/link`, `POST /api/integrations/connections/:id/revoke`, `GET /api/integrations/agents/:name/grants` and `PUT /api/integrations/agents/:name/grants/:id` (whose response is `ConnectionGrantSaveResult` with `appAccess`).
- Produces, in `connect-state.ts`:
  - `type AppState = "available" | "unavailable" | "connected-ungranted" | "partial" | "live"`.
  - `appStates(apps: OnboardingApp[], connections: {id: string; toolkit: string; status: string}[], grants: {connectionId: string; tools: string[]}[], connectable: Set<string>): Record<OnboardingAppId, {state: AppState; connections: Record<string, string>; missingToolkits: string[]}>`. `connections` maps toolkit → connection id.
  - `liveWeight(states): number`, the sum of `weight` over `live` apps.
  - `abilityChips(states): string[]`, the chips of all granted abilities in catalogue order.
  - `rememberPending(owner: string, app: OnboardingAppId, toolkit: string, abilityIds: string[]): void` and `readProviderReturn(owner: string, url: URL): {app: OnboardingAppId; toolkit: string; abilityIds: string[]; outcome: "success" | "cancelled"} | null`. Both use sessionStorage key `nest:first-day-pending`. `readProviderReturn` clears the key and treats any `status` other than `success` as `cancelled`.

Rules:
- An app is `unavailable` when any of its toolkits is missing from `GET /api/integrations/toolkits` with `connectable: true`. Its card shows "Not available yet" and can't be tapped.
- Otherwise the state is one of:
  - `live`: every toolkit has an ACTIVE connection with at least one granted tool.
  - `partial`: some, but not all, of the app's toolkits are connected. This only happens for Google, and the card names the missing one ("Drive still needs a sign-in").
  - `connected-ungranted`: an ACTIVE connection exists with no grant.
  - `available`: none of the above.
- Tapping an `available`, `partial` or `connected-ungranted` card opens the sheet "What <name> gets in <app>". All abilities are ticked by default, or ticked from existing grants via `abilitiesForTools`. The member can untick any of them.
  - The primary button is "Continue to <app>", or "Save" when the toolkit is already connected.
  - For Loomio the sheet first says: "Loomio doesn't have a sign-in button for apps. You'll need your API key from loomio.com/profile/api_access." It then continues to Composio's hosted page like other apps (spec: hosted page first, so Nest never handles the key). Before building this, confirm with the local `.env` that `POST /api/integrations/connections/link {toolkit:"loomio"}` returns a hosted page that asks for the API key. If it doesn't, stop and report back. The in-Nest key field needs its own security-reviewed route, and that work isn't in this plan.
- On continue: `rememberPending`, then `POST /connections/link` for the first toolkit of the app that has no ACTIVE connection, then `window.location.assign(redirectUrl)`.
- On return (`readProviderReturn` → success):
  1. Refetch connections.
  2. `PUT` grants with `toolsForAbilities` for the returned toolkit's connection.
  3. For Google, if `googledrive` (or `gmail`) is still unconnected, immediately start its link with the same abilities. Otherwise mark the card live.
  4. Show `connectedLine` in the agent's speech bubble.
  5. Clean `status` and `connected_account_id` from the URL.
- Tapping a `live` card opens the same sheet with "Save" and "Disconnect". Disconnect revokes each of the app's connections.
- The counter reads "<liveWeight> of <sum of enabled apps' weights> tools plugged in". The footer has "Skip for now" and "See what <name> found →". Both call `onDone()` (Task 6 wires it).
- The desktop layout shows the app list on the left and the agent avatar, speech bubble and chips on the right, all in existing Nest card styles. On a narrow screen it becomes a single column with the avatar first. The app-to-agent lines are optional (spec: left to the builder). If you add them, use one inline SVG with `aria-hidden`.

- [ ] **Step 1: Write the failing logic tests** (`connect-state.test.ts`):
  - `"google is partial until both toolkits are connected and granted"`: only `gmail` ACTIVE with a grant → `google.state === "partial"` and `missingToolkits` equals `["googledrive"]`. Both connected and granted → `"live"`. `liveWeight` → 2.
  - `"an active connection without grants is connected-ungranted, not live"`: a trello connection ACTIVE with no grant row → `"connected-ungranted"`.
  - `"apps without a connectable toolkit are unavailable"`: `connectable` without `"loomio"` → `loomio.state === "unavailable"`.
  - `"provider return reads the pending note once and treats anything but success as cancelled"`: after `rememberPending("u1","trello","trello",["boards"])`, a `?status=failed&connected_account_id=x` URL → `outcome:"cancelled"`. A second call → `null`. A different owner → `null`.
  - `"chips follow catalogue order and only granted abilities"`: trello granted `["TRELLO_ADD_CARDS"]` → chips equal `["creates cards"]`.
- [ ] **Step 2: Write the failing view tests** (`ConnectStep.test.tsx`), statically rendering `ConnectStepView` and `AppSheetView`:
  - `"shows six cards with live and unavailable states and the counter"`: "Not available yet" appears on the unavailable card, and "3 of 7 tools plugged in" appears for Google and Trello live.
  - `"sheet lists every ability ticked with no approval wording"`: the Gmail + Drive sheet shows five `checked` checkboxes including "Send email", and doesn't match `/ask(s)? you first/i`.
  - `"loomio sheet explains the API key before continuing"`: it contains "loomio.com/profile/api_access" and "Continue to Loomio".
  - `"cancelled sign-in shows a retry reason"`: with `notice="Sign-in was cancelled. Try again."` → it contains that text.
- [ ] **Step 3: Run both test files and check they fail**: `npx vitest run apps/user-ui/src/first-day/connect-state.test.ts apps/user-ui/src/first-day/ConnectStep.test.tsx`. Expected: FAIL because the modules are missing.
- [ ] **Step 4: Implement** `connect-state.ts`, `AppSheetView`, `ConnectStepView` and the stateful `ConnectStep` with the rules above.
- [ ] **Step 5: Run the tests and the type check**: `npx vitest run apps/user-ui/src/first-day && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add apps/user-ui/src/first-day
git commit -m "feat(onboarding): connect your apps step with default abilities"
```

---

### Task 6: Finishing, Finish setup for existing members, re-entry and appearance settings

**Files:**
- Modify: `apps/user-ui/src/first-day/FirstDay.tsx`
- Create: `apps/user-ui/src/first-day/SetupCard.tsx` (the sidebar card)
- Modify: `apps/user-ui/src/App.tsx:2169` (render `SetupCard` just above the "Powered by" footer; open the flow at connect on demand)
- Modify: `apps/user-ui/src/components/WorkspaceTopbar.tsx` (account-menu item; tour trigger shows plain "Quick tour" while the card shows)
- Modify: `AgentDetails` in `apps/user-ui/src/Agents.tsx:64`, for owned private agents. Add an "Appearance" row inside that component, not around it, so it moves with the sidebar redesign's Settings tab.
- Test: `apps/user-ui/src/first-day/FirstDay.test.tsx`, plus an appearance case in the nearest existing Agents test, or a new `AgentAppearance.test.tsx`

**Interfaces:**
- Consumes: `POST /api/onboarding/step` and `PATCH /api/onboarding/appearance` (Task 2), `FirstDay` modes (Task 4), `ConnectStep` (Task 5), and `parseAgentIcon` (Task 1).
- Produces:
  - `FirstDay` accepts `startAt?: "connect"` for re-entry.
  - `setupEntry(flow: OnboardingState["flow"], hasPersonalAgent: boolean): "finish-setup" | "connect-apps" | null`, a pure helper used by `SetupCard`, the account menu and the tour trigger.
  - `SetupCard({agentName, agentIcon, collapsed, onOpen})`. It is self-contained so the sidebar redesign (`docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md` §1, item 7) can move it into its tour-card slot unchanged.
  - `AgentAppearanceView({character, color, onChange})`. It reuses the step-1 pickers and saves through `PATCH /api/onboarding/appearance`.

Behaviour:
- "Skip for now" and "See what <name> found →" both call `POST /step {step:"done"}`, then `onFinished(agentName)`. App opens that agent's private chat. Plan 2 replaces "See what <name> found" with the first-look step.
- Entries, from `setupEntry` (spec: *Finish setup for existing members* and *Sidebar redesign*):
  - `"finish-setup"` (`flow.offerFinish`) → the **setup card** at the bottom of the sidebar, above "Powered by". Copy: "Finish setting up <name>" (or "Finish setting up Nest" with no agent) and a "Finish setup" button. Collapsed: the agent avatar (or a setup icon) with a dot and a "Finish setup" tooltip. On phones it is inside the drawer. The account menu also gets a "Finish setup" item. The tour trigger shows plain "Quick tour" while the card shows. Both open `<FirstDay mode="layer">` at the saved `flow.step`, which is `personalise` when there is no row, and is pre-filled as in the spec's *Finish setup for existing members*:
    - Step 1 runs in appearance mode when an agent exists, otherwise in create mode.
    - Step 2 shows existing connections as live and existing grants as ticked. That comes for free from Task 5's `appStates` and `abilitiesForTools`.
    - Closing (×) keeps progress. "Skip for now" or finishing sets `done`.
  - `"connect-apps"` (flow on, a personal agent, no finish offer) → no card; the account menu item **"Connect your apps"** opens `<FirstDay mode="layer" startAt="connect">` and doesn't change `finished_at`.
  - `null` (flow off, or no agent and no finish offer because provisioning is unavailable) → nothing added; QuickTour as today.
- Appearance in agent settings offers the same mascot and colour pickers as step 1, and keeps the name read-only.

- [ ] **Step 1: Write the failing tests**:
  - `"skip and continue both finish onboarding"`: render `FirstDay` at connect with mocked `apiJson`, trigger the two callbacks, and assert `POST /api/onboarding/step {"step":"done"}` was sent and `onFinished` got the agent name. Follow the mocking style of the existing user-ui tests. If static render isn't enough here, test the exported `finishFirstDay(apiJson, agentName)` helper instead.
  - `"setup entry offers finish setup, then connect your apps"` (`FirstDay.test.tsx`):
    - `setupEntry({eligible:false,offerFinish:true,step:"personalise",apps:["google"]}, true)` → `"finish-setup"`.
    - The same with `offerFinish:false` → `"connect-apps"`.
    - `offerFinish:false` and no agent → `null`.
    - `setupEntry(null, true)` → `null`.
  - `"setup card names the agent"`: static render of `SetupCard` with `agentName:"Robin-Agent"` contains "Finish setting up Robin-Agent" and a "Finish setup" button; with `collapsed` it renders only the avatar button with `aria-label="Finish setup"`.
  - `"layer mode can be closed without finishing"`: static render of `FirstDay` with `mode="layer"` contains a close control labelled "Close setup". With `mode="takeover"`, it doesn't.
- [ ] **Step 2: Run them and check they fail**: `npx vitest run apps/user-ui/src/first-day -t "finish|setup|layer"`.
- [ ] **Step 3: Implement** the behaviour above.
- [ ] **Step 4: Run the tests and the type check**: same command, then `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/user-ui/src apps/api/src/onboarding.ts apps/api/src/onboarding.test.ts
git commit -m "feat(onboarding): finish, re-enter connect and change agent appearance"
```

---

### Task 7: Browser check, docs and spec

**Files:**
- Create: `tests/browser/first-day.ts` (modelled on `tests/browser/onboarding.ts`, with a stubbed Composio `fetch`)
- Modify: `package.json`: add `"test:ui:first-day": "node --import tsx tests/browser/first-day.ts"` and append it to `test:ui:onboarding`
- Modify: `docs/PERSONAL_AGENTS.md:24`, `docs/SPEC.md:3242`, `docs/ROADMAP.md` (the `860:680`/`866:225` entries and the "automatic agent provisioning" line), and `.env.example`
- Add: `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md` and this plan file

- [ ] **Step 1: Write the browser script.** Use a real engine and a stubbed Composio provider whose auth configs cover all seven toolkits. The member's engine account is created after launch. At desktop 1440×900 and mobile 390×844, it asserts:
  1. Sign-in lands on "Your agent is ready". The sidebar is absent.
  2. Pick pom + violet and keep the suggested name. Continue reaches "Plug <name> into your world", and the avatar `src` ends with `pom-violet.png`.
  3. Open Trello, untick "Move or archive cards" and continue. The stub redirects back with `status=success`. The Trello card shows live. `GET /api/integrations/agents/<name>/grants` holds exactly the Trello slugs for the three ticked abilities. `GET /api/integrations/agents/<name>/skill` → `enabled: true`.
  4. Google runs two sign-ins in a row and ends live. The counter reads "3 of 7".
  5. A return with `status=failed` shows "Sign-in was cancelled. Try again.".
  6. Reload mid-flow resumes at the connect step.
  7. "Skip for now" opens the agent chat. A reload goes to the workspace, not the flow, and no setup card shows. "Connect your apps" in the account menu reopens the connect step.
  8. A member created before launch who already has a personal agent (`moss`, no colour) and one Trello connection:
     - is never taken over and sees the setup card ("Finish setting up <name>") in the sidebar, and the tour trigger reads "Quick tour";
     - step 1 shows "Make <name> yours" with the name read-only, and choosing sky saves `icon` `moss:sky`;
     - step 2 shows Trello live with its existing abilities ticked;
     - closing (×) and reloading still shows "Finish setup";
     - "Skip for now" removes the card, and the account menu then offers "Connect your apps";
     - at 390 px the card is inside the drawer.
  9. No page text matches `/ask(s)? you first/i`.

  Save screenshots to a temporary directory outside the repo, for the PR.
- [ ] **Step 2: Run it**: `npm run test:ui:first-day`. Expected: it ends with `first-day browser checks passed`. Per AGENTS.md, run this and the full suites in CI or on a bounded runner, not on the production host.
- [ ] **Step 3: Update the docs.**
  - PERSONAL_AGENTS and SPEC: replace "no standalone onboarding screen" with a description of the first-day flow, `NEST_ONBOARDING_APPS` and the eligibility rule.
  - Add the operator prerequisites from the spec to `docs/PERSONAL_AGENTS.md`.
  - ROADMAP: mark the onboarding wizard as implemented, styled in the current Nest UI, and link the spec.
- [ ] **Step 4: Run the full checks**: `npm test && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add tests/browser/first-day.ts package.json docs .env.example
git commit -m "test(onboarding): first-day browser flow; docs for first-day onboarding"
```

Then stop. The person tries the flow locally before anything is pushed (their
standing rule). After that: push the branch, open the PR with desktop and mobile
screenshots attached through `gh pr edit --attach`, go from green CI to merge,
and add a comment on Trello card #186.
