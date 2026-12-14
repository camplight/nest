# Sidebar navigation, Chats page, Agents page and Ctrl K Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the left sidebar with layout A (New chat, Search, five fixed links, Starred, Recent, bottom slot, account strip), rename Projects to Chats, redesign the Agents page with a per-agent Chats tab, and add a Ctrl K search-everywhere palette, all in one PR.

**Architecture:**
- **Product state.** A new Nest product table `product_chat_preferences` holds per-person stars and visits for every channel. Project stars move onto it. A small API exposes it, plus the Switchyard name.
- **The browser builds the lists.** One pure module (`chat-index.ts`) builds the chat list from data the browser already loads: `/api/projects`, `/api/channels`, the new preferences call and the unread poller's newest-message times. That module feeds the sidebar, the Chats page, the agent Chats tab and Ctrl K.
- **Shared parts.** The UI parts that recur (chat row, row menu, New chat menu and picker) are shared components. `App.tsx` keeps the state and passes it down.

**Tech Stack:** React 18 + Vite (`apps/user-ui`), Hono (`apps/api`), better-sqlite3 (`packages/db`), zod (`packages/schemas`), vitest with `renderToStaticMarkup`, Playwright browser scripts in `tests/browser/`.

**Spec:** `docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md`. Mockups: `docs/superpowers/specs/2026-12-12-sidebar-navigation/sidebar-and-search.html` and `chats-and-agents-pages.html`. Read the spec section each task names before starting it.

## Global Constraints

- Do not edit `vendor/orgops`. No engine changes and no submodule bump.
- Use npm, not pnpm. Commits are conventional. Never log or commit credentials. No AI attribution trailers in commits or the PR.
- Engine data comes over HTTP through `packages/orgops-client` only. `apps/api` never reads the engine DB.
- Switchyard (the agent named by the `switchyard.agent` product setting) is never offered for chat, started, renamed or deleted. NestSystem and other System-role agents stay ordinary and chat-able.
- Exactly one sidebar item is highlighted at a time.
- The five links never move. Lists never reorder while the pointer is over them.
- Old URLs keep working: `?view=projects`, `?view=projects&project=…`, `?channel=…`, `?view=agents`, `?view=agents&agent=…&tab=settings`.
- Every state works at 390 px wide. The sidebar stays resizable between 200 and 440 px, and the collapsed state is still remembered per browser.
- Copy is fixed by spec §6. Strings used verbatim:
  - `New chat`, `Search`, `Ctrl K` / `⌘K`
  - `Starred`, `Recent`, `All chats`
  - `Chats you open show up here, newest first. Start one with New chat — your agent <Name> joins by default.`
  - `Star` / `Unstar`, `Rename`, `Members`, `Archive`
  - `Search chats, agents, canvases…`
  - `Nothing matches "<q>"`, `Try fewer words, or look in Archived chats.`
  - `Your next chat starts here`
  - `Works in the background. You don't chat with it.`
- Recorded deviations from the mockups (leave these out): no Skills tab on the agent page, no tour progress ring, no "Open on canvas" row action.
- Docs ride along in this PR (no docs-only PR). Add `.superpowers/` to `.gitignore`.

## Review Focus

