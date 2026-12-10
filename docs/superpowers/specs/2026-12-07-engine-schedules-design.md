# One scheduler: canvas schedules on the engine's recurring schedules — design

Branch: `feat/switchyard-canvas` (behind `NEST_ENABLE_CANVAS`, not released). Replaces the product-owned scheduler of the
Switchyard canvas (Phase 3, SPEC "Switchyard canvas" items 1, 4, 6, 9, 11, 13–16) with OrgOps' recurring schedules
(`vendor/orgops/apps/api/src/routes/schedules.ts`, `recurring-scheduler.ts`, engine migration 056). Resolves upstream
proposal U3 in `2026-11-08-switchyard-canvas-design.md`.

## Intent

Today two schedulers run side by side. Nest keeps schedules in its product DB (`product_schedules`,
`product_schedule_runs`) and books each run as a future `agent.scheduled.trigger` posted by Switchyard. The engine has
its own recurring schedules, which agents create from chat with their schedule tools ("post this every Monday"). The
canvas shows only Nest's: an agent's recurring schedule never appears on the clock, the card strip, the Scheduled list or
Needs you, and cannot be paused or deleted there.

The person wants one scheduler. The engine owns recurring schedules (AGENTS.md: OrgOps owns execution; Nest calls HTTP).
Nest keeps the canvas experience and fills the gaps the engine leaves, in Nest, without a second timer. Nothing is
released, so there is no data to migrate.

## Goals

- Every repeating schedule in a chat, made on the canvas or by an agent, is one engine `recurring_schedules` row, shown
  the same way everywhere the canvas shows schedules today, with the same actions.
- The canvas experience stays as specified (clock popover, badges and strips, Scheduled list, Run now, missed runs in
  Needs you, typed repeats in the bottom box), except where this document says otherwise.
- Nest stores no schedule and runs no schedule timer.

## Non-goals

- Webhook and app-event triggers. They start a run at once when called; the engine has nothing like them. They stay as
  they are (`product_triggers`, `hooks.ts`, `app-triggers.ts`).
