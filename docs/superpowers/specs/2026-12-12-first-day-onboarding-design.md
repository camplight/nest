# First-day onboarding for Camplight members (design)

Trello: [#186 Nest onboarding for Camplight members](https://trello.com/c/tdfT4EoU).
Flow reference: the static prototype v7, archived outside the repo at
`~/prototypes/nest-onboarding/claude-v1/index.html` with its avatar renders in
`files/`. The prototype sets the **steps, content, interactions and copy**.
It does **not** set the visual styling. The built screens use Nest's current
user-ui design: its tokens, light and dark themes, typography, buttons, cards,
sheets and spacing. They should look like the rest of Nest, not like a copy of
the prototype. This document describes behaviour. Where it differs from the
prototype, this document wins and the difference is called out.

## Intent

Camplight members sign in to their Nest instance with their organisation Google
account and then stall. None of their work apps are connected. They don't know
what Nest is for. The reaction is "great, we have it, but what can I do here?"

Nest already has most of the parts: one private personal agent per person,
per-person app connections through Composio, the `nest-connections` skill,
engine schedules, Composio app triggers and clickable `json-render` cards. They
are spread across Agents → agent details → Connected apps, and someone new
can't find them. Getting an app working takes several separate steps, and
nothing shows what the agent can do once it has access.

This onboarding is a short guided path from first sign-in to the first useful
result. Your agent is waiting for you. You plug it into the apps you use every
day. It shows you something real it found in them, with one-click next steps,
and offers routines that keep running afterwards.

## Goals

- A new member goes from Google sign-in to a real result from their own apps
  without asking anyone for help.
- The personal agent exists without the member having to look for a "create
  agent" button.
- One place to connect the apps Camplight uses every day: Gmail, Google Drive,
  Slack, Trello, Miro, Fathom and Loomio. Connecting an app is one action
  (sign in or paste a key, then review defaults). After it, the agent can use
  that app.
- Every connection shows, before it is made, what the agent will be able to do
  in that app, and lets the member untick anything they don't want.
- The first screen after connecting shows results from the member's own data,
  not an empty chat.
- The member can switch on a few routines (scheduled or event-driven work) so
  Nest keeps working for them after the first session.
- Works on desktop and mobile, and blends with the current Nest UI. It reuses
  existing components and styles (the agent avatar, the app logos and the
  connection controls) instead of the prototype's own dark, full-bleed styling.
  The prototype's "lines from each app to the agent" idea is kept only if it can
  be drawn in Nest's style. A plain list with live states is an acceptable
  version of the same step.

## Non-goals

- Changing the engine (`vendor/orgops`). Everything here is Nest-side, using
  existing engine HTTP APIs. Engine gaps are listed, not patched.
- Building our own MCP or OAuth client. Connections stay on the existing
  Composio provider.
- Org-wide or admin-managed connections (Google domain-wide delegation, shared
  bot accounts). Each member connects their own accounts.
- More than one personal agent per member.
- Choosing an agent "role" or skill set. The mascot is cosmetic.
- Google Calendar, Sheets and other apps. The provider already supports them
  and they can be added later as extra cards. They are not part of the first
  version.
- Replacing the existing Agents → Connected apps panel. It stays the place to
  manage connections after onboarding.

## Anti-goals

- **No invented data outside the prototype.** The first-look results must come
  from the member's real apps. If the agent finds nothing, or nothing is
  connected, the screen says so plainly. It never shows sample content.
- **Personalisation never changes access.** Mascot, colour and name are cosmetic.
  The copy says so.
- **Onboarding never traps anyone.** Every step after the first can be skipped,
  and the rest of Nest stays usable. Leaving halfway is fine: the next visit
  resumes where they stopped.
- **No credentials in the browser beyond the field they're typed into.** Loomio
  keys follow the Agent Secrets card rules: uncontrolled input, read on submit,
  cleared, and never logged.
- **No promises the product can't keep.** The copy never claims approvals,
  limits or safeguards that the code doesn't enforce.

## Constraints

- **Boundaries** (AGENTS.md): `vendor/orgops` is untouched. Engine data is
  reached over HTTP through `packages/orgops-client`. Product state lives in
  `packages/db` migrations, and product types live in `packages/schemas`.
- **No first-login signal from the engine.** Google sign-in provisions the human
  in the engine (`vendor/orgops/apps/api/src/routes/google-auth.ts:70-85`) and
  emits nothing. "First visit" has to be worked out by Nest from its own
  product state: no `product_personal_agents` row, or a row whose onboarding is
  not finished.
- **Engine agents can't be renamed** (`vendor/orgops/apps/api/src/routes/agents.ts:814`).
  The name has to be final when the agent is created.
- **Personal agent defaults** stay as today (`apps/api/src/onboarding.ts`):
  PRIVATE, CLASSIC mode, private channel, configured model and runner.
  `allowOwnerHumanSecrets` stays false. Creation fails if the runner is offline.
- **Connections run on Composio.** A toolkit is connectable only when it has an
  auth config in `NEST_COMPOSIO_AUTH_CONFIGS`. The local `.env` already has
  entries for all seven apps, including `loomio`. Production needs the same
  (see *Operator prerequisites*).
- **Schedules and app triggers sit behind `NEST_ENABLE_CANVAS=1`**
  (`apps/api/src/flows/routes.ts:68-70`). Production has the flag on. App
  triggers also need `NEST_COMPOSIO_WEBHOOK_SECRET`.
- **App access tokens last 30 days.** There's no automatic renewal today
  (`apps/api/src/integrations/routes.ts:500`).
- **Docs to update** in the same change: `docs/PERSONAL_AGENTS.md:24` and
  `docs/SPEC.md:3242` (both say there is no standalone onboarding screen), and
  the `docs/ROADMAP.md` entries for the Figma onboarding wizard (`860:680`,
  `866:225`) and automatic provisioning.

## Design

### Entry and progress

- **When it shows.** On load, user-ui already fetches `/api/onboarding`. If the
  member has no finished onboarding, Nest opens the onboarding view full screen,
  without the workspace sidebar and top bar. This replaces today's first-login
  rule (`App.tsx:967`), which drops new members on the Agents list.
- **Who it applies to.** Only members created after this ships. The migration
  records the launch time as a product setting. A member qualifies when their
  engine account's `createdAt` (from the engine's `/api/humans`) is after that
  time and their onboarding isn't finished. Long-standing members, admins and
  demo accounts are therefore never taken over, whether or not they have a
  personal agent. They are offered **Finish setup** instead (below).
