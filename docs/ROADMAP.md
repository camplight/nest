# Nest product roadmap

Source of truth for scope and acceptance, paired with [SPEC.md](SPEC.md) for
implemented behavior. Figma describes the target experience, not capabilities
that already exist. Keep this document updated in the same PR as each milestone.

## Immediate priority: runtime reliability (2026-10-28)

Stabilize execution before further product expansion. Observed failures included
OrgOps JavaScript heap exhaustion around 256 MiB, followed by runner failures
while reporting errors to the unavailable engine. Incident evidence and deployment
history for a specific hosted instance stay in that instance's private operations
repository, not in this roadmap.

| Work | Owner and status | Acceptance |
|---|---|---|
| Recursive event-search output and oversized event reads | OrgOps #78 and Nest #73 merged. | Repeated search cannot recursively retain full prior tool output; payloads and reads are bounded by bytes as well as rows; existing history remains recoverable. |
| Runner failure reporting during an API outage | OrgOps; coordinate with upstream rather than patch the submodule. | Losing the API while a turn fails does not produce an unhandled rejection or lose the eventual failure outcome. |
| Bridge installation drift | Nest; deployed in #71. | Explicitly pinned NestSystem configuration runs `/app/deploy/nestsystem-bridge.mjs`; migrate the recognized legacy recipe through HTTP, preserve session/workspace state, back up configuration privately, and leave custom agents untouched. |
| Google sign-in outage/recovery | Nest; deployed in #71. | An unavailable or malformed config response shows Retry instead of silently removing signup; recovery works without reload; activation rejects loss of previously enabled Google sign-in. |
| Preserve execution maintenance during rollout | Nest; deployed in #71. | A paused runner stays paused across upgrades/restarts/reboot; explicit resume verifies heartbeat; API/UI updates can ship independently of the pending upstream crash fix. |
| Interrupted turns and stale activity | Nest #74 merged; canonical OrgOps #79 metadata merged upstream and included in the engine upgrade. | Distinguish queued, running, interrupted and unavailable states; do not infer successful completion from elapsed time or a runner heartbeat. Reconcile missing terminal events after restart through engine APIs. |
| Codex adapter completion and recovery | Nest or a separate adapter package; pending. | Require explicit completion; recover later progress after temporary outages; checkpoint new session identity before interruption; bound buffers and tolerate supported CLI output versions. |
| Native bridge executable entry | Nest hotfix prepared. | The stable `/app` symlink executes the bridge; missing request input fails explicitly during activation instead of returning a silent exit zero. No automatic request replay. |
| Self-deployment completion | Nest host controller; pending. | A deployment result remains observable even if restarting the runner kills the agent that requested it. |
| Reviewed upstream adoption | Nest #77 updated to reviewed OrgOps main `7406b6a`; current-head compatibility and native rehearsal are required before merge. | Review and test the fixed OrgOps revision, update the submodule/lockfile deliberately, run upgrade and outage regressions, then verify both Google login and a real agent turn after deployment. |
| API recovery during an execution pause | Nest; deployed in #72. | Keep checking both APIs while excluding the intentionally paused runner; recovery must preserve the pause and the existing lock/cooldown. |
| Proactive incident visibility | Nest; pending. | Record bounded request IDs, route templates, status/duration and reason categories without secrets or tenant content. Deduplicate outage bursts and show owner-visible recovery; distinguish expected maintenance from failure. |
| Chat output and adapter diagnostics | OrgOps #86/#89 merged and included in Nest #77's candidate pin; Nest presentation/adapter diagnostics remain follow-ups. | Format diagnostics cannot trigger other agents; suppress duplicate synchronous process context while preserving asynchronous completion and deliberate agent collaboration. Verify the reported room after rollout; classify empty replies separately from transport/parser failures without logging reasoning or raw tool outputs. |

Interrupted turns use existing trusted agent lifecycle records that establish a
later restart: Nest shows Interrupted with an unknown outcome and requests review;
it does not invent terminal events or retry external actions. Long-running turns
without restart evidence stay active, and lifecycle-read failures do not prevent
chat from loading. Local/CI success is not a claim that a live agent turn or
external connected-tool call passed.

## Design references

