# Onboarding Apps from Auth Configs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first-day connect step shows one card per `NEST_COMPOSIO_AUTH_CONFIGS` key, in key order. Known toolkits get curated abilities; any other key gets a read-only fallback card.

**Architecture:**
- **Catalogue (`@nest/schemas`).** Keyed by toolkit slug: one app is one toolkit. Gmail and Drive are split, and Calendar and Sheets are added.
- **Server.** A new catalogue factory in `apps/api` resolves the configured keys into `OnboardingApp[]` and builds fallback cards from provider metadata. It caches the cards it builds successfully. A new route `GET /api/onboarding/apps` serves the result.
- **UI.** It loads that list once in `FirstDay` and passes `apps: OnboardingApp[]` down, replacing `appIds`. All multi-toolkit code (the `partial` state, sequential sign-ins, `toolkitShortName`, weights) is removed.

**Tech Stack:** Hono API, React/Vite user-ui, Vitest, the Playwright browser script `tests/browser/first-day.ts`.

**Spec:** `docs/superpowers/specs/2026-12-14-onboarding-apps-from-auth-configs-design.md`

## Global Constraints

- **App id:** an app's `id` is its toolkit slug, e.g. `gmail`, `googledrive`, `googlecalendar` or `googlesheets`. There is no `toolkits` array, no `weight`, and no `toolkit` field on abilities.
- **Card order:** the order of the `NEST_COMPOSIO_AUTH_CONFIGS` keys.
- **Fallback ability:**
  - id `"read"`, label `` `Read ${name}` ``, chip `` `reads ${name}` ``.
  - Tools: the toolkit's tools whose `tags` include `"readOnlyHint"`.
  - If the read-only tools can't be read, or there are none, the card is left out of that response. Nothing is cached, so the next request tries again.
- **Calendar abilities:**
  - "See your events": `GOOGLECALENDAR_EVENTS_LIST`, `GOOGLECALENDAR_FIND_EVENT`.
  - "Find free time": `GOOGLECALENDAR_FIND_FREE_SLOTS`.
  - "Create events": `GOOGLECALENDAR_CREATE_EVENT`.
- **Sheets abilities:**
  - "Read sheets": `GOOGLESHEETS_BATCH_GET`, `GOOGLESHEETS_GET_SPREADSHEET_INFO`.
  - "Update cells": `GOOGLESHEETS_BATCH_UPDATE`.
  - Check every slug against Composio's tool listing. If a slug doesn't exist, pick the closest real one and say so in the report.
- **Counter copy:** `` `${live} of ${apps.length} apps plugged in` ``.
- **Sign-in copy:** a card always names `` `${app.name}'s own sign-in window` ``.
- **Boundaries:**
  - Never edit `vendor/orgops`.
  - Use conventional commits, with no AI attribution.
  - Use npm, not pnpm.
  - Logs carry no provider keys or tokens.

## Review Focus

- **Composio unreachable when the connect step opens.** Curated cards still show, and the fallback card is missing only until the next load. Test: `leaves out a fallback card it cannot resolve and retries on the next call` (Task 1).
- **A key whose toolkit has no read-only tools.** No card is shown, so a card never offers zero access. Test: `leaves out a fallback card with no read-only tools` (Task 1).
- **A member who granted Gmail and Drive through the old combined card.** Their grants live on each connection, so both new cards show live with their abilities. Test: `a toolkit granted before the split shows live with its abilities` (Task 2).
- **A sign-in that started before the deploy.** A pending note with app `"google"` or a `toolkit` field is ignored rather than crashing. Test: `ignores a pending note for an app that is no longer offered` (Task 2).
- **The `/api/onboarding/apps` request fails in the browser.** The UI falls back to the catalogue entries for the `flow.apps` ids it knows, so connect still works. Test: `uses the known catalogue apps when the app list cannot load` (Task 2).

---

### Task 1: Toolkit-keyed catalogue and the server app list

**Files:**
- Modify: `packages/schemas/src/onboarding-apps.ts`, `packages/schemas/src/onboarding-apps.test.ts`
- Modify: `packages/schemas/src/onboarding-first-look.ts` (routine `needs`: `google` becomes `gmail`), `packages/schemas/src/onboarding-first-look.test.ts`, `packages/schemas/src/onboarding.ts` (`flow.apps: string[]`)
- Create: `apps/api/src/onboarding-apps.ts`, `apps/api/src/onboarding-apps.test.ts`
- Modify: `apps/api/src/onboarding.ts` (adds the route `GET /apps`; the deps take `catalogue`), `apps/api/src/app.ts:128`, `apps/api/src/onboarding.test.ts`
- Docs: `docs/PERSONAL_AGENTS.md` and `docs/SPEC.md`. In the onboarding sections, describe one card per auth config key, the fallback rule and the new route. Remove every "Gmail + Drive" or "One Google sign-in" mention. Leave the older dated specs and plans as they are.