- **Finish setup for existing members.** A member created before launch who
  hasn't finished the flow sees a **setup card** at the bottom of the
  sidebar, just above "Powered by Nest". It names their agent when they have
  one ("Finish setting up <name>"), otherwise "Finish setting up Nest", with a
  "Finish setup" button. The same entry is in the account menu. It opens the
  same steps as a closable layer, not a takeover, filled in with what the
  member already has:
  - **Step 1, member has no personal agent:** the same as for new members. The
    agent is created on Continue.
  - **Step 1, member has a personal agent:** it opens in appearance mode. The
    heading is "Make <name> yours". The name is shown and can't be edited.
    Mascot and colour start from the agent's current icon, and Continue saves
    only the appearance.
  - **Step 2:** apps the member already connected show as live, with their
    current grants ticked. Connections that exist but have no grants open
    their sheet to choose abilities.

  Closing the layer keeps the progress and changes nothing. "Skip for now" or
  finishing marks onboarding done. The card then disappears and the account
  menu item becomes "Connect your apps". The same appearance mode applies to a new member who somehow already
  has an agent, for example one created through the old Agents path.
- **Per instance.** The flow and its app list are deployment configuration. An
  instance without it configured keeps today's behaviour. camplight.net turns it
  on with the seven apps here.
- **Never a dead end.** On load, Nest checks that an agent can be created (see
  step 1). If it can't (no runner configured, runner offline, model missing),
  the takeover doesn't open. The member lands in the workspace as today, with a
  notice, and the flow opens on a later visit once creation is possible.
- **Progress.** Nest stores the step reached (`personalise`, `connect`,
  `first-look`, `done`) with the personal-agent row (new product migration).
  Reopening Nest resumes at that step. Returning from a provider's sign-in page
  lands back on the connect step, not in a project. Today's
  `consumeConnectionReturn` routes to a project and needs an onboarding case.