File: [Nest case study](https://www.figma.com/design/Rqfq3v9a8nZfQKbM3Q0NZk/Portfolio---Case-Studies?node-id=766-99).

| Surface | Figma node | Implementation and intentional differences |
|---|---|---|
| Dashboard | `793:2`, Camplight `923:417` | `Dashboard.tsx`; currently counts agents, conversations and session-local unread messages, not spend/tasks/issues. |
| Agents directory | `866:119` | `Agents.tsx`; list, search, real runtime counts and Manage. Personal agents are created here and labeled in Your team. Scores, task totals and assignment remain deferred. |
| Agent details | `849:574` | `Agents.tsx`; description, native model and instructions can be saved; personal connected apps and private chat are available here. Identity and workspace remain read-only; wrapped runtime configuration remains external/admin. |
| Project workspace | `849:599` | `Projects.tsx`: one workspace with Chat/Files/Members and automatic private chat creation. Historical task/review URLs remain available; normal task navigation is retired. Budgets remain pending. |
| Onboarding | `860:680` | With Composio auth configs for any onboarding app, members invited after launch get the first-day flow (`first-day/`): personalise the agent, then connect apps with default abilities. Earlier members get a sidebar Finish setup card. Styled in the current Nest UI, not the wizard's visuals. Without it, new users create their personal agent in Agents → Your team. Project creation is New project in the New chat menu. |
| Huddle | `904:254` within `904:171` | Chat toolbar overlay with recent conversation, Figma avatars, real LiveKit participants/speakers, microphone level, mute and leave. Uses instance branding. Audio-only; transcripts require a voice agent. |

Directory and detail references are flattened images in the case study. Use the
existing Nest components, exported avatar assets and instance color tokens;
do not embed the reference screenshots as the application UI. Record any newly
available editable design frames here before refining exact geometry.

## Completed and deployed: agent navigation and settings

Merged in PR #5.

Acceptance:

- Agents has a persistent URL (`?view=agents`) and selected sidebar state.
- Selecting a named agent opens `?view=agents&agent=<encoded-name>`.
- Reload, browser Back/Forward and direct links restore the selected view.
- Dashboard agent names open the same detail view.
- A human can save description and native instructions through the existing API.
- Private non-owner access is read-only; API permissions remain authoritative.
- Wrapped agents do not offer native instructions that their runtime ignores.
- Loading, unavailable-agent, empty, save failure and success states are visible.
- Mobile layout, keyboard navigation and original avatar loading are verified.
- Existing conversation/share links continue to work; viewing Agents does not
  mark conversation messages read.

This slice repaired navigation before the project workflow. Later milestones below add personal agent creation and native model editing; full resource editing remains future work.

Agent navigation now (sidebar navigation, 2026-12-12): the sidebar has no Agents
tree, agent search or per-agent chat folders; Agents is one fixed link. The Agents
page puts your agent first (hero card with `＋ New chat with <Name>`, Settings,
Connected apps and its latest chats), then team agents with `＋ Chat`, teammates'
shared agents (hidden when there are none) and System, which lists only the
`switchyard.agent` service agent with no chat or settings. An agent's page
(`?view=agents&agent=<name>`) opens on a **Chats** tab listing every chat you're in
that includes it, beside Settings and Connected apps; `?tab=settings` URLs keep working.

## Milestones in agreed order

### 1. One project completed through human review — implemented

Projects now create a private chat automatically. Existing linked conversations
remain compatible. Legacy project/task/review records are private to the creator; chat
messages retain engine visibility. No engine data or identity is copied.

Implemented acceptance:

- Projects, individual projects and tasks have persistent URLs and selected nav.
- Create a task with a brief, acceptance criteria and an existing visible agent.
- Explicitly send the task; retries use one engine idempotency key per attempt.
- The assigned agent is subscribed and receives a targeted message brief.
- A human selects a real agent response as the deliverable; its text/Markdown
  and artifact links are snapshotted without moving uploaded files.
- Approve or request changes with feedback. Changes create a new attempt;
  resending is explicit. Old deliverables and review decisions remain visible.
- Only human approval marks done. Version checks reject stale reviews.
- A lost dispatch response can be retried after process restart without a
  duplicate brief. Queued/changes-requested records remain retryable on failure.

Original boundaries: owner-only project management. The creation refinement below
adds explicit team-project visibility without migrating old private history.
Response selection deliberately remains human-controlled: messages from the
assigned agent in the linked conversation after dispatch may include unrelated
work, so the reviewer must verify relevance. The picker shows the latest 100.
No automatic runner-failure classification, cancellation, automatic result
correlation, multi-agent task coordination or live provider test is claimed.
`working` means the brief was sent; the UI says “Awaiting deliverable.”

Release verification is recorded in the milestone PR. Local/CI success alone
does not establish production deployment. Browser verification uses real isolated
product and engine HTTP handlers with deterministic runner-authored responses.


Nest owns projects, tasks, acceptance criteria, deliverables and review decisions.
Map them to OrgOps channel/agent/event IDs; never read or duplicate engine state.

Acceptance: create a project, create and assign a task to an existing agent,
receive an artifact, request changes or approve it, and persist the outcome.
Define authorization, idempotency and recovery before connecting agent execution.
Current task states: queued, working, needs_review, changes_requested, done.
A separate failed state awaits reliable execution-failure correlation.
A successful agent turn alone must not imply human acceptance.

### 2. Project workspace and review inbox — workspace implemented

- One visible project workspace; originally Chat/Tasks/Files/Members. The current
  creation refinement uses Chat/Files/Members and retains task URLs for history.
- Automatic private chat creation; durable recovery after lost responses.
- Existing chat controls, upload browsing, member/sharing controls and task reviews.
- Chats (formerly Projects) is the work entry in navigation: its page lists projects and standalone/direct chats together, with All · Projects · With agents · Archived filters.
- Legacy chat links resolve to the owned project. History and mobile are tested.
- Existing creator-private projects remain private. New team projects resolve
  visibility through live human channel membership; task editing remains owner-only.
- Direct-link visitors without membership see a metadata-free access gate and can
  request access. Owners decide requests from Notifications or Project details and
  can later revoke HUMAN access; approval and removal confirm live OrgOps membership.

Pending deliverables now appear as actionable review cards in Up next.
Next: persistent notification/read state across sessions. Release verification is recorded in the milestone PR; local
checks alone do not establish production deployment.

### 3. Complete agent experience

Room runtime indicators are implemented in project details, standalone rooms and
the mobile member dialog. Compact dots and visible labels use the authorized
engine roster, refreshed every ten seconds and on focus; unknown/failed lookups
remain gray. Runtime state is distinct from task activity and verified runner or
provider health. `tests/browser/agent-runtime-status.ts` checks engine control
changes, refresh, lookup outages/recovery and desktop/mobile rendering.

Extend the initial directory/detail slice with creation, assignment, explicit
avatar selection and resource editing. Distinguish runtime online state from
working on a task. Use existing engine APIs and their permission model.

### 4. Operational dashboard

Implemented the Figma home structure (923:417): Spend/Tasks/Issues cards,
SmoothUI Active projects and Up next stacks, Urgent issues area and original-art
private community strip. Empty instances keep the same shell. Task metrics and
approved-task progress come from current project/access-scoped product summaries. Pending
reviews deep-link to the actual task; changes requested stay distinct from
operational incidents. Desktop/mobile/dark and synthetic before/after captures
are covered by `tests/browser/dashboard.ts`. Remaining design deviations are
documented in [DASHBOARD_DESIGN.md](DASHBOARD_DESIGN.md).

The shared top bar now supplies the original theme, notifications, settings and
account controls across product views, with mobile search, real mention read
state, owner-gated administration and a single private-catalog Community navigation entry.

Replace temporary metrics with task/review/issue aggregates. Define how issues
are created and resolved. Distinguish measured, estimated and unavailable spend,
especially for subscription-backed wrapped runtimes. No fabricated scores,
progress, costs or time estimates.

### 5. Discovery and finishing

Tenant-private Community is implemented locally against Figma `963:26`: composer,
unified skill feed, skill detail/version selection, package download/install instructions,
search and agent publishing access. Original assets: `793:30` (Community icon) and
`793:235` (cover artwork). Product SQLite owns the catalog; OrgOps is unchanged.

Acceptance: people and authorized agents publish; conflicting versions cannot be
overwritten; other publishers cannot edit packages; anonymous and revoked-token
access fails; downloaded versions pass integrity checks and install without
executing scripts. Community selection and skill links survive reload/history;
desktop/mobile layouts use shared Nest tokens and original Figma assets.

Intentional differences: tenant-only visibility, recently published instead of
invented trending metrics, contributors counted within displayed results, and
explicit host installation. Owners can add a catalog skill to their private native
agent from the skill page or the agent's Skills card. Discussion, reactions, install
telemetry, upgrades of installed copies and installation on remote runners remain
future work. See [Community](COMMUNITY.md).
The original catalog is deployed; this consolidation simplifies its navigation and artifact labels.

Run `npm run test:ui:community` for the isolated real-engine browser workflow,
including agent token issuance/revocation and exported-package installation.

## Guardrails for every feature PR

1. Name the milestone, Figma node and user outcome in the PR description.
2. List observable acceptance criteria and intentional design deviations.
3. Keep OrgOps untouched; put product state in Nest and call engine APIs.
4. Reuse shared components/tokens; show real data or explicit unavailable states.
5. Verify the specific flow, including permissions, failure, reload/history,
   desktop/mobile and screenshots against the referenced Figma screen.
6. Update SPEC and this roadmap with implemented behavior and remaining gaps.
7. Record the deployed commit and verify that same flow in production before
   marking a milestone deployed. Passing a local build is not a deployment.

## Repeatable checks

Run `npm test` for real Nest-to-OrgOps integration tests, including persisted
agent edits and rejection of private non-owner edits. Run `npm run build`.

For the browser regression suite, install Chromium once with
`npx playwright install chromium`, then run `npm run test:ui:agents`. The script
starts an isolated Vite server on port 5297 and uses fixture API responses so it
never edits a live agent. It checks navigation, reload/history, encoded names,
saves/failures, read-only/wrapped settings and mobile layout. Screenshots are
written to a temporary directory printed by the script. Product CI runs it too.
The fixture suite complements the real API tests; it is not production proof.

`npm run test:ui:projects` starts an isolated UI on port 5298 and connects the
browser to real Nest/OrgOps handlers with temporary databases. It exercises
project/task creation, assignment, dispatch, response selection, changes,
approval, reload/history and mobile layout. It emits deterministic agent events
without calling a model or touching production. Product CI runs both browser suites.

## Project-first onboarding refinement

The dashboard remains home. With no owned projects, a welcome panel explains
a direct Create your first project action. The chat-first refinement below now
opens the composer immediately and derives/suggests details after first Send.
Superseded in part by the sidebar navigation below: `New chat` starts a plain chat
with your agent, New project moved into the New chat menu, and Ctrl K opens search.
Dashboard metrics count projects instead of standalone chats. Existing chat/share
URLs and history remain compatible; no data is moved.
Desktop/mobile browser checks cover onboarding, recovery, navigation and reviews.
This refines the existing visual system; it does not claim a pixel match to the
Figma onboarding wizard. The wizard's steps are implemented as the first-day flow
(see Personal agents below), styled in the current Nest UI. There is still no
automatic agent provisioning: engine agents can't be renamed, so the agent is
created when the member confirms its name.

## Personal agents — tracer bullets

1. **Implemented for review:** Google login → choose an original character →
   create one private personal agent and conversation → first chat. Durable
   recovery and per-user setup; operator-selected model/runner; original avatars.
2. **Implemented for review in Nest:** discovery → hosted auth → verify ACTIVE
   account → grant exact tools → enable expiring skill access → revoke. OrgOps
   PR #50 is closed; a provider adapter and reusable Nest skill run on the unchanged
   engine. Real external-account consent and production tool execution still need
   release verification.
3. **Implemented for review:** opt-in personal assistant profiles → Ask/@ request
   → owner approves a brief → targeted private execution → owner selects/edits
   and shares a reply → requester sees it in Requests. No guest chat subscription
   or account grant. Product migration 007 and unchanged engine HTTP boundaries.
   Remaining delegation: standing requester/tool/resource permissions, exact-action
   approvals and automated correlation. Talking to an agent alone grants no access
   to its owner's applications.
4. **Implemented for review:** first-day onboarding, plan 1 of 3 (entry,
   personalise, connect). Per instance: on wherever `NEST_COMPOSIO_AUTH_CONFIGS` covers an app. New members
   get a full-window flow; earlier members get a Finish setup card and account-menu
   entry. The agent is created on Continue with the chosen name, mascot and colour.
   Apps connect with default abilities in one action each, saved as exact grants
   that turn on app access. Styled in the current Nest UI; the prototype set only
   flow and copy. Real-account consent per app still needs a staging check before release.
   Design: [first-day onboarding](superpowers/specs/2026-12-12-first-day-onboarding-design.md).
   **Implemented for review:** plan 2 of 3, the first look and routines. Step 3
   asks the agent for a read-only look through the live apps and shows its
   json-render cards; a card's action goes to the agent as a reply and hands over
   to the chat. "Teach <name> a habit" switches four routines, each a schedule in
   the agent's private chat (needs flows on). No new API or migration. Follow-up:
   switch After every call to Composio's Fathom trigger once one exists (it runs
   hourly until then). Plan 3 (app-access renewal) follows. A real agent's reply
   to the kickoff still needs a check against a live model before release.