1. **Star or visit for a channel the person cannot see.** The API answers 404 and writes nothing. The test is in Task 2.
2. **A preference row for a channel that is gone** (deleted, or the person left it). It must never show in Starred or Recent, and never error. The test is in Task 3.
3. **A channel that is both a project and has a conversation agent.** It is listed once, as a project. The test is in Task 3.
4. **New activity arrives while the pointer is over the sidebar.** Recent keeps its order until the pointer leaves. The test is in Task 6.
5. **Ctrl K while another dialog is open** (New project form, settings, the canvas's own dialogs). A second dialog must not stack. Ctrl K inside the composer still opens search. The test is in Task 10.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/db/migrations/025_chat_preferences.sql` | New table, plus a backfill from project preferences |
| `packages/db/src/chat-preferences.ts` | `createChatPreferenceStore(db)`: list, star, visit, own-message times |
| `packages/db/src/projects.ts` | Project star and activity read and write through the new table |
| `packages/schemas/src/chats.ts` | `ChatPreference`, `StarChatSchema` |
| `apps/api/src/chat-preferences.ts` | `registerChatPreferenceRoutes`: preferences and the service-agent name |
| `apps/user-ui/src/chat-index.ts` | Pure: classify chats, latest activity, Starred and Recent, filters, sorting, search matching |
| `apps/user-ui/src/sidebar-selection.ts` | Pure: which single item is highlighted |
| `apps/user-ui/src/plain-chat.ts` | `createPlainChat`: create, subscribe, roll back |
| `apps/user-ui/src/components/ChatRow.tsx` (+ `chat-row.css`) | Shared row and its `⋯` menu |
| `apps/user-ui/src/components/NewChatMenu.tsx` (+ `new-chat.css`) | Split button, ▾ menu, `NewChatPicker` |
| `apps/user-ui/src/components/Sidebar.tsx` (+ `sidebar.css`) | Layout A, collapsed form, account strip and menu, bottom slot |
| `apps/user-ui/src/components/WorkspaceTopbar.tsx` | Slim page header only |
| `apps/user-ui/src/Chats.tsx` (+ `chats.css`) | Chats list page (replaces the list half of `Projects.tsx`) |
| `apps/user-ui/src/Agents.tsx`, `apps/user-ui/src/AgentChats.tsx` | Agents page redesign and the agent Chats tab |
| `apps/user-ui/src/search/search-model.ts` | Pure: Ctrl K groups, tabs, ranking, highlight ranges |
| `apps/user-ui/src/search/SearchPalette.tsx` (+ `search.css`) | Ctrl K dialog |
| `apps/user-ui/src/App.tsx` | State wiring. Delete the old sidebar trees, the `workspace` channel block and the old Ctrl K |
| Delete: `components/ProjectNavigation.tsx`, `components/project-navigation.css`, `components/AgentNavigation.tsx` (move `AgentTab`, `canConnectApps` and `AgentWorkspaceTabs` into `components/agent-tabs.tsx`), `components/agent-navigation.css` | |

---

### Task 1: Chat preferences table and store

**Files:**
- Create: `packages/db/migrations/025_chat_preferences.sql`, `packages/db/src/chat-preferences.ts`, `packages/db/src/chat-preferences.test.ts`, `packages/schemas/src/chats.ts`
- Modify: `packages/db/src/index.ts:36` (append `'025_chat_preferences'` to the migration list; add `chatPreferences` to the returned object), `packages/db/src/projects.test.ts:25` (expected migration list), `packages/db/src/projects.ts` (`personalize`, `recordActivity`, `setStarred`), `packages/schemas/src/index.ts`

**Interfaces:**
- Produces (schemas):
  ```ts
  export type ChatPreference = {channelId:string; starred:boolean; starredAt:number|null; lastVisitedAt:number; lastOwnMessageAt:number};
  export const StarChatSchema = z.object({starred: z.boolean()}).strict();
  ```
- Produces (db): `createChatPreferenceStore(db)` returns:
  - `list(humanId:string, channelIds:string[]): ChatPreference[]`. One entry per channel in `channelIds` that has a preference row or an own delivered message. Uses chunks of 200, as `byChannels` does.
  - `setStarred(humanId, channelId, starred:boolean): ChatPreference`. Sets `starred_at=now` when starring and `NULL` when unstarring. Starring an already-starred chat keeps its original `starred_at`.
  - `recordVisit(humanId, channelId, at=Date.now()): void`. Keeps the maximum value.
  - `ProductDb['chatPreferences']`.

- [ ] **Step 1: Write the failing tests.** Add them to `chat-preferences.test.ts`, using `openProductDb(':memory:')`, as in `project-order.test.ts`.
  - `stars a channel once and keeps the first starred time`: star, then star again 5 ms later. `starredAt` is unchanged and `starred` is `true`.
  - `unstar clears starredAt`.
  - `recordVisit keeps the later time`: visit(200), then visit(100), gives `lastVisitedAt === 200`.
  - `list reports own delivered messages without a preference row`: insert a `product_message_requests` row with `delivered_at=300`. The list gives `{starred:false, starredAt:null, lastVisitedAt:0, lastOwnMessageAt:300}`.
  - `list ignores channels not asked for`.
  - `migration backfills project stars and activity`. Open a DB file. Insert a project and a `product_project_preferences` row (`starred=1`, `last_activity_at=500`). Delete `025_chat_preferences` from `product_migrations`, drop the new table and reopen. Expect `{channelId: project.channelId, starred:true, starredAt:500, lastVisitedAt:500}`.
  - In `projects.test.ts`, a project star round trip: `projects.setStarred(id, human, true)` makes `chatPreferences.list(human,[channelId])[0].starred === true`, and `projects.projects(human)[0].starred === true`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run packages/db/src/chat-preferences.test.ts packages/db/src/projects.test.ts`
  Expected: FAIL. Neither the module nor the migration exists yet.

- [ ] **Step 3: Write the migration.**
  - Table:
    ```sql
    CREATE TABLE product_chat_preferences (
      human_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0,1)),
      starred_at INTEGER,
      last_visited_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (human_id, channel_id)
    );
    ```
  - Backfill with `INSERT … SELECT` from `product_project_preferences JOIN product_projects ON id=project_id`:
    - `starred_at = CASE WHEN starred=1 THEN last_activity_at END`
    - `last_visited_at = last_activity_at`
  - Leave `product_project_preferences` in place and stop writing to it. This keeps a rollback possible.

- [ ] **Step 4: Implement the store.**
  - Implement `createChatPreferenceStore` and register it in `openProductDb`.
  - Switch the project store over:
    - `personalize` reads `starred` and `last_visited_at` from `product_chat_preferences` by `(humanId, value.channelId)`.
    - `recordActivity(projectId, …)` and `setStarred(projectId, …)` resolve the project's `channel_id` and write the new table.
    - Leave their signatures unchanged.

- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: `npx vitest run packages/db`
  Expected: PASS, including the existing `project-order` and `projects` tests.

- [ ] **Step 6: Commit.**
  `git add packages/db packages/schemas && git commit -m "feat(db): per-chat stars and visits for every channel"`

---

### Task 2: Chat preference API and the service-agent name

**Files:**
- Create: `apps/api/src/chat-preferences.ts`, `apps/api/src/chat-preferences.test.ts`
- Modify: `apps/api/src/app.ts` (register next to `registerProjectRoutes`, l.141, before the engine proxy)

**Interfaces:**
- Consumes: `store.chatPreferences` (Task 1), `orgops.currentHuman`, `orgops.humanJson('/api/channels?includeArchived=1')`.
- Produces:
  - `registerChatPreferenceRoutes(app, {store, orgops}): void`
  - `GET /api/chat-preferences` returns `ChatPreference[]` for every channel the person can see.
  - `PUT /api/chat-preferences/:channelId/star` takes a `StarChatSchema` body and returns `ChatPreference`. It returns 404 when the channel is not in the person's channel list.
  - `POST /api/chat-preferences/:channelId/visit` returns 204. The 404 rule is the same.
  - `GET /api/service-agent` returns `{name:string|null}`. The name is the one in `product_settings['switchyard.agent']` (`{id, name}`), or `null` when the setting is unset. It is registered whether or not canvas is enabled.

- [ ] **Step 1: Write the failing tests.**
  - Write them in the style of `apps/api/src/projects.test.ts`: real `createEngine`, `createOrgOpsClient('http://engine', fetch)`, log in, then `product.app.request(...)`.
  - The tests:
    - `star then list returns the starred channel`.
    - `visit records lastVisitedAt`.
    - `star on a channel the human is not in returns 404 and stores nothing`. Another human creates a PRIVATE channel. Expect status `404`, and `store.chatPreferences.list(human.id,[id])` is `[]`.
    - `service agent name comes from the switchyard.agent setting with canvas off`. Build `createApp({canvasEnabled:false})`. Write the setting `{"id":"a1","name":"Switchyard"}`. Expect `{name:'Switchyard'}`.
    - `service agent is null when the setting is unset`.
    - `project star still works through PUT /api/projects/:id/star`, with GET `/api/chat-preferences` showing it starred.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/api/src/chat-preferences.test.ts`
  Expected: FAIL, 404 on unknown routes.

- [ ] **Step 3: Implement the routes.**
  - Use a sub-router with the same middleware shape as `apps/api/src/projects.ts:15`, which sets `human` and `channels`.
  - Parse bodies with the local `parse(schema, value)` pattern.
  - Read the setting with a small `store.db.prepare('SELECT value_json FROM product_settings WHERE key=?')`. Alternatively, add a `setting(key)` helper to `openProductDb` if one doesn't exist.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/api/src/chat-preferences.test.ts apps/api/src/projects.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit.**
  `feat(api): chat preference and service-agent endpoints`

---

### Task 3: Chat index (pure data layer)

**Files:**
- Create: `apps/user-ui/src/chat-index.ts`, `apps/user-ui/src/chat-index.test.ts`
- Modify: `apps/user-ui/src/App.tsx`
  - Export or move `channelVisibleToUserUi` (l.231), `isHumanAgentDirectChannel` (l.101) and `channelLabel` (l.177) into `apps/user-ui/src/channel-labels.ts`, so the pure modules can import them.
  - Add `latestMessageAt` state.

**Interfaces:**
- Consumes:
  - `Project` (with `channelId`, `starred` and `lastActivityAt`), `Channel`, `ChatPreference`.
  - `conversationAgent(channel, username, userId)`.