- Changing the engine. Gaps are filled in Nest (the person's call). Upstream proposals can follow later.
- New schedule kinds or UI beyond what exists.

## Anti-goals

- A Nest-side timer or table that books or fires schedule runs. That is the second scheduler this removes.
- A Nest copy of engine schedules that can drift from the engine.
- Hiding agent-made schedules or treating them as second class.

## Constraints

- `vendor/orgops` is not edited. Nest reaches the engine through `packages/orgops-client` only (no engine DB reads).
- The engine's schedule API: `POST/GET /api/schedules`, `PATCH/DELETE /api/schedules/:id`. Fields: `name`, `channelId`,
  `targetAgentName`, `cronExpression`, `timezone`, `text`, `payload` (merged into each run's event payload), `status`
  `ACTIVE|PAUSED`, `misfirePolicy`, `nextFireAt`, `lastOccurrenceAt`, `lastError`, `createdByType` `HUMAN|AGENT`,
  `createdById`, `version` (optimistic, 409 on mismatch). Anyone who can post in the chat may create, edit or delete any
  schedule there; the target agent must be in the chat. The engine pauses a schedule (with `lastError`) when its agent
  leaves the chat. It posts no event when a schedule is created, changed or deleted.
- Each run is an `agent.scheduled.trigger` event, source `system:scheduler`, payload `{...payload, text,
  targetAgentName, scheduleId, scheduledFor}`, idempotency key `schedule:<id>:<scheduledFor>`. The engine delivers it to
  the target agent with receipt retries.
- The stopped Switchyard agent and the `switchyard.agent` setting are kept as they are; Switchyard still posts notes,
  hand-offs, Run now and one-off runs.
- Product migrations are numbered under `packages/db/migrations`; migration 015 also creates `product_triggers`, so it
  stays as it is.

## Approaches considered

1. **Show engine schedules beside Nest's** (two schedulers, one list). Smallest change, but keeps two timers, two
   permission models and two run records. Rejected by the person: no reason to support two schedulers.
2. **Engine as the only scheduler; Nest adapts and fills gaps in Nest** — chosen. Nest translates its rules to cron,
   keeps product metadata in the schedule's `payload`, derives runs and missed runs from engine events, and posts
   one-off runs itself as single delayed events (the way agents already do).
3. **Engine as the only scheduler; extend OrgOps first** for the gaps (one-off schedules, run history, creator checks).
   Cleaner long term, but blocks the canvas on upstream reviews. Not chosen now; the gaps listed below are candidates
   for later upstream proposals.

## Design

### Where each kind of schedule lives

| Kind | Record | Fires |
|---|---|---|
| Repeating (daily, weekdays, weekly, monthly, interval), from the canvas or an agent | engine `recurring_schedules` | engine, as `system:scheduler` |
| Once (a weekday and time), from the canvas | the single future `agent.scheduled.trigger` itself, posted by Switchyard with `deliverAt` | engine delivers it when due |
| Once, booked by an agent | its own future event (unchanged: today's `agentMade`) | engine |
| Webhook and app triggers | `product_triggers` (unchanged) | Nest, on the call |

`product_schedules` and `product_schedule_runs` are dropped by a new product migration (`021_drop_schedules.sql`, runs
table first for its foreign key). The store keeps only the trigger methods (renaming `store.schedules` to
`store.triggers` is the builder's call). `SchedulePausedReason` and `schedulePausedWhy` stay: triggers use them.

### Rules to cron

Nest's rule picker and typed repeats keep producing a `ScheduleRule`; Nest translates it on save and keeps the rule for
display.

- `daily{time}` → `m h * * *`; `weekdays{time}` → `m h * * 1-5`; `weekly{days,time}` → `m h * * <days>` (Nest's Mon=0
  becomes cron's Mon=1, Sun=0); `monthly{dom,time}` → `m h dom * *`.
- `interval{mins}`: only intervals cron can express on the clock. Allowed values: 5, 10, 15, 20, 30 minutes
  (`*/n * * * *`) and 60, 120, 180, 240, 360, 480, 720, 1440 minutes (`0 */h * * *`, `0 0 * * *` for 1440). The
  schema narrows `mins` to this set; the popover keeps 5, 15, 30, 60; a typed repeat of another length is refused with
  the existing "not scheduled" chip and copy naming the allowed lengths. Runs fall on the clock (:00, :15, …), not on the
  save time. This is a change from today and goes in SPEC.
- `once{day,time}`: not a cron; see One-off runs.
- `misfirePolicy` is `FIRE_ONCE` (today's behaviour: one late run, never a burst).
- A rule parsed back from a cron the canvas did not write (an agent's) is shown with `ruleText` when it matches one of
  the shapes above, else as the raw cron with its timezone (for example `Cron 0 9 * * 1 · Europe/Sofia`). Such a
  schedule can be paused, deleted and run. A prompt-only or agent-only edit keeps its cron and time zone (only the
  engine's `text`, `name` and agent change); its rule changes only by taking one from the picker.

### What Nest writes into an engine schedule

- `text`: today's run text, `Scheduled run · {ruleText} · set up by {username}\n\n{prompt}`, so the chat renders runs
  as now (`timeline.ts` reads its first line). Rewritten on every edit of rule or prompt.
- `name`: the prompt's first line, cut to 120 characters (the engine's own Schedules page shows it).
- `payload.nest`: `{v: 1, rule, setBy, paused?}` (final review: no `prompt`; the engine's `text` is the prompt's
  source of truth, read after its first line, and `rule` is shown only while `ruleToCron(rule)` is still the cron, so
  an agent's or the engine page's change is never hidden or written back); `setBy` is the creator's name (a username, or the agent's name for an agent's
  schedule) and survives the creator's account going away. The engine merges `payload` into each run's event payload,
  so runs carry it too. A schedule without `payload.nest` (an agent's, or one made elsewhere, never edited on the
  canvas) shows its `text` as the prompt and its cron as the rule.
- Ownership never changes: the creator is the engine's `createdByType`/`createdById`. Editing an agent's schedule on
  the canvas writes `payload.nest` (so the edited rule and prompt round-trip) with `setBy` still the agent, and its run
  text still says `set up by {agent}`. It never counts toward a person's limits and the tick's creator check skips it.
- Nest calls the engine with the person's own session (`orgops.humanRequest`), so the engine records them as creator
  (`createdById` = their human id) and applies its own access rule.

### Permissions

The canvas keeps its own rules on top of the engine's, enforced in Nest's routes:

- Edit (prompt, agent, rule): the human creator. For a schedule an agent made, any chat member.
- Pause, resume, delete: the creator or any chat member (today's `canManage`); Run now also needs post access. The
  creator keeps both rights whatever gives them post access (final review ruling).
- View-role canvas members see badges and strips but get no clock and edit nothing (unchanged).

Agents and the engine's own Schedules page follow the engine's rule (anyone who can post). That is accepted.

### Runs, missed runs and Needs you

There is no runs table. Nest derives runs from engine events when it lists schedules:

- The runs of a schedule are its `agent.scheduled.trigger` events (`payload.scheduleId` = its id): scheduled ones
  (`system:scheduler`) and Run now ones (Switchyard, `payload.kind: 'manual'`). Only the newest run matters (the strip,
  `lastRun` and Needs you show nothing older), so Nest does not page history. It finds the newest run from the engine's
  `lastOccurrenceAt` (scheduled) and the newest Switchyard Run now for that id: per chat, one events query for trigger
  events created since the oldest of those times (minus a minute), however long ago that was. A monthly schedule's run
  from three weeks ago is found; a 5-minute schedule's many runs do not push out another's.
- A run has started when an `agent.turn.started` from `agent:<target>` follows the run event's own `createdAt` (when
  it was posted, not `scheduledFor`) within `MISSED_GRACE_MS` (10 min); else it is missed, and late when a turn starts
  within 24 h. So a run the engine posts late after an outage counts from when it was posted. Missed reason, computed
  when read: runner offline, agent stopped, no turn started. `engine unavailable` goes: occurrences the engine skipped
  while down leave no event (it posts one late run, `FIRE_ONCE`).
- Needs you shows a missed item for a schedule whose newest run is missed (a later run, scheduled or Run now, clears
  it, as `supersedeMissed` did), and a paused item for one Nest or the engine paused. For a schedule made on the canvas
  it goes to the creator, as today; for an agent's schedule, to every chat member who can post. Needs you reads with
  the viewer's session, so a creator who can no longer view the chat no longer sees its item (they could not act on it).
  Run now in Needs you and the digest works as today.
- A schedule the engine paused shows as paused. Its reason: `agent-left` when `lastError` says the agent left;
  `access` or `unavailable` when Nest paused it (below).

### What Nest still does on its tick

The flows tick no longer books anything and takes no lease: every API process checks, and its pauses are idempotent
(as SPEC item 6 says). For engine schedules with `payload.nest`, it pauses
(engine `PATCH status: PAUSED`, with `payload.nest.paused` = reason) any whose creator can no longer post in the chat
(`access`) or whose chat is gone (`unavailable`), the checks today's `check` makes. Resuming clears `payload.nest.paused`.
It reads schedules once per tick. Which identity the tick uses for that PATCH (the service client as NestSystem, or
nothing at all if the engine refuses it) is checked first in the plan; if the engine refuses it, the canvas shows the
schedule as needing attention instead of pausing it.

### One-off runs

A `once` schedule from the canvas is one future `agent.scheduled.trigger` posted by Switchyard with `deliverAt`, target
the chosen agent, payload `{kind: 'once', scheduleId, text, nest: {v: 1, rule, setBy, timezone}}` and idempotency key
`nest:once:<scheduleId>:<dueAt>` (`scheduleId` is the client's id, as today's `NewScheduleSchema.id`; it survives an
edit, which reposts under the same id). It is listed from the engine's
scheduled events (`/api/events?scheduled=1`, as `agentMade` is today, now keeping Switchyard events with
`payload.kind: 'once'` as well as agents'). Edit = delete the event and post a new one; delete = delete the event
(`deleteEvent`, 409 means it already fired). Pausing a one-off is not offered (delete it instead). After it fires it is
a run like any other and leaves the list. A fired one-off whose run was missed still shows in Needs you, with Run now
(Nest reads Switchyard `once` triggers posted in the last 24 h for this, and reposts its payload for Run now), as
today.

### Routes

`/api/flows/schedules` keeps its paths and shapes, so the UI changes little:

- `GET` returns `{schedules, agentMade, triggers}`. `schedules`: the viewer's chats' engine schedules and canvas
  one-offs, as `ScheduleView` (ids are engine ids, or event ids for one-offs, with a `source` field
  `canvas | agent | once`), each with `lastRun`, `canEdit`, `canManage`. `agentMade`: agents' one-off events, unchanged.
  `triggers`: unchanged.
- `POST` translates and creates (engine schedule, or a one-off event), checks the limits (10 per chat, 100 per creator,
  counting engine schedules made from the canvas), joins the agent to the chat when allowed (as today) and posts the
  `Scheduled · …` note.
- `PATCH /:id`, settings (prompt, agent, rule): conflicts are about what people edit, not the engine's `version`
  (which the engine raises on every run and on its own pauses). `ScheduleView.version` is a Nest edit version: a short
  hash of the rule, prompt, agent and status as shown. A PATCH whose version no longer matches answers today's 409
  `{error: 'Schedule changed', current}`; otherwise Nest PATCHes the engine with the engine's current `version`, and
  retries once on an engine 409 that changed none of those fields.
- `PATCH /:id` on/off and `DELETE /:id`: no version check (the engine's `DELETE` has none either); the `version` query
  parameter is accepted and ignored, so the UI is unchanged.
- `POST /:id/run` posts the Run now trigger as Switchyard (`payload: {scheduleId, kind: 'manual', text}`), as today.
- The engine route stays reachable through the existing proxy; the canvas UI calls only `/api/flows/schedules`.

### UI

- Schedules made by agents appear with `set by <agent>` (today's agent-made style) in the strip, badge, Scheduled list
  (its "Set by agents" filter) and Needs you, with Pause, Delete and Run now.
- The interval choices and the typed-repeat copy follow the allowed lengths.
- Polling stays at 15 s and on focus (the engine posts no change events).

### Data and rollout

- Dev and test product DBs may hold schedules with a booked next run. The migration drops the tables; a booked run
  would still fire once. Before the migration runs, a one-time step on API start (or a script the builder adds) deletes
  the booked events listed in `product_schedules.next_event_id`. The builder picks the form; it must run before 021.
- No production data exists. SPEC, `docs/SUBMODULE_MIGRATION.md` (no new engine pin needed) and the Switchyard design
  doc (U3 resolved) are updated.

## Left to the builder

- Module layout of the new adapter (for example `flows/schedules.ts` replacing `scheduler.ts`), the store rename, and
  how runs are queried (one events query per chat or per tick).
- Exact copy for the refused interval and for raw-cron rules, within the existing style.
- Test layout. Tests run against a real engine (the browser harness's `createEngine`, or the API's engine test setup),
  not a mock of `/api/schedules` (AGENTS.md: test the adapter/engine boundary).

## Calls made for the person (check these)

- Intervals are limited to cron-expressible lengths and fall on the clock.
- One-off runs are delayed events, not engine schedules, and cannot be paused.
- Agent-made schedules can be edited by any chat member who can post.
- The engine's own rule (anyone who can post can change any schedule) applies outside the canvas.
- Runs and missed runs are derived from engine events; only each schedule's newest run is shown, as today.
- An agent's schedule goes to every chat member who can post in Needs you, and stays the agent's when someone edits it.
- Lateness counts from when the run was posted, so runs after an engine outage are not all reported missed; the
  `engine unavailable` missed reason goes.
- A creator who can no longer view a chat stops seeing its Needs you item.