5. **Next:** exact-action approvals and multiple personal agents.

Reference: Figma `866:225` within `860:680`. The first-day flow implements this
wizard in the current Nest UI. The original characters and staggered
selection cards are adapted into a responsive interactive wizard, with real setup
fields instead of the case study's preassigned five-agent team. No invented
connections, performance scores or online claims. Status is not “deployed” until
fresh Google signup, real model reply and consented connection checks pass on the
release commit. Full acceptance/configuration: [Personal agents](PERSONAL_AGENTS.md).

Local model tracer verified on 2026-10-12: one actual CLASSIC agent response via
OpenRouter/Gemini 2.5 Flash after provisioning through Nest. Production release
and real external-account consent remain pending; do not mark this deployed.

### Personal-agent navigation consolidation

Personal agents belong in Agents → Your team, not a separate My agent screen.
New teammates use Add your agent within Agents; details hold model, instructions,
connected apps and a link to private chat. Existing setup and OAuth return URLs
remain compatible. Verify new creation, lost-response recovery, directory labels,
settings links, browser history, mobile layout and both legacy callback paths.

## Simpler settings and independent capability loading — implemented

Agent settings foreground the team description and model choice. Instructions
and technical runtime details are collapsed under Advanced, an intentional
simplification of Figma's always-expanded resource section. The owner-only
Connected apps panel has independent loading/error/retry states. Navigation reads
only the product setup summary; runtime/integration health is checked when needed.
Personal-chat organization, mention delivery and runtime isolation are unchanged.

## Integration ownership decision

Mention delivery belongs in Nest using existing OrgOps event APIs; evaluate the
existing `targetAgentName` field before adding any new delivery machinery.
Personal-chat navigation and execution isolation remain deferred for discussion.
The shared runner is an intentional deployment model, not per-agent OS isolation.

Composio is an instance integration, not an OrgOps core dependency. PR #50 is
closed and its branch retained for reference. The Nest implementation provides
a provider adapter and a reusable instance skill compatible with private community
packaging. No catalog entry is published automatically. Provider service keys stay
in Nest; exact tool grants and expiring capabilities govern skill access. For now,
any additional/shared conversation pauses connected-account access for the agent;
a generic skill cannot attest the triggering conversation. Runtime isolation and
Nest mention targeting are separate work. See PERSONAL_AGENTS.md for prerequisites
and the global metadata-token requirement.