- **Finishing.** Onboarding is done when the member leaves the first-look screen
  by any route: opening their agent chat, going to the workspace, or "Skip".
  After that it never opens on its own again. "Connect your apps" in the
  account menu reopens step 2 at any time.
- **QuickTour.** The tour stays where it is. While the setup card shows, the
  tour trigger shows plain "Quick tour" rather than "Start here · 3 steps", so
  there is one call to action at a time. Instances with the flow off are
  unchanged.
- **Sidebar redesign.** A sidebar redesign is planned in parallel
  (`2026-12-12-sidebar-navigation-design.md`). It moves the top bar's global
  controls (account menu, tour) into the sidebar and gives the tour a card in
  the slot above the account strip. The setup entries are placed so they move
  with it unchanged:
  - The setup card is its own component in the sidebar's bottom slot. In the
    redesigned sidebar it takes the tour card's place while it shows; the tour
    card appears once setup is finished or skipped. Collapsed, it is the
    agent's avatar (or a setup icon) with a dot and a "Finish setup" tooltip;
    on phones it is inside the drawer.
  - "Finish setup" and "Connect your apps" are account-menu items, so they
    travel with the account menu into the account strip.
  - The takeover and the layer cover the whole window, so they don't depend
    on either sidebar.
  - The redesigned Agents page's "Connected apps" button on the your-agent
    card may open the same step-2 layer; that is the redesign's call.
  - Whichever lands second adapts to the other; neither blocks the other.

### Step 1: Personalise your agent

What the member sees (prototype screen 1):

- The heading "Your agent is ready, Maria." and the line "Nest has already
  prepared a private personal agent for you."
- A large avatar with a "Private · ready to connect" tag.
- An editable **name**, pre-filled from the member's email, with the hint "We
  chose this automatically from your profile." The prototype shows
  "Maria's Agent", but the name is the agent's engine handle. It's used in
  @mentions, URLs and schedules and must match `PersonalAgentSchema`
  (`^[A-Za-z][A-Za-z0-9_-]{2,47}$`). So the pre-fill is handle-shaped: the email's
  local part, capitalised, plus `-Agent` (for example `Maria-Agent`). There is no
  separate display name. The engine stores only the email as the username, so
  the email is the only source for the name.
- A **mascot** picker with the five existing characters (`puff`, `moss`,
  `muff`, `pom`, `pip`), shown as unlabelled style choices.
- A **colour** picker with six swatches: Leaf green `#91d767`, Sky blue
  `#59b6e8`, Warm coral `#ff7354`, Violet `#a98af5`, Sun yellow `#e4ef5a`,
  Pearl `#e5ebe8`.
- The note "This changes how your agent looks, not what it can access."
- A "Continue with <name> →" button.

Behaviour:

- **When the agent is created.** Because engine agents can't be renamed, the
  agent is created when the member presses Continue, with the name, mascot and
  colour they chose. On first load, the screen checks that creation will
  succeed: the model is configured, the runner is online and the name is free.
  So "ready" is true when the screen says it. If the check fails, the step shows
  what's wrong and a retry, as `AgentSetupForm` does today. The press of
  Continue shows a short in-button progress state.
- **Name.** It is checked against the existing `PersonalAgentSchema` rules and
  for uniqueness while the member types. If the suggested name is taken, a free
  numeric suffix is suggested.
- **Mascot and colour.** These are stored with the personal agent (product DB)
  and carried in the engine agent's `icon` (today `icon` holds the character).
  `AgentAvatar` renders the chosen variant everywhere the agent appears: lists,
  chat, mentions and canvas. A member's own agent looks the same throughout
  Nest.
- **Avatar artwork.** Each mascot comes in six coloured renders (30 images). The
  prototype's renders (`<mascot>-<colour>.png`, with `puff-fixed-*` and
  `pom-fixed-*` as corrected versions) are the starting point and need a
  quality pass before they go into `apps/user-ui/public/design/avatars/`.
  Agents with no colour keep today's look.
- Mascot and colour can be changed later in agent settings. The name can't.

### Step 2: Plug your agent into your world

What the member sees (prototype screen 2):

- The heading "Plug <name> into your world", with the line "Every app you
  connect gives <name> new abilities. It works as you." This differs from the
  prototype: its "anything that sends, posts or deletes asks you first" is
  dropped, because nothing enforces it yet (see *Write actions*).
