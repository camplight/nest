# Nest implementation spec

Nest is the product layer around OrgOps. OrgOps is a pinned, untouched Git
submodule at `vendor/orgops`, sourced from https://github.com/camplight/orgops.
Nest does not keep a second copy of the engine or apply source patches.
The reviewed engine pin is upstream `0837472`, including OrgOps #76
voice/realtime support, #79 restart metadata, #80 byte-budget compatibility,
the merged security fixes and #82 realtime maintenance environment handling.
It also includes #83 runner socket wakeups with HTTP catch-up, #84 private invite
ownership, #85 price upserts, #86 non-conversational format diagnostics and optional
chat staging, #89 bounded late-event continuation/SYNC injection suppression,
and #88 upstream trace pagination (Nest retains its own chat interface).
It also includes explicit human/agent roles and ownership/path hardening (#74),
durable Slack intake (#90), reasoning styles and channel billing (#91/#92),
and a bounded visible summary for human turns ending with tool-only output (#93).
It additionally includes context lifecycle (#94), price refresh validation and static provider pricing (#95/#97), explicit turn completion (#96), fast shell exit handling (#98), and rejection of tool-call markup in final summaries (#99).
The previously deployed pin is `e64fc064`; merging the dependency
update alone does not install it on existing hosts.
Personal onboarding binds the workspace returned by OrgOps instead of requiring
the requested path. A reservation marker reconciles member-agent creation after
a lost response; the first binding stores its identity/path with compare-and-swap.
Existing bound agents still reject ownership, identity and workspace changes.
It retains multi-agent message routing and native workspace-file uploads and adds
human invitations into channels, engine LLM usage reporting, agent copy/move and
federation APIs. External engines must use this revision for the current adapter.

This revision preserves the deployed memory protections. It caps persisted tool
results, compacts default event searches and bounds normal event-listing reads
before historical blobs enter JS: at most 64 KiB per history payload and 1 MiB
of UTF-8 payloads per page. Runner polls return complete inputs up to 1 MiB, acknowledge
only the prefix that fits and leave later requests pending; omitted individual
inputs never trigger agents or broaden targeting. The engine returns
`payloadTruncated` stubs with original byte sizes while retaining IDs, order, receipt delivery and stored history. Nest shows
an explicit retained-content notice for omitted chat messages. Explicit SQLite
exports retain their upstream full-dump behavior. Native release builds run the
real-engine 280 MiB-history/256 MiB-heap and void-result regressions in CI before
packaging; production installs prebuilt artifacts without running stress tests.
Response handling comes from merged OrgOps #86/#89, replacing the earlier closed
OrgOps #77 proposal. Format exhaustion emits `agent.turn.phase` diagnostics rather
than a new chat message. Normal mid-turn messages remain immediate; optional
`stageUntilTurnSettled` discards staged drafts on retry. Late events can extend a
settled turn within a separate bounded budget, while synchronous process results
are suppressed from duplicate mid-turn injection. This is not a blanket ban on
agent collaboration or a claim that all autonomous loops are impossible.
Engine migrations `046`–`050` add workspace publications, file-backed event
payload metadata, a lifecycle lookup index and invite ownership. Large new
payloads live under the persistent engine data directory; backups must include
those files along with both databases. A pre-open rollback restores the old DB
pair; do not run an old engine against the upgraded schema after accepting writes.

Realtime model capabilities and voice HTTP/WS APIs remain owned by OrgOps and
are available through Nest's existing authenticated gateway. Nest's Huddle UI
uses these APIs as described below. No existing agents/models are reconfigured.
For native installations, opt in with `--enable-livekit` or private
`NEST_ENABLE_LIVEKIT=1`. The installer provisions checksum-pinned LiveKit as
`nest-livekit.service`, with generated private credentials and a Caddy TLS endpoint
on the existing domain's port 8443. Signaling stays loopback on 7880; media uses
7881/TCP and 7882/UDP. External SFU configuration is preserved and requires an
explicit operator migration before enabling the managed service. Reinstall and
rollback preserve the credentials, config and activation marker. LiveKit has a
256 MiB systemd cap and restarts independently of the APIs/runner. Fresh-host CI
checks real synthetic audio between two clients as well as credential reuse,
activation rollback and independent SFU crash recovery; no model calls are needed.

### Project and chat huddles

The chat toolbar opens a Figma-inspired Huddle overlay (case-study `904:254`),
with the recent conversation, existing agent portraits, participant cards, actual
speaker highlights, microphone level, mute/unmute, expand and leave controls.
Mobile uses a full-height overlay and horizontally scrolling participant cards.
Agent invitation labels have 44 px touch targets. Opening or restoring the
conversation starts at its newest messages. The optional voice bundle has its
own loading/cancel/error state so a failed download cannot blank the workspace.
Camera and screen sharing are outside this slice. The reference is a flattened
screen; Nest composes existing dialog, Markdown, attachment and avatar components
using instance branding rather than embedding the screenshot.

The lazy-loaded LiveKit browser SDK joins through `POST /api/voice/rooms/join`
using the human's cookie and the existing Nest gateway. OrgOps remains responsible
for permissions, tokens, voice agents and transcription. No service token reaches
the browser and no engine DB, schema or source changes are required. Read-only
and archived chats cannot join. Config comes from `GET /api/voice/config`; missing
LiveKit configuration, denied microphone access and audio autoplay restrictions
have explicit recovery states. This slice requires the LiveKit room broker.
The HTTP adapter buffers only the small voice-join JSON envelope (16 KiB maximum)
so an upstream 401 is preserved rather than becoming Undici's streaming-body
network error. Upload bodies remain streamed.

Only subscribed native agents with `desiredState=RUNNING` and realtime audio input
are offered for invitation. The human can deselect them before joining; an empty
selection starts a human-only call, without emitting an empty agent invitation
that upstream would interpret as inviting everyone. Model capability is eligibility,
not proof of a successful connection: participant presence and active speaker
state come from LiveKit. Existing models and provider credentials are unchanged.

After media connects, the client emits existing `voice.session.started` and,
when agents are selected, `voice.room.started` events. The broker's stable channel
room name is also the logical room ID, so subsequent joins reuse upstream's
active-call registry. Each browser has a distinct session ID. Leaving emits only
the local session's ending; it never ends other humans' call. OrgOps's existing
last-human-disconnected handling closes agent media legs. Media acquisition,
cancelled permission prompts, connection errors, navigation, tab closure and
terminal disconnects all release the client's owned tracks and audio elements.

Transcripts are the actual upstream `message.created` events with voice metadata,
also retained in normal chat. Nest does not fabricate partial transcription or
record a second microphone stream. A human-only huddle has audio but no automatic
transcript; spoken AI replies/transcription require an appropriately configured
agent and its provider credentials. The level display measures the local mic.

`npm run test:ui:huddle` exercises the real Nest/engine gateway with synthetic
tenant data, mobile/desktop views, eligibility, cancellation and denied capture.
Set `NEST_HUDDLE_TEST_URL` to a disposable local LiveKit server to additionally run
the two-browser media, mute, transcript-event and independent-leave test. Its
test-only credentials are fixed fixtures; never point it at production. Session
unit tests cover late microphone acquisition, join failures and reconnect cleanup.
Linux product CI starts and removes a bounded Docker fixture using the native
installer's pinned LiveKit version, so the real browser media test runs there too.
This test container does not change native production's systemd topology.

Engine migration `039` consolidates stored `system_instructions` and
`soul_contents` into `soul_contents`, in that order with a blank line between
nonempty values, and removes `soul_path`. The HTTP adapter accepts Nest's existing
`systemInstructions` input as an alias of `soulContents` on agent creation and
settings updates, and returns the alias on agent list/detail reads. Explicit
`soulContents` takes precedence when both are supplied; the alias represents the
complete prompt, not a separate instruction section. This preserves personal
onboarding, saved management helpers, settings and creation-retry reconciliation.
No engine DB access or runtime source patch is introduced.

Engine migrations `040`–`045` add usage/pricing and federation storage. Nest does
not yet display the new engine billing/federation screens or configure peers.
Default `system` agent seeding is opt-in via `ORGOPS_SYSTEM_AGENT_MODEL`, requires
a configured provider key, and applies only when no agents exist. Nest does not
set this option or replace existing agents/models during an upgrade.

This engine revision includes Google Workspace authentication (migration `037`),
configured/per-agent skill roots, human-scoped secrets
and delegated private agent ownership. Migration `036` adds empty additional skill
roots and disables owner-secret delegation for existing agents by default. Nest
continues using its explicit runtime project root. These engine API capabilities
are available through the gateway; upstream UI changes do not automatically alter
Nest-owned screens.

Chat activity uses trusted OrgOps `agent.lifecycle.started` / `wrapper.lifecycle.started`
records as restart boundaries. An unfinished turn that predates its agent's next
lifecycle is shown as **Interrupted · outcome unknown**, without animation or old
progress text; Review request focuses the original message without resending it.
A completion/failure removes the indicator; newer turns keep their own activity.
Heartbeats, availability, wall-clock age and settings updates never establish an
interruption or successful completion. A failed lifecycle read leaves chat usable
and labels unverified ongoing activity unavailable. Only lifecycle timestamps are
kept outside the current room; lifecycle text never enters its timeline or export.
The current engine is unchanged: two bounded, human-authorized lifecycle queries
provide compatibility until upstream agent `lastStartedAt` metadata is available.
No events/receipts are rewritten and no unknown work is automatically retried.

## Ownership

| Layer | Owner | Location |
|---|---|---|
| Admin/user interfaces and branding | Nest | `apps/admin-ui`, `apps/user-ui`, `apps/nest-brand` |
| Product API / backend-for-frontend | Nest | `apps/api` |
| Engine HTTP/auth compatibility adapter | Nest | `packages/orgops-client` |
| Product settings, projects, tasks, reviews, community and audit persistence | Nest | `packages/db`, `.nest-product/nest.sqlite` |
| Product schemas | Nest | `packages/schemas` |
| Bootstrap CLI | Nest | `apps/cli` |
| Agents, humans, sessions, events, runners, skills, execution | OrgOps | `vendor/orgops` |
| Engine database and runtime data | OrgOps | `.nest-data/nest.sqlite` and `.nest-data/` |

The legacy engine DB path is intentionally retained for existing installations.
It is not Nest's product database. OrgOps remains authoritative for humans,
permissions, agents, channels, events, receipts, files, secrets and runner state.
Nest request handlers never read that database; they use HTTP/WS. Only the
explicit offline migration reads/writes legacy state during upgrades.

OrgOps's engine contract is documented in
[`vendor/orgops/docs/SPEC.md`](../vendor/orgops/docs/SPEC.md). Pinning a new commit
is a deliberate dependency upgrade with lockfile and integration-test review.

## Runtime and processes

`scripts/start-orgops.ts` starts the upstream Hono API using its exported
`createApp` factory and configuration arguments, or starts its original runner.
It sets `ORGOPS_*` environment values from explicit `NEST_*` settings before
loading any engine modules. Engine source is never rewritten.

The launcher keeps the engine database at the existing `.nest-data/nest.sqlite`,
sets a stable absolute runner ID path, and creates `.nest-data/engine` as its
project directory. Built-in skills are copied there on first startup; installed
skills are writable runtime state, not modifications to the submodule. The
engine files directory links to the existing root `files/` directory. Compatibility
links for `.nest-data` and `.orgops-data` preserve standard relative workspace paths.

The product API listens on port 8787 in local development and connects to OrgOps
on loopback port 8788. `ORGOPS_URL` can instead point to an external engine.
`npm run start:api:env` starts both APIs when no external engine is configured;
`npm run start:runner:env` starts the upstream runner and waits for API readiness.
The React development servers proxy HTTP and WS through the product API.

The existing single-container deployment still works: HAProxy listens on 8787,
Nest's product API on 8789, OrgOps on loopback 8788, and the two Vite preview
servers on 4173/4190. The API component launches an internal OrgOps API unless
`ORGOPS_URL` is supplied. The runner is an independently supervised process.
The image includes the submodule source and the parent npm lockfile installs
both product and selected engine workspaces. It never builds the upstream UIs.

Persistent volumes are `.nest-data` (engine), `.nest-product` (product) and
`files` (uploads). Credentials and existing Codex installations remain in engine
runtime storage. Public branding assets remain Nest-owned.

### Production resource protection

The Compose deployment defaults to 1536 MiB container RAM, 2048 MiB combined
RAM/swap, 0.80 CPU and 384 processes/threads, with explicit operator overrides.
Host swap is separately configured by the operator.
Nest logs rotate through Docker's local driver. These are deployment budgets,
not per-agent sandboxes, and do not change the OrgOps source or runner assignment.
API and agents still share a container: an excessive workload can fail or cause a
container restart, but it is bounded before consuming all host RAM/process capacity.
Heavy validation belongs in CI or a separate runner.

An optional operator-installed root-owned systemd watchdog restarts a running
container after three consecutive unhealthy observations. It skips the existing
host deployment lock and limits restart attempts to one per hour, persisted
across container/host restarts. Healthy/starting/stopped/unknown/recreated state
resets the failure streak; unavailable Docker never triggers a restart. It cannot
reboot the host, deploy source, read application databases or print credentials.
Source updates do not install host units or apply Compose limits. See
[resource protection and rollout](../deploy/devops/README.md#host-resource-budgets-and-health-recovery).

### Native host installation

`scripts/install-host.sh` is Nest's idempotent production entrypoint on Ubuntu
24.04. It installs checksum-pinned Node/Caddy and pinned agent CLIs from a prebuilt
Linux release, then activates repo-owned systemd units for Nest API, OrgOps API,
runner and Caddy. Caddy serves built UIs and authenticated API/WS/demo routes;
APIs bind loopback through `NEST_BIND_HOST`/`ORGOPS_BIND_HOST`. Source/dependencies
are root-owned; state lives in `/var/lib/nest` and private config in `/etc/nest`.
Saved `/app`, `/home/node`, runner identity, Codex homes and runtime skill paths
remain stable. Native units set absolute `NEST_ENGINE_DATA_DIR` and `NEST_FILES_DIR`;
Nest-owned compatibility links are repointed atomically so retiring an old
release cannot break skills/uploads. Real user directories are never replaced. No upstream code is edited or patched.

By default Caddy terminates TLS for `--domain` and obtains its certificate.
Hosts behind a provider's TLS-terminating proxy (exe.dev forwards plain HTTP to
port 80 from loopback) install with `--tls-proxy`. Caddy then serves plain HTTP
on :80 for any host and obtains no certificate. Activation checks Caddy at
`http://127.0.0.1` instead of the public URL, which the provider may keep private.
The mode persists as `/etc/nest/tls-proxy` and as `tlsProxy` in `/etc/nest/native.json`,
so controller upgrades that pass only `--domain` keep it, and the controller's
health probe follows it. The installer refuses to start while another process
holds :80 and refuses LiveKit, which needs direct public ports. Caddy trusts
`X-Forwarded-*` from loopback only, on every install. Behind the proxy the
original `https` scheme therefore reaches OrgOps and session cookies keep
`Secure`; on direct-TLS hosts remote clients cannot spoof the scheme.

On runner startup, Nest's launcher reconciles only the explicitly allowlisted
NestSystem ID through the engine HTTP API. A recognized legacy Codex recipe is
backed up privately under the persistent `codex-runtime/bridge-config-backups`
directory and switched to `/app/deploy/nestsystem-bridge.mjs`. The generated
embedded old-file installer is removed while other setup fields, session scope,
workspace, timeout and credentials remain unchanged. Custom recipes require
operator review; other agents are not rewritten. There is no engine DB access.
Subsequent releases supply the executable without copying code into runtime data.
The bridge resolves symlinks on both sides of its executable-entry check so the
stable `/app` path runs the actual release module. Activation verifies that this
entrypoint rejects missing input rather than silently exiting successfully; this
check starts no Codex process and uses no credentials. Existing failed/silent
requests are not automatically replayed.

The shared Google sign-in control distinguishes an explicitly disabled provider
from a failed, malformed or timed-out availability check. Unavailable checks offer
Retry without resetting password fields or navigating away. Native activation
checks that a previously enabled provider retains its enabled state and domain;
it does not perform an OAuth login or claim Google itself is available.

Native activation preserves the operator's `/etc/nest/runner-paused` marker.
`--pause-runner` and `--resume-runner` change it within the backed-up activation;
the runner unit and restricted restart controller respect it. A paused rollout
checks API/provider/demo availability without requiring or claiming a runner
heartbeat. In an unpaused rollout, the installer requires a fresh runner
observation after the durable cutoff, not an existing `online` row. This permits product updates while an upstream execution fix is pending.
The watchdog continues inspecting the two APIs during that execution pause and
excludes only the runner. API recovery respects the same pause marker, deployment
lock and cooldown; intentionally stopping an API still suppresses recovery.

Whole process trees have separate 320/512/768 MiB API/engine/runner limits within
a 1536 MiB RAM / 512 MiB swap / 80% CPU slice. These are not agent sandboxes.
Re-running the script stages a prebuilt release and snapshots both stopped DBs.
The durable cutoff precedes live ingress and runner work. Reversible failures
before cutoff can restore the prior pair/config/release; failures after cutoff
preserve current data. Explicit same-version Docker import retains source volumes
and restart-policy records. Native app releases no longer install or restore the
controller. An operator installs the controller, guards and protocol v2 policy
with `deploy/devops/install-controller.sh`, which never restarts a service. The
`v2-ssh` forced command refuses everything unless `/etc/nest/ops/v2.json` is a valid
root-owned 0600 policy. A v2 job downloads the requested public `native-<sha>`
release and Sigstore bundle without credentials, checks the digest, verifies build
provenance offline with pinned `gh` and a root-owned trusted root, and requires the
active commit to be a public ancestor before running the release's installer.
The native CI rehearsal covers install/reinstall, paired-DB recovery, runner
identity/heartbeat, protected demos and a real agent turn with a synthetic
provider. Its v2 step installs the controller with a synthetic policy, then checks
detached activation from a fixture release source and worker-exit reconciliation;
real reboot checks use a separate disposable VM.

Local CLI upgrades stop all writers before private backups, use registered Linux
supervisors and preserve credentials. Post-mutation local failures remain stopped
for explicit schema-compatible recovery. Native installations refuse in-place
CLI builds. Existing Docker production stays unchanged until an operator runs the
reviewed installer. See [native operations](../deploy/native/README.md).

## User workspace home

The user UI opens on a Nest-owned dashboard when no `?channel=` link is present.
Conversation and claimed share links open chat, inside the matching owned project when available;
browser Back/Forward restores the dashboard or conversation from the URL.
Dashboard navigation clears the active channel so background messages are not
treated as read merely because the home page is visible.

Explicit Dashboard navigation writes `?view=dashboard`, so reload and refresh
preserve home even when agent onboarding is unfinished. A first visit to `/`
can still offer personal-agent setup.

On desktop the left sidebar can be resized between 200 and 440px by dragging its right
edge or with the arrow keys on the focused handle; double-click or Enter restores 248px. The
width is a per-browser preference in `localStorage`; phones keep the navigation drawer.

Dashboard, Projects, Agents, Community and standalone chats share `WorkspaceTopbar`: each view's
search plus the original Figma theme/bell/settings/account icons. Browser theme
preferences synchronize between mounted controls and across tabs using storage
events. The bell reuses the existing human mention inbox; opening an entry marks
it read and restores its project/channel plus message link. Known project names
replace internal engine chat names in header notifications.

Workspace settings is a native dialog with appearance, an agent-settings shortcut
and an owner-only `/admin/` link gated by existing `GET /api/branding/access`.
An unavailable access check offers Retry without blocking personal preferences.
The account menu shows the authenticated username, agent/settings shortcuts and
the existing session logout. Escape/focus restoration and keyboard navigation
are tested. Standalone channel links, including connected-account callbacks, use
the same header. Chat search filters the sidebar channel list; the existing chat
title, member-management control and composer remain available. Project chats
reuse their outer project header, avoiding duplicate controls.
Community is the sole catalog navigation entry. Legacy `category` URL parameters
are ignored by the unified UI; reload/history and skill deep links remain valid.
No new settings,
notification or credential API/database is introduced.

The dashboard uses visibility-filtered channels and agents, access-scoped project
task summaries, the private community catalog and session-local unread counts.
Unread counts follow the
existing notification behavior: a fresh session establishes a baseline, then
HTTP polling and WebSocket events track subsequent messages. They are not
persisted read receipts. Search filters active projects, review/change tasks,
unread chat labels and the eight most recent community packages. Browse all
opens full catalog search. Legacy projects remain owner-private; new team projects
are also visible to their current subscribed human members.

Its visual reference is Figma file `Rqfq3v9a8nZfQKbM3Q0NZk`, Camplight dashboard
`923:417` and Nest dashboard `793:2`. Shared instance branding supplies the logo
and palette, with a separate Powered by Nest footer. Original exported icons
are local in `apps/user-ui/public/design`. The dashboard follows the reference's
three summary cards, Active projects/Up next columns, Urgent issues and Community
strip, including empty instances. Tasks toggles approved and pending-review counts.
Project completion is approved tasks divided by all tasks; no tasks means no
percentage. Assigned-agent counts come from tasks, not channel membership.
Spend and operational issues explicitly show unavailable with disabled filters;
changes requested are a separate task state, never fabricated incidents.

`GET /api/projects/dashboard` returns `ProjectDashboard`: per-project counts,
task totals and compact pending-review/change rows (no deliverable text, feedback
or engine events). It uses the same human session and current engine
channel access checks as project routes (owner manage/post, or explicit human
membership with post access for team projects; neither can be archived). It reads
only Nest's product task store. Engine failure returns 502, never a successful zero summary.
The UI loads the summary and community catalog concurrently on home entry and
manual Refresh, cancels obsolete requests, and clears failed summary values.

Project, review/unread-activity and changes-requested cards use a local adaptation of SmoothUI's
[Scrollable Card Stack](https://smoothui.dev/docs/components/scrollable-card-stack)
in `apps/user-ui/src/components/smooth-ui`, with its MIT license retained. The
component uses Motion for stack transitions, dots and previous/next controls,
arrow/Home/End keys, horizontal touch swipes and reduced-motion support. Only
the active card exposes actions to keyboard and assistive technology; vertical
page scrolling remains available. "All" switches Up next to the full list.
Review actions deep-link to the task in Projects. The community strip features
the latest packages in catalog order; each opens the actual skill detail. Artwork
is the original Figma automation, discussion and application illustration, retained
as decorative artwork for existing package metadata without inventing reply, run
or installation counts.

Agent portraits reuse Figma's five original characters through `AgentAvatar` in
dashboard cards and chat participants. PNG exports preserve the composed avatar
artwork: Puff (`857:386`, strategy), Moss (`857:396`, research), Muff (`857:406`,
product), Pom (`857:416`, design), Pip (`857:426`, engineering). Files live under
`apps/user-ui/public/design/avatars`. Character names and recognized role words
in agent names select their matching portrait; other names use a stable hash.
NestSystem uses Pip. This is a UI default, not a persisted avatar assignment or
an inference about an agent's capabilities. Failed images fall back to initials.

## Agent directory and settings

`?view=agents` opens the directory and `?view=agents&agent=<name>` opens settings.
The Agents navigation item is selected for both. Reload and browser history
restore these views, and dashboard agent names link to the same detail screen.
Navigating to Agents clears the active conversation. Existing channel/share
links retain their workspace behavior.

The directory uses visibility-filtered agents, searchable by name/description.
Team agent counts describe visible RUNNING and STOPPED runtime records, not task activity or
quality scores. Details load through `GET /api/agents/:name`. Description and
native system instructions save through `PATCH /api/agents/:name`; the existing
engine authorization remains authoritative. Private non-owner settings are
read-only. Names, model, runner and workspace are displayed read-only; skills are
read-only except for the owner of a private native agent (see Owner skill switches).
Wrapped agents expose description editing only: native instructions/model/skills
do not control their external runtime. Avatars remain automatic name mappings.

See [ROADMAP.md](ROADMAP.md) for Figma references, acceptance criteria and remaining
project/task/review milestones. These screens do not provision agents or implement
task assignment, performance scores, avatar editing or resource configuration.

## Projects, tasks and human review

`?view=projects` lists projects. A project opens at
`?view=projects&project=<id>&tab=chat` with Chat and Files sections plus a Project details panel.
The About sidebar shows the current team from engine channel participants. Tasks
are removed from normal project navigation; no automatic chat-to-task extraction
or replacement to-do sidebar is introduced.

Project details, standalone room participants and the mobile member dialog share
compact runtime indicators with visible text: RUNNING is green/Running, STOPPED
red/Stopped, CRASHED red/Error, STARTING amber/Starting, and missing/unrecognized
state gray/Status unknown. Humans have no inferred presence indicator. These show
the engine's reported runtime state, not whether an agent is working on a task,
provider readiness or independently verified runner health. The signed-in user's
permission-filtered `GET /api/agents` roster refreshes every ten seconds while the
tab is visible and on window focus, without reloading chat. A failed lookup marks
status unknown while retaining directory details; the next successful lookup
recovers it. No global agent-status topic, new endpoint or engine change is needed.
In a project's People & agents list, an agent that appears in the viewer's agent
roster is a link to its settings (`?view=agents&agent=<name>&tab=settings`);
its avatar opens the same page for the mouse (hidden from keyboards and screen
readers, so the name stays the one link). Other agents and people stay plain text.
The project owner can remove any person or agent except themselves: a remove
control at the end of the row asks for confirmation inside the row ("<name> loses
access to this chat and its files."), then calls `DELETE
/api/projects/:projectId/members` with the member. The route checks ownership,
unsubscribes through the engine, rereads the roster before reporting a result,
records `audit.project.member.removed`, and succeeds without change for someone
already gone. Other viewers see no remove control.
The engine posts no event when someone joins or leaves a chat, so the user UI
reloads member lists (`GET /api/channels`) when a live or polled event shows a
change (`rosterChange` in `chat/members.ts`): a successful
`events_channel_participant_add`/`_remove` tool result, or a message from an agent
or person the chat does not list yet (once per sender per chat).

`tab=tasks&task=<id>` restores a task; older task URLs without `tab` still work.
Tabs, reload and browser history preserve project context. Existing `?channel=`
links for an owned project open its Chat section; other channels remain accessible under Projects → Existing conversations.
The sidebar and dashboard avoid listing accessible project chats twice.
Projects is a single collapsible parent inside the main navigation, directly above
Agents and Community. Its indented shortcuts stay available across product views,
show at most five projects ordered by creation time, and retain the current project
in place of the fifth shortcut when necessary. Only the current destination has
`aria-current="page"`; the parent uses a contextual highlight for an open project.
The separate disclosure toggles without navigating. Clicking Projects opens the
full searchable directory and expands the group. New project lives inside the
group; Cmd/Ctrl+K still opens creation. View all projects appears when there are
more than five accessible projects. Long names truncate with a full-name title,
unread counts remain attached to their project, and the mobile drawer closes on
selection. This bounds sidebar rendering, not the underlying project-list API:
server pagination, pinning, archival and project folders are deferred. The layout
follows case-study reference `849:599` with shared tokens and original avatars;
budget, health and time estimates remain deferred.

Chat reuses the existing message history, real-time events, uploads and composer.
Files lists attachments from engine messages, 100 messages per page, with an
explicit older-files action. Members reuses channel participant/sharing controls;
adding members grants engine chat/file access and, for new team projects, access
to the project itself. Legacy creator-private project history stays private.
Viewing Tasks, Files or Members does not mark chat messages read. Read state
remains session-local.

`POST /api/projects` now accepts an optional `channelId`. Omitting it creates a
private engine chat automatically using the signed-in human's credentials. Legacy
clients can still link an existing active chat they can manage and post to.
Existing projects retain their channel IDs and task/review history.

Before creating the engine chat, Nest durably reserves the project UUID, owner,
request and a random recovery marker in `product_project_chats`. The engine chat
stores that marker in metadata. Concurrent retries and retries after restart
reconcile the owned, accessible channel instead of repeating the channel POST.
The browser retains a failed creation's UUID and submitted fields in tab-local
session storage for retry after reload, and clears them on success/logout.
New project opens an empty chat, with no engine channel or product record created
until the first Send. Its first message supplies the initial product name (first
nonempty line, bounded to 120 characters) and description (opening text, bounded
to 4,000), excluding selected mention spans. These are immediate fallback labels.
After confirmed message delivery, a durable core job generates an AI name and
project brief using the enabled instance default model (or
`NEST_PROJECT_NAMING_MODEL_ID`). The brief includes the goal, expected outcome,
supplied context/constraints and important open questions without inventing facts.
Chat does not wait for generation. The owner can edit both inline in Project details. Plain messages can start a solo project;
selected people/agents in the draft @ picker join before message delivery. The
same existing mention ranking/avatars are reused. One selected agent can receive
the initial targeted request; multiple people can be added/notified.

The browser stores owner-bound draft text, selected identities, project/message
UUIDs and the submitted metadata snapshot. Creation and first-message delivery
reuse their existing independent durable intents. If delivery is uncertain, the
text stays locked for retry; metadata is not recalculated for a submitted draft.
Opening/cancelling an untouched draft creates no empty project or chat records. Files and further
membership management become available in the created workspace. Logout clears
both current and legacy creation drafts. A previously submitted legacy name-form
draft still opens its original recovery form until completed.

`GET /api/projects/members` returns
existing teammates and public or owner-private agents through the human's engine
HTTP credentials. It excludes the creator, who is already included. This selects
existing accounts; no email, signup invitation or connected-account grant is sent.

`POST /api/projects` accepts optional `members` (HUMAN/AGENT subscriptions).
The server validates the team, deduplicates typed identities, sorts the creation
intent and stores it in the existing durable reservation. Empty selections preserve
legacy reservation format when collaboration is private. It adds the selected
members through engine HTTP before completing the product record. Subscription retries reconcile existing participants
after partial failure/restart. Completed retries do not re-add subsequently removed
members; changed team selections cannot reuse a completed creation ID.
The form saves drafts under the current human's identity, freezes submitted fields
while the outcome is uncertain and offers an explicit retry of the same creation.
Unavailable selections can be edited if setup has not yet been reserved. Persistent
engine errors or revoked identities during pending setup may require operator
recovery; no cross-system transaction or automatic rollback of invitations is claimed.
The creation form sends `collaboration: "team"`. Current explicit HUMAN channel
subscribers with post access can list/open these projects and see their dashboard
summary and product history. Public visibility, read-only shares and agent
subscriptions alone do not grant product access. Removing a human subscription
revokes their project access on the next request. Engine membership stays
authoritative; Nest stores no membership mirror. No chat history is posted or
agent work automatically dispatched.

A signed-in human who follows a direct link to an existing project without current
access sees a metadata-free access gate instead of the project name, description,
owner, roster or files. They may create one active request per project. The client
uses a UUID idempotency key and reuses it after an uncertain response; matching
replays return the same request while conflicting UUID reuse returns 409. Pending
and denied states expose only generic copy and request timestamps. The gate polls
every ten seconds and loads the live project only after engine membership is
confirmed. Missing product projects use the generic unavailable state. Because
requester-scoped OrgOps reads cannot distinguish an inaccessible active private
channel from an archived/deleted inaccessible one, request creation accepts an
existing product project and may remain requestable or pending while its channel
is unavailable. Owner listing and decisions still require current active
manage/post authority, so approval cannot grant stale channel access and resumes
only after the channel is restored.

Owners review pending requests in the Notifications inbox and in Project details.
Project-access and mention reads fail independently, so one unavailable endpoint
does not erase the other section. The approval copy states that normal project
chat/file access is granted while personal connected-account permissions remain
unchanged, and that approving a private project converts its product policy to
team. Approval first claims the request, resolves the requester's current username
from its durable human ID, subscribes that HUMAN through owner-authenticated OrgOps
HTTP, re-reads membership, and only then records `approved` and the private-to-team
conversion. A lost subscription response is reconciled by the re-read; unconfirmed
approval remains `approving` and is explicitly retryable. Denial never subscribes
or reveals project metadata. Deleted requester identities can still be denied but
not approved.

Owners can remove non-owner HUMAN participants from Project details. Removal uses
the existing engine unsubscribe endpoint, confirms absence before success and is
safe to retry after an uncertain response. The project remains team-enabled and
the removed human returns to the generic request gate, so they may request access
again later. Agents retain their existing membership controls; the project owner
cannot remove themselves. Product audit records cover creation, denial, confirmed
approval and confirmed revocation without duplicating retry events. No service
credential, engine database read, membership mirror, OrgOps source change or
engine migration is introduced.

If a channel POST has an uncertain outcome and no matching channel is visible,
creation returns 409 rather than risking a duplicate. An operator must inspect
that reservation and engine state if retries cannot reconcile it; Nest does not
claim exactly-once cross-database transactions. Chat metadata is for recovery,
not authorization. Conflicting requests for a reserved UUID return 409.

Product migration `008_project_collaboration.sql` adds a private/team policy.
Product migration `011_project_access_requests.sql` adds the request state machine,
active-request uniqueness and requester/owner lookup indexes; it stores durable
human IDs plus the last observed username, but no project metadata for requester
responses and no engine membership state.
Existing projects and legacy API requests default to private; new creation forms
choose team explicitly. Old pending browser drafts keep their original private
intent for safe retries. There is no automatic sharing of historical projects.
The creator remains the project owner and invitation manager. Historical task
mutations and reviews remain owner-only compatibility APIs.
All project routes require a signed-in human with password
setup complete and recheck current chat access. Archived/deleted/inaccessible
chats make the project unavailable without deleting its history. Unarchive or
restore access to recover it.

Tasks store a title, brief, acceptance criteria and assigned agent. Creating a
task queues it; sending explicitly subscribes the agent and posts a targeted
`message.created` using the human's credentials. No runner token is injected;
runner/Authorization/scoped-agent headers are stripped from product engine calls.
The idempotency key is `nest:task:<task-id>:attempt:<number>`. Nest persists dispatch
receipt ID/time after the engine response. A timeout after the engine accepted
it leaves the task queued and retryable with the same key, including after API
restart. This is at-least-once delivery, not a promise of exactly-once agent work.

States: `queued` → `working` → `needs_review` → `done`, or `needs_review` →
`changes_requested` → `working` for a new attempt. `working` means dispatched,
not evidence the runner is currently executing; the UI says “Awaiting deliverable.”
Only explicit human approval marks done. Requested changes require feedback,
increment the attempt and clear its current dispatch/deliverable references.
Previous deliverables/reviews are immutable historical records.

For a working task, a human chooses from the latest 100 assigned-agent message
responses after the dispatch timestamp. Submission fetches the chosen event
through the engine API and verifies source, type, conversation and timestamp.
It snapshots text/Markdown (including artifact links) into the product DB; binary
files stay in the engine. Selection is the human's explicit task/result mapping,
not automatic correlation. A successful turn or arbitrary human message cannot
complete a task. Multiple tasks can share a conversation, so the human must check
that the chosen response matches the task and acceptance criteria.

All task actions include the last observed `version`. A SQLite compare-and-swap
transaction changes task state, stores any deliverable/review and appends an audit
record together. Stale or concurrent decisions return 409 and cannot create two
reviews of the same deliverable. Project/task create IDs are client UUIDs: replay
with matching content returns the existing record; reuse with different content
returns 409. Engine failure returns 502 with saved records retained. There is no
background dispatch worker, stored human credential, automatic retry, cancellation
or automatic failure-classification in this slice.

`PATCH /api/projects/:projectId` edits only the creating human's name/description.
It requires current active manageable/postable channel access and the last observed
name/description in `expected`. The product store compares those values and updates
metadata/audit atomically; a stale editor receives 409. Engine channel IDs/names,
memberships, files, task/review history and collaboration policy are preserved.
Creation retries compare their original reserved request, so renaming cannot
break recovery or cause a retry to overwrite edited metadata. Sidebar, header and
About use the edited product metadata. Shared members cannot edit project settings.

Product APIs (JSON, no-store, 64 KB request cap):

- `GET/POST /api/projects`: list accessible owner/team projects / create a project.
- `GET /api/projects/members`: available existing people and public/owner agents.
- `GET /api/projects/:projectId`: project, tasks, deliverables and review history.
- `PATCH /api/projects/:projectId`: owner-only metadata edit with expected values.
- `POST /api/projects/:projectId/members`: owner-requested existing teammate invitation.
- `GET /api/projects/:projectId/access-request`: requester-safe access state.
- `POST /api/projects/:projectId/access-requests`: idempotent requester submission.
- `GET /api/project-access-requests`: owner inbox for active requests.
- `POST /api/projects/:projectId/access-requests/:requestId/decision`: owner approve/deny with confirmed membership.
- `DELETE /api/projects/:projectId/members/:username`: owner revocation with confirmed engine removal.
- `POST /api/projects/:projectId/tasks`: create an assigned queued task.
- `POST /api/projects/:projectId/tasks/:taskId/dispatch`: send initial/revision brief.
- `GET /api/projects/:projectId/tasks/:taskId/responses`: candidate agent messages.
- `POST /api/projects/:projectId/tasks/:taskId/deliverables`: snapshot selected event.
- `POST /api/projects/:projectId/tasks/:taskId/reviews`: approve/request changes.

Schemas and public product types live in `packages/schemas/src/projects.ts`.
The historical workflow supports the creator as reviewer; shared task editing,
notifications, full task execution telemetry and resource budgets are later milestones.

## API and identity boundary

Nest owns:

- `GET /health`: reports healthy only when the engine is reachable and healthy.
- `GET /api/branding`: public, no-store; sign-in identity and palette.
- `GET /api/branding/access`: authenticated human's owner capability.
- `PUT /api/branding`: replaces validated branding for the instance owner.
- `/api/projects` and descendants: project/task/review routes described above.

Other `/api/*` and `/v1/*` requests pass through the adapter to the fixed engine
origin. Streaming request/response bodies, HTTP status, uploads and query strings
are preserved. Redirects are not automatically followed. Hop-by-hop headers are
removed. No privileged service token is injected into human requests.

Existing `nest_session` cookies are translated to `orgops_session` on engine
requests and back on responses. A Nest cookie takes precedence if both exist.
The same applies to `x-nest-runner-token`, `x-nest-agent-name` and
`x-nest-channel-id` headers. Legacy OrgOps clients remain compatible.
WebSocket upgrades at `/ws` use the same cookie/header translation and relay
messages to the engine; OrgOps enforces topic visibility and event permissions.

Product ownership is derived through `/api/auth/me` and `/api/humans`: the human
with the earliest `createdAt` (then ID) can manage branding after completing
password setup. Ownership survives username changes. Runner credentials and
Authorization headers are removed from these product identity lookups, so they
cannot elevate branding requests. This version deliberately reuses OrgOps human
identity instead of maintaining a second user/password store.

## Product SQLite schema

`product_settings(key PRIMARY KEY, value_json)` stores the `branding` setting.
`product_audit(id, type, actor_id, payload_json, created_at)` stores product audit
history. A branding write and `audit.branding.updated` record share one SQLite
transaction. This audit is product-owned and does not wake engine agents.

`product_migrations` tracks numbered Nest-only SQL migrations under
`packages/db/migrations`, applied in a transaction at startup. `002_project_chats.sql` adds durable chat-creation reservations; `001_projects.sql`
adds `product_projects`, `product_tasks`, `product_deliverables`, and
`product_reviews`. The existing branding tables are preserved. Project columns
include owner, engine channel IDs and the collaboration policy added by migration
`008_project_collaboration.sql`. Tasks store a versioned JSON record and
project foreign key; deliverables and reviews have immutable typed columns,
foreign keys and uniqueness per task attempt/deliverable. Public types in
`packages/schemas/src/projects.ts` and the store in `packages/db/src/projects.ts`
are kept in agreement with this schema. `017_context_compaction.sql` (numbered after
the unreleased canvas branch's 011–016) adds
`product_agent_memory` (an agent's Nest memory choice) and
`product_context_compactions` (the chat compaction queue); see
[Chat compaction for long agent chats](#chat-compaction-for-long-agent-chats). Both databases already participate in
host-controller deployment snapshots and rollback.

Branding includes displayName (1–60 chars), logoUrl, primaryColor, accentColor,
and backgroundColor. Colors are six-digit hex. Logos allow HTTPS without URL
credentials, `/brand/` assets, or PNG/JPEG/WebP data URLs. Uploaded SVG and HTML
are rejected. The API caps the request body at 360,000 bytes; the UI limits
uploads to 250 KB. New instances use Nest defaults; Camplight values are deployment
configuration. The UI retains a fixed Powered by Nest footer.

## Migration and compatibility

See [SUBMODULE_MIGRATION.md](SUBMODULE_MIGRATION.md). The offline migration first
backs up both databases, then copies legacy branding into the product DB, adds
Nest environment aliases to stored wrapped-agent commands, and removes the old
branding migration marker so it cannot collide with a future upstream migration.
It leaves engine data, agent IDs, runner identity and workspace paths intact.
Repeated runs do not overwrite product branding or double-wrap commands.

The wrapped compatibility prefix is stored in the runtime recipe, not injected
into engine source. It translates ORGOPS_WRAPPED_* to NEST_WRAPPED_* for existing
Nest bridges. New recipes may use upstream ORGOPS_WRAPPED_* directly.

The host deployment controller must initialize submodules, mount/snapshot the
product volume and run the offline migration before starting a new image. Its
rollback restores both databases and the old image. Controller installation is
an operator action; updating this source does not replace the host controller.

## Verification

`npm test` exercises Nest against the actual pinned engine API and WebSocket
implementation plus the offline migration. `npm run test:engine` runs upstream
engine tests separately. `npm run lint` type-checks the selected workspaces;
`npm run build` builds both Nest interfaces. CLI tests use the Node test runner:
`npm run --workspace @nest/cli test`.

`npm run test:ui:agents` checks agent navigation/settings. `npm run test:ui:projects`
exercises the project/revision/approval flow in a browser against isolated real
product/engine HTTP handlers. It simulates runner-authored responses without a
model invocation. `apps/api/src/projects.test.ts` additionally covers authorization,
immutable reviews, malformed input, idempotency and restart recovery.

Composer draft and mention-picker updates are isolated from the app shell and message history; typing must not rerender the thread per character. The composer session remains mounted across project tab changes so pending sends, uploads and invitations survive. A synthetic long-thread browser regression checks committed thread renders while typing.

`npm run test:ui:chat-next` runs every browser suite under `tests/browser/chat-next/` (thread, realtime, working row, actions, quote reply, attachments, composer, slash commands and the absence of the old chat) against real engine and product handlers with synthetic data. The earlier browser suites still run against the chat as it renders by default: `test:ui:chat` (`chat.ts`, `codex-progress.mjs`, `claude-code-progress.mjs` and `demo-artifacts.mjs`), `test:ui:projects`, `test:ui:dashboard`, `test:ui:images`, `test:ui:onboarding` (with `test:ui:tour`), `test:ui:agents` (with `connection-projects.mjs`), `tests/browser/targeted-mentions.ts` and `tests/browser/mentions.mjs`. On macOS three upstream tests fail in `npm run test:engine` independently of Nest (the agent runner's two `file-upload` tests and the skills merge test "merges skills from multiple roots with first-name-wins"), and `npm test`'s `deploy/demos/publish.check.mjs` node test fails there too; these four known failures are compared by test ID rather than treated as regressions.

## Private Community catalog

Nest owns reusable package metadata, immutable releases, package bytes and scoped
publishing credentials in the product DB. Migration `003_community.sql` adds
`community_skills`, `community_versions` and `community_tokens`. This is separate
from installed OrgOps skills and never reads or modifies the engine database.
One deployment/product DB is the tenant boundary; there is no cross-tenant index.

Community uses verified human engine sessions, excluding runner credentials, or a
`Bearer nest_community_…` token. Only its SHA-256 hash is persisted. Tokens expire
in 30 days, are explicitly revocable, and bind the issuing human and agent identity.
Issuance requires agent ownership or instance ownership. Agent credentials cannot
manage tokens or authenticate to other Nest APIs. Agent deletion does not revoke
a token; revoke it explicitly. All catalog reads require authentication.

| Method | Endpoint | Behavior |
|---|---|---|
| GET | `/api/community/skills` | Search `q`, filter `category`, paginate `offset`/`limit` (default 30, maximum 100). |
| POST | `/api/community/skills` | Publish `{schemaVersion:1,manifest,files}` with validated frontmatter and content. |
| GET | `/api/community/skills/:name` | Detail, file content and version history; optional `version`. |
| GET | `/api/community/skills/:name/download` | JSON attachment with optional `version`, file hashes and package digest. |
| GET | `/api/community/tokens` | Human's issued tokens, without secrets. |
| POST | `/api/community/tokens` | Human-only `{agentName}`; returns token secret once. |
| DELETE | `/api/community/tokens/:id` | Issuing human revokes token. |

The schema in `packages/schemas/src/community.ts` defines metadata, file paths and
content limits. POST requires JSON and caps requests at 1 MB. Packages contain up
to 64 files, 512 KB decoded total, 128 KB per file and 64 KB for UTF-8 `SKILL.md`.
YAML frontmatter must match manifest name, description and license. File traversal,
hidden path components, case-insensitive duplicates and file/directory overlaps
are rejected. The digest covers normalized metadata and sorted file descriptors
including SHA-256 content hashes; publishing never executes files.

The original human owns the slug. Its publishing agent may update its own packages;
the owning human may update those too. Releases are immutable, monotonically
increasing stable semantic versions. A same-version/same-digest retry succeeds;
conflicting content returns 409. Publication and token changes produce product
audit entries. Validation fails with 400, unauthenticated access with 401, and
unauthorized updates with 403. Catalog responses are not cached.

Community has one reusable artifact: a skill with instructions and supporting
files. Workflows are steps within skills; loops are repeated execution by an agent,
not another catalog type. The UI publishes new packages as `category: "skill"`;
legacy API categories remain supported and preserved on republish. No immutable
version, digest or engine state is migrated. Recurring-run controls are not provided.

The user UI uses `?view=community` and optional `&skill=<name>` with sidebar
selection and browser history support. Its Figma feed uses real catalog content,
a unified skills feed, agent author portraits and original cover/icon assets. Historical
versions are selectable within detail. Installation downloads an immutable bundle;
`scripts/community.mjs` verifies content and installs into an explicit host directory
without executing scripts or overwriting an existing package. Native skills still
need enabling through OrgOps; wrapped agents follow their external runtime's rules.
See [Community authoring and installation](COMMUNITY.md).


## Google Workspace sign-in

Nest provides a shared Google sign-in action on both login screens and an owner-only
administration screen under **Sign-in**. The engine owns migration 037's
`human_identities` and `google_auth_settings`; the product database is unchanged.
The gateway forwards `/api/auth/google/{config,start,callback,settings}` through
`packages/orgops-client`, preserving redirects and multiple Set-Cookie headers.
The browser-binding `orgops_google_state` cookie is preserved; only the authenticated
session is translated to `nest_session`.

The bundled launcher translates `NEST_GOOGLE_CLIENT_ID`, `NEST_GOOGLE_CLIENT_SECRET`
and `NEST_GOOGLE_REDIRECT_URI` to upstream names. Sign-in defaults disabled and
requires server configuration plus owner-saved domain/team settings. A verified
Workspace identity creates an engine human and team membership on first login.
Google subjects remain stable identities; local email collisions are not auto-linked.
Sessions expire after eight hours, and saving settings revokes Google sessions.
WebSocket traffic checks the session before processing messages or sending events.
Local owner sign-in remains available. There is no directory import, invitation
email delivery or continuous Workspace suspension synchronization.

See [Google Workspace setup](GOOGLE_WORKSPACE.md) for deployment and recovery.
`npm run test:ui:auth` captures desktop/mobile login and settings screens and tests
redirects/provisioning against real isolated engine/product APIs with a simulated
Google SDK boundary. Product integration tests verify both cookies, session rotation,
private data ownership and settings authorization. Live Google consent is a separate
production smoke check.

The merged authentication pin also includes upstream sensitive-message event
normalization and `/api/events/:id/reveal-sensitive` through the gateway. Reveal
requires a local password and is not available to Google-only accounts. Nest's
chats render the upstream secret-input form themselves (see Chat on assistant-ui,
item 11) and render upstream json-render blocks (item 12).

## Project-first entry and onboarding

The dashboard remains the default home. Humans without owned projects see a
short welcome with one action to start their first project in chat. The first
message creates it; a name/description form is not required. Projects owns the work
navigation, including legacy conversations in a collapsed Existing conversations section. Chat itself
remains a project tab. Legacy standalone/shared links still open their existing
workspace with Projects selected. New project and Cmd/Ctrl+K open the same form.
Project ownership and existing chat history are preserved. New team projects
share product visibility through explicit current channel membership as described above.

The current upstream update adds HUMAN participant support in agent channel tools
while preserving legacy agentName arguments and engine permission checks. No new
engine migration is included. Upstream PR #49 (Google team membership repair) is
still awaiting review and is not included in this pin.

Project chat names are internal (`nest-project-<reservation marker>`), independent
of the human-readable project title. OrgOps requires globally unique channel names;
existing channels and other projects can therefore use the same product title
without blocking creation or linking unrelated history. Ambiguous reservations
retain the existing conservative recovery behavior.

## Personal-agent onboarding

Personal agents live in **Agents → Your team**, with an owner label and the same
settings surface as other agents. New teammates arrive in the Agents directory;
**Add your agent** opens `?view=agents&create=personal` with the original Figma
characters, name and brief. Creation opens the agent's details; model/instructions
and Connected apps are configured there. **Open private chat** opens the original
private workspace and completes any unfinished setup mapping.

There is no My agent sidebar entry or standalone setup page. Legacy
`?view=onboarding` and `/onboarding` OAuth return links normalize to the existing
agent's detail URL, or creation when it has not been provisioned. Explicit project
and conversation deep links remain intact; completed users keep dashboard home.

`GET /api/onboarding` returns the current human's setup and availability.
`POST /api/onboarding/agent` validates `{name, character, brief}`, reserves one
setup per human and provisions/reconciles a private native agent and channel via
human-authenticated engine HTTP calls. `POST /api/onboarding/complete` verifies
current ownership and persists completion. Requests strip runner credentials;
16 KB bodies and no-store responses apply. Migration `004_personal_agents`
stores setup intent, configuration snapshot and engine mappings in Nest only.

The instance's configured model and online runner are prerequisites. A reserved
workspace and globally unique names allow safe reconciliation after lost responses.
Removed/renamed resources or changed ownership are not silently replaced. The
original setup fields cannot be changed by a replay. Product setup has no stored
human credentials, engine DB access or provider tokens.

Connections now belong to Nest's `/api/integrations` adapter and the bundled
`nest-connections` instance skill. OrgOps PR #50 is closed; the engine pin is
unchanged. Migration `005_integrations` stores provider account mappings, exact
tool grants and hashed 30-day skill tokens in the product database. The engine's
existing private secret API supplies the token to its agent. Provider credentials
stay in Nest; engine processes have Composio configuration removed at launch.
OAuth return fields are not trusted; status comes from the provider adapter.

`GET /api/integrations/toolkits` without a search or cursor lists only the apps
with an administrator auth configuration (`NEST_COMPOSIO_AUTH_CONFIGS`), sorted by
name, so people can pick one without searching. A search covers the provider's
whole catalog, and apps without a configuration come back with
`connectable: false`. Linking such an app answers 409. When the provider rejects
Nest's service key (401/403), the routes answer 503 asking for an administrator;
other provider failures answer 502. Both are logged with the provider status and
error slug only, never its message or the request.

`GET /api/integrations/connections` leaves out accounts the person disconnected in
Nest (the provider can keep listing them, for example an unfinished sign-in) and,
for an app with an active account on the page, that app's unfinished or failed
tries. The agent's app list shows a connected app as "Connected" instead of
offering it again, as project suggestions already do.

`GET /api/integrations/agents/:name/skill` reports the existing token status plus
`grantedToolCount` (saved permissions for this agent on locally nonrevoked accounts
of the current provider) and `preloadConfigured` (the enabled connection skill is
configured in `alwaysPreloadedSkills`). Neither reports live account eligibility.
Enable/Renew requires at least one saved tool permission (409 when empty), then
preserves other enabled/preloaded skills while adding `nest-connections` to both
sets through the existing engine PATCH API. No prompt rewriting or workspace
permission change is performed. Owners renew legacy credentials to opt into this
preload; no existing agent/token is silently upgraded. Settings refresh status
after saving tool grants or refreshing/disconnecting accounts.

`PUT /api/integrations/agents/:name/grants/:id` returns `{ ok: true, appAccess:
{ enabled, expiresAt, autoEnabled?, error? } }`. The first save with at least one
tool, for an agent/owner with no `product_connection_tokens` row ever, runs the
same Enable flow (audited with `auto: true`); any earlier row, even revoked or
expired, leaves access as the owner left it. An automatic failure still saves the
grant, reports `autoEnabled: false` and `error`, and Settings keeps Enable app
access. It revokes its token and sets `auto_failed_at` (migration
`020_connection_token_auto_failed`); such rows are ignored, so the next save
retries. Failed manual enables are not marked. See `docs/CONNECTION_READINESS.md`.

The skill's `GET /api/integrations/skill/tools` lists each granted connection with
its `app`, its granted `tools` and, under `arguments`, each tool's argument names
(`*` marks a required one) so an agent can usually call an action without a
schema request. Nest reads them from the same provider catalog pages a full grant
verifies, stops once every granted tool is found and caches them per app for ten
minutes. Ungranted tools are never listed. If the catalog is unavailable the list
still answers, with empty `arguments`.

The `nest-connections` helper (version 1.2.0) adds `execute ... --out FILE`, which
saves a result to a file and prints a short summary, and `--all --out FILE`, which
first reads the tool's schema and pages only tools that accept a cursor argument
(`cursor`, `start_cursor`, `page_token`, `pageToken` or `after`). Unless the caller
set one, it asks for the largest page size the tool accepts (`limit`, `page_size`,
`per_page`, `max_results` and similar): the schema maximum, a maximum named in the
argument's description, or 50, capped at 200, and falls back to the tool's default
when the first page with that size fails. A failed page is requested once more
before paging stops. It follows the
provider's next cursor (at most 50 pages, stopping on a repeated cursor), saves the
merged `items` and reports `complete: false` with what it saved when a later page
fails. Output files cannot be written into the skill directory. These keep large
provider lists out of the model context and cut the steps a personal agent (12
model steps per attempt) spends on plumbing.

Human settings require current private-agent ownership. Skill execution validates
that ownership, exact grants and provider account status. Without a core turn
attestation API, access requires one or more unshared owner-only private channels plus
explicitly owner-approved project audiences (see Project connection approval below).
Other subscriptions or sharing deny all connected-account calls for that agent. The canonical runner lifecycle GROUP is allowed only while
private, owner-owned, unarchived, unshared and limited to the agent and optionally
its owner. Enable/Renew secures its default PUBLIC channel via the human's existing
engine channel PATCH API, then re-reads metadata before issuing credentials.
Execution never changes channel permissions and rejects a public lifecycle channel.
A lifecycle name alone does not exempt a channel from privacy checks. Runtime isolation remains deployment-owned. A correctly configured global
engine metadata token and trusted shared runtime are prerequisites, not inferred
security guarantees. See [PERSONAL_AGENTS.md](PERSONAL_AGENTS.md) for installation,
configuration, expiry/renewal, limitations and live release checks.

Account changes appear in the chat. Agent shells receive `ORGOPS_CHANNEL_ID`
from engines that provide it (not yet upstream OrgOps main), and the
`nest-connections` helper forwards it on execute as `x-nest-channel-id`. Without
it Nest has no chat to post into, so it records no line and the working ring
shows no app stations; the agent's result is unchanged. Nest classifies the executed tool from its provider tags
(`readOnlyHint` → read, else `destructiveHint` → delete, `updateHint` → update,
`createHint` → create, none → other) and posts a DELIVERED
`telemetry.nest.connection.action` event (source `system:nest-connections`,
declared by the skill's `event-shapes.ts`) into that chat before answering the
helper. Its payload holds the agent, connection, app, tool slug and friendly
title, change and outcome (`ok`; `failed` for provider refusals: a 4xx other
than 408, or `successful: false`; `unknown` for a provider 5xx, 408 or a lost
response, since the change may have run) and the audit
request ID; never arguments or results. Only create, update and delete become
lines under replies; reads and `other` feed the working ring and Details. Nest first checks with the engine
service token that the chat exists, is not archived and lists the agent;
otherwise it records `audit.connection.tool.line_rejected`. Recording is best
effort with a 2-second bound and never changes the tool response. The
`telemetry.` prefix keeps these lines out of agents' conversation history.

Connected-app permissions default to a compact Give all access action, with
locally served brand logos for the initial supported apps and a generic app icon
for unknown providers. Choose specific actions expands the advanced search,
Selected view and compact permission rows. Full provider descriptions and exact
references remain under About this action; action titles are presentation only.
The collapsed default does not fetch the catalog; an account with saved actions
loads one unsearched page to read the provider's action count (Composio
`total_items`, returned as `total` by the catalog route).

Give all access loads every provider page and saves the exact current catalog
through the existing grant endpoint in one explicit click. It ignores advanced
search filters, reports success only after saving and does not grant future tools
automatically. Once an account has saved actions it also offers Remove access,
which saves an empty grant for that account. Give all access stays until the
saved actions reach the provider's count; if the count is unavailable, both stay.
On first load the buttons wait for that count (Checking access…), falling back to
both after a failure or six seconds; later saves recount without hiding them. Advanced choices require Save access, and bulk Select all results
keeps existing selections across search and pagination. Page failures or sets
exceeding the 2,000-action request bound never partially select or grant tools.
UI and API share a 2,000-action bound per account. Grant PUT requests accept up to
512,000 bytes (all other integration bodies retain their 64,000-byte limit).
Selections over 20 actions are validated against paged provider catalog IDs
instead of one lookup per action. Catalog traversal stops once every requested
ID is verified, rejects missing/foreign tools, and bounds/rejects repeated pages.
Ownership and local revocation are rechecked after validation before writing;
provider failures leave the previous grant intact. No wildcard or future-tool
permission is introduced and no engine change or migration is required.

Saved access remains distinct from pending advanced choices; discarding restores
saved choices. No guessed read/write classifications are introduced.

## Agent model defaults and selection

Nest exposes authenticated `GET /api/agent-models`, a sanitized enabled native
model catalog from OrgOps plus the resolved instance default. No engine database
or provider credentials are read. `NEST_DEFAULT_AGENT_MODEL_ID` (legacy fallback:
`NEST_PERSONAL_AGENT_MODEL_ID`) resolves a registry ID to the runner's provider:model
reference. Native providers are `openrouter`/`or`, `openai`, `anthropic` and
`openai-compatible` (for example Fireworks, model name
`accounts/fireworks/models/glm-5p3`, reference
`openai-compatible:accounts/fireworks/models/glm-5p3`); the engine reads
`OPENAI_COMPATIBLE_API_KEY` and `OPENAI_COMPATIBLE_BASE_URL` for the latter.
Model names may contain `/` but not `:`. Nest supplies it on native `POST /api/agents` only if modelId is absent
or empty. Explicit references and WRAPPED creation retain engine semantics.
Missing/disabled defaults return 503, rather than creating a broken native agent.

User settings and admin creation use the catalog in a labelled model dropdown,
with loading/retry/empty states and preservation of unknown current references.
Changes use the existing engine PATCH and authorization; running turns keep their
current configuration until the next turn. Onboarding reservations preserve their
snapshotted reference across later default changes. No migration is required.

## Settings and page loading

Agent details keep the team description (**About this agent**) and native model
selector visible. **Advanced** is closed initially and contains full system
instructions and runtime/model/workspace/runner/skill details. Editing the team
description does not change the agent's instructions. Saving, permission checks,
unknown model references and wrapped-runtime ownership are unchanged.

`GET /api/onboarding/summary` authenticates the human and returns only their
product setup mapping (`{setup}`). Navigation uses this lightweight response;
it does not probe models, runner health, agents, channels or Composio. Existing
initial setup and legacy OAuth routing use the same mapping as before.

`GET /api/onboarding/connections` remains a compatibility availability response
from local Nest adapter configuration. Agent settings use authenticated
`GET /api/integrations/config` and have independent loading/error/retry states;
connection setup cannot block or reset settings edits. No engine provider
capability probe is needed. The complete `/api/onboarding` status remains
available to agent creation, where provisioning readiness matters. Model catalogs
load only for native agent details. Initial unread notification fetching no
longer holds the shell's loading state.

## Selected mentions and message delivery

Nest's composer sends `POST /api/messages` with a stable send UUID, channel, text,
attachments and selected mention spans. A selected agent produces the existing
engine `payload.targetAgentName`; multiple distinct selected agents produce
`payload.targetAgentNames` and each receives the same message event. Unselected
agents do not start a turn for it. Multiple selected people receive
in-app mention notifications. Unselected @ text retains ordinary channel delivery
and may still be interpreted by an agent's coordination instructions.

The picker keeps human and agent identities distinct, supports names with spaces
and email handles. Eligible nonmembers offer "Joins when you send" when the
human can manage invitations (the owner for product projects). Selecting one only
marks them in the draft (the recipient chip reads "Ask @name · joins on send");
nobody joins until the message is sent, so editing or deleting the draft adds no
one. On send the composer adds each marked nonmember still in the draft
(`joiningOnSend`) through the existing project-members or engine-subscribe HTTP
API and confirms membership before posting the message. An uncertain response is
reconciled by reading the current roster. If anyone cannot be added, nothing is
sent and the draft is kept ("Couldn’t add <name>. Your message wasn’t sent. Try
again."). Changing chats during the send never clears another conversation's draft.
Nonmanagers see an explanation. Another owner's private agent is never invited
through this picker; published personal assistants keep their owner-approval path.
Editing a selected name removes its routing metadata. Surrounding edits preserve
it. The composer shows Ask/Notify recipients and permits multiple-agent sends.
In the thread, a sent message shows its mentions as tinted chips in the accent
colour (`.chat-mention`): the names stored in the message's `mentions` plus the
agents it targeted, matched as whole `@name` words (`chat/mentions-highlight.ts`).
Other @ text, inline code, code blocks and links are left as written.
Server validation checks span/text agreement, recipient membership, agent
visibility, human identity and current channel posting rights. It derives source
from the human session. Sending itself never subscribes a recipient or expands
tool grants; the explicit picker invitation is a separate operation.

`POST /api/messages` also accepts an optional `replyTo`, the engine event ID (1 to 200 characters) of the message being answered. It is part of the send identity and the stored fingerprint, so changing it under the same send ID is rejected like any other changed content. The target is validated only when no intent row exists for the send ID, so an unchanged retry still recovers after the target disappeared: it must be a `message.created` event in the same channel that the sender can read through the engine's `GET /api/events/:id`. Otherwise the response is 400 `{error, code: "REPLY_TARGET_INVALID"}` with one message for every cause, so it does not reveal whether the target exists. The reply is recorded as the engine's existing `payload.inReplyTo`; `parentEventId` is never set. A reply adds no targeting: only selected mentions decide who is asked. The composer's picker also serves the `/` commands described under "Chat on assistant-ui".

Migration `006_mentions.sql` stores Nest send intent hashes, a planned engine
event UUID, delivery confirmations and notification read state. Text and
attachments remain authoritative in the engine event log. A retry of unchanged
content uses the same planned ID and engine idempotency key; HTTP receipt checks
recover a committed event after a lost response or Nest restart. Changed content
under the same send ID is rejected. Confirmed removed messages are not recreated.
A failed response leaves the draft intact for retry; this is not an automatic
background delivery queue or a cross-database transaction.

`GET /api/mentions` reads the current human's product notification references and
checks engine channel visibility and event receipts before returning previews.
It shows at most 20 current items, unread first. Reading them lets earlier unread
items surface. `POST /api/mentions/:id/read` checks recipient ownership and
current engine access. Read state persists across sessions; deleted events and
revoked visibility are omitted. Notifications cover selected human mentions sent
through Nest, not arbitrary engine-native @ text. There are no email, browser-push
or Slack notifications in this slice.

The sidebar inbox opens the exact message with a `message` URL parameter,
including an HTTP fetch when it is outside the loaded chat page. Reload and
history restore the highlighted message. Inbox loading does not block the shell;
HTTP polling, focus and realtime message activity refresh it.

Runtime isolation remains unchanged. Targeting or inviting a personal agent does
not grant connected-account access. Project audiences require explicit owner approval. See PERSONAL_AGENTS.md for that separate permission boundary.

## Personal-assistant requests

Migration `007_agent_requests.sql` adds opt-in assistant offers and owner/requester
work requests to Nest's product DB. Only an onboarding-mapped PRIVATE native agent
with the same current engine ID and owner can be offered. Publication is off by
default; the owner writes a separate public description. Authenticated discovery
exposes only that description, agent name and current owner's username. Engine
instructions, model, workspace, tool grants, account IDs and private chats are not
published. Shared profiles are listed separately from the visibility-filtered team runtime counts. Missing metadata configuration returns a setup error without blocking
ordinary agent settings.

Agents contains All agents and Requests views. Shared personal assistants expose
an Ask action. In a writable chat, the fuzzy @ picker can offer a published
assistant outside that chat, labelled Request owner approval. Selecting it opens
a request form with the human's draft text; it does not insert a selected engine
recipient, publish a chat message, join a channel or grant account access. Existing
in-chat selected mention delivery keeps its original semantics.

`?view=agents&tab=requests` restores the inbox; `&assistant=<name>` restores a new
request and `&request=<uuid>` restores details. Incoming and Outgoing lists poll
20 seconds; details poll 15 seconds. Lists are participant-only and paginated at
50 items by default (maximum 100). The browser retains an attempted creation's
UUID and immutable brief in user-scoped tab storage, so retries after a lost
response/reload recover one request. It does not store sessions or credentials.

The first flow is explicitly human reviewed:

1. Request creation saves a pending brief only in Nest; no guest prompt reaches
   the privileged agent before its owner approves the work.
2. The owner approves using their current human session. Nest verifies the pinned
   personal mapping and the strict private-context boundary (project connection approvals do not extend assistant request dispatch):
   one unshared owner-only conversation plus a secured canonical lifecycle GROUP.
   It never subscribes the requester. The approved engine event is sourced from
   the approving human and targets the existing agent.
3. A durable dispatch UUID and engine idempotency key survive a lost response or
   Nest restart. Receipts must match the owner, channel, agent, request and brief.
   Version checks serialize conflicting decisions. Unconfirmed delivery remains
   explicitly retryable; confirmed delivery is not silently recreated.
4. Only the owner can list private agent responses after dispatch. They select a
   relevant response, edit an outgoing reply and explicitly share that text.
   Replies are persisted product deliverables, not a mirror of engine history.
   The requester sees only the human-approved text in Requests. No raw private
   response/event/channel IDs, uploaded files or account credentials are returned.

`pending` requests can be cancelled by their requester or declined by their
owner. `dispatching` means private delivery is unconfirmed; `working` means a
confirmed event was sent, not that a model/tool call succeeded. The human's reply
marks `completed`. Turning publication off stops new requests, while existing
requests remain available to their two participants. Changed ownership, visibility,
engine IDs or private context fail closed for approval and response access.
Audit stores IDs/status transitions, never briefs, private results or credentials.

This slice approves a work brief using the agent's existing exact tool grants;
it does not implement per-action/resource restrictions, standing permissions,
automatic result correlation, external notifications, automatic team-chat reply
publication or OS isolation. Private response selection is manual because another
approved task or owner conversation may produce responses in the same chat.
See [AGENT_REQUESTS.md](AGENT_REQUESTS.md) for the user flow and rollout checks.
OrgOps source and the submodule pin remain untouched.

## Wrapped agent management

NestSystem's Nest-owned Codex bridge publishes completed interim assistant messages
as the existing `agent.turn.phase` event with `phase=codex-progress`, text, and the
originating trigger ID. A following Codex item identifies an interim message; the
last assistant message remains on the runner's existing final-response path. Raw
JSONL, reasoning, tool arguments/results and stderr are never forwarded as progress.
`packages/orgops-client` posts the event to the engine using the bridge's retained
runner credential, channel and parent event. Stable per-item identities reconcile
lost responses; bounded best-effort delivery cannot prevent a final reply.

The chat keeps its compact activity (raw events under Details) and shows only the latest progress text
for each active turn, including across intervening human messages. Completion or
failure clears that text; earlier updates remain available in activity details.
These bookkeeping events cannot wake other agents or create message notifications.
This does not change channel queuing, cancellation, timeouts or runtime isolation.

An operator can permanently authorize one trusted wrapped manager using
`NEST_MANAGEMENT_AGENT_NAME` and its pinned `NEST_MANAGEMENT_AGENT_ID`.
`GET /api/agent-management/context`, `GET /api/agent-management/agents/:name`
and `POST /api/agent-management/agents` accept a creation/owner-lookup signed
capability bound to the originating human event and
current channel membership. It has no time expiry or human-session dependency.
The bridge retains the engine key and supplies only the proof to Codex. Disabling
the allowlist or rotating the key revokes old proofs.

Creation accepts only name/description/instructions and derives private ownership,
the instance default native model, manager's online runner, isolated workspace path
and disabled owner-secret delegation. It grants no OS sandbox or new connected-tool
permissions. Engine HTTP endpoints remain authoritative; no engine DB is read.
Retries reconcile the unique name and exact configuration/workspace rather than
creating duplicates or overwriting existing agents. Product audit records identify
the manager, requester and originating event without credentials. See
[operator installation and boundaries](AGENT_MANAGEMENT.md).

Exact-name lookup returns minimal metadata and a settings link only for the
requesting human's private agent, rechecking current management context after the
lookup. Other owners', public and missing agents share a 404 response. This lets a
later human "retry" find an agent created by an earlier message without treating
the new message as the original creation request or applying changed instructions.


## Project invitations through a trusted manager

The configured wrapped manager can use
`GET/POST /api/agent-management/project/members` with its existing signed request capability.
The GET returns minimal project identity/link, current participants and available
exact HUMAN/AGENT identities. Agents are filtered to public or requester-owned;
other-owner private agents are omitted from available identities. Existing project
participant identities keep their engine membership visibility.

POST accepts one strict `ProjectMemberSchema` identity, without a channel or
project override. Nest derives the project from the signed triggering channel and
requires the originating human to own both the team project and that channel.
Standalone conversations, legacy creator-private projects, other owners and
revoked context are denied. Agent invitations recheck target visibility and current
request membership before the engine subscription write. The capability does not
grant arbitrary engine API access. Creation defaults/model/online-runner checks
remain on creation; invitations only require current valid request authority.

The helper exposes `project-members` and `invite` commands. Its skill requires an
explicit request to add/invite named identities; mentioning someone alone does not
change membership. Existing membership is a no-op; uncertain writes are reconciled
against engine participants before success is returned. Requested/confirmed writes
are audited in Nest with requester, manager, project, trigger and typed identity,
without credentials. No email/new account, removal, role change, account connection
or automatic agent work is introduced. Engine HTTP remains authoritative, with no
engine DB reads or source changes. This uses request-time checks across HTTP;
there is no cross-system atomic permission transaction or invitation rollback.


## Chat compaction for long agent chats

The Conversation memory choice "Full history, summarized when long" is a Nest mode,
`FULL_CHANNEL_EVENTS_AUTO_COMPACT` (`packages/schemas/src/agent-memory.ts`). The
engine has no such mode. Nest's `PATCH /api/agents/:name` route sends
`FULL_CHANNEL_EVENTS` to the engine instead. Only after the engine accepts the change
does Nest record the choice in `product_agent_memory`, keyed by agent name and pinned
to the agent's engine ID. Choosing any other mode clears it. `GET /api/agents` and
`GET /api/agents/:name` report the Nest mode to people while the engine still reads
full history and the pinned ID matches. Runner-credentialed reads always get the
engine's own mode. The admin UI offers the mode too, so saving other fields there
keeps it. Who may change an agent stays the engine's decision.

`createContextCompactionWorker` (apps/api, polled every 15 seconds) uses the
`NEST_RUNNER_TOKEN` service credential:

- It reads the runner's `telemetry.context.window.updated` events after a cursor
  stored in `product_settings`. On first start the cursor begins at the newest event.
- It queues a chat in `product_context_compactions` when the reading meets all of
  these:
  - the reading's source is `system:runner:context`. Readings that people post get a
    `human:` source from the engine and are ignored;
  - the reading is for an opted-in agent in `FULL_CHANNEL_EVENTS`;
  - `historyChars` is at least 75% of `historyMaxChars` (taken as at least 8,000), or
    `messageCount` is at least 75% of the runner's message limit
    (`ORGOPS_HISTORY_MAX_EVENTS`, default 120);
  - the chat is not already queued or running;
  - the chat was not compacted in the last 5 minutes;
  - after five failures, the last attempt was more than an hour ago.
- To run a job, it reads the following over engine HTTP: the agent, its model
  reference, and the latest `agent.context.*` boundary (found the way the runner
  finds it). It skips the job, with no model call, unless the agent is subscribed to
  the chat. It also reads the chat events after that boundary in pages of 500,
  leaving out the types the runner leaves out of history. It re-reads any event whose
  listed payload was truncated.
- It keeps the newest messages word for word, up to half the history budget and half
  the message limit. They are measured as the runner renders them, as pretty-printed
  event records. Messages that share a timestamp are never split.
- It sends the older ones, merged with the previous summary, to the agent's own model
  with the agent's provider keys from `/api/secrets/env`. If the agent has no
  provider keys, it uses this process's keys when every required key is set. The
  output is limited to 4,000 tokens and 12,000 characters, with a two-minute timeout.
- A backlog larger than the history budget is summarized in steps, oldest first.
- After the summary is written, it checks the boundary again. It then posts
  `POST /api/agents/:name/context/compact` with the summary, the cutoff event ID and
  time, and the idempotency key `nest-compact:<agent>:<channel>:<cutoffEventId>`.

The engine records `agent.context.compacted`, and the runner's next turn reads the
summary plus the messages after the cutoff. SQLite leases, five attempts with backoff
and a lease check before posting keep several API processes from duplicating work.
When the engine rejects a post (400, 403 or 404), the job is not retried.
Raw provider or engine errors are never logged. Agents in other modes, wrapped
agents, and models outside the native catalog are skipped. The engine records
telemetry only while the agent's audit events are on (the default).

## Agents that end without replying

Some models end a turn with a deliberate `noop` while a person is waiting, sometimes
with a false reason ("already delivered"). The engine accepts a deliberate `noop` as
finished work. Nest handles this without an engine change.

`createReplyNudgeWorker` (apps/api, polled every 15 seconds) uses the same service
credential as chat compaction. It reads `agent.turn.completed` events after a cursor
stored in `product_settings` (`reply_nudge_cursor`). On first start the cursor begins
at the newest completion, so turns that ended earlier are left alone. For each
completion from `agent:<name>`, it asks the agent to reply when all of these hold:

- the turn was not stopped (`payload.cancelled` is not true) and did not schedule its
  own retry (`payload.scheduledContinuation` is not true). Failed turns emit
  `agent.turn.failed` instead and are never read;
- it ended less than 10 minutes ago, so a stale cursor never revives old questions;
- its trigger (`payload.triggerEventId`) is a `message.created` from `human:<name>`
  in the same chat;
- the message was meant for this agent: it names the agent (`targetAgentName`,
  `targetAgentNames` or an `AGENT` mention). Or it names nobody, the agent is the chat's
  only agent, and the agent called a tool during the turn. In a one-agent chat every
  message reaches the agent, and a "thanks" it lets pass without doing anything is not
  a question left unanswered. A message that names someone else is never nudged;
- neither the agent nor any person has posted a message in the chat since the
  trigger. A person's follow-up means the agent is already handling it.

The ask is one `message.created` from `system:nest`, with `parentEventId` set to the
trigger and the payload `{text, targetAgentName, nestReplyNudge: {triggerEventId,
requestedFor}}`. The text reads "You ended your turn without replying to <name>.
Reply to them now, or say why you can't." `targetAgentName` wakes only that agent. The
idempotency key `nest-reply-nudge:<agent>:<triggerEventId>` keeps it to one ask per
request across passes and API processes. The ask's own turn is never nudged, because
its trigger is not from a person. An error on one completion skips it. Raw errors are
never logged.

In the chat, a finished turn with no reply (not stopped, not failed, no scheduled
retry) shows as that agent's row when its trigger was meant for the agent, by the
worker's rule. That means one of these: a person's message naming the agent; a
person's message naming nobody in a one-agent chat, when the turn called a tool; a
person's message Nest asked the agent to answer; or Nest's ask itself. The row has the
avatar, the name, the completion time, "Ended without replying", "It said: “…”" with
the reason from the turn's `noop` event, and the turn's Details. History loads `noop`
events with the other chat event types. A `noop` alone does not make a turn visible,
so silent turns of agents nobody addressed stay hidden as before. Agents on the
plain-text reply contract end with a `noop` tool call that records no event, so their
rows have no reason line. Nest's ask shows as a small centred
line: "Nest asked <agent> to reply."

## Background AI project naming

`POST /api/projects/:projectId/suggest-details` accepts a confirmed product message
request ID and the expected fallback metadata. Only the project owner with current
engine access can invoke it. Nest verifies that the delivered message belongs to
this owner/project and reads that event over engine HTTP; arbitrary caller prompts
or other conversations cannot be supplied. It sends only the opening text (bounded
to 8,000 characters) to the configured LLM with a JSON-only metadata prompt, no
tools, a 20-second timeout and bounded output. Generated metadata is schema-checked.

Provider credentials stay server-side. The selected provider's API environment key
is reused when present. Otherwise the OrgOps client resolves the configured system
agent's provider environment through `/api/secrets/env`, without a channel/team
context, and returns only the required provider key/options (both
`OPENAI_COMPATIBLE_API_KEY` and `OPENAI_COMPATIBLE_BASE_URL` for
`openai-compatible`; the process-env shortcut needs every required key). The source agent must
have owner-human secret delegation explicitly disabled and match the manager's
pinned ID when using its default source. It does not resolve a user's personal
agent/accounts, read the engine database, or return secrets/model diagnostics.

An atomic product audit/metadata check prevents AI from replacing any manually
saved metadata, including a same-value save, or applying a second successful
suggestion. Duplicate in-flight requests are coalesced within the API process.
A missing model/provider, invalid output, access change or timeout preserves the
usable first-message label and manual settings. The frontend fires naming after
message confirmation and the project view polls updated metadata; it does not
navigate again when generation finishes. This is a best-effort background request,
not a durable worker queue: closing the browser/API restart can interrupt it and
there is no automatic retry/billing loop. No new database migration is needed.


## Frictionless project workspace

The creation roster also returns `personalAgent` only when the product onboarding mapping's pinned engine ID, current PRIVATE visibility, native mode and human owner match an engine HTTP detail read. The fresh chat draft includes this agent visibly and permits starting without it. It is subscribed only with the first submitted project intent, never merely on opening the draft; selected agent mentions override the first-message target. Older submitted drafts never gain new implicit members.

`POST /api/messages` accepts an optional explicit `targetAgentName` without changing human text. It must match the sole selected agent mention when present (combining an explicit single target with multiple selected agents is rejected), be a current subscribed visible agent, and is included in the durable send identity and receipt. The engine's existing target field is used unchanged.

An optional `replyTo` sits beside `targetAgentName` in the same durable send identity and receipt (see "Selected mentions and message delivery").

Chat/Files are normal project tabs. Project details contains the brief, owner-only inline editing with existing compare-and-swap, counts and typed member list, and searchable invitations. Mobile exposes it above chat in a disclosure. Legacy Members links render chat with details available. Advanced sharing remains in the existing engine-backed dialog. `POST /api/projects/:id/members` requires the current product owner with live engine manage/post access, validates exact existing HUMAN/AGENT identities and current agent visibility, and reconciles ambiguous subscriptions before reporting success. It grants no personal connected-account access.

Personal connected skills require an unshared owner-only conversation and explicit approval for every additional project audience. Automatic project invitation grants no app access; joining pauses connected tools until owner approval. No new provisioning, model calls, account grants, engine changes or migrations are introduced by this workspace refinement.


## Local project and conversation drafts

Fresh project drafts now use owner-scoped local storage, with recovery from the earlier owner-bound tab draft. Existing conversations save text, selected mentions and already-uploaded file references by current human ID and engine channel ID. The stable send request ID/fingerprint is saved before posting, so an uncertain response can be recovered after refresh with one explicit Send. Local file bytes and in-progress uploads are not persisted; only confirmed upload references can be restored. Nothing is sent automatically.

Drafts are stored on this browser/device, not synchronized between devices or used as server permissions. Invalid/blocked/quota-failed storage is tolerated and the composer reports when saving is unavailable. Signing out clears the current owner's drafts and recent project reference. Owner/channel scopes and matching-snapshot removal prevent one conversation or a late response from clearing another draft. The dashboard's Continue your project action resolves only against the currently accessible project index, so removed access cannot reveal a saved project title.

A conversation draft also stores its reply target as `replyTo: {eventId, author, excerpt}`, with the excerpt cut to at most 500 characters. The field is optional, so drafts saved before it existed still load.


## Kickoff guidance and contextual connections

New auto-created project channels include `nestKickoffGuidance` alongside the existing recovery marker. Native OrgOps already includes the channel record in system context. This Nest-owned policy asks the first reply to acknowledge the goal, suggest one next action and ask at most one essential question, with truthful tool/account status and explicit human permissions. It guides model behavior; it does not guarantee wording, rewrite outputs, create extra model calls, or overwrite agent instructions. Existing chats/channels are not patched.

Recent confirmed project messages can surface at most two optional app connections. Matching uses explicit supported app names, then verifies an exact connectable slug in the configured provider catalog. Only app search terms go to the catalog, not message contents. Currently active owner accounts are suppressed after a complete bounded account traversal; an incomplete list or provider outage suppresses suggestions without blocking chat. The user can dismiss suggestions. A human click uses the existing owner-authenticated linking API and an HTTPS authorization redirect. No connection token or grant is issued by a suggestion, and no tool is executed.

The UI explicitly states that account linking does not give agents project access. Project subscription pauses personal connected tools until the owner explicitly approves that project audience in Connected apps. Authorization and exact per-agent grants are separate steps. A tab-scoped owner/project return marker restores a successful fixed-provider callback only to a currently accessible project; explicit channel/project/share links win. Callback status/account IDs are navigation hints, never proof of authorization; the provider API remains authoritative for connection state. Browser drafts survive the round trip. Signing out clears the owner's return marker.


## Chat attachments and activity

On a chat screen, files dropped over the header, navigation, message history,
composer or project panel join the current message draft. The new-project chat
supports the same upload path and a keyboard-accessible file picker before the
project exists. Dropping does not send, create a project or invoke a model.
File-only opening messages use the attached filenames as provisional context.
Confirmed file references survive draft reload; local bytes and unfinished
uploads do not. Upload results remain bound to their original owner/channel/draft.

Picker, pasted images and drops share the message schema's 20-file limit.
Uploads still use the existing authenticated engine file HTTP API. Failed uploads
must be removed before sending, with the draft preserved. Archived, read-only and
sending states block new attachments. Folder drops explain how to use a ZIP or
individual files; ordinary text/link drags retain browser behaviour.

Each agent turn's activity (from `agent.turn.started` to `agent.turn.completed`
or `agent.turn.failed`, keyed by agent) sits under that turn's reply, never under
the person's question. A wrapped agent reports each turn twice, as `agent.turn.*`
from the engine and `wrapper.turn.*` from its wrapper, with the same
`triggerEventId`; both make one turn, which ends when both have ended. A turn with
no reply stands on its own, labelled with the agent's name, unless it did nothing:
every message wakes each agent in the chat, so a reply-less turn made only of its
start and end, context telemetry and a clean wrapper exit is not shown. A tool
call, app action, failure, non-zero exit or Stop keeps it. Events outside any turn (a background process, a compaction) join
the agent's most recent earlier reply in that chat, or stand alone when there is
none. By default the group shows only:

- one line per `telemetry.nest.connection.action` (see "Personal-agent onboarding"): "Miro ·
  Create sticky note item"; a failed change adds "failed" in the danger tone; an
  `unknown` outcome reads "… may not have finished. Check Miro before trying
  again" in a muted tone, so nobody repeats a change that went through;
- a failed turn as one plain sentence ("NikiPA couldn't finish: …"), mapped from
  known engine errors with the error's first sentence as the fallback;
- a small "Details" control. Opening it renders the original tiny 22px event boxes
  (SVG icons, green/red per event, hover/focus label and timestamp, click for a
  label card with an optional payload toggle). They are rendered only while open.

Chat history loads `telemetry.nest.connection.action` as its own per-type query
beside messages, turns, tools, context telemetry, wrapped turns and processes;
live events of that type join the same groups. Diagnostic output and missing
process exit codes do not imply failure. Event colours describe individual
events, never project acceptance. No execution, retry or engine event semantics
change.

Live progress text no longer appears inside the activity group: it moves to the working row of the active turn (see "Chat on assistant-ui"). Uploads go through `XMLHttpRequest` to the same authenticated file API, so each pending file shows a real progress bar, and image files show a thumbnail before sending.

## Project connection approval

Migration `009_connection_projects` stores explicit owner consent per private agent
and owned team project, with a SHA-256 snapshot of channel ID, owner and sorted
HUMAN/AGENT participants. No approval is created by invitations or deployment.
`GET /api/integrations/agents/:name/projects` reviews subscribed owned team projects;
`PUT /api/integrations/agents/:name/projects/:id` requires the displayed
`audienceHash` and `acknowledgeSharedAccess:true`; stale snapshots return 409.
DELETE revokes approval. All management routes require current human ownership;
agent bearer credentials cannot approve themselves. Public, archived, shared,
foreign-owned and legacy private projects are ineligible.

All skill endpoints recheck the full subscription set and exact current audience.
Schema and execution recheck after provider metadata reads, before dispatch.
Unapproved projects, unsafe conversations, changed audiences, ownership or sharing pause calls
agent-wide. The original private chat and secured lifecycle remain mandatory.
Assistant request dispatch retains its original private-only validator.

This is explicit delegation to trusted project participants, not per-turn identity
verification or data isolation. Every approved person/agent may influence use of
all this agent's granted tools, including later grants, and see outputs. The agent
can carry information across chats; removal does not erase prior results or
memory. Calls already sent to a provider cannot be recalled. Metadata validation
and provider execution are not an atomic transaction across systems. The runtime
remains trusted. Exact tool grants, expiry, account ownership and revocation remain
enforced. Audit records include approval/revocation IDs and audience hashes,
never credentials, arguments or tool results.
The engine metadata API exposes viewers but not unclaimed share links. Claims
add a viewer and block subsequent calls; link creation alone is not detected.
New members/viewers can read historical outputs regardless of later tool denial.
### Image attachment previews

Chat message attachments with PNG, JPEG, GIF, or WebP MIME types show lazy-loaded,
responsive inline previews linked to the existing file endpoint. Names, MIME
types, sizes, and download links remain visible. Failed previews fall back to
the file link; SVG and other file types remain links rather than inline images.
Native agents publish generated files with OrgOps `fs_upload`, then include the
returned attachment in their message payload. No public static copy is created.

A plain click on an inline preview opens a zoom view of the image with an "Open original" link. A click with a modifier key, a middle click and keyboard activation still follow the file link as before. SVG files stay link only and never open in the zoom view.


## Chat sender avatars

Human and agent messages show a decorative 32px avatar beside the sender name.
Agents reuse `AgentAvatar` and the current configured character from the Agents
screen, with its existing deterministic/image-error fallback. Humans use initials
from the recorded sender name; the engine human/auth APIs do not provide profile
photos. Rendering does not fetch external avatar services or add profile storage.
Historical senders remain visible even if absent from the current directory.
Names, timestamps, message anchors, attachments, targeting and compact activity
retain their existing behaviour in project and standalone chats.

Consecutive messages from the same author within 5 minutes on the same day are grouped: the avatar and name show once, on the first message of the group. A date separator marks the first message of each day.


Connected apps support any number of unshared, active owner-only conversations alongside explicitly approved projects. Every subscribed conversation must still pass the owner/privacy checks or project roster approval; archived or unsafe subscriptions pause access. The credential remains bound to its original private conversation, which must still exist. Assistant request dispatch retains its separate single-private-conversation boundary. No additional migration or engine change is required.

## Chat on assistant-ui

Project and standalone chats render their message list with assistant-ui. The old hand-written message list, its switch (`?chatUi`, the `nest:chat-ui` storage key and `VITE_NEST_CHAT_UI`) and the dev-only kit preview page are removed; there is one chat. `ChatFileDrop`, the workspace header, error notices, `DemoArtifact` and the participants panel with its "Agent is thinking" line are unchanged.

1. Runtime. `ChatThread` (`apps/user-ui/src/chat/ChatThread.tsx`) drives assistant-ui through `useExternalStoreRuntime` with `isRunning: false`. Nest's channel events store (`chat/channel-events.ts`) stays the source of truth: the runtime only renders the timeline Nest builds from engine events, and sending stays with Nest's composer and `POST /api/messages`. assistant-ui never sends, edits or regenerates on its own.

2. History. The first page issues 7 engine event queries (`chat/history.ts`, `CHAT_EVENT_QUERIES`: messages, failed turns, turn events, tool events, context telemetry, wrapper turns and process events), each with its own cursor, so a busy query family never hides another. Later pages issue up to 7: `requestedQueries` skips every query family whose cursor is exhausted. Scrolling near the top loads the previous page. A deep link to a message outside the loaded pages fetches that event alone through `GET /api/events/:id` and shows it as detached; detached events never move the paging cursors, and an "Earlier messages not loaded" marker separates them from the loaded history. A deep-linked message is scrolled into view, focused and highlighted by the thread itself.

3. Working row. While an agent's turn is active, a working row with the agent's avatar, name and an animated indicator follows the message that triggered it (or the last item when that message is not loaded). It is a `role="status"` element. It starts with `agent.turn.started` or `wrapper.turn.started`, shows the latest codex or wrapped progress text from `agent.turn.phase` events (only that whitelisted text, never tool arguments or output), and ends when the turn completes or fails, when a newer turn of the same agent supersedes it, or when the agent was stopped after the turn began. While native (`agent.turn.started`) turns run in the open chat and the viewer can post, the composer's Send button becomes Stop when nothing is typed, and a compact Stop sits beside Send otherwise. Stop posts the engine's `POST /api/agents/:name/turns/cancel` with the channel for each working agent. The row shows "Stopping…" once `agent.turn.cancel_requested` for that turn arrives, and the activity trail labels a completion with `cancelled: true` "Stopped". Wrapped turns have no Stop. Stop needs an engine with turn cancellation: Nest reads the engine's `GET /api/event-types` once per session and offers Stop only when it declares `agent.turn.cancel_requested`. Upstream OrgOps main does not declare it yet, so there is no Stop until that change lands. There is no time limit. Agents created through `POST /api/agents` without a `desiredState` default to RUNNING (only the agent-copy route and `POST /api/federation/agents/transfer`, the remote leg of a copy, default to STOPPED), and the engine bumps `updatedAt` on every agent update, not only on stop. Stopping an agent sets `desiredState` to STOPPED and `updatedAt` to the time of the stop in milliseconds, so the row ends when `desiredState` is STOPPED and `updatedAt` is later than the turn's first event. `desiredState` alone is not used, because an agent may already be STOPPED before the turn began, and `runtimeState` is not used, because agents without a live runner report STOPPED while their events still arrive. `WorkingRow` renders `AgentAvatar` inside a plain sized `div`, not the `.agent-portrait` wrapper message headers use. The participants panel line is unchanged. Hovering or keyboard-focusing a live working row (not an interrupted or unavailable one) opens the working ring, a radix hover card in the chat portal: the agent's avatar with a station per kind of action used this turn (Shell, Files, Memory, Messages, Agents, Other, and one per connected app with its logo, reads included), a count per station, a red station for failures, a breathing ring while no tool is running, a pulse for each action that arrives while the card is open, the elapsed time and action count, a header line naming the current state ("is thinking…" while no tool runs, "is waiting on a command · 40s" while a shell tool runs, "is using Fathom" once that command calls a connected app, otherwise "is working"), and the last five actions by name, where identical actions in a row share one line with a count such as "×30" (`ringState` and `ringStatusText` in `chat/ring.ts`). Before the first action the card shows a dashed orbit and "No actions yet. Tools and apps <agent> uses will appear here." Hovering the agent's avatar on a finished reply that carries Details opens the same card for that turn as a still picture (`ReplyRing`, `finishedTurn`): "<agent> worked for 4m 12s" (or "stopped after" / "failed after"), the action count, stations and last five actions, with no timer, ages, pulses or breathing; a reply whose turn used no tools or apps has no card The avatar is not a tab stop; keyboard users use Details. Tool arguments, outputs, paths and provider results never appear. Reduced motion removes pulses and breathing. Touch devices get nothing new yet.

4. Message actions. Each message (never an activity group or a working row) has Copy message (the raw text), Copy link (the existing `?message=` deep link) and Quote. Desktop shows the bar on hover and keyboard focus; touch toggles it with a tap. Selecting text inside one message body offers "Quote selection". Activity groups and the working row carry `data-aui-quote-selectable="false"`; `selectionQuote` (`chat/quote.ts`) rejects a selection that spans two messages or whose anchor or focus end lies in such an element, checking only those two ends. That rule is covered by the unit tests of `selectionQuote`; the browser case for activity cards passes on structure alone, because activity wrappers sit outside `[data-message-id]`.

5. Quote reply. Quoting inserts a Markdown blockquote of the author and text (cut to 2000 characters) into the composer and sets the reply target, shown above the composer as "Replying to" the author with a way to clear it. Sending passes `replyTo`. A message with `payload.inReplyTo` shows "Replying to <author>" above its body only when the target resolves (from the loaded events, else `GET /api/events/:id`) to a `message.created` in the same channel; any other result shows nothing. Clicking it runs the normal deep link. An agent reply also links to the message that started its turn (the event's `parentEventId`) when another message came between them, so answers that arrive after a newer question say which question they answer; a reply directly after its question shows no link. The link reads "Replying to <author>: <excerpt>" (up to 160 characters of the target, on one line).

6. Export. An Export button above the thread downloads the loaded conversation as Markdown: a title, then each message with author, a sortable timestamp, its text and links to its attachments. An activity group becomes one count line ("Agent activity: N events"); event payloads, tool details and progress text are never exported.

7. Slash commands. Typing `/` at the start of the composer opens the same picker that serves mentions, with only the commands the user may run there: `/invite` (people or agents, offered only to users who may invite to this chat) and `/files` (offered only in project chats, opens the project's Files tab). A command runs an existing UI action; it never sends a message.

8. Styling. Tailwind v4 is used in the user UI only (the admin UI stays on Tailwind 3.4) and is scoped to `.nest-chat`, `.nest-chat-composer` and `.nest-chat-portal` (`chat/chat.css`). There is no global preflight: the few base rules the copied components expect are applied inside the scope. Utilities are emitted as important so they win over the older global rules still bound to class names such as `.message` and `.messages-panel`. The `dark` variant follows Nest's `data-theme="dark"` attribute rather than the OS scheme, and the shadcn colour names are aliases of the Nest brand tokens. A reduced-motion layer disables animations and transitions when the reader prefers reduced motion. Radix dialogs and tooltips portal into `.nest-chat-portal`, never `document.body`.

9. Dependencies. The user UI pins `@assistant-ui/react` 0.15.31, `@assistant-ui/react-markdown` 0.14.24 and `@assistant-ui/react-syntax-highlighter` 0.14.7. They bring zod 4 and `assistant-cloud` in transitively; Nest does not use Assistant Cloud. React stays on 18.3.

10. Secrets. No secret, credential, tool argument or process output reaches copied text, copied links, the Markdown export or the working row's progress text: each reads only whitelisted fields.

11. Secret input form (spec 7.6). OrgOps' `secrets` skill asks an agent that needs a credential to reply with `<orgops-secret-input key="…" label="…" submit-label="…" description="…"></orgops-secret-input>`; Nest's older `<nest-secret-input>` is read the same way. In an agent's message each such tag renders a form (`chat/secret-input.ts`, `chat/SecretInputForm.tsx`) with the label, description, a password field and the submit label; text around the tag still renders. A `key` must be letters, digits, `.`, `_` or `-`. When the agent omits `key` (a generic "add a secret" request), the form also asks for the name and checks the same rule before saving, as upstream's admin chat does. A human's or system message never renders a form, and a tag with an invalid key or inside Markdown code stays as text. `package` and scope attributes are ignored: saving posts `{name: key, scopeType: "private", scopeId: <posting agent>, value}` to `POST /api/secrets`, which the gateway's generic engine forward passes through with the viewer's session. The engine accepts it only from the agent's owner (`canManageAgent`); anyone else sees "Only <agent>'s owner can save this secret." A save clears the field and shows "Saved for <agent>." (or "Saved <name> for <agent>." when the person chose the name). The field is uncontrolled, so the value is never held in React state, a DOM attribute, a draft or storage, and it is never posted in the chat. Copy message, Quote, reply excerpts and the Markdown export show `[secret input: KEY]` (or `[secret input]` without a key) in place of each form, and the form carries `data-aui-quote-selectable="false"`. The admin UI's chat reads both tags and saves the same private secret. 
12. json-render blocks (spec 7.7). OrgOps' `json-render` skill lets an agent reply with a fenced ` ```json-render ` block holding `{root, elements}`. In an agent's message, Nest renders each such block (`chat/json-render.ts`, `chat/JsonRenderBlock.tsx`) as an interactive card. Text and other code blocks around it render as usual. A human's message stays as Markdown.
    - **Elements.** The same vocabulary as upstream: Page, Section, Question (a text area), ChoiceList (radios, or checkboxes with `multiple`), IntegrationPicker (checkboxes), Checklist, Recommendation (with optional confidence), ActionButton, SecretInput, and a generic card for unknown types. Props are read from `element.props` or from the element itself.
    - **Charts.** BarGraph and LineGraph are drawn with Recharts, like upstream, in the theme's primary colour (the accent in dark mode). `JsonRenderChart.tsx` is loaded lazily, so Recharts downloads only when a chart appears. A label/value table shows while it loads and stays for screen readers; the chart itself is `aria-hidden`.
    - **Safety.**
        - Elements nest at most 12 deep, and a child that loops back to an ancestor is skipped.
        - An unreadable block shows its JSON with the reason.
    - **Secrets.**
        - SecretInput and `secret.set` / `secrets.set` / `orgops.secret.set` actions save through the inline secret form's saver, as a private secret of the posting agent. The block's `scopeType`/`scopeId` are ignored, and the name must be a valid key.
        - A SecretInput's own field is uncontrolled. A Question that feeds a secret, named by `valueField`/`valueFrom`/`secretField`, renders as a password field.
        - When a secret action names no field, every Question counts as secret.
    - **Actions.** Any other ActionButton posts `POST /api/messages` with `{id, channelId, text, targetAgentName: <posting agent>, replyTo: <block message>}`. The text uses upstream's format (`json-render action: <name>`, `element:`, `params:`, `formState:`) plus a `label:` line with the button's title, and leaves out every secret field. Upstream instead writes a hidden raw event, which Nest's message contract does not have, so the action shows as the viewer's reply.
    - **Action replies.** A human message in that format (with or without `label:`) renders as a compact summary: "Clicked “<label>”" (or "Sent action “<name>”"), the non-empty form answers as `<element>: <value>`, and a collapsed Details toggle with the full text the agent received.
    - **Plain text.** Copy and export replace each block with `[interactive block]`, as secret forms become their placeholder. "Replying to" excerpts and quotes use the same text, and an action reply's excerpt and quote are its summary and answers.

## Authenticated published demos

`/demo/*` is a Nest-owned file route with a live OrgOps human-session check,
private/no-store responses. Anonymous HTML browser requests redirect to the existing login; non-HTML checks receive 401.
Vite development/preview middleware routes demo requests before static files,
including legacy demo symlinks. Published files remain outside the UI tree in
`.nest-data/demos`. See [deployment and publishing](../deploy/demos/README.md).

Demo browser navigations (Accept: text/html) redirect to the existing Nest login with a local demo return URL. Password and Google sign-in return to that demo, preserving query/fragment; first-time password changes complete before return. Non-HTML checks retain 401, preserving controller and publisher verification. Redirects accept only same-origin /demo/ destinations.

## Default trusted collaboration and published artifacts

### Current default trusted policy

All signed-in humans who have completed account setup may discover the
installation's registered personal agents and open a normal private conversation.
There is no trust edge, offer publication, request approval, or owner-presence
requirement. Project owners can invite registered personal agents using the same
member picker as other teammates. Registration is checked against current engine
agent ID, owner, native mode and private visibility; stale mappings do not grant
access. Arbitrary hidden agents and wrapped agents are not added to this directory.

Connected-account tokens remain scoped to the current agent and owner. Exact tool
grants, account ownership, credential expiry and revocation are checked as before,
including rechecks before execution. Teammates inherit existing grants, including
write actions. The agent's room roster, shared viewers, archive state and lifecycle
channel no longer grant or revoke tool access globally. Normal engine permissions
still govern who can read or post in each room. Existing private chats are not
opened to everyone, and no owner is silently added to a teammate's conversation.

The legacy token channel_id is retained as metadata only, with an empty value for
new tokens. Provider secrets are not handed to teammates. Agent settings, account
linking, grants, revocation and project membership management remain owner-managed.
Agents can carry information between conversations; this is not per-user memory
isolation or a restriction to read-only tools.

### Retired requests and approvals

Both approval panels are removed. The old request UI becomes a retirement notice
for bookmarked URLs. Request/offer mutations return 410 for authenticated humans.
Participant-only list/detail history remains readable; no unreleased replies,
private event IDs or channel IDs are returned. Pending requests are not dispatched,
completed or released automatically. Existing offers and audience rows remain
stored unused for rollback. There is no new database migration or engine patch.

The directory and mention actions open ordinary direct chats idempotently. Project
member options use the same registered-agent directory. Existing ordinary message
routing and permission checks handle the conversation after admission.

### Published artifacts

Files now includes a separate Published artifacts library for all demos and
reports on this Nest instance. Existing publication has no project registry, so
this is explicitly instance-wide rather than implying that every item belongs to
the currently open project. Chat uploads remain project-scoped in their own list.

GET /api/artifacts requires a current human session and completed account setup.
It scans only canonical slug directories and regular index.html files under the
configured demo root, excludes symlinks and incomplete publications, and returns
name, URL, modification time and byte count, with no-store caching. It does not
expose paths, source HTML, backup history or arbitrary workspace files. Refresh
picks up new publications; existing demos need no republish. Demo viewing retains
its existing authenticated route. No publication or production deployment is
performed by this refactor.

## Demo artifacts beside chat

Messages containing this instance's `/demo/<slug>` links expose a Preview button.
Opening it shows an isolated iframe beside the chat (stacked on narrow screens),
with phone-width, refresh, open-in-tab and close controls. Preview runs scripts
without same-origin privileges, forms, popups or top navigation; some demo
integrations may therefore need the full-page view. Existing authenticated demo
routing remains authoritative; previewing does not publish or grant access.

Request changes appends the demo URL to the current message draft without sending
or choosing an agent. The human describes changes and selects the appropriate
agent using the existing mention picker. The agent edits and republishes through
the existing publisher. While visible, the preview checks authenticated HEAD
responses every three seconds and reloads when the file revision changes. It
establishes its initial revision with one reload, leaves unchanged previews
intact, and stops polling when closed. Errors show a manual-refresh fallback;
requests time out after ten seconds and retry. Hidden tabs skip checks. Revision
headers use file identity, size and nanosecond timestamps; no HTML body is
downloaded by polling. This remains chat-based editing, not a direct HTML/visual editor.

## First-visit visual tour

The signed-in workspace header offers “Start here · 3 steps” until the human
finishes or skips the quick tour, then keeps “Quick tour” available for replay.
The invitation is non-blocking: it does not auto-open over a deep link or draft.
The three steps spotlight Agents, Projects and Community with brief explanations.
The tour does not create resources, navigate, send messages or change grants.
Completion is versioned per human ID in this browser's localStorage; another
browser shows the invitation again. Storage failure does not block the tour.

During the tour the underlying shell is inert, focus stays in the dialog, Escape
and Skip dismiss it, and focus returns to the launch control. On phones the
navigation opens for the spotlight and restores its prior state on dismissal.
Resize/scroll reposition the highlight. Existing personal-agent setup is unchanged.

### Chat refresh recovery

Chat refresh recovery tracks the newest fetched timestamp independently for each
of the seven event queries. After reconnecting, it pages backward to those saved
boundaries before committing the new head, so a gap larger than one page cannot
hide messages or activity. Concurrent refreshes share one request sequence; failed
gap fetches retain the previous window for retry, and channel switches discard late
responses. If the initial load failed, the first successful refresh also initializes
older-history cursors and availability. The existing same-millisecond engine limit
still applies; this change does not introduce an engine pagination API.

### Durable project naming

Naming is a Nest core background job, not an agent routine. On confirmed delivery
of the first owner message through `/api/messages`, Nest atomically stores a unique
job and delivery receipt. The browser no longer launches inference. The API polls
once every five seconds, processing one job at a time per process. SQLite leases
coordinate API processes sharing the same product database. Expired leases recover
after ten minutes; a lease token fences stale results. Provider calls can repeat
following a crash, but only one metadata update is applied.

Jobs keep request references and the expected metadata snapshot, never message
text, session cookies or provider credentials. The OrgOps adapter reads the source
and checks project channel ownership/archive state before and after inference.
Missing/deleted sources or changed ownership stop the job. Manual saves, including
same-value saves, take precedence through the existing audit/CAS rule. Only the
first delivered owner send is eligible; later conversation messages do not rename
projects. Legacy `suggest-details` calls now report pending/unavailable without
starting a second inference path.

The worker uses the existing enabled `NEST_PROJECT_NAMING_MODEL_ID` override or
instance default model. Select an OpenRouter registry entry to use the existing
OpenRouter key. Keys resolve from the API environment or the configured system
agent's encrypted environment via HTTP; no agent turn or online runner is needed.
The source agent record must still exist with owner-human secret delegation off.
`NEST_RUNNER_TOKEN` is required for the worker's engine metadata reads. Missing
configuration, disabled models, timeouts, rate limits and invalid output retry
up to five attempts with 30/60/120/240-second backoff, then keep fallback metadata.
Operator diagnostics are the job status/attempt count in Nest product storage;
raw provider errors are neither logged nor returned. There is no automatic bulk
backfill or infinite retry. Failed jobs remain available for inspection.

Prompts ask for a short noun-phrase title and a transformed brief, removing filler
and preserving supplied constraints without inventing scope. JSON/schema validation
bounds output; semantic quality still depends on the configured model. Original
chat text remains unchanged. Existing project refresh/polling reveals new metadata.
Attachments are not read by this routine; file-only openings use their message text.

Project cards limit descriptions to three visible lines; the full stored brief remains
available in project details. Automatic naming prefers the enabled
`openrouter:google/gemini-2.5-flash` catalog entry unless a naming model is explicitly
configured. Without that entry it uses the default agent model.

## Dashboard live activity

The dashboard's Active runs section reads `/api/dashboard/activity` on mount,
every 15 seconds while visible, and on focus/visibility return. It uses human-scoped
engine HTTP reads for lifecycle events, agents and accessible channels; it never
uses runner credentials or reads engine storage. Project task summaries and agent
online state are not used as evidence of an active turn. Project and standalone
conversations are included; archived/inaccessible conversations are excluded.

The adapter pairs agent.turn.started with completed/failed by agent, channel and
trigger; newer turns supersede older unterminated turns within that chat. Stopped
or crashed agents suppress prior runs. Starts without recent start/agent-heartbeat
evidence (120s) are shown as Status unconfirmed. The latest 1000 lifecycle events
(excluding phase payloads) bound each request; a full window is labelled limited
and its ambiguous timestamp boundary is omitted. Missing start telemetry cannot
be reconstructed. Failures render unavailable rather than a misleading zero.
Only names, channel links, timestamps and state are returned, never event bodies,
commands or process output. Open chat uses normal conversation navigation.
## OpenRouter model picker

Agent settings offer a collapsed-by-default model explorer, showing the selected
model in its summary. Opening it loads a live OpenRouter catalog
(`/api/openrouter-models`, signed-in humans only). Five tool-capable text models
are shown in OpenRouter weekly token-usage order, with search, image-input filter,
provider marks, advertised capabilities, context and USD/million-token prices.
The shortlist uses popularity, not benchmark scores. Model descriptions are
collapsed behind About; the UI omits the ranking explanation. Catalog data is
cached 15 minutes, with explicitly stale fallback for at most 24 hours.

`POST /api/agents/:name/model-check` accepts `{model: "provider/model"}`, or an
`openai-compatible:<model>` reference. A live
human must be allowed to edit that agent (public agent or private owner). The
adapter resolves that agent's provider env using the configured engine token,
returns only the tested provider's keys server-side (OpenRouter keys, or the
OpenAI-compatible key and base URL), and uses the same OrgOps LLM library
for a bounded synthetic tool check. No chat, instructions or real tools are sent.
Checks have a 20s deadline, 256-token output limit, one step and 30s per-human
cooldown per API process. Provider errors and credentials are not returned.
A missing key names that provider's secrets (an OpenAI-compatible agent is not
told to add an OpenRouter key). A passing OpenAI-compatible check returns only a
provider label derived from the base URL host (`Fireworks` or
`OpenAI-compatible`), never the URL. The summary shows such a model as
`glm-5p3 · Fireworks`; intelligence scores still need an OpenRouter key.
Passing selects the model in the form; the existing engine-authorized settings
PATCH saves it. Tests never mutate the model or enable a global registry entry.
Wrapped agents retain external model management. Colon variants are rejected
because the pinned LLM parser does not preserve those suffixes.

`GET /api/agents/:name/model-providers` uses the same human and ownership checks,
then answers `{providers:[{id,label}]}` with only the providers whose required keys
are all configured for that agent: `openrouter` (`OpenRouter`) and
`openai-compatible` (labelled `Fireworks` or `OpenAI-compatible` from the base URL
host). Keys and the base URL never leave the server. The picker offers only these
providers, with an OpenRouter/Fireworks switch when both are configured. Under an
OpenAI-compatible provider it shows no OpenRouter catalog, scores or links. It
shows four suggested model cards (the saved model, then the newest models), then
"Browse all N models" with search and an image-input filter, and the "Exact
Fireworks model ID" field (sent as `openai-compatible:<model>`). When the list is
unknown the saved model's provider is used; an empty list says no provider key is
configured.

`GET /api/agents/:name/compatible-models` (same checks) reads the agent's
provider list from `<OPENAI_COMPATIBLE_BASE_URL>/models` with its own key and
returns `{provider,models,fetchedAt,stale}`. Models are tool-capable chat models
only (embeddings and `supports_tools: false` are dropped), with tools, image input
and context as the provider reports them (`null` when it does not), models newest
first and routes (Fireworks `routers/…`) last. For Fireworks, display names and
descriptions come from its serverless model API, and a route takes its model's name
plus its variant (`GLM-5.3 (fast)`). Without those names, the ID reads as words.
Prices are not shown; the provider does not report them. Lists are cached 15
minutes per hashed key and base URL, with a stale fallback for 24 hours. Neither
the key nor the base URL is returned.

## Agent conversation navigation

The user sidebar groups private, unshared one-human/one-agent conversations under
each agent, excluding project channels. Agent clicks resume the last visited
non-archived conversation (stored per human/browser) or open the engine's direct
chat. New chat uses a named private channel and existing membership APIs, allowing
separate conversations without changing direct-chat deduplication. Existing
channel links remain valid. The agent workspace separates Chat, Settings and
Connected apps; model selection and instructions live inside Advanced settings.
Connected apps appears only to the owner of a private, Nest-run (not wrapped)
agent, the only person who can connect apps for it; for anyone else the tab is
hidden and an old `tab=connections` link opens Settings (`canConnectApps`).
No ownership or tool-grant rules change.

## Model value picker and GLM default

Agent names are plain text in user settings. The redundant configured-model
dropdown is removed; the model picker is the single native-model control. It
shows the OpenRouter catalog for OpenRouter and an exact-ID field for an
OpenAI-compatible provider such as Fireworks.
Connect still runs a synthetic tool call before Save settings applies a choice.

`GET /api/agents/:name/model-benchmarks` is human-authenticated and checks agent
ownership using the engine before resolving that agent's OpenRouter credential.
It reads OpenRouter's documented `/api/v1/benchmarks?source=artificial-analysis&task_type=intelligence`.
Only normalized scores/identities/timestamps are returned. Credentials stay
server-side. Responses coalesce and cache for six hours per hashed provider key,
with a 24-hour stale limit, one-minute failure cooldown and a bounded cache.
The chart joins exact catalog IDs/canonical slugs only, never approximate names,
and omits ambiguous/missing scores. Price is the equal-weight average of input
and output dollars per million tokens, not estimated task cost. Green rings
show the Pareto frontier within matching scored tool-capable models. Unscored
models remain available in the catalog/custom-ID flow. Benchmark failures never
prevent model selection; Artificial Analysis attribution is visible.

The built-in default for new native agents is `openrouter:z-ai/glm-5.3`, including
onboarding, ordinary creation and managed creation. It is a direct engine model
reference and does not require a model-registry preset. Explicit instance/config
overrides and supplied creation models remain authoritative; existing agents,
reserved onboarding attempts and externally managed wrapped models are retained.
On existing deployments, set `NEST_DEFAULT_AGENT_MODEL_ID=openrouter:z-ai/glm-5.3`
to replace an older default override. An OpenRouter key and an available runner
are still required for execution. No engine source or model-registry mutation.

Sources: https://openrouter.ai/docs/api/api-reference/benchmarks/list-benchmarks
and https://openrouter.ai/z-ai/glm-5.3 .

### Trusted invitations for visible agents

Project owners may invite agents already visible through their human-scoped engine session, including private agents owned by teammates outside the onboarding directory. The mention picker applies the same rule. Project/channel management checks remain required; agent ownership, private history, credentials and settings are unchanged. The engine rechecks access when subscribing.

### Folded agent conversations

The fold control shows overlapping portraits and names of distinct participating agents, using their configured avatars. At most three portraits are shown, with a +N count for additional agents.

Runs of three or more consecutive agent messages show only the latest reply by default, with a keyboard-accessible control to reveal earlier messages. Human/system messages, day changes and detached-history boundaries split runs. Activity does not count toward the threshold and follows its message. Message links automatically reveal their target; active work remains visible. Folding is local presentation state, resets on channel changes, and does not alter stored events, exports or membership rules.

### Project entry and navigation

Explicit workspace views on legacy `/onboarding` URLs take precedence over setup and normalize to `/`, preserving project, tab and message parameters. Bare onboarding URLs and setup OAuth returns retain their existing behavior. Chat/Files navigation belongs beneath the project title, outside the details sidebar. The sidebar no longer duplicates Sharing, and long descriptions can be expanded without moving project navigation. Project membership and permission rules are unchanged.

Google login preserves workspace destinations in tab-local session storage for up to ten minutes. After authentication (and any required password change), a root callback restores the original project/channel, section and focused message. Explicit new destinations take precedence; only local workspace paths are accepted. Password login retains its current URL. Membership checks still apply after restoration.

Delegated agent creation identifies the configured manager to OrgOps and requires
an operator-granted SYSTEM agent role. Missing/revoked authority returns 403;
Nest does not automatically promote an agent during upstream synchronization.

## Native deployment disk safety

Nest's native controller bounds artifact downloads and checks non-root disk
headroom before download. The installer checks expanded release and paired DB/WAL
snapshot/migration capacity before extraction and immediately before downtime.
Successful activation retains the active, three newest and recent snapshot-linked
release directories; it never prunes runtime data or database backups. The
watchdog timer can run while its persistent operator-recovery marker blocks
restarts. An unverified rollback, interrupted activation, or post-cutoff check
failure leaves the gate in place for operator review, including when an existing
native controller invokes the installer. Operator resolution does not convert a
failed job into a success. The product API's background naming worker can run
during pre-cutoff readiness; rollback can discard its result and repeat a model
call. Public ingress and normal runner execution remain closed during readiness.
See `deploy/native/README.md` for budgets, compatibility details and the recovery
procedure. This is Nest deployment infrastructure only;
OrgOps remains untouched.

The runner includes upstream #99 and #103–#106: safe final summaries, channel-aware shells, bounded finalization and image-input rejection recovery. Unsupported images are replaced with an explicit limitation note for one retry; this does not make a text-only model able to see images. Migration 054 adds nullable per-agent compatible reasoning effort, preserving provider defaults.

## Personal project order

Project lists, dashboard cards and sidebar shortcuts put each person's starred projects
first, then order by that person's latest visit, delivered Nest message, or project/task
action. Within the starred group the same recency order applies; untouched projects
fall back to creation time with an ID tie-break. Agent replies and GET polling do not
bump human recency. Star/unstar does not reset activity. Preferences are private to the
viewer and persist across devices in product migration `012_project_preferences`
(011 is reserved by the separate task-routing PR).

`PUT /api/projects/:projectId/star` accepts `{starred:boolean}`;
`POST /api/projects/:projectId/visit` records a visit. Both use the same live channel
access check as reading a project, including team participants; neither grants access
nor changes shared project metadata. Existing delivered message receipts seed ordering;
messages sent outside Nest and historical task actions are not backfilled. No OrgOps
schema or submodule changes are required.

Native deployment requires a 4 GiB host: the runner has a 1536 MiB hard limit
inside a 2816 MiB aggregate Nest budget. Browser test suites and full builds must
run on a separate worker. Host resizing does not automatically resize cgroups.

### LinkedIn account connections

The Connected apps boundary supports multiple provider adapters. Existing Composio
connections retain their stored provider and IDs; catalog cursors carry provider
continuation, while execution resolves the provider from the owned local connection.
Optional Unipile V2 support exposes eight exact research, private-message-read and
personal/company text-publishing actions. Hosted login and account discovery use
operator-configured, unique per-owner Unipile scopes. No callback-supplied account
ID grants ownership, no agent can choose the remote account, and service keys stay
in the Nest API. Setup, limitations and live validation are in [LINKEDIN.md](LINKEDIN.md).

## Publisher-managed X OAuth2

The optional `NEST_PUBLISHER_X_ORIGIN` HTTPS origin enables `/api/publisher/x`
with the existing server-side `NEST_RUNNER_TOKEN`. This is independent of Composio.
It is narrowly scoped to the agent named Publisher and X account set in NEST_PUBLISHER_X_USERNAME.
GET `connect` requires the agent owner and presents a POST `start` form. Start
checks Origin, generates 5-minute single-use state and S256 PKCE, and binds it to
an HttpOnly Secure SameSite=Lax cookie. GET `callback` checks state, cookie,
owner and unchanged agent id before immediate code exchange and `/2/users/me`.
It requires all five scopes (tweet.read, tweet.write, users.read, offline.access,
media.write) and a refresh token. Neither the browser nor chat receives tokens.

Client credentials are `X_CLIENT_ID` and `X_CLIENT_SECRET` in Publisher-private
engine secrets, submitted via the existing secure forms. The engine is the sole
secret store: one private `X_OAUTH_BUNDLE` stores access, refresh, expiry, user id,
username, scopes and refresh state atomically. No engine DB is read by Nest.
POST `access-token` rejects browser requests and validates a runner through the
engine before accessing Publisher's secrets under that caller's scope. It returns
a fresh access token only to that runner, for direct use by fixed scripts.

Refreshes are serialized in one API process. Before refreshing, the bundle is
persisted as `refreshing`; only a successful exchange and durable replacement
returns it to `ready`. Ambiguous network results, crashes or failed writes leave
it blocked and require reconnection. There is no automatic refresh retry. An API
restart invalidates unfinished authorization state, requiring a new connect flow.
Run exactly one API process for this feature; no distributed locking is claimed.
Proxy access logs must omit callback query strings (authorization codes/state).
The shipped Caddy configuration does not enable access logs. Do not enable this
feature behind a proxy that logs full callback query strings.

The companion `engine/skills/publisher-x-auth` exports a token helper for the
fixed Publisher scripts. Installing/wiring that helper and all existing publishing
gates remain prerequisites; connecting X never enables publishing or scheduling.

### Owner-requested agent setup repair

The request-bound management helper supports `setup <name>` for an existing
private native agent belonging to the originating human. It enables/preloads
existing workspace skills with realpath containment, preserves settings, and can
install a private connected-app credential for already-saved tool grants. No new
grants, arbitrary host roots, secret read-back or publishing activation is exposed.
Engine state is accessed only through HTTP; token metadata and the repair audit
stay in the Nest product database. A failed repair revokes the newly issued token.

### Public project discovery

For authenticated users, projects backed by visible, non-archived PUBLIC engine
channels are listed and accessible without explicit membership, including legacy
projects. Access-request endpoints recognize that existing access and do not create
requests. Private projects retain the membership/request flow. Ownership checks
for management remain unchanged. The engine is the visibility authority; no
engine writes, auto-invitations or submodule changes are introduced.

### Owner skill switches

The owner of a private native (non-wrapped) agent sees a Skills card on
Settings, above Advanced, instead of the read-only skills line. Non-owners and wrapped
agents keep the read-only line. The card, like the Secrets card below it, is a
`<details>` that starts collapsed. Its summary shows how many skills are on. Inside,
tabs split the skills by source, each showing on/total: Private (the agent's
workspace skills), Shared (built-in skill roots) and Community (installed from the
Nest Community catalog). The card opens on Private when the agent wrote skills,
otherwise on Shared. Left and right arrow keys move between tabs.

- `GET /api/agents/:name/skills` returns
  `{workspace:[{name,description,enabled}],shared:[{name,description,enabled,managed?}],community:[…same as shared]}`.
  Shared and community skills come from the engine `GET /api/skills` with the owner's session.
  The Community installer writes no marker into an installed skill. A skill counts
  as community when its name matches a package in Nest's `community_skills`
  catalog; catalog packages that are not installed are not listed. Community
  skills toggle exactly like shared ones.
  Workspace skills are `<workspacePath>/skills/<name>/SKILL.md` files whose
  frontmatter name matches a real (not linked) directory and has a description,
  read with the same realpath containment as setup repair. A missing directory is
  an empty list; an escaping root or skill directory is never listed or followed.
  A workspace skill named like a shared skill is listed once, as shared, since the
  shared root wins at runtime. `nest-connections` is listed with
  `managed:"app-access"`. `nest-management` (System-agent tooling) is hidden
  unless it is already on, so an owner can only turn it off.
- `PUT /api/agents/:name/skills/:skill` with `{enabled}` returns the fresh listing.
  Shared skills and turning a workspace skill off patch `enabledSkills` (and
  remove it from `alwaysPreloadedSkills`) with the owner's engine session. Turning
  a workspace skill on uses the same System-authority write as setup repair: it
  adds `<workspace>/skills` to `additionalSkillRoots` and enables and preloads the
  skill. Turning it off keeps the root. Other skills, preloads, roots and privileges
  are preserved.
- The signed-in human must be the agent's `ownerHumanId`; otherwise 403.
  `nest-connections` returns 409 (App access owns it), unknown skills 404 and a
  concurrent change for the same agent 409. Without a configured System agent with
  the SYSTEM role (`NEST_MANAGEMENT_AGENT_NAME`/`_ID`, `NEST_RUNNER_TOKEN`), turning
  a workspace skill on returns 503; shared switches still work.
- Each change writes `audit.agent.skill.enabled` or `audit.agent.skill.disabled`
  to `product_audit` with the agent ID, skill and source. No migration is needed.

### Owner secrets

The owner of a private native agent also sees a Secrets card in agent Settings,
below Skills. It lists the agent's private secret names and when each was saved,
and lets the owner add, replace and delete them. Values are never returned or shown.
The card calls the engine's secrets API through the gateway's engine forward:
`GET /api/secrets` (filtered client-side to `scope_type: private` and
`scope_id: <agent>`), `POST /api/secrets` with
`{name, scopeType: "private", scopeId: <agent>, value}` (an existing name is
replaced, and the form says so first), and `DELETE /api/secrets/:id`.
The engine allows reading private scope only to people who can view the agent,
and writing it only to the agent's owner (`canManageAgent`). Admins get no override.
Names follow the engine rule (`^[A-Za-z0-9._-]{1,160}$`).

`NEST_CONNECTION_TOKEN` (App access) and `X_OAUTH_BUNDLE` (X sign-in) show as
"Managed by Nest" with no buttons, and the add form refuses those names.

The card sits inside the Settings form: its buttons are `type="button"`, and
Enter in its fields saves the secret instead of submitting Settings. The value
field is uncontrolled and is cleared after a save. A malformed listing becomes
the card's error with Try again; it never takes the page down.

Personal (human-scope) secrets shared across an owner's agents are out of
scope, because each agent would need `allowOwnerHumanSecrets`, an authority
field only the System agent can set.

### NestSystem silent completion

The release-managed Codex bridge preserves interim progress and accepts empty replies
only after successful completion (`turn.completed`, exit `0`, no failure event) of
agent-only `message.created` updates—both JSON `orgops.pending.events` batches and
single simple-text agent messages unwrapped by OrgOps, verified against the engine
trigger event via `packages/orgops-client` (`GET /api/events/:id`). Human and mixed
batches still require replies; trigger-event lookup failures fail closed; runtime
failures remain failures. No OrgOps submodule or database change is required.

## Edit and regenerate prompts

Own human chat messages expose **Edit and regenerate** in their action bar (hover,
keyboard focus, or tap on mobile). An inline editor leaves the composer draft alone;
Cancel/Escape discards edits. Save and regenerate posts a new `message.created`
event with `revisionOf` and `inReplyTo` pointing to the original. Original messages
and responses remain visible; this is a follow-up in current context, not a rewind
or cancellation of running work. Attachments and original explicit agent recipients
are retained. Revised messages link back to the original. Structured action replies
and truncated messages cannot be edited this way. Archived/read-only chats hide it.

`POST /api/messages` accepts optional `revisionOf`. The API verifies that the source
is the signed-in human's message in this channel through the engine API, and checks
current posting and agent access. Revisions cannot override recipients or replyTo.
Each submission has an idempotency key; unchanged network retries reuse it. Editing
text creates a new send identity. No original event is mutated and no engine fork
or migration is required.