## Targeted mentions and in-app notifications — implemented for review

Selected mentions in the existing composer now carry structured identities and
text spans. One agent target uses OrgOps's existing `targetAgentName`; any selected
people receive in-app mention notifications. Eligible nonmembers can be invited
from the picker by a chat manager (project owner); nonmanagers see a reason. Multiple
agent targets block Send, edited names lose their selection, and the server
revalidates membership/visibility. No implicit subscription or account delegation.

The sidebar inbox retains read state and opens the highlighted message through a
reloadable URL. Stable send IDs and verified engine receipts recover uncertain
responses without duplicate messages. This is Nest product behavior on the
unchanged engine; coordination skills remain available for ordinary textual
conventions. Multi-agent fan-out, OS isolation, push/email delivery and shared
connected-account delegation remain separate decisions.

Acceptance includes real-engine targeted routing, human notification ownership,
access changes, lost responses and restart recovery, desktop/mobile, IME/caret
behavior, attachments and message deep links. Production rollout follows a
reviewed PR and the normal dual-database backup process.


## Personal-assistant request acceptance

- Publication is off by default and exposes a separate owner-approved description.
- Published assistants are discoverable in Agents and writable-chat @ suggestions.
- External-assistant selection opens a request form, without bypassing chat membership.
- Requests are visible only to the owner/requester; no guest prompt reaches the agent
  until the owner approves it. Only the owner's edited, approved reply is released.
- Native agent and private conversation IDs remain pinned and engine-authoritative.
- Shared context or changed ownership/visibility denies work and private response access.
- Lost creation/dispatch responses and restart retries recover without duplicate work.
- Incoming/Outgoing, details, reload/history and desktop/mobile are verified.
- CI includes the real-engine browser flow through the existing agents entry point.
- No live OAuth/model/provider success or production deployment is inferred from fixtures.

Visuals reuse the existing Figma agent layouts, original Puff avatar and instance
branding tokens. The Requests workflow is a Nest extension; the case study has no
editable request-review frame. This implements the approval-first slice described
in [AGENT_REQUESTS.md](AGENT_REQUESTS.md), not full team delegation.

## Consistent header on connection-return chats

Standalone channel links (including personal-chat connection callbacks) now reuse
the shared product header. Theme, mention notifications, settings and account
remain visible; channel search filters the existing sidebar. Chat management and
the composer are preserved, and project chats render only their outer header.
Desktop/mobile browser acceptance covers callback URLs, reload, real direct-chat
access, menus, search, mobile navigation and composer visibility.

## Connection readiness after authentication

Connected-app settings show saved tool permission counts, prevent zero-grant
activation and refresh after permission saves/account changes. Enable/Renew
configures the instance helper for preloading through the unchanged engine API;
legacy agents upgrade by owner renewal. Consent stays explicit. See
[connection readiness](CONNECTION_READINESS.md) for the separate final-event
format fallback.

## Friendly connected-app permissions

Connected accounts use local app logos and a compact Give all access button.
Choose specific actions collapses search, Selected view and granular permission
rows by default. Give all access fetches and saves every current provider action
in one explicit click, independently of advanced search. Advanced choices still
require Save access, with discard/clear and failed-save recovery. Pagination,
search and bulk selection preserve choices. Page failures and selections exceeding
the 2,000-action request bound never apply partial selections or grants. Desktop/mobile/dark,
local logo loading, default size and the real permission boundary are checked.

## Simple project creation with a team — implemented for review

Milestone 2 / project-first onboarding: enter a name, optionally describe the work
and select existing people or agents before creating. The picker is a compact name/`@` search field with fuzzy suggestions, keyboard
selection and original agent avatars; names and selections persist through
refresh or uncertain creation. New project links have a consistent creation URL.
Validation covers name-only creation, roster errors/retry, keyboard selection,
member privacy, partial subscription recovery, deduplication and desktop/mobile.
The Figma workspace reference is `849:599`; it is a flattened image and contains
no editable creation dialog. This screen is an intentional extension of the
existing tokens and components, rather than a claimed pixel match to a new frame.

Projects now use Chat, Files and Members, with the real team in the right About
sidebar. The separate Tasks tab is removed from normal navigation. Historical task
records and deep links remain supported; a chat-side to-do aggregate is deferred.

New forms create team projects. Current human channel subscribers with post access
can list/open these projects; removal revokes product visibility. Product migration
008 keeps historical projects private, and legacy API requests default to private.
Task mutations/reviews remain owner-only compatibility APIs. Selecting teammates
does not send email or provision accounts.
The request limit is 50 selected members. Persistent engine/identity failures during
reserved setup need operator recovery; prior grants are not rolled back automatically.
No production deployment is claimed by the PR's isolated browser checks.

## Navigation hierarchy: sidebar, Chats and Ctrl K — implemented for review

Design: `docs/superpowers/specs/2026-12-12-sidebar-navigation-design.md` (layout A,
chosen over one chat list with filter chips and an icon rail with panels). It retires
the Projects tree (five creation-ordered shortcuts) and the Agents tree (per-agent chat
folders), which listed the same kind of thing (a chat with people and agents) twice
under different rules and highlighted two items at once.

- **Sidebar:** `＋ New chat` (▾: New chat with <agent>, New chat with…, New project,
  New canvas), `Search` (opens Ctrl K), five fixed links (Dashboard, Canvas, Chats,
  Agents, Community), Starred (any chat, in starring order), Recent (latest activity,
  6 rows, 5 on phones, `All chats`), one bottom-slot card (setup or tour) and the
  account strip (bell, Workspace settings, account menu with Theme and Quick tour).
  Exactly one item is highlighted; links never move and rows never reorder under the
  pointer. The top bar keeps only page-specific content and the phone Menu button.
- **Chats page** (`?view=chats`; `?view=projects` redirects): every chat you can open,
  projects included, with All · Projects · With agents · Archived, a filter, sort,
  starred rows first and 30 rows per page.
- **Ctrl K search** everywhere: chats, agents, canvases and Community by name and
  description, Recent and actions on an empty query, `New chat about "<query>"`, and on
  a canvas a `This canvas` tab that takes over the canvas's search.
- **Stars and recency for every chat:** product migration 025 adds
  `product_chat_preferences` (backfilled from project preferences) behind
  `GET /api/chat-preferences`, `PUT …/:channelId/star` and `POST …/:channelId/visit`.
  `GET /api/service-agent` names the Switchyard agent so no chat entry point offers it.