- Six app cards on the left: **Gmail + Drive** (one card, "One Google sign-in"),
  **Slack**, **Trello**, **Miro**, **Fathom** and **Loomio**. Each card has a
  dashed line to the agent avatar on the right. A connected app's line lights
  up with a moving pulse, and its card shows "● live".
- Under the avatar: a speech bubble with a short line from the agent after each
  connection, and a growing row of "ability" chips (for example "reads email",
  "tracks your cards").
- A counter, "N of 7 tools plugged in", where Gmail + Drive counts as two. Then
  "Skip for now" and "See what <name> found →".
- On mobile, the avatar sits on top and the apps stack as a list below, with no
  lines.

Connecting one app:

1. The member taps a card. A sheet opens: "What <name> gets in <app>". It lists
   the default abilities as ticked checkboxes, and the member can untick any of
   them. There is no "asks you first" label.
2. For OAuth apps, "Continue to <app>" opens Composio's hosted sign-in. For
   Gmail + Drive, the member goes through two sign-ins, one for `gmail` and one
   for `googledrive`, as one guided sequence on the same card. The card is live
   only when both are done. If only one succeeds, the card says which one is
   missing.
3. For **Loomio**, the sheet explains that Loomio has no sign-in button and that
   the member needs their API key from `loomio.com/profile/api_access`. If
   Composio's hosted connect page collects API keys for the `loomio` auth
   config, "Continue to Loomio" opens that page like any other app, and Nest
   never handles the key. Only if it doesn't does Nest add the in-sheet key
   field from the prototype. That field needs a server route that passes the key
   to Composio without storing or logging it, and a security review of that
   route.
4. When the account is connected, Nest saves the ticked abilities as the
   agent's grants for that connection in one call, using the existing grants
   route. The existing `autoEnableAppAccess` then turns on app access: it mints
   the token and enables and preloads `nest-connections`. The member never sees
   "grant" or "enable" as separate steps.
5. The card goes live, the line lights up, and the agent's line and chips
   appear.

- **Tapping a live card** opens the same sheet with the current grants, plus
  "Disconnect". Disconnecting revokes the connection through the existing route
  and removes its grants.
- **Default abilities.** Each app has a curated list of the Composio tools
  behind each plain-language ability. Every listed ability, writes included, is
  ticked by default and shown the same way. This list is product configuration
  and must not be scattered through the UI code. Prototype wording:

  | App | Abilities (all ticked by default) |
  |---|---|
  | Gmail + Drive | Search & read your email, Draft replies, Send email, Find & read Docs and Sheets, Create files |
  | Slack | Search messages, Read channels & DMs, Summarise threads, Post as you |
  | Trello | Read your boards, Find cards assigned to you, Create cards, Move or archive cards |
  | Miro | Read boards, Add stickies & frames, Edit existing items |
  | Fathom | Read meeting summaries, Search transcripts, Pull out action items |
  | Loomio | Read groups & polls |

  Composio's Loomio toolkit is read-only (checked 2026-12-12: list and show
  groups and polls only), so the prototype's "Comment" and "Start a poll" are
  dropped. Exact tool slugs per ability are pinned in the implementation plan.

- **The agent's lines** in the speech bubble are fixed copy per app, shown when
  the connection succeeds. They are not model output, so they can't claim
  anything about the member's data. The prototype's "14 threads this week" for
  Gmail is a sample and must not be copied: the line has to be true without
  looking at data, for example "Your inbox! I can read and draft email now."
- **Errors.** A failed or cancelled provider sign-in leaves the card unconnected
  with a one-line reason and "Try again". An app without an auth config in this
  instance shows "Not available yet" and can't be tapped.

### Step 3: First look

What the member sees (prototype screen 3):

- The avatar and the heading "<name> already had a look around".
- On the left, one **finding card** per connected app. Each card has the app's
  logo, a headline, two lines of detail, and one or two action buttons. Below
  the cards is an "Or ask <name> anything…" input.
- On the right, the **"Teach <name> a habit"** panel with switchable routines.
- If nothing is connected: a single card says "Nothing plugged in yet, so
  nothing to look at", with "Plug something in" and "Help me plan my first
  week".

The first look is the agent's real work, shown in its private channel:

- **Starting it.** When the member presses "See what <name> found", Nest posts a
  kickoff message to the agent's private channel, as the member. It is a fixed
  product prompt naming the connected apps. It asks the agent to look through
  each app for things that need the member in the next few days, using read
  tools only, and to reply with one `json-render` card per app.
- **Card shape.** Each card has a logo, a headline, detail and up to two
  `ActionButton`s. The prompt also asks the agent to say plainly when an app has
  nothing worth mentioning. The prototype's findings are examples of the shape,
  not content.
- **Rendering.** The step renders the agent's reply from the channel and reuses
  the existing `JsonRenderBlock`. While the agent works, each connected app shows
  a placeholder card ("Looking through Gmail…"). Cards fill in as the reply
  arrives.
- **Actions.** Pressing a card's action posts it back to the agent as the
  member's reply, which is the existing ActionButton behaviour. The card shows
  "✓ On it", and the member can follow the result in the agent chat.
- **"Ask anything"** posts a message to the same channel and moves the member
  into their agent chat.
- **Time limit.** If the agent hasn't replied after a reasonable time, the
  placeholders change to "Still looking. I'll post what I find in our chat."
  The member can carry on to the chat or the workspace without waiting. The
  reply lands in the chat either way.

Routines:

- Each routine shows a title, a one-line description and a switch. A routine
  whose apps aren't connected is dimmed and says "needs <apps>".
- Switching one on creates the backing schedule or trigger, using the person's
  timezone from the browser. Switching it off deletes it. The panel reads the
  current state back, so it stays correct after a reload.
- Each routine runs in the agent's private channel. Results that go to Slack are
  sent by the agent as the member, which needs the Slack "Post as you" ability.
  If the member unticked an ability a routine needs, that routine is dimmed and
  says which ability it needs.

| Routine | Needs | Backed by |
|---|---|---|
| Morning briefing in Slack: every weekday at 9:00, sent to the member's own Slack DM. It covers whatever is connected: email needing a reply, Trello cards due, and yesterday's Fathom calls. Calendar is not connected, so it doesn't promise meetings. | Gmail + Drive, Slack | Recurring schedule, weekdays 09:00, posting a fixed briefing prompt |
| After every call: Fathom action items go onto your Trello board | Fathom, Trello | Composio app trigger on Fathom's new-recording event, prompting the agent to add the member's action items to Trello |
| Friday wrap-up: what you shipped, what slipped, drafted for your lead | Trello | Recurring schedule, Fridays 16:00, prompt drafts a summary in the agent chat (draft only, not sent) |
| Decision watch: ping me before a Loomio poll closes | Loomio | Recurring schedule, daily, prompt checks for polls closing in the next 48 hours and posts only if there are any |

- **Plumbing.** Schedules use the Nest schedules API (`/api/flows/schedules`),
  and triggers use `/api/flows/triggers` with `kind: 'app'`. Both are
  canvas-gated today. Routines only appear when they can work: with the canvas
  flag on, and with the webhook secret set for trigger-based routines.
  Otherwise they are hidden, not shown as broken.
- **Unconfirmed.** That Fathom has a Composio trigger for new recordings. If it
  doesn't, "After every call" becomes an hourly schedule that looks for meetings
  that ended since the last run. The member sees the same thing either way.

### App access expiry

The 30-day app access token would quietly break everything this flow sets up a
month later. As part of this work, Nest extends the token's `expires_at` in its
own database when the token is used. That doesn't need the owner's session,
which a background job doesn't have.

The extension only happens while the member has signed in to Nest within the
last 30 days. Nest records a last-seen time per human in the product DB, because
the engine doesn't track sign-ins. A member who stops using Nest, for example
because they left Camplight, loses app access 30 days after their last visit,
as today. The existing "Renew app access" button stays as the manual fallback.

### Operator prerequisites (one-off, per instance)

These are configuration, not code. They need to be done for camplight.net before
launch, and documented in `docs/PERSONAL_AGENTS.md`:

- Composio auth configs for `gmail`, `googledrive`, `slack`, `trello`, `miro`,
  `fathom` and `loomio` in production `NEST_COMPOSIO_AUTH_CONFIGS`.