**Interfaces (produces):**
- `type OnboardingAppId = string`
- `type OnboardingAbility = { id: string; label: string; chip: string; tools: string[] }`
- `type OnboardingApp = { id: string; name: string; subtitle: string; connectedLine: string; abilities: OnboardingAbility[] }`
- `ONBOARDING_APPS: readonly OnboardingApp[]`: gmail, googledrive, googlecalendar, googlesheets, slack, trello, miro, fathom, loomio. Gmail and Drive keep today's abilities, split by their old `toolkit`.
- `fallbackOnboardingApp(id: string, name: string, readTools: string[]): OnboardingApp`
- `toolsForAbilities(app, abilityIds): string[]` and `abilitiesForTools(app, tools): string[]`. The toolkit parameter is gone.
- Removed: `onboardingAppsForToolkits`.
- `createOnboardingCatalogue(deps: { toolkits: string[]; provider?: Pick<ConnectionProvider, "apps" | "tools">; maxToolPages?: number /* default 10 */ }): { ids: string[]; list(): Promise<OnboardingApp[]> }`
- `registerOnboardingRoutes` deps: `onboardingApps` is replaced by `catalogue?: { ids: string[]; list(): Promise<OnboardingApp[]> }`. `flowFor` uses `catalogue.ids`.
- Route `GET /api/onboarding/apps` returns `{ apps: OnboardingApp[] }`. It needs a signed-in human, and returns `{ apps: [] }` without a catalogue.
- `createApp` keeps its `onboardingApps?: string[]` test option as the key list.

- [ ] **Step 1: Write failing schema tests** in `onboarding-apps.test.ts`:
  - `has one entry per toolkit with unique ids`.
  - `splits Gmail and Drive`: the gmail ability ids are `["read-mail","draft-mail","send-mail"]` and the googledrive ids are `["read-drive","create-drive"]`.
  - `builds a read-only fallback`: `fallbackOnboardingApp("notion","Notion",["NOTION_SEARCH"]).abilities` equals `[{ id:"read", label:"Read Notion", chip:"reads Notion", tools:["NOTION_SEARCH"] }]`.
  - Adapt the existing `toolsForAbilities` and `abilitiesForTools` tests to the new signatures.
  - In `onboarding-first-look.test.ts`, assert no routine needs app `"google"`.
- [ ] **Step 2: Write failing API tests** in `apps/api/src/onboarding-apps.test.ts`, using a stub provider (an object with `apps` and `tools`):
  - `lists configured toolkits in key order`: keys `["slack","gmail"]` give ids `["slack","gmail"]`.
  - `builds a fallback card from the provider`: key `notion`, provider name "Notion", and tools tagged `readOnlyHint` and `createHint`. The fallback tools are only the read-only one.
  - `leaves out a fallback card it cannot resolve and retries on the next call`: `tools` rejects once, so the first `list()` has no notion. The second call resolves, so notion is present.
  - `leaves out a fallback card with no read-only tools`.
  - `caches a resolved fallback`: the provider's `tools` is called once across two `list()` calls.
  - `walks no more than maxToolPages`.
  - In `onboarding.test.ts`, add `GET /apps returns the instance's cards for a signed-in member` and `GET /apps needs sign-in`.
- [ ] **Step 3:** Run `npx vitest run packages/schemas apps/api/src/onboarding-apps.test.ts apps/api/src/onboarding.test.ts` and expect FAIL.
- [ ] **Step 4:** Implement the schema changes.
- [ ] **Step 5:** Implement the catalogue factory and the route.
  - Fallback names come from `provider.apps("")` items: match on `slug`, and use the slug itself if there's no match.
  - Read-only tools come from `provider.tools(slug, "", cursor)` pages.
  - Wire it in `app.ts`: `catalogue = createOnboardingCatalogue({ toolkits: config.onboardingApps ?? (config.connections===undefined && providerConfig ? Object.keys(providerConfig.authConfigs) : []), provider })`.
  - Log a failed fallback with `console.warn("Onboarding app card unavailable:", slug, error.name)`.
- [ ] **Step 6:** Run the Step 3 command and expect PASS. Then run `npm run lint --workspace @nest/schemas` and `npm run lint --workspace @nest/api`, and expect exit 0. The user-ui typecheck stays red until Task 2; say so in the report.
- [ ] **Step 7:** Commit: `feat(onboarding): one app card per configured toolkit with a read-only fallback`.

### Task 2: The UI uses the server's app list, one toolkit per card

**Files:**
- Create: `apps/user-ui/src/first-day/onboarding-apps-loader.ts`, with a test.
- Modify:
  - `connect-state.ts`, `connect-state.test.ts`, `app-states-loader.ts`
  - `ConnectStep.tsx`, `ConnectStep.test.tsx`, `AppSheet.tsx`, `ConnectWires.tsx`
  - `FirstLookStep.tsx`, `FirstLookStep.test.tsx`, `first-look-state.ts`, `first-look-state.test.ts`
  - `FirstDay.tsx`, `FirstDay.test.tsx`, `RoutinesPanel.test.tsx`
  - `first-day.css`

  All are in `apps/user-ui/src/first-day/`.