- **Recorded deviations from the mockups:** no separate Skills tab on the agent page
  (Skills stay in Settings), no tour progress ring, no "Open on canvas" row action.

Remaining: the current APIs still return all accessible projects and channels, so
server pagination should precede very large tenants; message text search belongs in
OrgOps first; naming chats from their first message is not done (Rename is offered).
Figma workspace `849:599` remains the workspace reference.

## Project member search and agent invitations — implemented for review

Create projects with one people/agent search field: names and @names use existing
mention ranking, up to eight suggestions, keyboard selection and removable chips.
The field never submits the form on Enter. Membership applies on project creation,
with the existing 50-member bound and interrupted-request recovery.

The trusted wrapped manager can resolve identities and add a person/agent to its
current team project when its owner explicitly requests it. Reuse the signed
management helper and unchanged engine subscription HTTP API; deny nonowners,
legacy private projects, other-owner private agents and arbitrary target channels.
Existing subscriptions are no-ops, uncertain writes reconcile membership, and
requests/confirmations enter product audit. Ordinary @mentions remain delivery,
not membership changes. This does not add email/account provisioning or connected
account permissions. Current Figma workspace reference remains `849:599`.

## Chat-first project creation — stacked follow-up, implemented for review

New project immediately opens a blank chat; the first Send creates its private
engine channel and team project, derives name/description from the opening text,
and delivers that same message. Selected draft @mentions add their exact people
or agent before delivery. One agent target per message is preserved. No records
are created by merely opening/cancelling the draft. This supersedes the fresh
name-form flow while retaining submitted legacy-form recovery.

A first-message fallback appears immediately, then AI generates the name and a
useful brief asynchronously through the existing LLM library and configured model.
The brief covers the objective, expected outcome, context and open questions; it
does not infer access grants. Project settings lets only the owner edit name/description,
with stale-editor conflict detection. Product labels update without renaming the
engine chat or changing memberships/history. Original creation intents remain
replayable after edits; failed first-message delivery remains safely retryable.

Browser checks cover empty draft/mobile, @ selection and invitations, creation
and message response loss, reload, settings edits and legacy recovery. The current
Figma workspace reference is `849:599`; blank-chat onboarding/settings are deliberate
extensions. This work is a separate PR stacked on the creation/navigation/invitation
PR, not part of that PR's diff. Naming uses a bounded best-effort background
request; provider failure preserves chat and manual settings. Any manual save
protects against a late AI response. No durable naming worker, automatic retry
loop, pre-send uploads, multiple agent targets or generalized roles are added.


## Frictionless projects epic

Small stacked PRs keep workspace, draft persistence, and model guidance reviewable.

1. **Workspace and immediate help — PR #37:** suggest the creator's pinned personal agent on the fresh chat draft; subscribe it only on first Send with a visible opt-out. Target the first message without inserting artificial @ text. Consolidate brief, inline edits, member counts and searchable invitations into the right Project details panel. Normal navigation is Chat/Files; old Members links open chat. Mobile uses a disclosure above chat.
2. **Resume — PR #38:** owner/channel-scoped local draft storage, stable send IDs through reload, explicit retries, and a Continue project entry. Persist text and selected identities, never credentials; clear on logout. Upload recovery must not imply that local file objects are durable.
3. **Guided first response and contextual connections — implemented for review:** Nest-owned kickoff guidance should acknowledge the goal, propose one useful next step and ask at most one essential question. Prompt guidance is a behavioral preference, not a guarantee; targeting, delivery and connection permissions are enforced in code. Connection suggestions should use the configured provider catalog and route users into a valid private context. Do not auto-grant accounts or infer successful tool execution.

### Connected-account constraint

Current connection skills require exactly one unshared owner-only conversation and a secured lifecycle channel. Subscribing the same personal agent to a project therefore pauses its connected tools even if the project contains only its owner. Show this before automatic invitation and preserve the validator. Safe delegation or a separate project helper is a separate product/security design; automatic project membership must not silently expand connected-account access. The existing owner-approved Requests flow remains available. Agent creation by agents remains deferred.


The kickoff policy is carried in new auto-created channels' existing metadata, which native OrgOps turns include in their system channel context. It is intentionally prompt guidance: no output-rewriting model, validation/retry loop, or changes to existing agents' instructions. Existing channels are not silently rewritten. Contextual suggestions recognize explicit app names in recent project messages, confirm exact connectable catalog slugs, and suppress currently active accounts. At most two suggestions are shown; dismissal is available and provider failures leave chat usable. Authorization is human initiated, owner-scoped, and leaves grants unchanged. A successful fixed-provider callback returns to the same accessible project and restores its local draft; explicit channel/project/share links take precedence.


## Chat usability — implemented, awaiting release

- Drop files anywhere on an existing chat screen or a new-project chat draft;
  retain explicit Send, existing file permissions and owner-scoped draft recovery.
- Share upload status and the 20-file limit across picker, paste and drop.
- Replace activity letter abbreviations with icons in the same tiny boxes,
  short hover/focus labels and click-to-open technical details.
- Browser coverage uses isolated real Nest/OrgOps handlers and synthetic files,
  with desktop/mobile screenshots. No live model or provider accounts are used.


## Mention invitations — implemented, awaiting release

Chat/project owners can select an eligible teammate outside the current chat with
Add to chat and mention. Existing HTTP APIs confirm membership before selected
routing metadata is inserted. Picking never sends a message. Failed invitations
preserve the draft; lost responses reconcile without duplicate subscriptions.
Pending invitations block Send and do not replace drafts in other conversations.
Private assistants owned by others retain their existing approval workflow.


## Chat sender avatars — implemented, awaiting release

Human/agent message headers show initials/configured Figma character avatars.
Names and timestamps remain visible on desktop and mobile. System activity keeps
its compact icon strip. Human profile photos await an engine HTTP profile field.

## Chat on assistant-ui: implemented for review

Project and standalone chats now render on assistant-ui with Nest's own event store, composer and permissions. Readers get history that pages messages and activity together, deep links that load a message outside the loaded pages, a working row with live progress while an agent's turn runs, per-message Copy, Copy link and Quote actions, selection quotes, quote replies stored as the engine's `inReplyTo`, Markdown export without activity details, `/invite` and `/files` slash commands, upload progress bars with thumbnails, image zoom, message grouping and date separators. The old message list and its switch are removed. Pull request: to be added by the operator.

Implemented for review: the inline secret input form (spec 7.6). An agent's `<orgops-secret-input>` (or older `<nest-secret-input>`) renders a password form that saves a private secret for that agent through the engine secrets API; only the agent's owner can save it. Without a `key` attribute the form also asks for the name. Copy, quote and export show `[secret input: KEY]`. The admin chat reads both tags.

