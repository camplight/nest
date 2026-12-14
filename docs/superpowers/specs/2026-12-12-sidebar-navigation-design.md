# Sidebar navigation, Chats page, Agents page and Ctrl K search

## Intent

The left sidebar does two jobs. People use it to **get back to what they were doing** and
to **start something new**. Today it does neither well:

- **The same thing lives in two places.** A project and an agent chat are both engine
  channels with people and agents in them. The sidebar still puts them in two trees with
  different rules: Projects → 5 newest, and Agents → each agent → its chats.
- **Unrecognisable shortcuts.** The project shortcuts are the 5 newest projects. When those
  were made from the canvas, they all read "New chat".
- **Two creation buttons that make different things.** "New project" sits under Projects,
  and each agent has its own "New chat".
- **The selection highlight is wrong.** Projects and Agents both look selected while an
  agent chat is open, because `inProjects` counts the `workspace` view.
- **Inconsistent controls.** The arrow, −/+ and per-agent +/− all open and close sections,
  and the agent list grows without bound, pushing Community down.
- **Tools split across two places.** Search, notifications, settings, account, theme and the
  tour live in a separate top bar.

The user treats projects and agent chats as basically the same thing: a chat with people,
agents and shared context. They will redefine what a project is later. This work changes
navigation and the list pages only. It does not change what a project is.

## Decisions (agreed with the user, 2026-12-12)

- **Sidebar layout A:** fixed links plus Starred and Recent. It was chosen over B (one chat
  list with filter chips) and C (icon rail plus panel), which came second.
- **Ctrl K search everywhere,** modelled on Claude's search dialog.
- **Projects becomes Chats.** The sidebar link and the list page are called **Chats** and
  list every chat: projects and chats with agents. A project is a kind of chat, one with
  files, members and a brief.
- **The Chats page opens on All,** with the filters `All · Projects · With agents · Archived`.
- **Agents page:**
  - Your agent comes first.
  - Every agent has its own `＋ Chat`, and a `＋ New chat with…` picker sits at the top.
  - Opening an agent shows a **Chats** tab, which replaces the agent folders in the sidebar.
  - "Teammates' agents" is hidden when nobody has shared an agent.
- **Follow-up decisions (the same day, after a builder review):**
  - `New chat` and `＋ Chat` create a **plain chat**, not a project. Only `New project`
    makes a project.
  - Three mockup extras are left out of this round (see Non-goals).
  - Everything ships as **one PR**.
- **Design references (the mockups):**
  - `docs/superpowers/specs/2026-12-12-sidebar-navigation/sidebar-and-search.html` covers
    the layout A states and the Ctrl K states.
  - `docs/superpowers/specs/2026-12-12-sidebar-navigation/chats-and-agents-pages.html`
    covers the Chats page and the Agents page.
  - Each has a "Today" view rebuilt from the code. Open them from a checkout so the icons
    load.
  - Build to these mockups. Any visible deviation must be recorded here, and the user
    asked first.
  - Layout C states in the first file are a rejected alternative, kept for reference.

## Goals

- From any screen, one click reopens any of your latest chats, whether a project or an
  agent chat.
- One click starts a chat with your own agent. Two clicks start one with any other agent or
  person.
- Ctrl K (⌘K on Mac) finds any chat, agent, canvas or Community skill by name.
- The sidebar has stable positions. The five links never move, and exactly one item is
  highlighted.
- Every chat a person can open today stays reachable: projects, agent chats, group chats,
  shared chats and archived chats.

## Non-goals

- Redefining a project, or migrating projects and standalone chats into one record.
- Searching message text. OrgOps has no text search over events. If wanted, it belongs in
  OrgOps first.
- Naming chats automatically from the first message. "New chat" remains the default name,
  and the row menu offers Rename.