- Produces:
  ```ts
  export type ChatKind = 'project' | 'agent' | 'group';
  export type ChatTag = 'Public' | 'Shared with you' | null;
  export type ChatItem = {
    channelId:string; projectId:string|null; kind:ChatKind; name:string; description:string;
    agent:string|null; participants:ChannelParticipant[]; archived:boolean; archivedAt:number|null; archivedBy:string|null;
    starred:boolean; starredAt:number|null; activityAt:number; unread:number; tag:ChatTag; joined:boolean };
  export function buildChatIndex(input:{projects:Project[]; channels:Channel[]; preferences:ChatPreference[];
    latestMessageAt:ReadonlyMap<string,number>; unread:ReadonlyMap<string,number>|Record<string,number>;
    userId:string; username:string; viewerTeamIds:string[]; serviceAgent:string|null}): ChatItem[];
  export function starredChats(items:ChatItem[]): ChatItem[];
  export function recentChats(items:ChatItem[], limit:number): ChatItem[];
  export type ChatFilter = 'all'|'projects'|'agents'|'archived';
  export function filterChats(items:ChatItem[], filter:ChatFilter, query:string): ChatItem[];
  export function sortChats(items:ChatItem[], by:'activity'|'name'): ChatItem[];
  export function chatCounts(items:ChatItem[]): Record<ChatFilter,number>;
  export function chatsWithAgent(items:ChatItem[], agent:string): ChatItem[];
  export function chatHref(item:ChatItem): string;
  ```
  - `chatHref` returns `?view=projects&project=<id>` for a project and `?channel=<id>` otherwise.
  - `App.tsx` gains `latestMessageAt: Map<string,number>`. It is updated wherever an event is counted toward unread (the poll at l.1050 and the realtime handling at l.1085–1153), keeping the max `createdAt` per `channelId`.

The rules are below. Each one is a test in Step 1.
- **Visibility.** A channel is listed only when `channelVisibleToUserUi` is true. A preference whose channel is not in `channels` is dropped (Review Focus 2).
- **Projects.**
  - A channel with a project (matched by `project.channelId`) has kind `project`, `name = project.name` and `description = project.description`. It appears exactly once, even when `conversationAgent` also matches it (Review Focus 3).
  - `projectId` is set and `agent` is `null`.
- **Agent chats.**
  - A channel without a project whose `conversationAgent` is set has kind `agent`.
  - Its description is `With <agent>` plus `· <other humans' names>` when there are any.
  - The direct first channel's name is `First conversation` (today's label). Otherwise the name is `channelLabel`.
- **Group chats.** Everything else is kind `group`.
- **Switchyard.** A channel whose only agent is `serviceAgent` is still listed (it is a chat with people). `agent` never equals `serviceAgent`; that agent is ignored when picking the face.
- **Latest activity.** `activityAt` is the max of:
  - `preference.lastVisitedAt`;
  - `preference.lastOwnMessageAt`;
  - `latestMessageAt.get(id)`;
  - `project.lastActivityAt`;
  - the channel's `createdAt` (when present).
- **Tags.**
  - `Public`: `visibility === 'PUBLIC'` and the person is not a participant.
  - `Shared with you`: the person is a viewer share (see `channelVisibleToUserUi`).
  - `joined` is false for both of these.
- **Starred and Recent.**
  - `starredChats`: starred and not archived, ordered by `starredAt` ascending.
  - `recentChats`: not starred, not archived, `joined`, by `activityAt` descending, then `channelId`. At most `limit`.
- **Filters.**
  - `all`: not archived.
  - `projects`: kind `project` and not archived.
  - `agents`: kind `agent` and not archived.
  - `archived`: archived, any kind.
  - The query matches name, description, agent and participant names, case-insensitively.

- [ ] **Step 1: Write the failing tests** in `chat-index.test.ts`, one `it` per rule above, using small fixtures built inline. Names to use:
  - `lists a project chat once even when it has a conversation agent`
  - `drops preferences for channels that are gone`
  - `activity is the max of visit, own message, seen message and project activity`
  - `recent excludes starred, archived and unjoined chats and caps the list`
  - `starred keeps star order`
  - `tags public and shared chats`
  - `filter counts`
  - `chatsWithAgent includes projects where the agent is a member`
  - `chatHref`

  For example:
  ```ts
  expect(buildChatIndex({...base, projects:[p], channels:[ch(p.channelId,{agent:'Moss'})]})).toHaveLength(1);
  expect(buildChatIndex(...)[0]).toMatchObject({kind:'project', projectId:p.id, agent:null});
  ```

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/chat-index.test.ts`
  Expected: FAIL, module not found.

- [ ] **Step 3: Implement it.**
  - Implement `chat-index.ts`.
  - Move the three helpers into `channel-labels.ts` and import them back into `App.tsx`.
  - Add `latestMessageAt` state, plus a `chatPreferences` state that `loadShell` loads from `GET /api/chat-preferences`.
  - Add `serviceAgent` state, loaded from `GET /api/service-agent`.
  - Build `const chatIndex = useMemo(() => buildChatIndex({...}), [...])` in `App`.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui/src/chat-index.test.ts && npm run lint`
  Expected: PASS.

- [ ] **Step 5: Commit.**
  `feat(user-ui): one chat index for projects and agent chats`

---

### Task 4: Shared chat row, row menu and plain-chat creation

**Files:**
- Create: `apps/user-ui/src/components/ChatRow.tsx`, `components/chat-row.css`, `components/ChatRow.test.tsx`, `apps/user-ui/src/plain-chat.ts`, `apps/user-ui/src/plain-chat.test.ts`
- Modify: `apps/user-ui/src/App.tsx`
  - `handleStartConversation` (l.1542) calls `createPlainChat` instead of its inline create, subscribe and rollback.
  - Add `starChat`, `visitChat`, `renameChat` and `archiveChat` handlers.

**Interfaces:**
- Consumes: `ChatItem` (Task 3).
- Produces:
  ```ts
  export type ChatRowActions = {onOpen(item:ChatItem, newTab:boolean):void; onStar(item:ChatItem, starred:boolean):void;
    onRename(item:ChatItem):void; onArchive(item:ChatItem):void; onMembers?(item:ChatItem):void};
  export function ChatRow(props:{item:ChatItem; selected:boolean; variant:'sidebar'|'list'|'icon'; agentIcon?(name:string):string|undefined} & ChatRowActions): JSX.Element;
  export function ChatRowMenu(props:{item:ChatItem} & ChatRowActions & {onClose():void}): JSX.Element;
  export async function createPlainChat(input:{name:string; userId:string; agents:string[]; humans:string[]; fetcher?:typeof apiFetch}): Promise<{channelId:string}>;
  export function plainChatName(input:{agents:string[]; humans:string[]; existing:number}): string;
  ```
  - `plainChatName` returns `Chat with <first agent> <existing+1>`. When only people are picked, it returns `Chat with <first person>`.
  - `createPlainChat` calls `POST /api/channels` with `{name, visibility:'PRIVATE'}`, then subscribes the human and each agent. If any subscribe fails, it calls `DELETE /api/channels/:id` and throws `Error('Could not add everyone to the chat. Nothing was created.')`. Copy the request shapes and subscribe body from App.tsx l.1565–1597.
  - App handlers:
    - `starChat` uses `PUT /api/chat-preferences/:channelId/star`. It works for projects too: the same table, the same channel id.
    - `visitChat` is called from `selectChannel` and `selectProject(id)`. It replaces the `POST /api/projects/:id/visit` call in `Projects.tsx:68`.
    - `renameChat`: a project uses `PATCH /api/projects/:id` with `{name, description, expected}` (see `ProjectSettings.tsx:14`). A channel uses `PATCH /api/channels/:id` with `{name}`.
    - `archiveChat` uses the existing `setChannelArchived` (App.tsx l.1666).