**Interfaces:**
- Consumes: Task 1's types, `fallbackOnboardingApp`, and `GET /api/onboarding/apps`.
- Produces:
  - `loadOnboardingApps(ids: string[], api = apiJson): Promise<OnboardingApp[]>`: the server list. If the request fails, it returns the `ONBOARDING_APPS` entries whose id is in `ids`, in `ids` order.
  - `AppState = "available" | "unavailable" | "connected-ungranted" | "live"`
  - `AppStatus = { state: AppState; connectionId: string | null; grants: string[] }`
  - `appStates(apps, connections, grants, connectable)`. Keeping its existing rule, the connection the agent already uses wins.
  - `liveCount(states): number` replaces `liveWeight`.
  - `grantTools(app, abilityIds, current)`
  - `rememberPending(owner, appId, abilityIds)`
  - `readProviderReturn(owner, url, apps): ProviderReturn | null`, where `ProviderReturn = { app: string; abilityIds: string[]; outcome }`
  - `ConnectStep` and `FirstLookStep` props: `apps: OnboardingApp[] | null` replaces `appIds`. While `null`, they show their existing loading state.
  - `FirstDay` calls `loadOnboardingApps(state.flow?.apps ?? [])` once, when the takeover or setup layer opens.

- [ ] **Step 1: Write failing tests:**
  - `connect-state.test.ts`:
    - `a toolkit granted before the split shows live with its abilities`: a gmail connection with all gmail ability tools granted gives `state:"live"` and every gmail ability in `grantedAbilities`.
    - `ignores a pending note for an app that is no longer offered`: the note `{owner, app:"google", toolkit:"gmail", abilityIds:["read-mail"]}` gives `readProviderReturn` → `null`.
    - `counts live apps`: two live apps out of three give `liveCount` → 2.
  - Loader test:
    - `uses the known catalogue apps when the app list cannot load`: the API rejects and ids are `["slack","notion","gmail"]`, so the ids come back as `["slack","gmail"]`.
    - `returns the server's apps in order`.
  - `ConnectStep.test.tsx`:
    - `shows one card per app with the apps counter`: for gmail and googledrive, the text `0 of 2 apps plugged in` is shown, and there are two cards labelled Gmail and Google Drive.
    - `a fallback card connects with its read-only ability ticked`.
  - Update existing tests that used `google`, `toolkits` or `"partial"`.
- [ ] **Step 2:** Run `npx vitest run apps/user-ui/src/first-day` and expect FAIL.
- [ ] **Step 3:** Implement.
  - Delete the multi-toolkit paths: `partial`, `missingToolkits`, `toolkitToLink`, `toolkitShortName`, and the per-ability toolkit labels in `AppSheet`.
  - `first-look-state.ts` matches a finding's app by `id` or `name` only.
  - Make the connect card list compact so nine cards plus the step header fit a 1440×900 viewport without scrolling. The step header and footer stay unchanged. Keep the wires anchored to each card's edge.
- [ ] **Step 4:** Run `npx vitest run apps/user-ui/src/first-day` and expect PASS. Run `npm run lint --workspace @nest/user-ui` and expect exit 0.
- [ ] **Step 5:** Commit: `feat(onboarding): connect each configured app on its own card`.

### Task 3: Browser flow for split and fallback cards

**Files:**
- Modify: `tests/browser/first-day.ts`

- [ ] **Step 1:** Update the test-only Composio transport.
  - Add auth configs for `googlecalendar`, `googlesheets` and a fallback-only `notion`. Notion gets one `readOnlyHint` tool `NOTION_SEARCH` and one `createHint` tool `NOTION_CREATE_PAGE`.
  - Every tool view carries `tags`.
  - `toolkitOf` is built from the app ids.
- [ ] **Step 2:** Replace the "Gmail + Drive: two sign-ins in a row" block with:
  - Gmail and Drive connected as two cards, each `● live` after its own single sign-in. `linked` grows by exactly one per card.
  - The counter text, `N of 10 apps plugged in`, updates as cards go live.
  - Connecting Notion grants exactly `["NOTION_SEARCH"]`. Read this through the grants API, the way the test reads other grants.
  - On desktop at 1440×900, the last card's bottom is within the viewport before any scroll.
- [ ] **Step 3:** Update the first-look and routine assertions from `google` to `gmail`. The morning briefing now needs Gmail and Slack.
- [ ] **Step 4:** Run `npm run test:ui:first-day` and expect `first-day browser checks passed` with exit 0. This test runs the real engine on this host, which earlier runs in this branch already did safely. Keep the captures it prints (`2-connect`, `4-connected` and `5-first-look` on desktop and mobile) for the PR.
- [ ] **Step 5:** Run `npx vitest run apps/api apps/user-ui packages/schemas` and expect PASS.
- [ ] **Step 6:** Commit: `test(onboarding): browser flow for per-toolkit and fallback cards`.