- Google: an OAuth client in a Google Cloud project owned by the camplight.net
  organisation, with the consent screen set to **Internal**, used as Composio's
  custom auth config for Gmail and Drive. This avoids Google's verification of
  restricted scopes for an internal-only app. It must be checked against
  Google's current rules when it is set up.
- Slack: an internal Slack app in the Camplight workspace, approved by a
  workspace admin, used as Composio's custom auth config. It has user-token
  scopes, so the agent acts as the member.
- Trello and Miro: an admin may need to allow the client in Atlassian
  Administration and in Miro's admin settings.
- `NEST_COMPOSIO_WEBHOOK_SECRET`, and Composio's webhook pointed at
  `/api/hooks/composio`, for trigger-based routines.

### Write actions (decided)

The prototype promised that sending, posting and deleting "ask you first".
Nothing enforces that today. `nest-connections` lets the agent use any granted
tool, and there are no exact-action approvals yet (`docs/ROADMAP.md:257`).

Decision (the person, 2026-12-12): the first release **drops the "asks you
first" wording everywhere** and builds no approval controls. Write abilities are
granted like any other ability and can be unticked per app. Behaviour is
otherwise unchanged:
- The existing system-prompt line "Ask for clarification before destructive or
  externally visible actions" stays.
- Routines that post (the Slack briefing) or create (Trello cards) run on the
  abilities the member granted.

Real "ask you first" controls are a later piece of work. They belong with the
roadmap's exact-action approvals.

## Testing

- API tests through the Nest gateway against the real engine:
  - first-visit detection and resume per step;
  - agent created on Continue with the chosen name, mascot and colour;
  - members from before launch (the migration records the launch time) are
    offered Finish setup instead of the takeover, and an engine error hides the
    flow without hiding their setup;
  - default grants saved per app turn on app access;
  - disconnect removes the grants;
  - routine on and off creates and deletes the schedule or trigger;
  - app access renews before expiry.
- Component tests:
  - each step's states (loading, empty, error, connected, dimmed routine, and
    "Not available yet");
  - the Loomio key field never renders a `value=` attribute.
- Browser test, desktop and mobile:
  - the full flow with a stubbed Composio provider, including returning from a
    provider sign-in to step 2 and leaving and resuming;
  - one real-account check per app on a staging instance before release, as
    the roadmap already requires for consented connections.

## Left to the builder

- Copy beyond the strings quoted here, motion details and exact layout. Layout
  follows the prototype's structure, and styling follows the current Nest
  user-ui.
- Whether the connect step keeps the app-to-agent lines or uses a list. The
  member must see each app's live state and the agent's growing abilities
  either way.
- The kickoff and routine prompt wording.
- How the curated ability-to-tool lists are stored (schema file or product
  config) and named.
- The exact first-look timeout, and the renewal trigger for app access.
- How mascot and colour are encoded in the engine `icon` field.

## Calls made for the person (check these)

- Gmail and Drive are **one card**, connected through two provider sign-ins in
  sequence.
- The agent is **created on Continue**, not on page load, because engine agents
  can't be renamed. The screen checks beforehand that creation will succeed.
- Speech-bubble lines are **fixed copy**, not model output, and the prototype's
  "14 threads" sample is dropped.
- The first look is **a real agent reply in the private channel**, rendered as
  cards. There is no separate "scan" service.
- Routines are **hidden when their plumbing isn't configured**, not shown as
  broken.
- Friday wrap-up **drafts in the agent chat**. It doesn't send anything to the
  member's lead.
- Automatic **renewal of app access** is in scope, because the flow is pointless
  if it silently stops after 30 days.
- **Only members whose engine account is created after launch** get the
  full-screen flow. The launch time is recorded by the migration.
- The flow is **per-instance configuration**. It doesn't open if an agent can't
  be created.
- The agent name stays **the engine handle**, pre-filled from the email (for
  example `Maria-Agent`), not the prototype's "Maria's Agent". There is no
  separate display-name layer.
- **Loomio** uses Composio's hosted connect page if it collects the key. A Nest
  key field is the fallback.
- The morning briefing goes to the member's **own Slack DM**, covers only
  connected apps, and drops "meetings".
- App access **renewal stops 30 days after the member's last visit**.
- **Google Calendar** (an optional extra in the v2 prototype) is dropped, as
  v7 dropped it.