- [ ] **Step 1: Write the failing tests.**
  - `ChatRow.test.tsx`, using `renderToStaticMarkup`:
    - `project row shows the # tile`.
    - `agent row shows the agent avatar` (contains `agent-avatar`).
    - `shows unread count instead of time when unread`.
    - `selected row has aria-current="page"`.
    - `row has Star and More buttons with labels` (`aria-label="Star <name>"`, `aria-label="More actions for <name>"`).
    - `menu lists Star, Rename, Archive, and Members only for projects`.
    - `starred item shows Unstar`.
  - `plain-chat.test.ts`, with an injected fetcher that records calls:
    - `creates, subscribes human then agents`. The order is POST, then subscribe for the human, then subscribe for each agent.
    - `rolls back when a subscribe fails`. The last call is a DELETE, and the call rejects with the exact message.
    - `plainChatName` cases.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/components/ChatRow.test.tsx apps/user-ui/src/plain-chat.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement it.**
  - The row is a `<li>`. It contains a main `<button>` that opens the chat (`Ctrl`/`⌘` click opens in a new tab with `chatHref`) and an actions group.
  - CSS shows the actions on `:hover` and `:focus-within`, and hides the time or count then.
  - The menu is a small popover list with `role="menu"`. It closes on Escape and on an outside click, and returns focus to `⋯`.
  - Rename opens a small inline dialog with one input. Archive uses no confirm (unarchive is available on the Archived filter); this matches today.
  - Visual details follow the mockup's `.row`, `.tile` and `.av` styles, using existing Nest tokens.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run the same two files plus `npm run lint`.
  Expected: PASS.

- [ ] **Step 5: Commit.**
  `feat(user-ui): shared chat row, row menu and plain chat creation`

---

### Task 5: New chat menu and picker

**Files:**
- Create: `apps/user-ui/src/components/NewChatMenu.tsx`, `components/new-chat.css`, `components/NewChatMenu.test.tsx`
- Modify: `apps/user-ui/src/App.tsx`
  - Add `startNewChat(agents, humans, draft?)`, built on `createPlainChat`. It opens the chat with the composer focused and, when given, puts `draft` in the composer as an unsent draft (use the existing drafts store in `drafts.ts`).
  - Remove `newAgentChat` (l.825) and the conversation dialog path it opened.

**Interfaces:**
- Consumes: `createPlainChat`, `plainChatName` (Task 4), `serviceAgent` (Task 3).
- Produces:
  ```ts
  export type PickerAgent = {name:string; icon?:string; description?:string; mine:boolean};
  export type PickerShared = {name:string; owner:string; icon?:string};
  export function pickerAgents(agents:Agent[], userId:string|null, serviceAgent:string|null): PickerAgent[]; // drops serviceAgent; mine first
  export function NewChatButton(props:{personalAgent:string|null; busy:boolean; canvas:boolean; collapsed?:boolean;
    onNewChat():void; onPicker():void; onProject():void; onCanvas():void}): JSX.Element;
  export function NewChatPicker(props:{agents:PickerAgent[]; people:{id:string;name:string}[]; shared:PickerShared[];
    preselect?:string[]; onStart(agents:string[], humans:string[]):void; onOpenShared(name:string):void; onClose():void}): JSX.Element;
  ```
- Behaviour, from spec §2:
  - The button calls `onNewChat` when `personalAgent` is set, and `onPicker` otherwise.
  - The ▾ menu items, in order:
    1. `New chat with <agent>` (hidden with no personal agent)
    2. `New chat with…`
    3. `New project`
    4. `New canvas` (only when `canvas`)
  - `onProject` routes to `selectProject(null, null, "new")`, today's form.
  - The picker:
    - Has checkboxes for agents and people.
    - Shows the shared group as buttons without checkboxes (`onOpenShared` calls `POST /api/collaboration/agents/:name/chat`, then opens the returned channel).
    - Has a `Start chat ↵` button, disabled until at least one person or agent is ticked.
    - Enter starts and Escape closes.
  - The button is busy while creating. On failure the existing error toast shows the thrown message.

- [ ] **Step 1: Write the failing tests.**
  - `NewChatMenu.test.tsx`:
    - `pickerAgents never includes the service agent and lists mine first`.
    - `button label is New chat`.
    - `menu hides New chat with <agent> without a personal agent`.
    - `New canvas only when canvas`.
    - `picker shows shared agents without checkboxes`.
    - `Start chat disabled with nothing picked`.
  - Use `renderToStaticMarkup` with an `open` prop or `defaultOpen` for the menu.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/components/NewChatMenu.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement it.**
  - Implement the component and wire `startNewChat` in App.
  - The people list comes from the humans App already loads for the conversation dialog.
  - Shared agents come from `GET /api/collaboration/agents`. Load them lazily on first picker open; on failure the group is hidden and the error logged with `console.warn`.

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run the same file plus `npm run lint`.
  Expected: PASS.

- [ ] **Step 5: Commit.**
  `feat(user-ui): new chat split button and picker`

---

### Task 6: Sidebar layout A

**Files:**
- Create: `apps/user-ui/src/components/Sidebar.tsx`, `components/sidebar.css`, `components/Sidebar.test.tsx`, `apps/user-ui/src/sidebar-selection.ts`, `apps/user-ui/src/sidebar-selection.test.ts`, `apps/user-ui/src/components/use-hover-freeze.ts` (+ test)
- Modify:
  - `apps/user-ui/src/App.tsx`: replace the aside body at l.2069–2170 (nav 2083–2089, the `view === "workspace"` section from 2091) with `<Sidebar …/>`; keep `SidebarResizer` (l.2171), the collapse toggle and the mobile drawer state.
  - `apps/user-ui/src/dashboard.css` (collapsed block l.109–160, `.product-nav` l.171) and `styles.css` (`.sidebar` l.39): remove the rules that only served the old trees.
  - `tests/browser/projects.ts:428-490`.