Implemented for review: json-render blocks in agent messages (SPEC item 12): every upstream element renders, with charts drawn by lazily loaded Recharts. Actions reply to the posting agent and never carry secrets.

Implemented for review: the owner Secrets card in agent Settings (SPEC "Owner secrets"). Owners of a private native agent can list, add, replace and delete its private secrets; Nest-managed credentials are shown read-only.

Deferred:

- Editing, deleting, regenerating or stopping a reply; token streaming; reactions; reply threads; typing indicators; presence.
- The assistant-ui thread list and Assistant Cloud.

Remaining gap: CI does not yet run `npm run test:ui:chat-next`.

## Switchyard canvas — Phase 1 implemented for review

A board for laying out chats: each chat is a card, cards sit in rounded areas, and
each card shows who is in the chat and how its agents are doing (working, quiet for
N min, stopped, done, files and last activity). People can draw, rename, move and
resize areas, place chats from the Loose chats pile, start a chat from the bottom
box, open a chat in focus or split screen, add or remove agents by dragging, Nudge a
quiet agent, search with Ctrl/Cmd+K, see what needs them, and switch, share and
delete canvases. Shared canvases stay in sync by refreshing every 5 seconds.
Teammates who are not in a chat see a locked "Private chat" card. Phones first got a list
with Areas, Needs you and Loose chats; they now get the canvas, with a List toggle. Light and dark
themes keep card text at 4.5:1 contrast or more.