- Per-step tour progress. The mockup's "1 of 3 steps done" ring is replaced by today's
  seen/unseen state (see Builder's calls).
- Redesigning the project workspace (Chat/Files tabs), Community, the canvas or Dashboard
  beyond relabelling.
- Layout C.
- **Mockup extras left out on purpose:** these are recorded deviations, agreed with the
  user.
  - The agent page's separate **Skills** tab. Skills stay inside Settings, as today.
  - The tour card's "1 of 3 steps done" progress ring.
  - **Open on canvas** in the row menu. No such feature exists yet.
- Changing what the canvas's own "New chat" creates. It still makes a project.

## Anti-goals (a failure even if it works)

- Lists that reorder under the cursor, or stable links that move.
- A chat reachable today that is no longer reachable.
- Breaking old URLs or bookmarks: `?view=projects`, `?project=…`, `?channel=…`, `?view=agents`.
- Starting, renaming, deleting or offering a chat with the stopped Switchyard agent
  (`NEST_SWITCHYARD_AGENT_NAME`).
- Conversion tactics on these screens, such as badges for things that don't need the
  person. They are Operate screens: predictable and fast beats persuasive.

## Constraints

- **Repository boundaries (AGENTS.md):**
  - All UI is in `apps/user-ui`.
  - Nest product state (stars, visits) lives in `packages/db`, with a numbered migration
    and matching types in `packages/schemas`.
  - Engine data comes over HTTP only.
  - `vendor/orgops` is not edited.
- **Data available today:**
  - `GET /api/projects` returns `starred` and `lastActivityAt`. `lastActivityAt` is
    personal: the max of creation, your last visit and your last own message
    (`packages/db/src/projects.ts`). `PUT /api/projects/:id/star` sets the star.
  - `GET /api/channels?includeArchived=1` returns every channel with participants and
    `archivedAt`. Standalone chats are channels with no project (`standaloneChannels` in
    `App.tsx`). Their agent is found by `conversationAgent`.
  - Unread counts are worked out in the browser from the latest 100 `message.created`
    events and the last time each channel was seen (`App.tsx`, around line 1050).
  - Agent chats have no last-activity value and no star.
  - `GET /api/collaboration/agents` lists teammates' shared personal agents, and
    `POST …/:name/chat` opens one.
  - `GET /api/community/skills?q=` searches Community.
  - The canvases list comes from the Canvases page API.
  - Channel archive and unarchive exist (`channel-archive.ts`).
- **Ctrl K today:**
  - Outside the canvas it opens New project (`App.tsx`, `handleShortcut`).
  - On the canvas it opens `CanvasSearch` ("cards, areas, chats and canvases"), and it
    leaves composers alone.
- **The top bar:** `WorkspaceTopbar` is used by App (chat), Dashboard, Projects, Agents,
  Community, CanvasesPage and CanvasView. It holds the page-specific leading content (back
  links, project title, Archived tag) and the mobile ☰ button, as well as the global
  controls.
- **Quick tour targets:** `data-tour="projects" | "agents" | "community"`, with step copy
  in `QuickTour.tsx`.
- **Sidebar preferences:** collapsed and expanded is remembered per browser, with the
  canvas collapsed by default. The width is resizable, 200–440 px. These stay.
- **Mobile:** phones use the drawer. Every state must work at 390 px wide.

## Approaches considered

1. **A · Fixed links + Recent.** Chosen.
   - "New chat" and Search at the top, then five fixed links, then Starred and Recent.
   - Recent mixes project chats and agent chats.
   - The smallest change from today: stable positions, plus a separate recent list
     (the "recently used fonts" pattern).
2. **B · One Chats list with filter chips.** The sidebar is mostly one chat list, and
   agents are filter chips. Rejected because it makes the sidebar a second Chats page, and
   chips wrap as the number of agents grows.
3. **C · Icon rail + panel.** A fixed icon strip with a panel per section. It has the most
   room for lists, but two levels to learn, and it's a bigger break from today's habits.
   It came second.

**For the list page's name**, the options were:
- **Chats:** chosen. It is plain, and it matches "New chat" and "All chats".
- **Conversations:** too long for the sidebar.
- **Work:** vague.
- **Keep Projects:** wrong once agent chats are listed.

## The design

### 1. Sidebar (layout A)

From top to bottom:

1. **Head:** the instance brand and the collapse toggle (unchanged).
2. **`＋ New chat`:** the one lime primary button. A ▾ part opens the New chat menu (§2).
3. **Search field,** reading `Search` with a `Ctrl K` hint (⌘K on Mac). It is a button that
   opens Ctrl K (§3). It is not an inline filter.
4. **Five fixed links:** Dashboard, Canvas (only when canvas is available, as today),
   **Chats**, Agents and Community.
   - Chats shows the count of active chats and Agents the count of agents, both muted.
   - Their order and position never change.
5. **Starred:** your starred chats, any kind, in the order they were starred.
   - The section is hidden when there are none.
   - It has no cap, because starring is deliberate.
6. **Recent** (with an `All chats` link to the Chats page): your latest chats of any kind,
   latest activity first, excluding starred and archived ones.
   - Up to 6 rows on desktop and 5 on phones.
   - Projects show a `#` tile, and agent chats show the agent's avatar.
   - Each row shows unread count or relative time.
   - The open chat is highlighted in whichever section holds it.
7. **The bottom slot** holds at most one card:
   - **The setup card** from first-day onboarding (§1.5) while `setupEntry(...)` returns
     `"finish-setup"`.
   - Otherwise the **tour card** (`Start here · 3 steps`), until the person has seen or
     dismissed the tour.
   - Otherwise nothing.

   The tour card shows only once setup is finished or skipped.
8. **Account strip:** avatar, name and email. It has the bell (mention inbox, with an unread
   badge) and the settings gear (Workspace settings). Clicking the name opens the account
   menu (§1.2).
9. **`Powered by nest`,** small.

**Selection rule:** exactly one item is highlighted:
- the chat row when a chat is open;
- otherwise the link for the current page: Dashboard, Canvas (including a canvas), Chats
  (including a project's workspace that is not in the list), Agents (including an agent's
  page) or Community.

**Removed:**
- the Projects tree and its 5 shortcuts;
- the Agents tree, its sidebar search, the per-agent chat folders and "New chat" links;
- the `view === "workspace"` channel-group block and its Archived group (these chats are
  now on the Chats page).

#### 1.1 Row interactions

- **Hover or focus on a row:** the time or unread count is replaced by `☆` (Star or Unstar)
  and `⋯`.
- **The `⋯` menu:** Star or Unstar, Rename and Archive. It is the same menu as on the
  Chats page.
- **Nothing reorders while the pointer is over the sidebar.** A Recent reorder caused by new
  activity waits until the pointer leaves.

#### 1.2 Account menu and notifications

- **Account menu:**
  - `Signed in as <email>`.
  - Your agents, which opens the Agents page.
  - Workspace settings, which opens today's settings dialog.
  - Theme, today's toggle as a menu item.
  - The onboarding entry from `setupEntry(...)` (§1.5), when there is one: `Finish setup`
    while the setup card shows, otherwise `Connect your apps`.
  - Quick tour.
  - Sign out.
- **The bell:** opens today's `MentionInbox` content in a popover anchored to the strip,
  opening upwards. Behaviour is unchanged.

#### 1.3 Collapsed

The icon-only sidebar (72 px) shows, in order:
- the `＋` button and a search icon;
- the five link icons;
- a divider, then Starred and Recent as icons (the `#` tile or the agent avatar), each with
  an unread dot and a tooltip with the chat name;
- at the bottom: the bottom-slot card when there is one, then the bell, settings and your
  avatar.
  - The setup card collapses to the agent's avatar (or a setup icon) with a dot and a
    `Finish setup` tooltip.
  - The tour card collapses to an icon with a `Start here` tooltip.

#### 1.4 First use

(Onboarding owns a new member's first screens. This is what the sidebar shows once they
reach the app with no chats yet.)

With no chats, Recent shows a dashed note: `Chats you open show up here, newest first.
Start one with New chat — your agent <Name> joins by default.` The last clause is omitted
when the person has no personal agent. The tour card is the larger variant, with a
`Start the tour` button.

#### 1.5 First-day onboarding entry points

First-day onboarding (`2026-12-12-first-day-onboarding-design.md`, section "Sidebar
redesign"; plan `2026-12-12-first-day-onboarding-1-flow.md`, Task 6) adds two entry points.
This sidebar keeps them as they are.

- **`SetupCard`** (`apps/user-ui/src/first-day/SetupCard.tsx`) shows
  `Finish setting up <agent name>` (or `Nest` with no agent) and a `Finish setup` button.
  - It sits in the bottom slot (item 7) and takes the tour card's place while it shows.
  - It is rendered unchanged, with its `collapsed` prop driving the collapsed form.
  - On phones it is inside the drawer, like the rest of the sidebar.
- **Account-menu items:** driven by the same `setupEntry` helper.
  - `Finish setup` while the card shows.
  - `Connect your apps` afterwards, which reopens onboarding's apps step
    (`<FirstDay mode="layer" startAt="connect">`).
  - Neither appears when `setupEntry` returns `null`.
- **The takeover and the layer** cover the whole window, so the sidebar does nothing for
  them.
- **Order of landing:** whichever change lands second adapts to the other. Neither blocks
  the other.
  - **Onboarding first:** this PR moves `SetupCard` from above "Powered by" into the bottom
    slot. It also moves the onboarding items from `WorkspaceTopbar`'s account menu into the
    sidebar account menu.
  - **This PR first:** onboarding's Task 6 targets the sidebar's bottom slot and account
    menu instead of `WorkspaceTopbar`.

#### 1.6 The top bar after the move

`WorkspaceTopbar` loses its global controls: search, tour pill, theme, bell, settings and
account. It keeps a slim page header for page-specific leading content and actions, and the
☰ button on phones. Pages with nothing page-specific on desktop show no top bar.

### 2. New chat

- **`＋ New chat`** creates a **plain chat** (not a project) with the person's own agent
  straight away, then opens it with the composer focused.
  - It uses today's channel path: `POST /api/channels`, a `PRIVATE` channel named
    `Chat with <Agent> <n>` (today's `newAgentChat` naming), then subscribe the person and
    the agent.
  - It keeps today's rollback: if adding participants fails, delete the new channel and
    say so.
  - Feedback (busy button, error toast) follows the 2026-12-11 new-chat-feedback design.
  - With no personal agent, the button opens "New chat with…" instead.
- **The ▾ menu:**
  1. `New chat with <agent>`: the same as the button. Not shown with no personal agent.
  2. `New chat with…`: the picker.
     - Tick agents (yours and team agents) and people, then `Start chat ↵`. This creates the
       same kind of plain chat with all of them subscribed, named after the first agent, or
       `Chat with <person>` when only people are picked.
     - Teammates' shared agents are listed in their own group, without checkboxes.
       Choosing one opens your chat with it through `POST /api/collaboration/agents/:name/chat`.
       That chat is one per person, so it is reopened rather than created again.
     - Switchyard is never listed.
  3. `New project`: today's New project form (name, description, members). This is the only
     entry point that makes a project.
  4. `New canvas`: shown when canvas is available.
- **The picker** is reused on the Agents page (§5) and in Ctrl K. Enter starts the chat, and
  Escape closes the picker.
- **Rows:**
  - A chat is a **project** when it has a Nest project record. It shows the `#` tile and
    counts under Projects.
  - A plain chat whose conversation agent is set shows that agent's face and counts under
    With agents.

### 3. Ctrl K search everywhere

- **Opening it:** Ctrl K or ⌘K from anywhere, including the canvas. The sidebar Search field
  and its collapsed icon open it too. It replaces today's Ctrl K → New project.
- **Layout:** a centred dialog over a scrim (a full-screen sheet on phones), as in the
  mockup:
  - the query field;
  - type tabs: `All · Chats · Agents · Canvases · Community`;
  - grouped results;
  - a footer of key hints.
- **Empty query:** `Recent` (the same list as the sidebar, with canvases mixed in), then
  `Actions`: New chat with <agent>, New project, Workspace settings.
- **Typing:** matches by name and description, grouped as Chats (projects and agent chats),
  Agents, Canvases and Community (the server's `q`, debounced).
  - The first result is highlighted.
  - The last group is `Actions`: `New chat about "<query>"`. It starts a plain chat with
    your agent (as in §2) and puts the query in the composer as a draft, not sent.
  - The matched part of each name is highlighted.
- **Agents tab:** Alt ↵ on an agent lists `New chat with <agent>`, `Open <agent> settings`
  and `Connected apps` (when allowed).
- **On a canvas:**
  - The first tab is `This canvas`, which takes over today's `CanvasSearch` sources (cards,
    areas, chat cards, files on this canvas).
  - It is followed by `Everywhere else` results.
  - `CanvasSearch` stops opening on its own.
- **No results:** `Nothing matches "<query>"`. It suggests looking in Archived chats and
  offers `New chat about "<query>"`.
- **Keys:**
  - Esc closes.
  - ← → change the tab.
  - ↑ ↓ move.
  - ↵ opens.
  - Alt ↵ shows actions.
  - Ctrl ↵ opens in a new tab.
- **The composer:** Ctrl K opens search from inside the composer too, unless the composer
  already uses Ctrl K for itself. Check before building.

### 4. Chats page (was Projects)

- **Header:** `Chats`, a lead line and a `＋ New chat ▾` button (the same menu as §2).
  - Lead line: `Every chat you're in, newest activity first. Projects are chats with files
    and members. Star the ones you want in the sidebar.`
- **Toolbar:**
  - a filter field (`Find a chat by name, person or agent`) that narrows this page;
  - the segmented filter `All n · Projects n · With agents n · Archived n`;
  - `Sort: Latest activity ▾`, with Name as the other choice.
- **The list:** one table, replacing today's card grid.
  - Starred rows first under `Starred`, then `Everything else · latest activity first`.
  - Each row has: the type tile (★, #, or the agent avatar), the name, a one-line
    description (project description, or "With <agent> · <people>"), stacked participant
    avatars, the activity time (bold when unread), an unread badge and `⋯`.
  - It shows the first 30 rows, then `Show n more`.
- **Filters:**
  - `All`: every non-archived chat the person can open. This is what
    `channelVisibleToUserUi` shows today, so it includes:
    - public channels they haven't joined, tagged `Public`;
    - team chats;
    - chats shared with them as a viewer, tagged `Shared with you`.

    Today these sit in the sidebar's Direct messages / Channels / Shared groups, which are
    being removed. They appear in Recent only after the person visits them.
  - `Projects`: project chats.
  - `With agents`: standalone chats with an agent. These replace today's "Existing
    conversations" section.
  - `Archived`: archived chats of any kind, each saying who archived it and when, if known.
  - Group chats without an agent and without a project appear only under All.
- **Row menu:** as in §1.1 (Star or Unstar, Rename, Archive), plus Members for projects.
- **Opening a row:**
  - A project opens its workspace (unchanged).
  - A standalone chat opens the chat (unchanged).
- **Empty states:**
  - No chats: `Your next chat starts here`, with `＋ New chat`.
  - Filter with no match: `No chats match "<q>"`, with `Search Archived` and
    `＋ New chat "<q>"`.
- **URLs:**
  - `?view=chats` is canonical.
  - `?view=projects` with no project loads Chats and rewrites the URL with `replaceState`.
  - `?view=projects&project=…` keeps opening that project.

### 5. Agents page

- **Header:** `Agents`, a `Find an agent` field, `＋ Add an agent` (today's create and
  resume-setup flow) and `＋ New chat with… ▾` (the picker from §2).
- **Your agent:** a hero card for the person's personal agent, shown when they have one.
  - It shows the avatar, the name with a `Your agent` tag and a status (`Running` or
    `Stopped`).
  - It shows the description and the buttons `＋ New chat with <Name>`, `Settings` and
    `Connected apps`.
  - `Connected apps` opens onboarding's apps step (the same layer as the account menu's
    `Connect your apps`) when `setupEntry` is not `null`. Otherwise it opens the agent's
    Connected apps tab. This is the call onboarding left to this design.
  - On the right is a list of the latest 3 chats with it, with `All n →` leading to its
    Chats tab.
- **Team agents:** cards in a 3-column grid. Each card shows:
  - the avatar, name and kind;
  - a status chip and the description;
  - `n chats with you`, `Settings` and `＋ Chat`.
  - `＋ Chat` always starts a new plain chat with that agent (§2).
- **Teammates' agents:** from `/api/collaboration/agents`, with `Owned by <name>` and a
  `Chat` button (no ＋). It reopens your one chat with that agent, which is an API limit. The whole section is hidden when the list is empty or fails to load (it logs
  quietly). It no longer shows a heading with nothing under it.
- **System:** only the agent named by the `switchyard.agent` product setting. Today the UI
  learns that name only when canvas is on (`useServiceAgent`).
  - The product API exposes that name to the user UI whether or not canvas is on.
  - Every chat entry point excludes that agent: the picker, Ctrl K, `＋ Chat` and the
    sidebar.
  - No role-based or "stopped" rule is used. The admin's System/NestSystem agent must stay
    a normal agent you can chat with, so prod can still be deployed through it.
  - The card says `Works in the background. You don't chat with it.`
  - It has no Chat or Settings button. Switchyard is never started, renamed or deleted.
- **Removed:** the count cards (Team agents, Running, Stopped). Status lives on each card.
- **Agent page** (`?view=agents&agent=<name>`):
  - Breadcrumb `Agents / <Name>`, a header with status and `＋ New chat`, and the tabs
    **Chats** (default), **Settings** and **Connected apps** (only when allowed, as today).
  - **Chats tab:** every chat you're in that includes this agent, with a filter field,
    `Active · Archived` and the same rows as the Chats page.
  - "Chats that include this agent" means standalone chats where it is the conversation
    agent, plus projects and group chats where it is a participant. Projects carry
    `Project · <Agent> is a member` as their description.
  - **Settings tab:** today's `AgentDetails` form, unchanged, including its Skills section
    and the Appearance row that onboarding adds inside `AgentDetails`.
    There is no separate Skills tab.
  - The old "Manage →" link and `?tab=settings` URLs keep working.

### 6. Copy (key strings)

| Place | String |
|---|---|
| Sidebar primary | `New chat` |
| Sidebar search | `Search` + `Ctrl K` / `⌘K` |
| Sections | `Starred`, `Recent`, `All chats` |
| First use | `Chats you open show up here, newest first. Start one with New chat — your agent <Name> joins by default.` |
| Row menu | `Star` / `Unstar`, `Rename`, `Members` (projects), `Archive` |
| Ctrl K placeholder | `Search chats, agents, canvases…` |
| Ctrl K no results | `Nothing matches "<q>"` · `Try fewer words, or look in Archived chats.` |
| Chats page empty | `Your next chat starts here` |
| System agent | `Works in the background. You don't chat with it.` |

## Data and API changes

- **Per-chat preferences for every channel.** Stars and recency must work for agent chats
  as well as projects.
  - Add a Nest product table keyed by `(human_id, channel_id)` with `starred`, `starred_at`
    and `last_visited_at`, in a numbered migration under `packages/db/migrations`.
  - Backfill it from `product_project_preferences`, and keep project star reads and writes
    working through it.
  - Expose it to the user UI with a list call and endpoints to set the star and record a
    visit.
  - Engine state is untouched.
- **Latest activity for a chat** is the max of:
  - your last visit;
  - your last own message (as projects have today);
  - the newest message the browser has seen for that chat, from the unread poller's events.
- **Engine:** no changes and no submodule bump.

## Delivery

**One PR** (the user's decision). It contains:
- sidebar A, the top-bar move and the selection fix;
- the preferences table;
- the Chats page and the URL alias;
- the Agents page and its Chats tab;
- Ctrl K, including taking over `CanvasSearch`.

No release goes out with only part of it, so no chat becomes unreachable along the way.

Docs ride along in the same PR:
- `docs/ROADMAP.md`: navigation hierarchy and agent navigation sections.
- `docs/SPEC.md`: sidebar, Ctrl K, Chats naming.
- `QuickTour.tsx` copy and targets (`projects` → `chats`).
- A note in the onboarding spec's "Sidebar redesign" section saying which change landed
  first.

The PR description lists the recorded mockup deviations.

## Builder's calls

- **Tour card:** shows `Start here · 3 steps` until `tourSeen`, with no per-step ring, and
  never while the setup card shows. Afterwards only the account menu's Quick tour remains.
- **Recent and Starred lists:** built in the browser from `/api/projects`, `/api/channels`,
  the preferences call and the unread poller. No new aggregate endpoint unless it is slow.
- **Shared code:** the row component, the row menu and the New chat picker are shared by
  the sidebar, the Chats page, the agent Chats tab and Ctrl K.
- **Canvases search:** Ctrl K's Canvases group reuses the Canvases page loader and filters
  it in the browser.
- **The ☰ button on phones** stays in each page header. The drawer contains the full
  sidebar A.
- **Dashboard:** labels say Chats instead of Projects where they count chats. The metrics
  logic is unchanged.
- **Tests:** browser checks cover the single-highlight rule, keyboard use of Ctrl K and the
  row menu, the `?view=projects` alias, collapsed mode, 390 px phone layout, and Switchyard
  never being offered.

## Recorded deviations (accepted by the user after local testing, 2026-12-14)

The build differs from the mockups in these visible ways. The user tested the branch and
kept them.

- **Recent rows:** Recent shows only the whole rows that fit above the bottom card (up to
  6, 5 on phones). The rest are under All chats, rather than a scrolling list of 6.
- **Sidebar:** the collapsed New chat has no ▾ caret, so New project and New canvas are
  reached by expanding the sidebar or with Ctrl K. The bell shows an unread dot, not a
  count, and opens today's mentions dialog. Theme is today's two-way toggle. The
  collapse toggle stays in the head. New canvas opens the Canvases page.
- **Chats page:** times are relative (`5m ago`). Show n more reveals every remaining
  row. List rows have a ☆ star button on hover or focus. Sort is a native select. The
  project workspace no longer has its own star button; projects are starred from their
  rows. Colours use Nest tokens instead of the mockup purples.
- **Agents page:** `＋ Add an agent` shows only until personal setup is complete.
  Connected apps shows no count. The agent Chats tab has no Sort control and always
  sorts by latest activity. Agent Settings keeps the unchanged settings form, so it has
  its own `Agent details` heading. Status chips use today's runtime status labels.
- **Ctrl K:** the Agents tab is one group, yours first. On a canvas, `Everywhere else`
  appears under All, not under This canvas. No results offers `New chat about`, not
  `New project`. Row details are simpler than the mockup. Key hints are hidden on
  phones. New chat about without a personal agent opens the picker and drops the typed
  text.