- Delete: `ProjectNavigation.tsx`, `project-navigation.css`, `agent-navigation.css`. Also delete `AgentNavigation`'s list component, after moving `AgentTab`, `canConnectApps` and `AgentWorkspaceTabs` to `components/agent-tabs.tsx` and updating imports in `Agents.tsx`.

**Interfaces:**
- Consumes:
  - `ChatItem`, `starredChats`, `recentChats` (Task 3)
  - `ChatRow` and its actions (Task 4)
  - `NewChatButton` (Task 5)
  - `MentionInbox` (`components/MentionInbox.tsx:11`)
  - `ThemeToggle` (`apps/nest-brand/Brand.tsx:24`)
  - `WorkspaceSettings` (moved out of `WorkspaceTopbar.tsx:199` and exported)
- Produces:
  ```ts
  export type SidebarLink = 'dashboard'|'canvas'|'chats'|'agents'|'community';
  export type SidebarSelection = {kind:'chat'; channelId:string} | {kind:'link'; link:SidebarLink} | {kind:'none'};
  export function sidebarSelection(input:{view:string; activeChannelId:string|null; selectedProject:string|null;
    chats:ChatItem[]; shownChannelIds:string[]}): SidebarSelection;
  export function useHoverFreeze<T>(value:T[], key:(t:T)=>string): {items:T[]; bind:{onPointerEnter():void; onPointerLeave():void}};
  export type SetupEntry = 'finish-setup'|'connect-apps'|null;
  export function Sidebar(props:{brand:ReactNode; collapsed:boolean; phone:boolean; chats:ChatItem[]; selection:SidebarSelection;
    counts:{chats:number; agents:number}; canvas:boolean; personalAgent:{name:string; icon?:string}|null;
    user:{name:string; email:string|null; avatar?:string}; tourSeen:boolean; setupEntry:SetupEntry; setupCard?:ReactNode;
    newChatBusy:boolean; actions:ChatRowActions; onLink(link:SidebarLink):void; onAllChats():void; onSearch():void;
    onNewChat():void; onPicker():void; onProject():void; onCanvas():void; onTour():void; onSettings():void;
    onSetup(entry:Exclude<SetupEntry,null>):void; onSignOut():void; onMention(channelId:string, eventId:string):void;
    onProjectAccessChanged():void; channelLabel(id:string, fallback:string):string}): JSX.Element;
  ```

**Selection rule** (spec §1, "Selection rule"):
- If `activeChannelId` is set and it is one of `shownChannelIds` (the rows on screen in Starred and Recent), the result is `chat`.
- Otherwise it is the link for the view:
  - `dashboard` → `dashboard`
  - `canvas` / `canvases` → `canvas`
  - `projects` / `workspace` / `chats` → `chats`
  - `agents` → `agents`
  - `community` → `community`

**Sidebar layout** (spec §1):
- **Order:** head, `NewChatButton`, the Search button (`Search` + `Ctrl K` or `⌘K` from `navigator.platform`), the five links, Starred (hidden when empty), Recent with `All chats`, the bottom slot, the account strip, and `Powered by nest`.
- **Links.** `data-tour` values: `chats` on Chats, `agents` on Agents, `community` on Community. Chats shows `counts.chats` and Agents `counts.agents`, both muted.
- **Recent:**
  - `recentChats(chats, phone ? 5 : 6)`, passed through `useHoverFreeze`.
  - With no chats, it shows the first-use note from §1.4. The `your agent <Name> joins by default.` clause appears only with a personal agent.
- **The bottom slot:**
  - `setupEntry === 'finish-setup'` and `setupCard` given → render `setupCard`.
  - Else `!tourSeen` → the tour card: `Start here · 3 steps`, using the large variant with a `Start the tour` button when there are no chats.
  - Else nothing.
- **The account strip:**
  - The avatar, the name and the email.
  - The bell opens the `MentionInbox` popover upwards, with an unread badge.
  - The gear opens `WorkspaceSettings`.
  - The name opens the account menu. Menu items, from §1.2:
    - `Signed in as <email>`
    - `Your agents`
    - `Workspace settings`
    - `Theme`
    - `Finish setup` or `Connect your apps`, when `setupEntry` is set
    - `Quick tour`
    - `Sign out`
- **Collapsed** (§1.3): icons only. Rows use `variant="icon"`, with a dot when unread and the chat name in `title`.
- **App wiring.**
  - `personalAgent` is the agent where `mode` is personal and `ownerHumanId === userId`. Reuse the existing personal-agent lookup that `Agents.tsx` uses.
  - `setupEntry` and `setupCard`:
    - If `apps/user-ui/src/first-day/` exists on main when you start this task, import `SetupCard` and `setupEntry` from there and move its render from App.tsx into the `setupCard` prop.
    - Otherwise pass `setupEntry={null}` and leave the props ready.
    - Record which case applied for the onboarding spec note (Task 11).

- [ ] **Step 1: Write the failing tests.**
  - `sidebar-selection.test.ts`, one test per row of the rule:
    - `open chat in Recent highlights only the row`.
    - `agent chat not in the sidebar highlights Chats`. This replaces today's double highlight.
    - `project workspace not shown highlights Chats`.
    - `agent page highlights Agents`.
    - `canvases highlight Canvas`.
  - `use-hover-freeze.test.ts`, which drives the hook through a tiny test harness with `react-dom/server` or a pure reducer `freezeOrder(prev, next, hovered)`. Put the logic in that exported pure function and test it:
    - `keeps previous order while hovered`
    - `shows new items appended while hovered`
    - `applies the new order after leave`
    - `drops removed items immediately`
  - `Sidebar.test.tsx`, using `renderToStaticMarkup`:
    - `links render in order Dashboard, Canvas, Chats, Agents, Community`.
    - `Canvas link hidden without canvas`.
    - `Starred hidden when none starred`.
    - `Recent shows first-use note naming the agent`.
    - `first-use note omits the agent clause without a personal agent`.
    - `setup card replaces the tour card`.
    - `tour card hidden once seen`.
    - `exactly one aria-current="page"` (count the occurrences).
    - `account menu lists Finish setup when setupEntry is finish-setup`.
    - `collapsed renders icon rows with titles`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/sidebar-selection.test.ts apps/user-ui/src/components/Sidebar.test.tsx apps/user-ui/src/components/use-hover-freeze.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement it and wire `<Sidebar>` into App.tsx.**
  - Delete the old trees and the `workspace` channel block.
  - The `onLink('chats')` route is `selectProject(null)` until Task 8 renames the view.
  - Match the mockup `sidebar-and-search.html` state A for spacing and order.

- [ ] **Step 4: Update the browser test.**
  - Rewrite `tests/browser/projects.ts:428-490` (the ten-project sidebar test) to assert:
    - the `Main navigation` region has the five links;
    - Recent shows at most 6 rows;
    - after starring one row through its `Star <name>` button, a `Starred` section holds it;
    - exactly one `[aria-current="page"]` in the sidebar with an agent chat open;
    - `All chats` opens the Chats page;
    - collapsed mode shows icon rows with titles;
    - at 390 px, `Menu` opens `.sidebar-mobile-open` and Recent shows at most 5 rows.
  - Add the hover check from Review Focus 4: hover the Recent list, post a message into the last Recent chat through the API, and assert the order is unchanged until `mouse.move` leaves.

- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui && npm run lint && node --import tsx tests/browser/projects.ts`
  Expected: PASS.

- [ ] **Step 6: Commit.**
  `feat(user-ui): sidebar layout A with Starred, Recent and account strip`

---

### Task 7: Slim the top bar

**Files:**
- Modify: `apps/user-ui/src/components/WorkspaceTopbar.tsx`, the pages that pass `search` or rely on global controls (`Community.tsx`, `Dashboard.tsx`, `Agents.tsx`, `Projects.tsx`, `App.tsx` l.1935, `canvas/CanvasesPage.tsx`, `canvas/CanvasView.tsx`), and `tests/browser/*` selectors that click top-bar controls (`grep -rln "Workspace settings\|Account menu\|workspace-topbar" tests/browser`).

**Interfaces:**
- Produces: `WorkspaceTopbar({onMenu, leading?, actions?}): JSX.Element | null`.
  - It returns `null` on desktop when both `leading` and `actions` are empty.
  - It always renders the ☰ `Menu` button on phones (CSS-gated, as today).
- `WorkspaceHeaderProvider` and `WorkspaceActions` go away. Their consumers now take the same callbacks through `Sidebar` props (Task 6).
- Delete the `search` prop. Callers that passed page search keep that input inside their own page header (`actions`).

- [ ] **Step 1: Write the failing test.**
  Add `WorkspaceTopbar.test.tsx`:
  - `renders nothing on desktop without leading or actions`.
  - `never renders theme, bell, settings or account controls`. The markup has no `Workspace settings`, no `Notifications` and no `Sign out`.
  - `renders the Menu button`.

- [ ] **Step 2: Run the test and confirm it fails.**
  Run: `npx vitest run apps/user-ui/src/components/WorkspaceTopbar.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement it.**
  - Strip `WorkspaceControls`.
  - Move `WorkspaceSettings` out to `components/WorkspaceSettings.tsx`, where the sidebar uses it.
  - Update each caller.
  - Update browser selectors in tests that opened settings or the account from the top bar, so they use the sidebar account strip (`getByRole('button', {name: 'Workspace settings'})` inside `Main navigation`).

- [ ] **Step 4: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui && npm run lint && node --import tsx tests/browser/dashboard.ts && node --import tsx tests/browser/community.ts`
  Expected: PASS.

- [ ] **Step 5: Commit.**
  `refactor(user-ui): move global controls from the top bar into the sidebar`

---

### Task 8: Chats page and the `?view=projects` alias

**Files:**
- Create: `apps/user-ui/src/Chats.tsx`, `apps/user-ui/src/chats.css`, `apps/user-ui/src/Chats.test.tsx`, `apps/user-ui/src/view-url.ts`, `apps/user-ui/src/view-url.test.ts`
- Modify:
  - `apps/user-ui/src/App.tsx`:
    - the view type at l.374 adds `"chats"`;
    - `readView` replaces the inline parsing at l.374, 962, 970 and 1376–1405;
    - `selectProject(null)` routes to `chats`;
    - the render at l.2199 picks `<Chats>` when there is no project.
  - `apps/user-ui/src/Projects.tsx`: remove the list and grid branch, the star buttons and `existingChats`. Keep the project workspace, `new` form and access gate. The `projectId`-less render now only serves `tab === "new"`.
  - `apps/user-ui/src/Dashboard.tsx`: relabel the Projects counts that count chats to Chats.
  - `tests/browser/projects.ts`.

**Interfaces:**
- Consumes: `ChatItem`, `filterChats`, `sortChats`, `chatCounts`, `starredChats` (Task 3), `ChatRow` (Task 4), `NewChatButton` (Task 5).
- Produces:
  ```ts
  export type View = 'dashboard'|'workspace'|'agents'|'chats'|'projects'|'community'|'canvas'|'canvases';
  export function readView(url:URL): {view:View; rewrite:URL|null};
  ```
  - `?view=projects` without `project` and without `tab=new` returns `view:'chats'`, and `rewrite` is the same URL with `view=chats`. App applies it with `history.replaceState`.
  - `?view=projects&project=…` and `?view=projects&tab=new` keep `projects`.
  - `?view=chats` returns `chats`.
  - `?channel=…` returns `workspace`.
  - Agents, community, canvas and canvases are unchanged.
  - Keep the onboarding-entry special case.
- `Chats(props:{chats:ChatItem[]; selectedChannelId:string|null; actions:ChatRowActions; newChat:ReactNode; onMenu():void}): JSX.Element`.

**Page details** (spec §4):
- **Header.** Lead copy verbatim:
  `Every chat you're in, newest activity first. Projects are chats with files and members. Star the ones you want in the sidebar.`
- **Toolbar:**
  - a filter input with placeholder `Find a chat by name, person or agent`;
  - the segmented filter `All n · Projects n · With agents n · Archived n`;
  - `Sort: Latest activity ▾` (or `Name`).
- **Table:**
  - A `Starred` group first (filter `all` only), then `Everything else · latest activity first`.
  - Rows use `variant="list"`, with participant avatars, the time (bold when unread) and the badge.
  - The first 30 rows, then `Show n more`.
  - Archived rows show `Archived by <name> · <date>` when `archivedBy` / `archivedAt` are known, and `Archived` otherwise.
- **Empty states:**
  - `Your next chat starts here`, with the New chat button.
  - `No chats match "<q>"`, with `Search Archived` (switches the filter) and `＋ New chat "<q>"`. That button calls `startNewChat([personalAgent], [], q)`, or opens the picker with no personal agent.

- [ ] **Step 1: Write the failing tests.**
  - `view-url.test.ts`:
    - `projects without project rewrites to chats`.
    - `projects with project stays`.
    - `projects tab new stays`.
    - `channel is workspace`.
    - `chats is canonical`.
  - `Chats.test.tsx`:
    - `counts in the segmented filter`.
    - `starred group first`.
    - `shows 30 then Show n more`.
    - `empty state copy`.
    - `no-match copy with the query`.
    - `archived filter lists archived of any kind`.
    - `Public and Shared with you tags render`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/view-url.test.ts apps/user-ui/src/Chats.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement it.**
  - Implement `Chats.tsx` and `view-url.ts`, and wire them into App.
  - Remove the list branch from `Projects.tsx`, along with its now-unused imports (`projectOrder` and `splitArchived`, if they have no other users).

- [ ] **Step 4: Update the browser test.**
  In `tests/browser/projects.ts`:
  - Replace the `.project-grid .project-summary` assertions with Chats-page rows (`getByRole('list', {name: 'Chats'})`).
  - Add `?view=projects` loading Chats, with `page.url()` containing `view=chats`.
  - Add `?view=projects&project=<id>` opening the workspace.
  - Add the Archived filter showing an archived agent chat.

- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui && npm run lint && npm run test:ui:projects`
  Expected: PASS.

- [ ] **Step 6: Commit.**
  `feat(user-ui): Chats page lists every chat; ?view=projects redirects`

---

### Task 9: Agents page and agent Chats tab

**Files:**
- Create: `apps/user-ui/src/AgentChats.tsx`, `apps/user-ui/src/AgentsOverview.tsx`, `apps/user-ui/src/AgentsOverview.test.tsx`, `apps/user-ui/src/AgentChats.test.tsx`
- Modify:
  - `apps/user-ui/src/Agents.tsx`: the list view becomes `AgentsOverview`. The detail view gets a header and tabs.
  - `components/agent-tabs.tsx`: `AgentTab = 'chats'|'settings'|'connections'`, default `'chats'`.
  - `apps/user-ui/src/SharedPersonalAgents.tsx`: render nothing when the list is empty or fails, and `console.warn` on failure.
  - `apps/user-ui/src/App.tsx`: `selectAgent` tab parsing, where `?tab=settings` still selects Settings and no tab means Chats.
  - `tests/browser/agents.mjs`.

**Interfaces:**
- Consumes: `chatsWithAgent`, `filterChats` (Task 3), `ChatRow` (Task 4), `NewChatPicker`, `pickerAgents` (Task 5), `serviceAgent`, `setupEntry`.
- Produces:
  - `AgentsOverview(props)`, with these props:
    - data: `{agents:Agent[]; userId:string|null; serviceAgent:string|null; chats:ChatItem[]; shared:PickerShared[]; setupEntry:SetupEntry}`
    - callbacks: `onNewChat(agent:string)`, `onPicker()`, `onSettings(agent:string)`, `onConnectedApps(agent:string)`, `onOpenShared(name:string)`, `onAdd()`, `onOpenChat(item:ChatItem)`
    - returns `JSX.Element`.
  - `AgentChats(props:{agent:string; chats:ChatItem[]; actions:ChatRowActions}): JSX.Element`. It has a filter field and `Active · Archived`.

**Overview** (spec §5):
- **Header.** `Find an agent` filters the cards. Then `＋ Add an agent` (today's `onCreate` / resume-setup) and `＋ New chat with… ▾`.
- **Your agent hero card,** shown only when the person has a personal agent:
  - `Your agent` tag, then `Running` or `Stopped` (from `AgentRuntimeStatus` data).
  - The description.
  - `＋ New chat with <Name>`, `Settings`, `Connected apps`.
    - `Connected apps` calls `onConnectedApps`. App opens `<FirstDay mode="layer" startAt="connect">` when `setupEntry !== null` and that component exists. Otherwise it routes to `?view=agents&agent=<name>&tab=connections`.
  - The latest 3 chats with it, and `All n →`.
- **Team agents.** A 3-column grid (1 column at 390 px). Each card has `n chats with you`, `Settings` and `＋ Chat`. `＋ Chat` always creates a new plain chat.
- **Teammates' agents.** `Owned by <name>` and `Chat`. The section is hidden when empty or on error.
- **System.** Only `serviceAgent`, when it is set and present in `agents`. The card copy is `Works in the background. You don't chat with it.` It has no buttons.
- **Exclusions.** `serviceAgent` is excluded from the hero card, Team and the picker. Remove the count cards.

**Agent page:**
- Breadcrumb `Agents / <Name>`, status, `＋ New chat`.
- Tabs Chats (default), Settings (today's `AgentDetails`, unchanged) and Connected apps (only when `canConnectApps`).
- A `Project · <Agent> is a member` description on project rows in the Chats tab.

- [ ] **Step 1: Write the failing tests.**
  - `AgentsOverview.test.tsx`:
    - `hero card only with a personal agent`.
    - `service agent appears only under System with the background copy and no buttons`.
    - `NestSystem-like system-role agent stays in Team with + Chat`: give it an agent with `role:'SYSTEM'` and name `NestSystem`; it has a `＋ Chat` button.
    - `Teammates' agents hidden when empty`.
    - `no count cards` (no `Running` stat card heading).
    - `n chats with you`.
  - `AgentChats.test.tsx`:
    - `lists project rows with the member description`.
    - `Archived toggle`.
  - An `agent-tabs` parsing test: `?tab=settings` gives settings, and a missing tab gives chats.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/AgentsOverview.test.tsx apps/user-ui/src/AgentChats.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement it.** Follow `chats-and-agents-pages.html` (Agents and Agent page states).

- [ ] **Step 4: Update the browser test.**
  Update `tests/browser/agents.mjs` selectors for the new page:
  - The `＋ Chat` button on a team agent creates a chat and opens it.
  - The agent page opens on Chats.
  - `&tab=settings` opens Settings.
  - Switchyard: with the service-agent setting written for a test agent, it shows only under System and never in the picker.

- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui && npm run lint && npm run test:ui:agents`
  Expected: PASS.

- [ ] **Step 6: Commit.**
  `feat(user-ui): agents page with your agent first, quick chats and a Chats tab`

---

### Task 10: Ctrl K search everywhere

**Files:**
- Create: `apps/user-ui/src/search/search-model.ts`, `search/search-model.test.ts`, `search/SearchPalette.tsx`, `search/search.css`, `search/SearchPalette.test.tsx`
- Modify:
  - `apps/user-ui/src/App.tsx`: `handleShortcut` (l.1341–1355) opens the palette instead of New project, and is not blocked by inputs; the sidebar `onSearch`.
  - `apps/user-ui/src/canvas/CanvasView.tsx`:
    - remove its own Ctrl K effect (l.1274–1286);
    - give the palette a `This canvas` source built from `searchIndex(...)` (state l.1257, index l.1260, choose l.1265);
    - the toolbar search button (l.2053) opens the palette;
    - remove the `CanvasSearch` render at l.2078.
  - `tests/browser/canvas/find.ts`.
- Delete: `apps/user-ui/src/canvas/CanvasSearch.tsx`, if nothing else imports it. Keep `canvas/search.ts`.

**Interfaces:**
- Consumes:
  - `ChatItem`, `recentChats` (Task 3)
  - `pickerAgents` (Task 5)
  - `serviceAgent`
  - `listCanvases()` (`canvas/api.ts:59`)
  - `GET /api/community/skills?q=`
  - the canvas `searchIndex` items
- Produces:
  ```ts
  export type SearchTab = 'this-canvas'|'all'|'chats'|'agents'|'canvases'|'community';
  export type SearchHit = {id:string; group:'Recent'|'This canvas'|'Chats'|'Agents'|'Canvases'|'Community'|'Actions';
    label:string; detail?:string; match:[number,number][]; href?:string; run():void; actions?:{label:string; run():void}[]};
  export function searchGroups(input:{query:string; tab:SearchTab; chats:ChatItem[]; agents:PickerAgent[]; canvases:{id:string;name:string;updatedAt:number}[];
    community:{name:string;description:string}[]; canvasItems?:ReturnType<typeof searchIndex>; personalAgent:string|null;
    handlers:SearchHandlers}): SearchHit[];
  export function matchRanges(text:string, query:string): [number,number][];
  export function SearchPalette(props:{open:boolean; onClose():void; tabs:SearchTab[]; initialTab:SearchTab; source:SearchSource}): JSX.Element|null;
  export function useSearchShortcut(open:()=>void, blocked:()=>boolean): void;
  ```
  - `useSearchShortcut` handles Ctrl K and ⌘K.
  - It ignores the press when `blocked()` is true, meaning another modal is open (check `document.querySelector('[role="dialog"][aria-modal="true"]')` other than the palette). That covers Review Focus 5.
  - It does **not** skip inputs or the composer. Confirmed: no composer binds Ctrl K.

**Behaviour** (spec §3):
- **Empty query:**
  - `Recent`: the sidebar list (`recentChats(…, 6)`) merged with canvases by `updatedAt`, up to 8.
  - Then `Actions`:
    - `New chat with <agent>` (only with a personal agent)
    - `New project`
    - `Workspace settings`
- **Query:**
  - The groups, in order: Chats, Agents (excluding `serviceAgent`), Canvases, Community (server `q`, debounced 200 ms), and `Actions` with `New chat about "<q>"`.
  - Name matches rank first, then description matches.
  - The first hit is active.
- **Tabs.** A tab other than All shows only its group, plus Actions.
- **On a canvas.** The tabs start with `This canvas`, and All shows `This canvas` hits first, then the other groups under `Everywhere else`.
- **No results.**
  - `Nothing matches "<q>"`
  - `Try fewer words, or look in Archived chats.`
  - a link that opens Chats with the Archived filter
  - `New chat about "<q>"`
- **Keys:**
  - Esc closes.
  - ←/→ change tab.
  - ↑/↓ move.
  - ↵ runs.
  - Alt ↵ opens the hit's `actions`. Agents get `New chat with <agent>`, `Open <agent> settings` and `Connected apps` when `canConnectApps`.
  - Ctrl/⌘ ↵ opens `href` in a new tab.
- **Placeholder:** `Search chats, agents, canvases…`
- **Phones:** a full-screen sheet at 390 px.
- **Focus.** It returns to the element that opened the palette when it closes.

- [ ] **Step 1: Write the failing tests.**
  - `search-model.test.ts`:
    - `empty query shows Recent then Actions`.
    - `query groups in order with Actions last`.
    - `service agent never appears`.
    - `name match ranks above description match`.
    - `matchRanges finds case-insensitive ranges`.
    - `tab filters to its group plus Actions`.
    - `canvas tab first and Everywhere else after on a canvas`.
    - `no-result query returns only the New chat about action`.
  - `SearchPalette.test.tsx`:
    - `renders the placeholder`.
    - `renders tabs All · Chats · Agents · Canvases · Community`.
    - `no-results copy`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  Run: `npx vitest run apps/user-ui/src/search`
  Expected: FAIL.

- [ ] **Step 3: Implement it.** Wire it in App and CanvasView. Load canvases on first open with `listCanvases()`, cached for the session; a failure hides the group.

- [ ] **Step 4: Update the browser tests.**
  - Update `tests/browser/canvas/find.ts` to the palette (`getByRole('dialog', {name: 'Search'})`, the `This canvas` tab).
  - Add `tests/browser/search.ts`:
    - Ctrl K from the dashboard opens the palette.
    - Typing a chat name, then ↓ and ↵, opens it.
    - Ctrl K inside the composer opens it.
    - Ctrl K while the New project form is open does nothing.
    - Alt ↵ on an agent shows its actions.
    - `New chat about "x"` opens a new chat with `x` in the composer and no message sent.
    - A 390 px full-screen sheet.
  - Add `"test:ui:search": "node --import tsx tests/browser/search.ts"` to `package.json`, and append it to `test:ui:projects`.

- [ ] **Step 5: Run the tests and confirm they pass.**
  Run: `npx vitest run apps/user-ui && npm run lint && npm run test:ui:search && npm run test:ui:canvas`
  Expected: PASS.

- [ ] **Step 6: Commit.**
  `feat(user-ui): Ctrl K search everywhere, including this canvas`

---

### Task 11: Tour targets, docs and the full check

**Files:**
- Modify:
  - `apps/user-ui/src/components/QuickTour.tsx`: target `projects` becomes `chats`, with step copy saying Chats. The Community and Agents steps point at the sidebar links.
  - `tests/browser/quick-tour.mjs`, `tests/browser/onboarding.ts`, and every remaining browser file from `grep -rln "data-tour=\"projects\"\|project-navigation\|agent-navigation\|View all projects" tests/browser`.
  - `docs/ROADMAP.md`: the navigation hierarchy and agent navigation sections.
  - `docs/SPEC.md`: the sidebar, Ctrl K and Chats naming.
  - `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md` ("Sidebar redesign"): add a note saying which change landed first (from Task 6).
  - `.gitignore`: add `.superpowers/`.
- Add to the commit: `docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md`, `docs/superpowers/specs/2026-12-12-sidebar-navigation/`, and this plan.

- [ ] **Step 1: Update the tour and its browser test.** The tour must walk New chat → Chats → Agents → Community through the sidebar.
  Run: `npm run test:ui:tour`
  Expected: PASS.

- [ ] **Step 2: Fix the remaining browser selectors** found by the grep above.
  Run: `npm run test:ui:onboarding && npm run test:ui:chat && npm run test:ui:canvas && npm run test:ui:community && npm run test:ui:dashboard`
  Expected: PASS.

- [ ] **Step 3: Update the docs and `.gitignore`.**

- [ ] **Step 4: Run the full check.**
  Run: `npm test && npm run lint && npm run build`
  Expected: all pass. Report any failure with its output, and don't paper over it.

- [ ] **Step 5: Compare the screens against the mockups.**
  - Check by eye against `sidebar-and-search.html` and `chats-and-agents-pages.html`, desktop and 390 px:
    - sidebar expanded, collapsed and first use;
    - account menu;
    - Ctrl K empty, typing, no results and on a canvas;
    - Chats page;
    - Agents page;
    - agent page.
  - Ask the user before keeping any visible deviation not already recorded in the spec.

- [ ] **Step 6: Commit.**
  `docs: sidebar navigation, Chats and Ctrl K in ROADMAP and SPEC`

The user tests locally before anything is pushed. Opening the PR (one PR, listing the recorded mockup deviations, with desktop and mobile screenshots attached via `gh pr edit --attach`) happens only after they say so.
