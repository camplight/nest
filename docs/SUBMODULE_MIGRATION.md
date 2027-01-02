# OrgOps submodule migration

Nest now owns the product layer; `vendor/orgops` owns the execution engine.
The submodule initially pins `c78698d`, the engine revision used before Nest's
rebrand, to separate this restructuring from an upstream functionality upgrade.
There is no engine source patch queue or generated fork.

## Development

```sh
git clone --recurse-submodules https://github.com/camplight/nest.git
cd nest
npm ci
cp .env.example .env
npm run dev:all
```

For an existing checkout, run `npm run engine:install` before `npm ci`.
Do not edit `vendor/orgops`. Change Nest UI/API/client/launcher code for product
features. Contribute engine changes to OrgOps separately, then update the gitlink.
The parent npm lockfile locks the combined workspace dependency graph.

## Memory-only release backport: `cc8faa0` → `eb2e19d`

OrgOps #78 is based on the previously pinned engine revision, on upstream's
`hotfix/cc8faa0` release branch. It backports the memory protections from #76 and
bounds historical listing reads before loading payloads into JS. There are no
new migrations, dependency changes, voice features or #77 response semantics.
The submodule remains an untouched upstream commit, with no Nest patch queue.

Normal listings preserve event metadata and receipt delivery, but omit payloads
above 64 KiB or the page's 1 MiB UTF-8 budget. Runner receipt
polls allow complete inputs up to 1 MiB, return only a prefix fitting the budget
and acknowledge only that prefix. Omitted individual inputs are not actionable. Consumers must respect the explicit
`payloadTruncated` flag. The original database payloads are retained. Native CI
runs a synthetic 280 MiB retained-history fixture at a 256 MiB V8 heap budget;
the original cherry-picked read path OOMs and the backport passes. The full dump
endpoint is outside that listing budget.

The deployment controller still snapshots both databases and private config.
Install the release while the execution-pause marker remains present, verify API,
Google sign-in and protected demos, then explicitly resume and verify fresh runner
heartbeat, turn outcomes and API stability. Runner identity, workspaces, sessions,
Codex login and runtime skills are retained. No database cleanup is required.

## Interrupted activity compatibility