It is off unless `NEST_ENABLE_CANVAS=1` is set. Nest stores only the layout
(migration `011_canvases.sql`); chats, people, agents and files stay in OrgOps, and
no engine change was needed. Design:
[Switchyard canvas design](superpowers/specs/2026-11-08-switchyard-canvas-design.md).
Plan: [Phase 1 plan](superpowers/plans/2026-11-08-switchyard-canvas-phase1.md).
Behaviour and routes: [SPEC.md, Switchyard canvas](SPEC.md#switchyard-canvas-phase-1).
CI runs `npm run test:ui:canvas` (desktop, tablet and phone, with a 150-card,
30-agent scale check). Pull request: to be added by the operator. Not deployed.

The optional [card tools extension](SPEC.md#optional-canvas-card-tools) lets editors
open a trusted panel from a card or **Needs you** on desktop and phone.
The [local factory](../tools/nest-factory/README.md) provides a workflow editor,
per-step agent assignment and run review. The default build leaves tools off.

Deferred to later phases, as the design sets out: links between chats, forks,
schedules and triggers (these arrived with Phase 3), per-chat agent setup,
sandboxes and repos. Needs you covered unread mentions and tasks waiting for review
only; approvals and missed runs have since arrived with Phase 3, and picks arrive
with Phase 4. Inviting agents
on the canvas first worked by drag only; drag labels and an Add agent picker have
since arrived (see Phase 2 below). Moving cards and areas by keyboard has also
arrived: an editor's focused card or area moves with the arrow keys (8 px, 40 with
Shift), stored once per burst like a drop. Ctrl/Cmd+K now always finds archived loose
chats, labelled Archived and listed after other matches.

## Switchyard canvas — Phase 2 implemented on the branch

Areas and canvases hold notes, files and links to other areas' context, which agents
in the chats homed there read on demand through the `nest-context` skill. Files
dropped on a card go into that chat's reply box, voice notes can be recorded and
transcribed, and cards and chats show which apps agents used and whether each use
read or changed something outside Nest. Still behind `NEST_ENABLE_CANVAS=1`; Nest
stores context in migration `012_canvas_context.sql` and its files under
`.nest-product/context-files`. Behaviour and routes:
[SPEC.md, Switchyard canvas (Phase 2)](SPEC.md#switchyard-canvas-phase-2). Plan:
[Phase 2 plan](superpowers/plans/2026-11-09-switchyard-canvas-phase2.md). Implemented
on `feat/switchyard-canvas`; not yet deployed. App counts cover the loaded history
only, and Codex and Claude Code agents neither read context nor show app use.

The canvas was then reworked to match the design mockup
(`switchyard-nest-vision.html`).

- **Areas:** each area header has a context chip with counts, which opens an
  anchored popover. Areas also show a file shelf and a "Used by" footer.
- **Cards:** cards show a row per participant, with the needs-you reason as a pill.
- **Chats:**
  - A chat opens in place over its card.
  - App calls read as timeline lines.
  - Agents can be pinned to the tray; pins are stored per person in migration
    `013`.
  - Loose chats open in a left drawer from the top bar.
  - New chat buttons: the toolbar's Chat and each area's `+ Chat`.
  - Rename a chat from its window title (owner only).
- **Context:** paste links and files into the context popover, which has a Links
  section; agents read the links through `nest-context`.

Done since, in the 2026-11-19 overnight batch (local, not pushed or deployed):

- A flat 1.5 px area-tinted card border replaces the 4 px top stripe.
- The legend (working, waiting on you, gone quiet, plus the tray hint), the summary
  line (`N chats · X moving · Y quiet`) and share avatars (up to three initials then
  `+N`; membership, not live presence).
- Drag labels ("Invite Moss to …") and an Add agent picker in the chat's More menu.
- The Apps here chips filter an open chat's timeline to one app.
- Chat naming and hand-off summaries fall back to the Switchyard agent's provider keys
  when no naming or management agent is configured. Jobs that already failed are not
  re-run.

Smaller differences from the mockup are left as follow-ups:

- **Areas:**
  - organic area shapes
  - link chips use the mockup's glyphs and fly the camera to both areas
  - the drag hint reads "Place in {area} · shares its context"
- **Context popover:**
  - a `Context · {title}` heading and explainer
  - a `Done` footer
- **Cards:**
  - the mockup's compact far-zoom card
- **Chats:**
  - changes outside Nest are emphasised in coral
  - the "Moved into {area}" wording after a mouse drag (only keyboard moves say it)
- **Agents:**
  - a hint when the Pinned tray is empty
- **Top bar:**
  - a floating top-bar pill holding New area, Loose chats, Scheduled and Search
  - Needs you cycles through chats
  - live presence on the share pill (Nest has no presence signal)

## Switchyard canvas — Phase 3 implemented on the branch

Flows between chats, still behind `NEST_ENABLE_CANVAS=1`:

- **Links** hand one chat's results, a summary or the whole conversation to another
  chat, when an agent finishes, after the creator's OK, or on Send now. They are
  drawn as lines with labels and a Hand-off popover, and made by dragging a card's
  `+` port, from the chat picker, or as a new step.
- **Forks** start a new chat from any message, seeded with a summary, with findings
  flowing back to the parent.
- **Schedules** run an agent in a chat once, daily, on weekdays, weekly, monthly or
  every few minutes, in the creator's time zone. They are set from the open chat's
  clock or typed in the bottom box (`every Monday at 9 …`). Missed runs show in Needs
  you with Run now.
- **Webhooks** run an agent when `POST /api/hooks/<token>` is called. The token is
  stored as a hash, shown once and can be rotated; bodies are limited to 64 KiB and
  calls to 30 a minute per process.
- Approvals, paused links and schedules, and missed runs join Needs you and the open
  chat's Where it stands.

Background posts come from a stopped engine agent, `Switchyard`
(`NEST_SWITCHYARD_AGENT_NAME`), that Nest posts as with its service token; no engine
change was needed. Nest stores flows in migrations `014_links_forks.sql`,
`015_schedules.sql` and `016_triggers.sql`, so deployments must snapshot both
databases. Plan:
[Phase 3 plan](superpowers/plans/2026-11-11-switchyard-canvas-phase3.md). Behaviour,
routes, thresholds and the deliberate differences from the mockup:
[SPEC.md, Switchyard canvas (Phase 3)](SPEC.md#switchyard-canvas-phase-3).
Implemented on `feat/switchyard-canvas`; not pushed or deployed.

Done in the overnight batch (local, not pushed or deployed):

- Team and viewer-share access in flows follows the engine: post is the owner, a
  human subscription or a team subscription the creator belongs to; read adds public
  chats and viewer shares. Forking needs post access to the parent.
- App-event triggers through Composio. The operator sets
  `NEST_COMPOSIO_WEBHOOK_SECRET` from the Composio project's webhook subscription
  and the install needs a public origin for events to arrive; the kind is offered
  only then. Nest never changes the Composio subscription itself.

Follow-ups:

- Engine recurrence (upstream proposal U3): done. Repeating schedules are engine
  recurring schedules (OrgOps `/api/schedules`); Nest books only a canvas `once` run.
- Fork history (upstream proposal U6), so a fork can carry its parent's history
  rather than a seeded summary.
- Re-running naming jobs that failed before the Switchyard fallback.
- Chat id in native agent shells: done upstream (OrgOps #103, in 0.0.91, adopted on
  this branch). Native agents' connected-app calls now produce action lines; the
  working ring's command fallback stays for older history.
- Reasoning effort per agent: OrgOps 0.0.91 stores an optional
  `openai_compatible_reasoning_effort` per agent and sends it to OpenAI-compatible
  hosts (this install's default model is one). Nest's agent settings do not offer it
  yet; the engine admin UI does.
- A CI run of the canvas browser suite (including the rewritten phone scenarios) and
  a check on a real phone. The phone canvas itself is implemented on the branch: at
  760 px and below it shows with pinch and pan, without the legend or zoom buttons,
  with a `List` toggle remembered per browser; the `+` port is hidden there.

## Switchyard canvas — Phase 5 candidates (from the original Switchyard canvas)

Building blocks from the original Switchyard canvas prototype (`Switchyard Canvas.html`,
kept outside the repo), mapped to Nest, where the chat is the unit. Each item is
unordered; the owner picks the next one. Phase 4 (per-chat agent setup, sandboxes and
repos; see the canvas design) is unchanged.

Done on the branch:

- **Start a chat by dropping an agent:** dropping a tray agent on empty canvas creates
  a chat with that agent there (inside an area, it joins the area and its context)
  and opens it, like `+ Chat`.
- **Open files in place:** a plain click on a file tile (cards, messages, area shelves,
  context popover) opens a viewer: images zoom, audio and voice notes play, video
  plays, PDFs show, text and CSV display; anything else offers Download.

- **Invite on drop:** dropping an agent on a chat asks for its job, and what it will see,
  before it joins; its face dropped on another chat invites it there too.
- **Place and link a loose chat:** dropping a loose chat on the canvas places it (inside
  an area it joins that area); dropped on a chat it is placed and linked to it.
- **Participant filter:** an open chat with more than two participants has a Filter
  button on its title row; it opens `Everyone` and one row per person or agent (the
  Switchyard service agent is left out); choosing one shows only their messages, an
  agent's own activity included, with an `Only {name} · Show everyone` line while it is
  on. It combines with the Apps here filter.

Candidates:

- **Agent templates in the tray** (original: agent library with harness, skills, skill
  packs and subagents): "Claude Code + superpowers", "Reviewer", "Researcher"… create a
  real agent with that setup. Overlaps Phase 4's per-chat skill packs.
- **Result strip on a card** (original: task block with run log and output card, e.g.
  "Triage summary · 23 tickets · 2 escalated"): pin a chat's deliverable to its card.
  Nest already has projects, tasks and reviews in the product DB. Needs design.
- **Voice note transcripts** (original: voice input with waveform and transcript): a
  transcript under the voice-note player, from a speech model. Needs a provider choice.
- **Text in images** (original: image input with OCR chips): read the text in an image
  file on the canvas, through the agent or a vision model.
- **App feeds on an area** (original: Gmail, Slack, Linear, GitHub… input blocks with
  their newest items): a connected app as an area source its agents use, showing its
  three newest items. Needs Composio reads per viewer.
- **Webhook and schedule inputs** (original: webhook and schedule blocks): done as chat
  triggers and App event triggers in Phase 3; a block-style view is not planned.
- **Wires** (original: edges between inputs, tasks, agents and sandboxes): done as links
  between chats in Phase 2.
- **Sandbox block** (original: image, CPU, memory, network and a terminal): covered by
  Phase 4 "Where it runs"; needs upstream U5. Showing terminal output on the canvas
  conflicts with the working ring's rule of never showing command output, so it stays
  inside the chat, read-only, as Phase 4 says.
- **Repo input** (original: repository block): covered by Phase 4's repo footprint and
  by GitHub through connected apps.

## Switchyard canvas — gaps found in the prototypes (2026-12-10)

Features of the two prototypes (`switchyard-nest-vision.html` and the original
`Switchyard Canvas.html` with its design chat export) that Nest lacks and no other
section lists. Each was checked against the code, not only this document. Unordered
except as noted; items marked **decision first** need a product call before design.
Phase 4 items (per-chat agent setup, sandboxes, repos, subagent progress) and the
Phase 5 candidates above are not repeated here.

Larger items, most central first:

1. **Agents bringing in agents** (vision mock: a request on the card, `Allow` /
   `Not now` / `Always allow here`, and a per-chat policy). **Decision first:** it
   conflicts with non-goal 3 of the [canvas design](superpowers/specs/2026-11-08-switchyard-canvas-design.md)
   ("restricting which agent can invite which agent"); "via X" attribution needs
   upstream U4.
2. **An agent watching an area** (vision mock: dropping an agent on an area gives it a
   job across the area and shows its face as watching). **Decision first:** that drop
   starts a new chat today; watching needs a way for one agent to follow every chat
   in an area.
3. **Waiting for several chats** (original: "Waits for 2 tasks"): a chat whose
   hand-offs run only once all its incoming links have delivered. Each link fires on
   its own today.
4. **Team view** (original: task owners and "owns N tasks · N waiting on them"): who
   owns which chat and what waits on each teammate, not only on you.
5. **Search gaps** (vision mock palette): search inside message text, scope chips
   (All / Conversations / Areas / Canvases), Shift+Enter to open the chat, and `/` to
   open search. Message text needs engine search or a client scan.
6. **Where a chat started** (vision mock `.c-src`): `Started from Sentry` / `Gmail`
   chips on cards whose chat a webhook or app event started. Product-only; the
   triggers exist.
7. **Sending a result to an app** (original: `Post to Slack`, `Save to Drive` on a
   result card), on top of the result strip candidate.
8. **Repo health and per-repo agent access** (original: CI status, open PRs, branch
   on the card; push, merge to main, re-run CI, one human approval per PR).
   **Decision first:** the design chat left the permission model open; parts need the
   engine. Overlaps Phase 4's repos.
9. **Choosing or swapping an agent's harness** (original: Claude Code, OpenCode, pi,
   Codex, Gemini, "swap without rewiring"). The engine owns the runtime: needs an
   engine API.
10. **Tidying loose chats** (vision mock drawer): `N chats look like billing · Make
    area` (grouping by topic, model or heuristic) and done chats archiving themselves
    after 7 days.
11. **Quiet lines between areas** (a decision in the original's design chat): links
    between areas stay hidden until a card on them is selected.
12. **Starter templates for chats and flows** (original: Research brief, Reply to
    emails, Weekly digest; sandbox images). Non-goal 4 defers reusable flow templates;
    revisit with it.
13. **A warning when a chat runs unsandboxed** (original: amber "local, no isolation"),
    with Phase 4's Where it runs.
14. **Connecting apps from the canvas** (original: an Apps catalogue with categories
    and search). Apps connect in agent and project settings today.

Smaller gaps: a loop badge on areas ("loop · lap 3 this week", from link deliveries);
an area colour picker (tints are automatic today); `+` / `-` / `0` zoom keys and
Delete for the selection; duplicate a card (a fork is the nearest today); adding a
subagent by hand and web or code permission toggles, beyond Phase 4's app access; the
agent "hop" animation between cards (cosmetic).

## Switchyard canvas — live presence (implemented on the branch)

Everyone on the same canvas sees the others' cursors, a `Here now` group of faces
(click one to go to where that person is), and cards and areas moving live under
the cursor of whoever drags them. An item someone holds can't be grabbed until they
let go, and a saved change refreshes everyone's board at once. This is Nest's own
in-memory WebSocket (`/ws/canvases/:id`), with no engine change; see
[the design](superpowers/specs/2026-12-10-canvas-live-presence-design.md). It drops
the canvas design's non-goal 2. Text fields (area titles, notes) are still not
edited live.

## Switchyard canvas — Canvases page, workspace sharing and access (implemented on the branch)

A Canvases page (Recent, Yours, Shared with you, Workspace) with mini-map tiles, search,
a list layout and who is on each canvas now; sharing with everyone in the workspace
(Can view or Can edit, chosen people's own role on top); a chat opens on the canvas that
holds it, or shows a request page when the person cannot open that canvas; the owner
answers requests in Needs you; and mentioning someone who cannot open the canvas offers
to share it (the owner) or to ask the owner (an editor). By the user's decision,
everyone who can open a canvas is added to every chat on it, through Nest's service
identity, and taking the canvas away asks whether they leave those chats too. Nest
stores it in migrations `023_canvas_workspace_access.sql` and
`024_canvas_chat_grants.sql`, with no engine change; deployments must snapshot both
databases. See [the design](superpowers/specs/2026-12-10-canvas-workspace-sharing-and-access-design.md)
and [SPEC.md](SPEC.md#canvases-page-workspace-sharing-and-canvas-access). Implemented on
`feat/switchyard-canvas`; not pushed or deployed. Risk to keep in mind: placing a private
chat on a shared or workspace canvas shares that chat with everyone who can open the
canvas.

## Switchyard canvas — tasks on the canvas (after the pilot release)

Planned for after the pilot release with the current canvas PR (#96). The details
are not decided; a design comes first. The starting point is the throwaway prototype
`switchyard-tasks-spike.html` (kept outside the repo with the other prototypes).

This reverses anti-goal 1 of the
[canvas design](superpowers/specs/2026-11-08-switchyard-canvas-design.md) ("agents,
inputs and sandboxes are never boxes wired together on the canvas") for tasks.
The direction from the prototype:

- **Tasks are canvas items next to chats:**
  - each has a goal, when it's done, its agents and an optional sandbox;
  - a task runs once or repeats, and shows its runs, progress and last result.
- **Inputs and schedules are items wired into tasks:**
  - inputs include email, app feeds, voice notes, files, a chat and webhooks;
  - one schedule can start several tasks.
- **Chats and tasks connect:**
  - a chat can create many tasks;
  - a task passes its results to several chats or to another task.
- **Agents may propose a task from a chat but always ask first** (Create task /
  Edit first / Not now).
- **The canvas tool rail gains** New task, Add input and Add schedule, next to New
  chat and Draw area.

This touches several items already listed: Phase 4's "Where it runs" (sandboxes,
upstream U5), the result strip and app feed Phase 5 candidates, and "Waiting for
several chats". It may also reuse Milestone 1's task and review records.

## First-visit visual orientation

Implemented for review: a replayable three-step spotlight tour, offered by the
sidebar's tour card on a first visit and by Quick tour in the account menu, walking
New chat and Chats, Agents and Community through the sidebar, with keyboard controls
and mobile navigation handling. This supplements existing
personal-agent onboarding; it does not provision an agent or require completion.

- Project naming reliability: first-send inference moves from a browser request to
  a durable core job, with bounded retry, restart recovery and manual-edit priority.
  The existing chat-first UI and editable project details remain the entry points.

## Canvas chat windows: a full chat session per window

Desktop floating mode shows up to four chat windows with one message box, in the
active window; the others are live read-only threads (see
`docs/superpowers/specs/2026-11-19-canvas-chat-windows-design.md`). If one box
proves limiting (drafts, attachments or a reply in progress in several chats at
once), the follow-up is option 1 of that design: a full chat session, with its own
composer, per window.
