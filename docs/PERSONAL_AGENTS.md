# Personal-agent onboarding

Connections are a **Nest-owned adapter and instance skill**. OrgOps PR #50 is
closed and is not a dependency. The engine remains unchanged at `3e3ed36`.
This implementation requires operator configuration and live consent verification
before connections can be offered to the team.

The first tracer bullet is **sign in → create one personal agent → optionally
connect apps and grant tools → start a private conversation**. It uses Figma
`866:225` as the character reference and Nest's existing layout/branding. The
screen is interactive React, not a flattened Figma screenshot.

## For a new teammate

1. Sign in with the configured Google Workspace domain.
2. Open **Agents → Add your agent**, choose Puff, Moss, Muff, Pom or Pip, and give
   your collaborator a name and brief. New teammates arrive in the Agents directory.
3. Your agent appears in **Your team** with a **Your personal agent** label. Open its
   details to choose a model, edit instructions, and manage **Connected apps**.
4. Connect an app and grant specific tools when the Nest integration is available.
   Authenticating an account and granting tools remain separate actions.
5. Use **Open private chat** from agent details to start working together.

With the first-day flow off (the default, see below), there is no separate My
agent navigation or standalone onboarding screen.
`?view=agents&create=personal` opens creation within Agents. Existing
`?view=onboarding` and `/onboarding` OAuth return links redirect to the existing
agent's details, or creation if no agent exists. Incomplete reservations resume
without creating a duplicate; after a lost creation response the details screen
can finish setup when opening chat. Completed users keep the dashboard home.
Explicit project/chat links retain their original destination.

Only one onboarding-created agent per human is supported in this tracer bullet.
Other engine agents remain unchanged. Avatar choice is saved in the engine's
`icon` field and product setup record; it is independent of the chosen name.
Names and the initial brief are fixed after provisioning starts. Existing agent
settings can edit the description and instructions afterward.

## First-day onboarding

The first-day flow has no setting of its own. It offers one card per key of
`NEST_COMPOSIO_AUTH_CONFIGS`, in key order: one card is one toolkit with one
sign-in, so the apps a member can connect anyway. Toolkits in the catalogue
(`gmail`, `googledrive`, `googlecalendar`, `googlesheets`, `slack`, `trello`,
`miro`, `fathom`, `loomio`) keep their hand-picked abilities. Any other key gets a
fallback card: the provider's toolkit name and one "Read <name>" ability granting
the toolkit's tools tagged `readOnlyHint`. A fallback whose read-only tools cannot
be fetched is left out of that response and retried on the next one; a toolkit
with no read-only tools is left out and checked again after ten minutes. The
"Read <name>" ability counts as held while any of its tools is granted, since the
toolkit's tool list can grow between server starts. The cards
come from `GET /api/onboarding/apps` (`{ apps }`, signed-in members only). An
instance without Composio, or without any auth config, keeps the Agents-based
setup above everywhere, and `flow` is `null` in `/api/onboarding`.

Who sees it:

- **New members.** Migration `026_first_day_onboarding` records the launch time
  (`onboarding.launchedAt`). A member whose engine account (`createdAt` from
  `/api/humans`) is from launch onward and who hasn't finished gets the flow
  full-window, without the sidebar or top bar.
- **Everyone else who hasn't finished** (members, admins and demo accounts from
  before launch) is never taken over. A "Finish setting up <agent>" card sits at
  the bottom of the sidebar (inside the drawer on phones), and the account menu
  has **Finish setup**. Both open the same steps as a closable layer. While the
  card shows, the tour trigger reads "Quick tour".
- **The greeting.** A new member's takeover opens on "Hello, <name>." and
  "Welcome to Nest.", then a **Let's begin →** button that leads to step 1.
  Nothing moves on by itself. It shows only in the takeover, before the
  personal agent exists (so a reload before Continue replays it) and never in
  Finish setup or Connect your apps. It needs no stored state.
- **Never a dead end.** A member without a personal agent is offered the flow
  (takeover or card) only while an agent can be created: model configured and
  runner online. Otherwise they land in the workspace as before.

The steps:

1. **Personalise.** The name is pre-filled from the email (`robin@…` becomes
   `Robin-Agent`) and checked as the member types. They pick one of five mascots
   and a colour: one of six presets or a custom colour (see [Agent looks](#agent-looks)).
   Continue creates the private agent with that name and look; the engine `icon`
   carries both (`pom:violet`, or `pom:#ff4fa3` for a custom colour). A member who
   already has a personal agent sees "Make <name> yours": the name is fixed and
   Continue saves only the look (an agent without a colour, from before the flow,
   saves its mascot's default colour, which is what it is shown in). If that agent's
   private chat was never created, Continue completes it first. With the flow on,
   agent settings → Appearance changes the look later.
2. **Connect your apps.** One card per configured toolkit, each with its own
   sign-in. Each card opens a sheet of
   default abilities, all ticked; the member can untick any. Continue opens
   Composio's hosted sign-in. On return Nest saves the ticked abilities' exact
   tools as the agent's grants through the existing grants route, which turns on
   app access. A cancelled sign-in leaves the card unconnected with "Sign-in was
   cancelled. Try again." Connections the member already has show live with their
   current grants ticked. The ability-to-tool catalogue is
   `packages/schemas/src/onboarding-apps.ts`.
3. **First look.** Each app is looked at as soon as it goes live in step 2 (and
   any live app without a look when steps 2 or 3 open): Nest asks the agent, once
   per app, in that app's own hidden private `First look at <app> with <name>` chat,
   so the looks run in parallel, for a read-only glance (one or two read calls,
   changing nothing) answered as one small JSON object: a headline, a short detail,
   and either a chat to open (`title` and the agent's first message, `opener`) or
   none ("Nothing urgent"). When the member has a live connection for the app with
   tools granted to the agent, the request names the way in: run the
   `nest-connections` helper by full path (`node SKILL_DIR/scripts/connections.mjs
   execute <connection id> TOOL < args.json`) with that connection id, use the listed
   granted read tools (every granted tool, with "pick read actions only", when the
   provider's read-only tags aren't known in time), skip `list`, `schema` and other
   app skills unless a call fails on its arguments, and stop after two calls. "See what <name> found →" opens "<name> already had a
   look around", with one card per live app: "Looking through <app>…" until that
   app is done, then its headline and detail, or "Nothing to report from <app>"
   when the agent's turn ended without one. Only the parsed JSON shows: filler,
   prose and envelopes never do. Patience (90 s) and give-up (10 minutes) count
   from each app's own request. Cards have no action buttons. With nothing
   connected, the step offers "Plug something in" (back to step 2) and "Help me
   plan my first week" instead, and asks the agent nothing.
   Beside the cards, **Teach <name> a habit** switches routines on and off:
   Morning briefing in Slack, After every call (hourly, until a Fathom trigger
   exists), Friday wrap-up and Decision watch. Each is a schedule in the agent's
   private chat. A routine whose apps aren't connected is dimmed with
   "needs <apps>". The panel shows only where flows work: the canvas flag
   (`NEST_ENABLE_CANVAS=1`) and a working Switchyard agent.

Progress is saved per member (`product_onboarding`), so a reload or a provider
return resumes at the same step; each app's look is requested once
(`product_onboarding_looks`), so a reload or going Back never asks twice.
Finishing ("Skip for now" on step 2, the Ask box, "Start chatting with <name> →",
"Help me plan my first week", or **Finish setup**) marks onboarding done and
builds the **starter canvas** (the button reads "Setting up your canvas…" meanwhile):
for each app where the agent found something, a
private chat named after the finding (when another chat already has that name,
`<title> (<first name>)`, then a short random suffix), with the agent in it and the agent's opener
as its first message (posted as the agent through Nest's service identity; no
chats without a service token). With the canvas on, the member gets a private
canvas, `<first name>'s canvas`, with one area `Me & <agent>` holding the main chat
first and then those chats in the order the apps were connected, and lands on it
with the main chat open; with the canvas off, the chats are in the chat list and
the main chat opens. Looks still running at that point are picked up on the next
visit: their chats and cards are added then. Each app's hidden first-look chat is
deleted once that app's look is done, or 10 minutes after its own request (never
while its request is still on its way, and 20 minutes when the chat could not be
read), while other apps' looks carry on. After that the
account menu offers **Connect your apps**, which reopens step 2 as a layer; there
"Skip for now" just closes it, and connecting an app starts no look (the server
refuses looks once onboarding has finished). Each visit extends live app access to 30 days from that visit, so access lapses 30 days after the last visit; expired or revoked access stays off until Renew. Copy
never says the agent asks before sending or posting, because
nothing enforces that yet; write abilities are ticked like the others and can be
unticked.

### Operator prerequisites (per instance, before turning the flow on)

- Have the Composio auth configs in place when the deploy that runs migration
  `026_first_day_onboarding` goes out. `onboarding.launchedAt` is the time the
  migration ran, not the time the first app became available, so members who
  joined in between would be taken over full-window when auth configs are added
  later.
- Composio auth configs in `NEST_COMPOSIO_AUTH_CONFIGS` for each app to offer:
  `gmail`, `googledrive`, `slack`, `trello`, `miro`, `fathom` and `loomio`.
- Google: an OAuth client in a Google Cloud project owned by the organisation,
  with the consent screen set to **Internal**, used as Composio's custom auth
  config for Gmail and Drive. This avoids Google's restricted-scope verification
  for an internal-only app; check it against Google's current rules when setting
  it up.
- Slack: an internal Slack app in the organisation's workspace, approved by a
  workspace admin and used as Composio's custom auth config. It uses user-token
  scopes, so the agent acts as the member.
- Trello and Miro: an admin may need to allow the client in Atlassian
  Administration and in Miro's admin settings.
- Loomio has no sign-in button: confirm that Composio's hosted connect page
  collects the member's API key for the `loomio` auth config.
- For the routines on the first look: flows on (`NEST_ENABLE_CANVAS=1`) with a
  working Switchyard agent (`NEST_SWITCHYARD_AGENT_NAME`, created through the
  SYSTEM-role management agent). Without them the panel is hidden and the rest of
  the first look works. Routines are schedules, so they don't need
  `NEST_COMPOSIO_WEBHOOK_SECRET`.

### Agent looks

- **Per-mascot defaults.** Each mascot has its own default colour (puff Leaf
  green, moss Sky blue, muff Warm coral, pom Violet, pip Sun yellow), so new
  agents start out looking different. Choosing another mascot takes its default
  until the member picks a colour on purpose; after that, the picked colour stays
  on every mascot.
- **Custom colours.** The seventh swatch, "Custom colour", opens the browser's
  colour picker. The colour is saved as a six-digit hex in the engine `icon`
  (`<character>:#rrggbb`, stored lowercase). `POST /api/onboarding/agent` and
  `PATCH /api/onboarding/appearance` accept it and reject short hex (`#fff`) and
  colour names. There is no stored image: the browser recolours the mascot's
  Leaf-green render, changing only the fur and keeping the eyes, pupils and dark
  circle. It shows the Leaf-green render until the recolour is ready, and the
  plain mascot art if the recolour fails (for example without canvas support).
  While the member drags in the picker the swatch follows at once; the mascots
  and preview follow when the drag pauses (about 120 ms) or the picker closes,
  and that is when agent settings → Appearance saves it.

### Motion

The flow fades in as it opens, its content rising into place; the Finish setup
layer fades out when closed. Step 1's preview crossfades between looks, and the mascot and swatch buttons
press in slightly. Moving to step 2, the agent's portrait travels from the
preview to its place beside the apps while the steps fade. On step 2, wires run
from each app card to the agent on wide screens (none at 720 px and below): faint
and dashed until the app is live, then solid in the agent's colour with a
travelling pulse. As step 2 opens, the app cards cascade in, then each app that
is already live draws its wire into the agent in turn, with its abilities popping
in as it lands, and the agent wiggles once. When an app connects, its wire draws
in, the agent wiggles and the new abilities pop in. Step 2's **Back** returns to
step 1 to change the look (the name stays) and the portrait travels back. App sheets scale in on desktop and slide up from the
bottom on phones. No motion blocks a control.

The greeting's two words rise 18 px as they fade in (at 0.1 s and 0.35 s), the
sub-line fades in at 0.9 s and Let's begin rises in at 1.4 s. Pressing it makes the agent hatch: the greeting steps back and fades (opacity and scale to 0.94, 0.3 s) while a dark circle holding
the member's mascot pops in the middle (scale 0.2 to 1.12, then 0.97, then 1, with a small wobble, 0.55 s; the mascot springs from 0.3
to 1). The circle is the shared portrait with step 1's glow and ring. At about 0.6 s step 1 takes over and the portrait glides to its
place (0.35 s) as the step rises in, about 1.2 s in all; a second press meanwhile does nothing. Under reduce motion the words and
sub-line only fade, there is no hatch, and the greeting crossfades to step 1 at once.

Behind every step sits a soft-glow backdrop: soft radial lime and sun glows (mixed towards the page background, so text stays readable on any colour) drift
slowly (14 to 18 s, transform only) and a third glow in the agent's colour
crossfades as the look changes on step 1, then stays on the saved colour. It is
decorative (`aria-hidden`), fainter in the dark theme, and still under reduced
motion.

With the system's **reduce motion** setting, the flow opens without fading or
rising, the cards don't cascade, steps and the portrait change instantly, sheets only fade, the wires stay but don't pulse or draw in, nothing
wiggles or pops, and the pickers' animated press is off. Short opacity fades
remain (the look crossfade, the sheet).

Design: [first-day onboarding](superpowers/specs/2026-12-12-first-day-onboarding-design.md),
[motion, custom colours and distinct mascots](superpowers/specs/2026-12-12-first-day-onboarding-motion-design.md).
Browser check: `npm run test:ui:first-day` (set `NEST_FIRST_DAY_VIDEO=1` to also
record the desktop run). Screenshots, an optional video and `measured.json`
(hand-over traces and animation timings) go to a temporary folder outside the
checkout.

## Operator configuration

Create an enabled native engine model, and register a runner. Supported
providers are `openrouter`, `openai`, `anthropic` and `openai-compatible`. An
OpenAI-compatible provider such as Fireworks uses provider `openai-compatible`
with the provider's model name, e.g. `accounts/fireworks/models/glm-5p3`
(reference `openai-compatible:accounts/fireworks/models/glm-5p3`). Configure these values in the private server environment:

```dotenv
NEST_DEFAULT_AGENT_MODEL_ID=<existing-engine-model-id>
NEST_PERSONAL_AGENT_RUNNER_ID=<registered-runner-id>
NEST_PERSONAL_AGENT_WORKSPACE_ROOT=/app/.nest-data/workspaces/personal
```

Store the model provider's keys in the engine's encrypted secret store with
`public` scope for the shared model, using the operator's authenticated secrets
API/admin flow: `OPENROUTER_API_KEY` for OpenRouter, or **both**
`OPENAI_COMPATIBLE_API_KEY` and `OPENAI_COMPATIBLE_BASE_URL` for
`openai-compatible` (Fireworks: `https://api.fireworks.ai/inference/v1`). Without
the base URL the engine refuses the model call. Merely setting a process environment key is insufficient: the native
runner resolves provider credentials through its engine secret context. Never
put the value in source, browser onboarding forms, or screenshots.

Nest resolves the model registry ID to the runner's `provider:model` reference
and snapshots that reference for recovery. Nest checks the configured model is enabled and the runner is online before
initial provisioning. It creates a PRIVATE CLASSIC agent with a unique workspace,
25 model steps maximum, no enabled skills, `allowOutsideWorkspace=false` and
no owner-secret delegation. Personal agents start with OrgOps's `FULL_CHANNEL_EVENTS`
memory mode: each turn sees that chat's own messages, so a follow-up such as
"put that in a table" works from the agent's previous reply. The engine default,
`PER_CHANNEL_CROSS_CHANNEL`, replaces summarized messages with model-written notes
and runs four summary jobs on the agent's model after its turns. "Full history,
summarized when long" (`FULL_CHANNEL_EVENTS_AUTO_COMPACT`) is a Nest mode. The engine
reads full history, and once a chat reaches three quarters of the agent's history
budget, Nest summarizes its older part in the background through the engine's
context-compaction API instead of letting the oldest messages drop off (see SPEC,
"Chat compaction for long agent chats"). Owners can switch
between these modes under Settings → Advanced → Conversation memory (an agent
already set to `OFF` also shows "No memory"). Nest sends `memoryContextMode`
through the existing engine agent PATCH and translates the Nest mode at that
boundary. Existing agents keep their mode. The workspace flag controls file-tool paths; it is
not an OS sandbox for shell commands. The shared model key is available to native agents through the engine secret
context (including their shell environment); this is a trusted-team deployment,
not per-user provider-key isolation. Users do not enter a model key into onboarding. A valid model record is not proof
that provider billing/credentials work: perform a real reply check before inviting
the team.

Nest's Composio adapter runs in the product API. Configure its credentials there:

```dotenv
NEST_COMPOSIO_API_KEY=<service-key-from-secret-store>
NEST_COMPOSIO_INSTANCE_ID=<stable-unique-installation-id>
NEST_COMPOSIO_CALLBACK_URL=https://YOUR_NEST_HOST/onboarding
NEST_COMPOSIO_AUTH_CONFIGS={"trello":"ac_configured_id","googledrive":"ac_configured_id"}
```

The callback is a fixed HTTPS path without query parameters. Nest canonicalizes
it to the owning agent under `/?view=agents&agent=…`. Callback parameters never prove a connection succeeded;
Nest asks its provider adapter for current account status. No auth URL,
provider credentials or plaintext skill tokens are saved in the product DB. Search is live from
Composio's catalog. An app without an operator-configured auth config is labelled
“Setup required.” Google login does not grant access to Google APIs.
WordPress.com connectivity does not automatically connect self-hosted WordPress.

The launcher removes Composio configuration and the dedicated metadata token
from both engine processes before loading them. This prevents ordinary inheritance into agent shells;
it is not OS isolation between processes sharing a host/UID. Global runners and
operators remain trusted. The old Composio skill/service-key package must not be
enabled on personal agents. No credentials or old skill installations are
migrated automatically.

## Recovery and ownership

Migration `004_personal_agents.sql` stores product onboarding intent and engine
ID mappings only. The engine remains authoritative for identity, ownership,
permissions, runtime, conversations and credentials. All provisioning calls use
the human's session; Nest never adds a runner credential.

Provisioning durably reserves the name, random setup ID and unique workspace
before engine writes. Concurrent/restarted requests reconcile the globally unique
agent name and workspace, then a uniquely named private channel carrying the
setup marker. Existing foreign names are never adopted. Engine IDs are pinned
once returned; removed resources are not silently recreated after completion.
Changed ownership or visibility fails closed. Ambiguous requests can be retried;
a manually deleted/renamed resource requires operator inspection. This is not a
cross-database transaction, and partial resources are retained for recovery.

## What owners see when agents change their accounts

When an agent changes something through a connected app (creates, updates or
deletes, judged from the provider's tool hints), a short line appears under the
agent's reply in the chat the agent was working in, for example "Miro · Create
image item from URL". Reads never produce a line. A refused change says
"failed"; a lost or timed-out request says the change may not have finished and
asks the owner to check the app before trying again. Lines carry no arguments,
results or account details. An engine that tells each agent shell its chat
(`ORGOPS_CHANNEL_ID`; not yet upstream OrgOps main) lets the `nest-connections`
helper forward it, and Nest posts the line only when the agent is a participant
of that unarchived chat. Without it no line is posted. Recording
a line is best effort and never changes the result the agent receives.

## Connection adapter and skill boundary

`apps/api/src/integrations/provider.ts` defines a small provider interface. The
Composio REST implementation supplies catalog discovery, hosted authorization,
account status, tool schemas and execution. Public Nest endpoints use
`/api/integrations`; retired `/api/composio/*` paths return 410 and never proxy to
OrgOps. Adding a provider should implement this interface without changing the
engine or the agent skill. No SDK dependency is added to OrgOps.

Migration `005_integrations.sql` stores local connection IDs, provider account
mappings, exact per-agent tool grants, and hashed expiring skill capabilities.
Human management uses engine sessions and current PRIVATE agent ownership.
Connecting an app does not grant tools; granting tools does not enable execution.
Owners explicitly enable app access after choosing actions in agent settings.
Connected accounts and the catalog use locally served app logos. Each account
starts with a compact Give all access button; Choose specific actions is collapsed
by default and does not fetch the action catalog until opened. Give all access
fetches every provider page and saves the exact current catalog in one explicit
click, regardless of an advanced search. It reports success only after saving.
This is a snapshot of available tools, not permission for future additions.
Once an account has saved actions it shows how many of the app's actions are
allowed and adds Remove access, which clears that account's grant in one click.
Give all access stays until every available action is allowed.

Advanced options use compact rows with full descriptions and exact references
under About this action. Search, pagination and Selected view retain off-page
choices. Select all results includes every search match while keeping existing
choices. Advanced selections require Save access; discard restores saved choices
and failed saves retain pending choices. Bulk page failures or selections above
the 2,000-action request bound never apply partial choices or change saved access.
App access displays the saved permission count; selecting checkboxes is
not a grant until Save access succeeds. Enable/Renew rejects zero saved
permissions with 409, and the UI refreshes the count after saves/disconnects.
The count excludes locally revoked accounts and reflects saved choices, not live
provider availability or current private-context eligibility.
The first save with tools turns app access on automatically when the agent never
had it, and the hint above "Find an app" confirms "App access turned on". Later
saves leave access as the owner left it (turned off or expired). While actions are
saved but app access is off, including after a failed automatic attempt (its error
is shown and the next save retries), the App access card is highlighted and the hint offers its own Enable
app access button. Both disappear once access is on.

Enabling installs a random 30-day token in the existing engine private-agent
secret store and enables `nest-connections`. It also adds the skill to OrgOps's existing
`alwaysPreloadedSkills`, preserving other enabled/preloaded skills. The runner
includes the helper's full instructions on the next turn; it does not widen
workspace permissions or rewrite the user's prompt. Older activated agents can
load these instructions by saving tool permissions and clicking Renew skill
access after upgrading. Existing turns keep their original prompt. The browser receives only status
and expiry. Renewal replaces access; revocation immediately invalidates tokens. Each visit (`GET /api/onboarding/summary`) also extends the member's still-live tokens to 30 days from that visit; expired and revoked tokens are never revived.
The disabled token can remain in the encrypted engine secret store, but is no
longer accepted. A single Nest API process owns the product SQLite file and
serializes concurrent enable/revoke requests. Failed installation is fail-closed;
retry Enable/Renew to recover. Model turns may retain an old token until the next
turn after renewal.

The skill checks grants through Nest for every execution; it never receives the
Composio service key. Nest revalidates account ownership/status, current engine
ownership/context, token expiry and exact tool grants. Audit records contain IDs,
tool names and outcomes, not tool arguments, results or credentials. Ambiguous
action failures are not retried automatically.

**Private-context limitation:** a generic skill cannot attest which conversation
caused a call. Nest conservatively requires the PRIVATE owned agent to be
subscribed to one or more unarchived, unshared PRIVATE owner-only conversations,
with only its owner and itself as participants. OrgOps also creates an
`agent.lifecycle.<agent name>` GROUP for runtime events. Enable/Renew makes the
canonical lifecycle channel PRIVATE and owned by the signed-in owner through
OrgOps's channel API, provided it has no other participants or shares. Nest checks
both channels on each call; execution never repairs permissions. A lifecycle
channel becoming public, shared, archived or joined by others pauses access.
Unapproved subscriptions (even archived), shared viewers, or changed ownership deny skill
calls until resolved. If the runner creates its default lifecycle channel after
initial activation, click Renew to secure it; access stays paused in the meantime. This
is an agent-wide restriction, not a verified current-turn identity. Owned team projects can be explicitly approved as described below. Existing runtime isolation policy
is unchanged; operators and co-resident processes remain trusted.

For these checks the Nest API needs a **global engine metadata credential**:
`NEST_CONNECTION_METADATA_TOKEN`, or the existing global `NEST_RUNNER_TOKEN`
fallback. Configure only the engine's global runner token, never an agent- or
runner-scoped credential whose filtered channel list could conceal subscriptions.
The pinned engine does not expose credential scope introspection, so configuring
this correctly is an operator requirement. It is used only by the HTTP adapter;
Nest never reads engine SQLite. Remote runners also need
`NEST_CONNECTIONS_URL=https://your-nest-host`; colocated Docker runners use
`NEST_API_URL`. These values locate the product API, not the engine API.

The launcher seeds `skills/nest-connections` into writable engine runtime skills
on first use and replaces that runtime copy whenever the bundled `skill.json`
version changes, so helper fixes reach running installs; local edits to the
runtime copy are not preserved across a version change. An external engine needs
the same skill installed in its configured skill root. The source includes a
`skill.json` manifest, so it can be packaged with
`node scripts/community.mjs pack skills/nest-connections --out /tmp/nest-connections.json`
and published through the existing private tenant community catalog. Publishing
or installing a package does not create credentials or grants. Existing installed
copies require an explicit reviewed update; no old Composio accounts, grants or
service-key skills are automatically migrated.

## Next tracer bullets

- **Team delegation:** people can converse with an agent separately from being
  permitted to use its owner's connections. Add owner-approved requesting people
  and channels, tools and enforceable resource filters. A read-only tool can still
  reveal private boards/files. Use separate team connections if the provider
  cannot enforce resource restrictions.
- **Action approvals:** bind an approval to requester, credential owner, exact
  tool/arguments and destination audience; revalidate at execution and audit it.
- **Multiple personal agents:** explicit additional provisioning with its own
  workspace, context, grants and lifecycle. Do not duplicate agents on login.

These three follow-ups are not implemented by the initial onboarding slice.
The Nest adapter denies connected-account execution in unapproved contexts.
Explicit trusted-project delegation below does not implement per-action approvals
or current-turn identity verification.

## Verification and release

`npm test` covers the real Nest/engine boundary, human and capability access,
provider ownership, exact grants, expiry, renewal, revocation and private context.
`npm run test:ui:onboarding` uses the untouched pinned engine and replaces only
external Composio HTTP calls with test data. It covers account linking, grants,
skill enablement, disconnect, onboarding recovery and desktop/mobile layouts.
No candidate engine checkout is used. These tests do not invoke a live model or
authorize a real external account.

Before rollout, configure secrets/defaults and deploy with snapshots of both
databases. Verify a fresh Google login, one real personal-agent reply, an
owner-authorized app connection, and a tool grant/revocation. Only call the
platform ready for invitations after these live checks pass.

Local validation on 2026-10-12 also exercised one real CLASSIC personal-agent
reply through `openrouter:google/gemini-2.5-flash`, using an isolated engine/product
DB and the operator-authorized vault credential. The agent returned the requested
test message; temporary state was removed afterward. No production data or
external application tools were involved. This proves the local runner/model
path, not the production deployment or a real user's OAuth consent.

## Model selection

`NEST_DEFAULT_AGENT_MODEL_ID` sets the common default for new native agents in
onboarding and `POST /api/agents` when no model is specified. The legacy
`NEST_PERSONAL_AGENT_MODEL_ID` remains a fallback. Existing agents and reserved
onboarding attempts retain their stored model reference. Wrapped agents choose
models in their external runtime.

User agent settings use one model picker that offers only the providers whose keys
the agent has: the OpenRouter explorer, Fireworks (OpenAI-compatible) model cards
with Browse all and an exact model ID, or a switch between them when both are
configured;
admin creation retains its preset catalog. The built-in default is now
`openrouter:z-ai/glm-5.3`. This direct reference needs no registry preset. Set
`NEST_DEFAULT_AGENT_MODEL_ID=openrouter:z-ai/glm-5.3` on deployments with an older
explicit override. Existing agents and onboarding reservations keep their models;
wrapped agents continue to choose models in their external runtime. The OpenRouter
key must be available to the agent; a benchmark score is not a connection test.

The value chart uses Artificial Analysis intelligence scores from OpenRouter's
[benchmarks API](https://openrouter.ai/docs/api/api-reference/benchmarks/list-benchmarks),
joined to current OpenRouter prices. Missing scores stay unplotted. The green
frontier compares token price and intelligence, not total task cost or a guarantee
of suitability. Model selection still requires Connect and Save settings.


### Allow a personal agent in owned team projects

In the agent's **Connected apps → Project access**, review every listed person
and agent and choose **Trust these participants with my apps** for each project.
This delegates use of all tools granted to that agent (including future grants)
to the approved participants. Results may appear in project chats and the agent
may carry private-chat information across conversations. Use a separate agent if
these audiences must remain isolated. No account reconnection is required.
The project must belong to you, be private and unshared, and include you and the
agent. Other owners' projects and legacy private projects are not eligible.

Any participant change pauses connected calls until you review the new roster.
Unapproved extra chats, including archived chats, still block access. Review all
subscriptions if calls remain paused. Removing an approval stops future calls
while the agent remains subscribed there, but does not erase information already
shared or stored in memory. Removing the agent from the project restores the
remaining eligible context. In-flight calls may complete after revocation.

The engine reports shared viewers, not outstanding unclaimed share links. A
claimed link adds a viewer and pauses subsequent tool calls; an unclaimed link
alone cannot be detected by this adapter. Anyone later given project access can
read its existing history. Keep project sharing under the control of trusted
owners and do not treat these checks as retrospective protection of tool results.


Connected apps support any number of unshared, active owner-only conversations alongside explicitly approved projects. Every subscribed conversation must still pass the owner/privacy checks or project roster approval; archived or unsafe subscriptions pause access. The credential remains bound to its original private conversation, which must still exist. Assistant request dispatch retains its separate single-private-conversation boundary. No additional migration or engine change is required.