Nest consumes existing trusted lifecycle records through the human's engine HTTP
permissions. A later lifecycle can establish
that an older unclosed turn was interrupted, while its external effects remain
unknown. Nest displays that state and offers request review without replaying work.
OrgOps [#79](https://github.com/camplight/orgops/pull/79) exposes nullable `lastStartedAt` on agent list/detail reads as a
canonical restart boundary and is included in the reviewed `7406b6a` engine pin;
Nest accepts that metadata when supplied. No upstream source is patched. Missing restart evidence never becomes
an age-based interruption, and heartbeats are not execution ownership.

## Upstream upgrade: `f7c95b7` → `cc8faa0`

The untouched engine advances through OrgOps PRs #55, #56, #58 and #59. The parent
lockfile reflects upstream's move of `tsx` into API/runner runtime dependencies.
No Nest product migration, runner reassignment, credential rotation or installed
skill replacement is required.

The engine applies migrations `039`–`045` on startup. Migration `039` rebuilds the
agents table, combines existing stored instructions and soul content into one
`soul_contents` prompt, and drops `system_instructions` and `soul_path`. Existing
IDs, ownership, workspaces, runner assignment, skills and wrapped configuration
are retained. The previous runner already used inline soul content; this migration
does not import files from former soul paths. Nest's HTTP adapter keeps the
published `systemInstructions` field as an alias for the complete prompt, with
explicit `soulContents` authoritative when both are provided.

Before a production upgrade, stop the API and runner and snapshot both databases,
private environment and runtime volumes through the existing deployment flow.
Start the matching API/runner/UI image together, then verify login, personal-agent
creation and settings, management retries, chat targeting, connections and a
wrapped-agent turn. Rollback requires restoring the pre-upgrade engine database
alongside the previous image; the old engine cannot read the rebuilt agents table.
Keep runner identity files, Codex authentication, workspaces and runtime skills.

Usage reporting, channel invitation and copy/move/federation HTTP capabilities
come from upstream. No federation peers or channels are configured by the bump;
Nest's existing UI does not automatically gain upstream billing/federation pages.
The new default-system-agent seed remains opt-in and skips populated instances.

The Nest integration suite exercises the actual upgraded engine. A migration
fixture starts at schema `038`, runs the upstream migrator and verifies prompt
composition, preserved identities/membership/secrets/runtime configuration and
repeatability. Run `npm run test:engine` separately: upstream currently has known
skill-enumeration ordering and fixed-delay shell-status assertions; report any
failures rather than patching or excluding vendor tests. On macOS, a canonical
temporary directory (`TMPDIR=/private/tmp`) avoids `/var` symlink mismatches in
upstream file-upload tests.

Product unit/browser fixtures disable federation polling with its existing interval setting:
upstream currently leaves a poller alive after an embedded API database closes.
This avoids callbacks into disposed test databases; it does not change production
configuration or exclude any upstream federation tests.

The home dashboard summary (`GET /api/projects/dashboard`) lives in Nest's
project API. It aggregates product tasks only after the current human/project and
live engine channel access checks. It adds no engine endpoint, DB migration,
runner change or source overlay. Cost/operational issue data is explicitly
unavailable; private community previews use Nest's existing catalog API.

Connection activation uses the unchanged engine's `alwaysPreloadedSkills` field
so the next turn receives Nest's helper instructions. Upgrades add no migration
or engine patch. Existing owners must save at least one tool grant and use Renew
skill access to enable preloading; there is no automatic account consent or
credential rotation. Installed runtime skill copies remain untouched.

## Existing installations

The CLI refuses automatic upgrade of a legacy installation with the branding
migration and engine data; complete this one-time offline migration first.
Subsequent CLI backups include the product directory.

Do not deploy this layout over the old image without preparing the host:

1. Initialize recursive submodules in the source checkout and build the new image.
2. Add the `nest-product` volume from `deploy/compose.yaml`. It must mount at
   `/app/.nest-product`. Keep the engine, files, runner ID and Codex volumes unchanged.
3. Stop the Nest API and runner. Back up the current image reference, Compose
   files, environment and persistent volumes. Backups contain credentials; keep
   them private.
4. Run the migration with the new image/tools while services are stopped:

   ```sh
   node --import tsx scripts/migrate-product-data.ts \
     .nest-data/nest.sqlite .nest-product/nest.sqlite
   # Inspect the dry-run result, then use a new private backup directory:
   node --import tsx scripts/migrate-product-data.ts \
     .nest-data/nest.sqlite .nest-product/nest.sqlite \
     --apply --services-stopped /path/to/private/backup
   ```

5. Start the new image and check `/health`, login, `/api/branding`, both UIs,
   WebSocket messaging, runner heartbeat and a wrapped-agent turn. Existing human
   sessions expire on restart as before; sign in again.
6. If startup fails, stop services and restore both database snapshots and the
   previous image. Workspaces and uploads keep their existing volumes. Database
   writes during a failed startup window are discarded on rollback.

The migration copies branding only when no product branding exists, preserves
engine resource IDs and stored workspace paths, and makes wrapped commands
compatible with upstream environment names. No engine DB is read by Nest's API.
Existing `.nest-data/...` workspace paths resolve through a compatibility link.
Copy any custom skills previously installed in `/app/skills` into
`/app/.nest-data/engine/skills` before starting agents; built-in skills are seeded
from the pinned engine. Review any other relative workspace paths and convert
them to absolute paths before migration.
For an ordinary fresh install, no migration is needed.

The repository host controller source in `deploy/devops/` supports submodule
initialization and both DB snapshots. Install that controller and the Compose
volume update through the existing operator SSH connection before enabling its
new deployment flow. The already-running host controller is not automatically
changed by a repository update. Record each instance's migration in its private
operations history, not in this repository.

## Upgrade OrgOps deliberately

```sh
git -C vendor/orgops fetch origin
git -C vendor/orgops checkout <reviewed-commit>
npm install
npm test
npm run test:engine
npm run lint
npm run build
git add vendor/orgops package-lock.json
```

Review schema changes before upgrading the engine. Keep secrets out of commits.
GitHub Actions checks out recursive submodules. Nest CLI install/upgrade also
initializes them. `git archive` alone does not include submodule contents; use a
recursive checkout to build an image or release.

Existing Git history is preserved for auditability. This change replaces source
ownership; it does not rewrite history or change GitHub fork-network metadata.

## Validation at the initial pin

Product integration tests cover actual upstream HTTP authentication, owner access,
separate branding persistence, binary uploads, WebSocket authorization/messaging,
and migrated wrapped-command execution. The Docker image has been smoke-tested
with both UIs, login, branding and a registered runner. The CLI build and smoke
suite run separately.

The pinned engine suite is not entirely green: five process API tests create a
process for an absent `test-agent` and receive 403 rather than their expected 201
on Linux and macOS. macOS also shows a shell-status timing failure. These tests
run directly against untouched OrgOps, without Nest's gateway. Track/fix them
upstream before treating an engine upgrade as fully verified; do not suppress
or rewrite vendor tests in Nest.

## Upstream update — 2026-10-09

The previous pin was `f87d7c9a0a21066baf23ee8bd55aa54573c84ae6`, advancing
three commits from the initial pin. It includes upstream test fixes (#41),
turn-failure rendering in upstream's user UI (#42), and multi-root skills,
human-scoped secrets and delegated private ownership (#43). Nest keeps its own
UI, so upstream UI changes are not automatically adopted.

Engine migration `036_agent_skill_roots_and_owner_secrets.sql` adds two agent
columns with defaults `[]` and disabled secret delegation. Existing launcher
configuration explicitly sets the engine project root. No dependency manifests
changed upstream; reconciling the parent npm lockfile produced no changes.

Nest's 41 integration/unit tests, workspace type checks, both UI builds and
Projects/Community browser suites pass. The upstream engine
suite initially passed 189/193 tests on macOS. A single-worker rerun of the three
failing files resolved both shell environment timeouts, leaving two failures:

- `packages/skills/src/index.test.ts:134` assumes directory enumeration returns
  `only-a` before `dup`; this filesystem returns the reverse order.
- `apps/agent-runner/src/runner.test.ts:2709` still reports a short-lived process
  running at its fixed-delay assertion, matching the previously recorded macOS
  failure.

No vendor code or tests have been patched or suppressed. Rollout uses the existing
controller to back up both databases and restore the previous image and databases
if health checks fail.


## Google Workspace authentication upgrade

The new pin is `59fe050772ea2cac9df06e2028c4bb74882d83be`.
OrgOps PR #44 adds migration `037_google_identity.sql` with identity and sign-in
settings tables. Existing humans/passwords are preserved and Google sign-in starts
disabled. The dependency adds Google's authentication SDK; the parent lockfile is
reconciled. Nest adds login/admin interfaces without editing engine source.

Configure secrets only in the private server environment and enable the domain
through the owner's **Sign-in** screen after rollout. Deployment snapshots both
databases before engine migrations run. Keep the local owner login available.
See [Google Workspace setup](GOOGLE_WORKSPACE.md). The focused upstream API,
authentication and WebSocket suite passes 96 tests. The full upstream suite passes
205/207 on macOS with the same two known failures listed above.

The final pin uses the merged PR #44 commit, rather than its pre-merge branch tip.
Its intervening upstream changes add sensitive-message event handling and upstream
JSON-render/secret-input UI support. Nest still builds its own UI, so those upstream
UI components are not automatically exposed here. Nest's chats now render the
secret-input form themselves (see SPEC, Chat on assistant-ui); JSON-render cards
are still not rendered. Sensitive-message reveal requires
a local password; Google-only accounts do not have one. No additional database
migration is introduced by those intervening changes.

Validation against the merged pin on 2026-10-12: Nest's 43 product tests pass.
`npm run test:engine` passes 206/208 tests, retaining only the two recorded macOS
failures (shell-status timing and skill-directory enumeration).

## Upstream update — project-first onboarding

Pin `0b383c5507218ee78f8bc99b3d6184eb019ad1cc` advances three merged commits beyond PR #44:
dependency remediation, upstream admin styling, and HUMAN channel participants
in agent tools (#48). No migrations were added. The parent lockfile reconciles
the runner's Vitest dependency; upstream admin styling remains upstream-owned.
PR #49's Google membership migration is not merged and is not included.

Validation: 43 Nest tests, full type checks, both UI builds and all four browser
suites pass. Engine tests pass 209/211 on macOS; only the previously recorded
shell-status fixed-delay assertion and skill-directory ordering assertion fail.
No vendor files were edited.

## Personal-agent onboarding dependency update

The reviewed pin `3e3ed36` includes merged OrgOps PR #49. Migration `038` repairs
Google memberships to use the engine's HUMAN/username representation; new Google
logins receive valid team membership. Nest tests assert that membership after
OAuth. No dependency manifests changed and the parent lockfile remains unchanged.

Composio PR #50 was subsequently closed; it must not be merged or added to the
submodule as a release dependency. Connections will move to a Nest adapter and
instance skill layer. The Nest adapter below replaces the compatibility probe without upgrading core.
Candidate-core browser tests were historical prototype validation. Rollout still snapshots both product and engine DBs.

Validation of `3e3ed36`: 52 Nest product tests pass, full workspace/script typechecks
and both UI builds pass. The unchanged engine suite passes 210/212 on macOS;
only the previously documented process-status timing and skill-directory ordering
assertions fail. No vendor source or tests are patched or suppressed.

## Model selection overlay

Nest's model catalog/default and selectors use the existing model registry and
agent HTTP endpoints at the unchanged `3e3ed36` pin. No engine source changes or
migrations are needed. Preserve existing model registry rows during rollout,
register the desired new model separately, and configure
`NEST_DEFAULT_AGENT_MODEL_ID` in the private environment. Follow normal dual-DB
snapshot and rollback procedures. Existing agents are not bulk rewritten.

## Personal agents in the team directory

Personal-agent creation and connected-account controls now live under Agents.
The existing onboarding endpoints, reservation IDs and engine ownership checks
are unchanged. Old setup/OAuth return links redirect to the owning agent's
settings, so existing connection callback configuration needs no migration.
No upstream pin change, schema migration or bulk agent update is required.

## Lightweight setup navigation and settings

The Nest API adds authenticated `/api/onboarding/summary` and
`/api/onboarding/connections` read endpoints. These reuse the existing product
setup mappings; the later connection adapter reads local Nest configuration. No database migration, engine
pin change or provider configuration is required. Deploy UI and API together;
private setup recovery and existing OAuth return paths remain compatible.

## Nest-owned connections

The pin remains `3e3ed36`. Product migration `005_integrations.sql` adds connection
mappings, exact tool grants and hashed skill capabilities. No engine migration or
source patch is required. The bundled Nest skill is seeded into writable runtime
skills only if absent; existing copies are preserved. External engines need an
explicit skill installation. Provider service configuration is stripped from both
engine child processes. Configure the Nest API and remote-runner product URL as
explained in [PERSONAL_AGENTS.md](PERSONAL_AGENTS.md).

There is no automatic migration from the abandoned core Composio prototype or
its service-key skill. Deploy UI and API together, preserve private agent secrets
and existing skill roots, and snapshot both databases before product migration.
Do not advertise live connectivity until OAuth, model execution and revocation
have been verified with an owner-authorized test account. Runtime isolation and
mention delivery remain outside this adapter change.

## Nest selected mention delivery

The engine remains pinned to `3e3ed36`. Nest now uses the existing event ID,
idempotency key and `payload.targetAgentName` API fields for selected mention
routing. Product migration `006_mentions.sql` adds send-intent hashes, planned
engine event IDs, delivery confirmations and human notification read state.
No message text or attachments are duplicated into product storage and no engine
migration, core mention parser or source patch is introduced.

Deploy the user UI and Nest API together. Snapshot both databases using the
existing operator deployment flow before applying the product migration. Preserve
existing channels, runtime skills, connected-account configuration and private
agent secrets. Native API/WS clients keep their original event semantics;
notifications are generated for selected human mentions submitted through Nest.
The generic skill private-context restriction and deployment isolation policy do
not change.

## Personal connection skill lifecycle compatibility

The runner creates a PUBLIC `agent.lifecycle.<name>` GROUP by default. Nest's
connection activation uses the existing human-authenticated channel PATCH API to
make the canonical channel private and owner-owned before issuing credentials.
Every skill call checks its privacy, membership and sharing alongside the single
owner-only conversation. Lifecycle names alone are not authorization markers.
This is a Nest adapter change: no engine source, pin, DB migration, or runner
assignment changes. Existing agents apply it when their owner clicks Enable/Renew.

## Larger connection grants

The Nest UI and API now allow up to 2,000 exact actions per connected account.
Large selections validate against provider catalog pages rather than individual
schema lookups. Grant requests alone receive a 512 KB body bound. Existing saved
grants, private-context checks, credentials and runtime skills remain unchanged;
no migration or OrgOps update is needed. Give all remains an explicit snapshot of
currently available actions, without future-tool permission. Deploy UI and API together.

## Nest-owned personal-assistant requests

Product migration `007_agent_requests.sql` introduces opt-in assistant profiles
and human-reviewed work requests. OrgOps remains at `3e3ed36`; Nest uses existing
human-authenticated agent/channel/event APIs and the engine's targeting and
idempotency fields. A shared Nest profile does not change engine agent visibility
or subscriptions. The same private-context HTTP validator is used by connected
account calls and owner-approved request dispatch.

Deploy the Nest API and UI together with the usual snapshots of both databases.
Existing agents, personal mappings, private chats, tool grants, runner assignments
and runtime skill copies are preserved. All profiles start unpublished. Owners
must explicitly describe and enable teammate requests. No Composio configuration
or new runtime skill is required; existing connected accounts keep their current
permissions. Follow [AGENT_REQUESTS.md](AGENT_REQUESTS.md) for release verification.

## Community consolidation

Community presents one reusable skill artifact and one navigation entry. Existing
API category metadata, immutable package versions, hashes and publishing tokens
are preserved. No product migration, engine pin change, skill installation or
runtime change is required. Workflows are skill instructions; future recurring-run
controls can adapt OrgOps's existing targeted scheduled triggers through HTTP.

## NestSystem agent creation

Nest's launcher now migrates a recognized legacy NestSystem bridge recipe to the
release-owned `/app/deploy/nestsystem-bridge.mjs` path through authenticated engine
HTTP. This requires the existing explicit management name/ID allowlist. It backs
up the old configuration privately and preserves sessions, credentials, runtime
directories and other agents. No engine schema/source/pin change is needed.
Custom recipes are reported for operator review. Google availability recovery and
the native provider-preservation activation check are also Nest-owned changes.
The upstream event-search amplification fix is a separate dependency tracked in
ROADMAP.md, not included in this change.
Native paused-runner activation can ship the product changes while that dependency
is pending; the configuration marker survives upgrades and explicit restarts.
The watchdog also respects the marker while continuing API observation/recovery;
installing the reviewed host watchdog is necessary to apply that follow-up.

The NestSystem progress fix uses the pinned engine's existing `agent.turn.phase`
HTTP/WS event and runner credential. No engine source, pin, database migration,
new permission or Codex authentication change is needed. Deploy the product UI and
`packages/orgops-client/src/wrapped-progress.mjs` together, then verify the
release-owned NestSystem runtime command following
[AGENT_MANAGEMENT.md](AGENT_MANAGEMENT.md). The launcher backs up and migrates recognized pinned recipes; custom recipes
require operator review. Preserve
session mappings, login, workspaces and other agent bridges. Verify a long turn
shows a progress line before completion and produces one final reply; transport
failure must still permit the existing final-response path.

The permanent Nest management adapter uses existing agent/event/channel/model/runner
HTTP APIs at the unchanged engine pin. No database migration is required. Deployment
alone does not grant management permission. The operator must pin the existing
manager ID in the private environment; recognized recipes then migrate to the
release-owned bridge, preserving Codex sessions/login and other agents.
Back up the environment and previous bridge as well as both databases. Follow
[AGENT_MANAGEMENT.md](AGENT_MANAGEMENT.md) for installation and revocation.
The owner-scoped exact-name lookup for later retries uses the same existing agent
HTTP endpoint. It needs only the updated Nest API and helper skill in the image;
no engine bump, database migration or further bridge/configuration edit is needed.

## Simple project creation and initial team

The optional creation-time people/agent selection uses unchanged OrgOps humans,
agents, channel and subscription HTTP APIs under the signed-in human's credentials.
Nest stores only the requested team in its existing creation reservation, not an
engine membership mirror. Product migration `008_project_collaboration.sql` adds
a private/team visibility policy. Existing records and legacy request bodies remain
private; the new form explicitly creates team projects. Current subscribed humans
with post access can open team projects; public visibility/read-only shares alone
do not grant access. Historical task mutations remain owner-only.

Normal project navigation is Chat/Files/Members; historical task URLs and records
are retained. No engine bump, runner change or credential installation is required.
Snapshot both databases before deployment; the additive migration changes only
Nest product storage and does not read or modify engine state.

## Human project access requests

Product migration `011_project_access_requests.sql` adds Nest-owned pending,
approving, approved and denied request history plus audit events. Deploy the API
and user UI together after snapshotting both databases. The migration is additive:
it does not change the OrgOps pin/schema, copy engine membership, install runtime
credentials or alter existing projects, participants, runner assignments,
workspaces, connected accounts or skill copies.

Requesters use only their existing human session and receive metadata-free state.
Owners list and decide requests only while their existing OrgOps session can manage
and post to the active project channel. Approval subscribes the current HUMAN
username through OrgOps HTTP, confirms membership, then converts a legacy private
project to team policy. Denial performs no engine write. Removal unsubscribes and
confirms absence; the project remains team-enabled and the human can request again.
Personal connected-account audiences and grants remain unchanged.

Retries preserve the request UUID and reconcile lost subscription/unsubscription
responses before committing product state. An `approving` row is intentionally
visible for owner retry rather than claiming success. Existing HUMAN membership
continues to be the authorization source; Nest stores request/audit workflow only.
No service token, engine DB access, submodule patch or operator backfill is needed.
After rollout, verify a disposable two-human journey: metadata-free gate, uncertain
submission retry without duplication, denial, approval and live project access,
then owner removal and renewed gate. Run browser fixtures in CI or a bounded runner,
not alongside the live production APIs/agents.

## Owner-requested project invitations

The management adapter adds minimal roster lookup and channel subscription through
existing OrgOps HTTP endpoints. No submodule pin/source, database migration or new
runtime credential is needed beyond PR35's existing product migration008. Deploy
the updated Nest API, management helper/skill and bridge instructions together.
Verify the release-owned NestSystem runtime command following
[operator installation](AGENT_MANAGEMENT.md#operator-installation). Signed request-bound credentials stay compatible. The management
skill adds `project-members` and `invite`; invitations require the current project's
human owner and preserve existing private-project history and account grants.

## Chat-first project entry and editable metadata

This stacked follow-up adds no migration or engine pin/source change. New entry
uses the existing durable project creation and message delivery APIs; settings
update only existing Nest product name/description fields with compare-and-swap.
Original creation reservations remain authoritative across renames, and old
submitted name-form drafts retain recovery. The parent creation PR's migration008
still applies when deploying both. Preserve both databases and runtime credentials
through the normal deployment process. AI naming reuses the enabled default model
(or NEST_PROJECT_NAMING_MODEL_ID) and provider key from the API environment or the
configured system agent’s encrypted engine environment over HTTP. No new secret
is required when that source is configured. Source-agent owner-human delegation
must be disabled. Provider failure preserves fallback metadata. No worker process
or migration is introduced; @orgops/llm is an existing workspace dependency.


## Frictionless workspace refinement

Deploy UI and API together. Creation roster gains a pinned personal-agent suggestion; message targeting uses the existing upstream target field. New product invitation and inline metadata controls use current engine HTTP authorization. No migration beyond parent008, engine source/pin change, runtime skill installation, or provider grant is required. Personal connection context validation is intentionally unchanged, so project subscription pauses connected skills. Normal project navigation removes Members; old links open chat with contextual membership available. Preserve both databases and runtime credentials normally.


## Local draft and resume compatibility

This UI-only follow-up requires no API/DB/engine change. Fresh creation drafts migrate lazily from owner-bound session storage to an owner-scoped local key; legacy submitted name-form recovery is unchanged. Conversation draft text, selected mentions, confirmed upload references and stable send identity persist on the current device. Pending local file objects do not. Signing out clears that owner's local drafts and recent project reference. No automatic send, credential storage or server migration is introduced.


## Project kickoff and connection suggestions

No engine source/pin, product migration, runtime credential or agent instruction update is required. New automatic project channels carry response guidance in existing metadata consumed by native channel context; existing channels are untouched. The optional UI connects through current provider/catalog/link APIs and requires the existing instance integration configuration. Personal account grants and private-context checks do not change. Return-from-authorization routing uses an owner-bound tab marker plus current project access; provider state is always fetched through existing APIs.

## Explicit project connection audiences

Product migration009 adds owner-approved project audience snapshots. No engine
source/pin, runner credential or provider grant changes. Deploy API/UI together
with both database snapshots. Existing tokens and grants remain valid only in
eligible contexts; existing project subscriptions need explicit owner approval in
Connected apps. Assistant requests remain private-only. Runtime skill copies are
preserved by installation; operators may refresh the bundled nest-connections
instructions through normal skill distribution, but endpoint enforcement and the
new UI do not require a runtime helper update.


Connected apps support any number of unshared, active owner-only conversations alongside explicitly approved projects. Every subscribed conversation must still pass the owner/privacy checks or project roster approval; archived or unsafe subscriptions pause access. The credential remains bound to its original private conversation, which must still exist. Assistant request dispatch retains its separate single-private-conversation boundary. No additional migration or engine change is required.

## Authenticated demo hosting

No engine source/pin change or database migration is needed. Install the updated
host controller before deploying: the old anonymous demo byte check would roll
back the protected release. Update persistent publishing helpers from
`deploy/demos/publish.mjs`. See [rollout prerequisites](../deploy/demos/README.md).

The demo login-return enhancement adds no migration or engine changes. The controller and publisher still receive 401 for non-HTML checks, so the authenticated-demo controller requires no additional installation for this enhancement.

## Default trusted collaboration

Nest uses the existing engine direct-channel and subscription APIs for registered
personal agents. Owner presence and audience approvals no longer control connected
tools; account/tool ownership and revocation remain enforced. Historical token
channel_id and approval records are retained but not consulted for access.
Request mutations retire with 410; participant-only history remains. No pending
work is automatically executed or released. The engine pin and migration history
are unchanged. Published artifacts are indexed from the existing demo root;
no republish or new registry is required. See [Trust model](TRUST_MODEL.md).

## Demo artifact preview

The chat-side demo preview uses existing authenticated demo routes and normal
message drafts. Nest demo responses now include a file revision ETag for lightweight
HEAD polling; no engine change, new grant, DB migration or
publisher replacement is required.

## Optional Canvas card tools

This user UI integration leaves the OrgOps pin, engine API and databases
unchanged. A companion host can serve a trusted same-origin panel and
`GET /api/canvas-tools/:canvasId` following the
[card tools contract](SPEC.md#optional-canvas-card-tools).
Set `VITE_CANVAS_TOOL_PATH` only for that host's user UI build.
Rebuild without the setting to disable the integration. Canvas layouts
and chats remain usable without the companion.

The [local factory example](../tools/nest-factory/README.md) reuses the
installed checkout and pinned engine. Run its setup and tests separately
from `tools/nest-factory`. It lives outside the npm workspaces and Docker
build context.

## Chat on assistant-ui

No engine pin change and no engine source change. Quote replies use the engine's existing `message.created` field `payload.inReplyTo` (the message.created shape in `vendor/orgops/packages/schemas/src/event-shapes.ts`); Nest writes it from the optional `replyTo` of `POST /api/messages` and never sets `parentEventId`. Reply targets and detached deep-link events are read through the existing `GET /api/events/:id` access check. The working row reads agent `desiredState` and `updatedAt` from the existing agents API.

The chat change adds no product DB migration. The combined release includes migration010 from durable project naming. Browser drafts gain an optional `replyTo`, and drafts saved before it still load.

New user UI dependencies: the assistant-ui packages (with zod 4 and `assistant-cloud` pulled in transitively) and Tailwind v4 in the user UI only, while the admin UI stays on Tailwind 3.4. The Tailwind oxide and lightningcss native bindings are pinned per platform. Rebuild the image from a recursive checkout. No operator action, credential or runner change is required.

Upstream OrgOps improvement: `/api/events` pages by a strict `before` timestamp with no tie-breaker (for example a `beforeId`), so events that share the oldest millisecond of a page could be skipped. `chat/history.ts` therefore makes an extra boundary request for that millisecond (up to `BOUNDARY_LIMIT`, 500 rows) to page gap-free by `createdAt`. That still loses rows when more than 500 events of one query family share one millisecond (a synthetic check with 600 rows at one millisecond and a page size of 30 lost 95). A tie-breaker in the engine API would remove both the extra request and that limit.

## First-visit visual tour

UI-only orientation; no engine changes, API routes, credentials or database
migration. Per-user/browser completion uses versioned localStorage. Existing
users can also take or replay the tour from the workspace header.

## Durable project naming

Product migration010 adds a reference-only naming queue. Deploy Nest API/UI together
with normal snapshots of both databases; no engine pin/source or agent instructions
change. The API worker needs `NEST_RUNNER_TOKEN`, an enabled naming/default model,
and the existing provider-key source (see SPEC). A system agent supplying the key
does not need to be online. Older browser `suggest-details` calls remain accepted
but no longer execute inference. Existing manual/AI naming audit entries suppress
renaming. No historical job backfill is run. Preserve the product volume so pending
jobs survive restarts; multiple processes must share the same SQLite database.

## Production resource guardrails

The resource-budget/watchdog change has no engine pin, source or schema change.
Keep all volumes, runner IDs, workspaces, Codex logins and private credentials.
Limits apply only when the operator updates host Compose and recreates Nest;
watchdog source requires separate root-owned systemd installation. Schedule that
recreation because active work and human sessions may be interrupted. Follow the
normal two-database/runtime snapshot procedure and preserve the previous host
Compose files. The watchdog shares the existing deployment lock and does not
change the controller's image/database rollback behavior. See the operator
instructions in `deploy/devops/README.md` before enabling it.


## Native hosting preparation

NestSystem's executable-entry check resolves the stable `/app` symlink to the
release path before comparing module identity. The native installer checks the
real entrypoint with empty input before opening traffic. This is a Nest bridge
fix with no engine pin, schema, saved session or credential change. Previously
acknowledged requests without replies require review; deployment does not replay
them or invent successful outcomes.

Native setup reuses Nest's CLI and existing `scripts/start-stack.ts` /
`scripts/start-orgops.ts` entrypoints, without changing the submodule. Pinned runtime versions, Linux
server units, Caddy configuration and `scripts/install-host.sh` live in Nest. See
[the native runbook](../deploy/native/README.md) for preservation of both SQLite
stores, runner identity, Codex auth/workspaces, private deployment credentials,
TLS state and the explicit same-version Docker import/recovery procedure.
Application installation and rollback do not replace the restricted controller.
Controller, activation guards, and systemd reconciliation hook provisioning are
separate from application installation (`deploy/devops/install-controller.sh`).
Protocol v2 is enabled only by that installer's root-owned policy plus an
authorized v2 deploy key; this migration does neither.

Native units pin engine and file roots to persistent absolute paths. Nest repairs
its generated compatibility symlinks atomically when releases move; existing real
directories and upstream source are retained.

### Voice/realtime engine upgrade

The update from deployed `eb2e19d` to upstream main `7406b6a` includes
voice/realtime, the reviewed byte-budget compatibility fix in OrgOps #80,
restart metadata from #79, merged security changes and #82's realtime maintenance
environment fix, runner socket delivery, private-invite ownership, billing price
upserts and response/late-event fixes from #86/#89. The vendor tree remains untouched.
Migrations `046`–`050` add publications, file-backed event payload metadata,
a lifecycle lookup index and invite ownership.
Preserve the entire engine data directory, not just its SQLite file, for recovery.
The existing upgrade fixture checks identities, instructions, private membership,
secrets and wrapped configuration across all migrations. The release gate also
checks large file-backed inputs and bounded reads at the production heap budget.

Nest provisions the optional local LiveKit SFU through its native installer and
systemd units. `--enable-livekit` (or private `NEST_ENABLE_LIVEKIT=1`) generates
credentials once, stores them in `/etc/nest/runtime.env` and reuses them on
upgrades. Configuration/units/release pointers and both stopped databases are
restored on activation failure. No provider credentials, agent settings or Nest
product schemas change. See [native voice operations](../deploy/native/README.md#voice-service).
Nest's lazy-loaded Huddle UI now consumes the existing voice config/join APIs
through its authenticated gateway and emits upstream voice lifecycle events.
It uses the existing LiveKit service without changing engine source, models,
credentials, migrations or runner assignment. Browser session cleanup and
presentation live in `apps/user-ui/src/huddle`; OrgOps still owns voice execution,
authorization and transcripts. Human-only calls have no automatic transcription;
voice agents need a supported realtime model and provider credentials.

The security update preserves identities and existing workspaces but restricts
instance administration to the bootstrap owner/global runner. Ordinary members
receive generated workspace paths for new agents and cannot configure host
runtimes or browse workspaces outside the managed root. Nest must use returned
workspace paths and preserve engine authorization. Password sessions now expire;
uploads are served inertly and WebSocket events are filtered by current access.
The parent dependency override retains upstream's patched Undici version.
Personal onboarding accepts the returned workspace only for its reserved agent,
using a prompt reservation marker when the engine generates a member path. Its
initial identity/path binding is atomic and survives lost responses; established
setups keep their previous paths. No product migration or existing prompt rewrite
is required. Profile changes must adopt the engine's rotated session cookie.

OrgOps #86 stops format exhaustion from publishing a conversational error that
wakes other agents. #89 suppresses duplicate SYNC process notifications during
turn injection and gives late events a separate bounded continuation budget.
Native release gates include the actual upstream response/injection/socket
regressions. Legitimate agent-to-agent messages and ASYNC completion remain
supported. Existing fallback messages/unknown outcomes are retained, not rewritten
or replayed; rollout alone does not prove that every possible loop is eliminated.

## Dashboard live activity

No engine pin/source or DB migration. The product adapter reads existing scoped
agent.turn lifecycle events, agents and channels through human HTTP credentials.
Deploy UI/API together. No active agents, tasks or processes are modified.
## Live model picker

No engine pin/source or database migration change. Uses the existing agent read,
settings PATCH and runner-authenticated `/api/secrets/env` boundary. The model
probe needs `NEST_RUNNER_TOKEN` (or injected connection engine token) and an
OpenRouter key resolved for the target agent; missing credentials fail explicitly.
Catalog outage does not block existing configured-model changes. Deploy UI/API
together. No real agent models or registry defaults are changed by installation.

## Agent conversation navigation

The user sidebar groups private, unshared one-human/one-agent conversations under
each agent, excluding project channels. Agent clicks resume the last visited
non-archived conversation (stored per human/browser) or open the engine's direct
chat. New chat uses a named private channel and existing membership APIs, allowing
separate conversations without changing direct-chat deduplication. Existing
channel links remain valid. The agent workspace separates Chat, Settings and
Connected apps; model selection and instructions live inside Advanced settings.
No ownership or tool-grant rules change.

## Model value picker and GLM default

Agent names are plain text in user settings. The redundant configured-model
dropdown is removed; the OpenRouter picker is the single native-model control.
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

### November upstream synchronization

The pin advances from `7406b6a` to upstream main `e64fc064` without vendor
source changes. This brings OrgOps #74 (explicit human/agent roles and
ownership/path checks), #90 (persist Slack intake before acknowledgement),
#91/#92 (reasoning styles, channel billing and isolated price refresh), and
#93 (bounded visible summaries for human tool-only turns).

Engine migrations 051–053 add agent roles, human roles and reasoning style.
Existing agents default to STANDARD except the upstream agent named `system`;
the earliest human becomes OWNER and other humans default to MEMBER. Existing
agents default to the DO reasoning style. Nest does not promote additional
identities or change configured credentials/models during synchronization.
Keep the normal stopped-database snapshots and persistent engine files; activation
failure restores the previous release/database pair. No Nest product migration
or new Nest settings UI is introduced. Native CI includes the upstream role,
billing, path-access and LLM tests in addition to existing turn-executor coverage.

Delegated creation now sends the configured manager identity with the runner
credential and requires that agent to have an operator-granted SYSTEM role.
The helper returns a clear 403 when the role is absent or revoked. This sync
does not grant roles automatically; an instance owner/admin must grant the
manager role explicitly if delegated creation should remain enabled. Existing
request-bound capabilities and project-owner invitation checks remain in force.

## Deployment capacity and rollback recovery

No engine pin, schema, credentials or runtime paths change for deployment storage
safety. Install the updated host controller to activate pre-download space checks;
the installer independently checks extraction and paired snapshot headroom. Old
immutable release directories are retained according to the documented native
policy; data backups remain untouched. Rollback health failure no longer skips
watchdog restoration. Partial DB/configuration restoration requires operator
recovery before any automatic restart; preserve the recovery marker until the
matching DB/release pair is restored. After cutoff the installer does not
restore the previous DB pair, including on the legacy native controller path.
Use the [native operator recovery procedure](../deploy/native/README.md#existing-native-controller-failure-after-activation)
for a failed post-cutoff check. A failed first install or Docker import can
roll back even when no native service units have been installed yet, provided
systemd confirms that no native unit is active.

### Image rejection and reply recovery

Advance from `5986761` to merged upstream `0837472` (#99, #103–#106). This fixes silent failures when a text-only provider rejects image context, malformed final replies and shell lifecycle wakeups. Migration 054 adds nullable compatible reasoning effort without changing existing configured models or credentials. The native gate includes the exact image-rejection regressions. Later upstream scheduling and dependency upgrades are outside this targeted recovery.

### Turn cancellation and reliable schedules

Advance from `0837472` to merged upstream `91ef1e8` (#100, #102, #107–#110, #114, #115).
This adds channel-scoped turn cancellation, which Nest's composer Stop uses:
`POST /api/agents/:name/turns/cancel`, the `agent.turn.cancel_requested` event, and
`cancelled: true` on `agent.turn.completed`. It also adds receipt acknowledgement with
retries, recurring schedules, Gemini models, runner restart resilience and bounded
event-shape arrays. Engine migrations 055–057 are additive: two columns, a schedules
table and indexes. 057 rebuilds a partial index on `events`. They run when the engine
starts, inside the deployment's database snapshot window. There is no product migration.

Upstream moved `@orgops/schemas` and the runner to zod 4, and upgraded
`@hono/node-server` to 2.x. It also added `cron-parser`, `luxon` and Google's AI SDK.
The upstream API imports `zod` without declaring it, so in this workspace it resolves
Nest's hoisted zod 3. That version covers everything the API uses, and `test:engine`
runs the upstream suites on this dependency tree. Declaring zod in upstream
`apps/api` would remove this reliance.

### Policies, notifications and event retention

Advance from `91ef1e8` to merged upstream `d0ce95f` (#116, #118, #120, #122–#126). This adds per-agent tool,
shell-environment and model-router policies, ACP, Bedrock, a federated marketplace, meetings, per-subscription
notification modes and a top-bar notifications bell in the upstream user UI. It also fixes Slack outbound delivery
and thinking status, and only broadcasts `process.output` when `wakeOnOutput` wakes the agent. Engine migrations
058–062 add columns and indexes only. They run when the engine starts, inside the deployment's database snapshot window.
There is no product migration and no new dependency for the workspaces Nest installs (upstream's `tar` 8 is in
`opscli` only).

Event retention is new and on by default. Once a day the engine archives telemetry and activity events (`tool.*`
started/executed, `process.*`, `agent.turn.phase`, `telemetry.*`, `wrapper.*`) older than `ORGOPS_EVENT_RETENTION_DAYS`
(default 30; `0` turns it off) to gzipped JSONL under `<engine data dir>/archives/events`
(`ORGOPS_EVENT_RETENTION_ARCHIVE_DIR` overrides it), then deletes them. Messages and failures are kept. A chat older
than the window keeps its messages but loses its tool activity, so its "Apps here" counts and turn Details shrink.

### Canvas schedules on engine recurring schedules

No new engine pin: this uses the recurring schedules already in `d0ce95f` (added by the
`91ef1e8` advance, engine migration 056). Canvas schedules no longer have a Nest
scheduler. A repeating canvas schedule is an engine recurring schedule, created,
listed, changed and deleted through `/api/schedules` by `packages/orgops-client`
(`orgops.schedules` with the person's session, `service.schedules` and
`service.patchSchedule` with the service token for the flows tick's access pauses),
and the engine's recurring scheduler posts its runs. Agents' own recurring schedules
appear on the canvas the same way. A one-off is a single delayed
`agent.scheduled.trigger` posted by Switchyard. Nest reads no engine database.

Product migration `021_drop_schedules.sql` drops `product_schedule_runs` and
`product_schedules`. Their schedules are not moved to the engine; each run they had
already booked is queued in `product_schedule_cancels`, and the first flows tick with a
usable service agent deletes those engine events through `DELETE /api/events/:id`.
Migration 021 runs when the Nest API opens the product database, like every product
migration; snapshot both databases first, as for any upgrade.

### Wrapped-turn cancellation and TypeScript 5.9

Advance from `d0ce95f` to merged upstream `137bfa9` (#128–#134). This lets the ACP
harness and other wrapped agents, and detached child sessions, honor turn
cancellation, adds the opscli cross-platform upgrade, and takes Renovate dependency
updates. There is no new engine migration. Upstream code now uses TypeScript 5.7+
typed-array generics, so Nest moves to TypeScript 5.9.3 to match upstream's lockfile.

The Nest launcher sets OrgOps' retention default of 30 days explicitly. Operators
change it with `NEST_EVENT_RETENTION_DAYS` (`0` disables) and move archives with
`NEST_EVENT_RETENTION_ARCHIVE_DIR`. The launcher copies upstream `skills/` only into
a new skills directory, so existing instances keep their current copy of the
upstream Slack skill and do not get the new `meeting-agent` skill.

### Persistent sign-in sessions and live reply drafts

Advance from `137bfa9` to merged upstream `b5cebf5` (#135, #136).

**Sessions (#135).** Human sessions move from API memory to
the engine table `human_sessions` (engine migration 063, additive), which stores only
a SHA-256 of the cookie value. Signed-in people stay signed in across engine
restarts and deploys. A session renews while in use and ends after 7 days without
use or 30 days after sign-in. The old fixed limit was 8 hours. Operators change these
limits with `NEST_SESSION_IDLE_TIMEOUT_HOURS` and `NEST_SESSION_MAX_AGE_HOURS`. Nest
needs no code change, because `packages/orgops-client` already renames
`orgops_session` to `nest_session` and passes the cookie's Max-Age through. The first
deploy still signs everyone out once, because sessions held in memory are not migrated.

**Live reply drafts (#136).** A runner can stream an agent's reply while the model
writes it. The engine relays each snapshot as a transient `reply_draft` WebSocket
message on the channel topic, and never stores it. Streaming is opt-in per agent:
engine migration 064 adds `agents.stream_replies`, default off. Nest's chat and
the `streamReplies` switch in agent settings (Nest #125) consume this. The Nest
`/ws` proxy forwards the messages unchanged, and the runner's draft socket
`/api/runners/:id/ws` is already proxied. Drafts carry an `attempt` field that
Nest ignores. The bump also brings image-capability, tool-loop usage and
turn-correction fixes in the runner and LLM packages.

### Query-planner statistics and the PENDING receipt index

Advance from `b5cebf5` to merged upstream `7028aea` (#127 and a maintainer follow-up).

- `PRAGMA optimize` runs at startup and every 6 hours. The first start runs a full
  analysis: a few seconds on a database near 1 GB.
- Type-prefix event reads use an index range.
- The runner's per-chat pending poll reads a small partial covering index that holds
  only PENDING receipts, instead of walking an agent's whole receipt backlog.

New engine migrations: `065_events_channel_source_type_index` and
`066_event_receipts_pending_index`, both additive. Snapshot both databases first, as
for any upgrade.

An instance that ran the unmerged #136 branch recorded its migration as
`063_agent_stream_replies.sql`. Before starting `b5cebf5` or later, rename that row in
the engine `migrations` table to `064_agent_stream_replies.sql`. Otherwise the engine
adds the `stream_replies` column a second time and fails to start.

### Nest-side chat compaction

"Full history, summarized when long" runs in Nest on the current upstream pin, with
no engine mode or vendor change. Nest stores `FULL_CHANNEL_EVENTS` in the engine and
records the choice in its own `product_agent_memory`. Its worker uses the
`NEST_RUNNER_TOKEN` service credential to read `telemetry.context.window.updated`,
the latest `agent.context.*` boundary and chat events. It then posts summaries
through the existing `POST /api/agents/:name/context/compact` (OrgOps #94). Product
migration `017_context_compaction.sql` adds the setting and job tables, and needs no
engine migration. Agents that were set to `FULL_CHANNEL_EVENTS_AUTO_COMPACT` on an
engine carrying the unmerged OrgOps #101 must be switched back to a supported engine
mode before running upstream main. Saving the option again in Settings after the
upgrade enables Nest compaction.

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

LinkedIn/Unipile connections are a Nest-only provider adapter. They reuse the
existing `nest-connections` secret/tool-grant boundary and product connection tables;
no engine modification, submodule bump or database migration is required. The launcher
strips Unipile configuration before translating Nest variables into engine variables.

## Publisher X authorization

Publisher X OAuth is implemented in Nest, using only existing engine HTTP
identity, agent metadata and secret endpoints. No engine source or DB changes.
The token bundle is a single private engine secret for atomic pair replacement;
refresh uncertainty deliberately requires reauthorization. The feature is opt-in
via NEST_PUBLISHER_X_ORIGIN, single-process only, and does not enable publishing.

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

### NestSystem silent completion

The release-managed Codex bridge preserves interim progress and accepts empty replies
only after successful completion (`turn.completed`, exit `0`, no failure event) of
agent-only `message.created` updates—both JSON `orgops.pending.events` batches and
single simple-text agent messages unwrapped by OrgOps, verified against the engine
trigger event via `packages/orgops-client` (`GET /api/events/:id`). Human and mixed
batches still require replies; trigger-event lookup failures fail closed; runtime
failures remain failures. No OrgOps submodule or database change is required.

## Upstream upgrade: `7028aea` → `0ac4b7e`

Advances `vendor/orgops` to merged OrgOps `0ac4b7e` (PRs #137–#164), including
[#142](https://github.com/camplight/orgops/pull/142) (preserving stored row versions
on recent-memory writes after context boundaries),
[#163](https://github.com/camplight/orgops/pull/163) (raising `DEFAULT_MEMORY_SUMMARY_MAX_TOKENS`
from `4096` to `12288`, adding `ORGOPS_CROSS_CHANNEL_CHUNK_MAX_CHARS` character-budget
chunking at `32000`, treating empty memory summaries as structured errors without wiping
existing summaries, recording `audit.memory.maintenance.failed` events with exponential
backoff, and stopping agents after `ORGOPS_MEMORY_MAX_CONSECUTIVE_FAILURES` consecutive
memory failures, default `3`), and
[#164](https://github.com/camplight/orgops/pull/164) (declaring `@orgops/api`'s direct
`zod` v4 dependency so parent workspaces hoisting Zod v3 resolve Zod v4 inside the engine).

Engine migrations applied automatically on startup: `067_channel_lineage.sql`,
`067_terminal_legacy_deadletters.sql`, `068_human_sidebar_preferences.sql`, and
`069_instance_settings.sql` (all additive; no Nest product migration required).
The parent `package-lock.json` is refreshed for upstream's `google-auth-library` bump,
`@orgops/api`'s `zod` v4 dependency, and `@seydx/win-job` Windows runner dependency.
