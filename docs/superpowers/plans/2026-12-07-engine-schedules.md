# Canvas Schedules on Engine Recurring Schedules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make OrgOps' `recurring_schedules` the canvas's only scheduler: Nest translates canvas rules to cron, stores
product metadata in the schedule's `payload.nest`, derives runs and missed runs from engine events, and posts one-off
runs as single delayed Switchyard events. Nest drops its own schedule tables and booking timer.

**Architecture:** A pure view module (`schedule-view.ts`) turns engine schedules, scheduled events and turn events into
the existing `ScheduleView`/`FlowNeed` shapes. A service module (`schedules.ts`, replacing `scheduler.ts`) calls the
engine through `@nest/orgops-client`: the viewer's own session for reads and edits, Switchyard's runner token for one-off
posts, Run now and the tick's pauses. Routes keep their paths and shapes, so the UI changes only where the data does.

**Tech Stack:** TypeScript, Hono, Zod, Vitest, SQLite (better-sqlite3), React; unchanged OrgOps engine at `vendor/orgops`.

**Spec:** `docs/superpowers/specs/2026-12-07-engine-schedules-design.md`

## Global Constraints

- `vendor/orgops` is not edited. Engine access is through `packages/orgops-client` only; no engine DB reads.
- Use npm, not pnpm. No full builds or browser suites locally; run focused vitest and `tsc --noEmit` per workspace. CI runs the rest.
- Tests hit a real engine (`createApp as createEngine` from `vendor/orgops/apps/api/src/app`); never mock `/api/schedules`.
- The stopped Switchyard agent and the `switchyard.agent` setting: never start, rename or delete them.
- Commits: conventional, local only (no push). No `Co-Authored-By` or Claude footer lines.
- Allowed interval minutes, verbatim: `5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440`.
- `misfirePolicy` is `FIRE_ONCE`. Run text: `Scheduled run · {ruleText} · set up by {setBy}\n\n{prompt}`. Name: the prompt's first line, cut to 120 characters.
- `payload.nest` is `{v: 1, rule, prompt, setBy, paused?}`; `paused` is `'access' | 'unavailable'`.
- One-off trigger payload: `{kind: 'once', scheduleId, text, nest: {v: 1, rule, prompt, setBy}}`, key `nest:once:<scheduleId>:<dueAt>`.
- Run now trigger payload: `{scheduleId, kind: 'manual', text}`.
- Limits: `MAX_SCHEDULES_PER_CHAT` (10) and `MAX_SCHEDULES_PER_CREATOR` (100), counting canvas-made engine schedules and canvas one-offs.
- `MISSED_GRACE_MS` (10 min) from the run event's `createdAt`; late if a turn starts within 24 h. The `'engine unavailable'` missed reason is removed.
- Raw-cron rule copy: `Cron {expression} · {timezone}`.
- Polling stays at 15 s and on focus.

## Review Focus

1. **An agent's schedule whose cron is not one of Nest's shapes** (for example `*/7 9-17 * * 1-5`): it must list as `Cron … · tz`, be pausable, deletable and runnable, and never crash the view or the strip. Test in Task 1 (`cronToRule` returns null) and Task 3 (`GET` lists it with a `cron` rule).
2. **The engine pausing a schedule while Nest also tracks a reason** (agent left, then resumed by a person): resuming must clear `payload.nest.paused` and the engine's `lastError`, and Needs you must drop the paused item. Test in Task 4 (`resume clears both pause marks`).
3. **A PATCH racing an engine run** (the engine bumps `version` on every fire): an edit whose Nest edit version still matches must succeed after one retry, not answer 409. Test in Task 4 (`edit retries once when only the engine version moved`).
4. **The tick's pause refused by the engine** (target agent left the chat, or the chat was deleted): the schedule must show as needing attention, the tick must not throw or loop, and logs carry ids only. Test in Task 5 (`refused pause flags the schedule`).
5. **A one-off edited after it already fired** (`deleteEvent` answers 409): the edit must answer 409 `Schedule changed` with no second event posted. Test in Task 4 (`editing a fired one-off answers 409 and posts nothing`).

---

### Task 1: Cron rules, allowed intervals and the edit version (schemas)

**Files:**
- Create: `packages/schemas/src/schedule-cron.ts`
- Modify: `packages/schemas/src/schedules.ts` (`ScheduleRuleSchema` interval, `nextRunAt` interval branch, `parseScheduleText` interval branch, `ruleText`/`shortRule`, `MissedReason`, `ScheduleView`, export of the new module from the package index)
- Test: `packages/schemas/src/schedule-cron.test.ts`, `packages/schemas/src/schedules.test.ts`

**Interfaces:**
- Produces:
  - `INTERVAL_MINUTES: readonly [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440]`
  - `type CronRule = {kind: 'cron'; expression: string; timezone: string}`; `type ShownRule = ScheduleRule | CronRule`; `RuleLike` gains `CronRule`.
  - `ruleToCron(rule: Exclude<ScheduleRule, {kind: 'once'}>): string`
  - `cronToRule(expression: string): Exclude<ScheduleRule, {kind: 'once'}> | null`
  - `editVersion(fields: {rule: ShownRule; prompt: string; agent: string; on: boolean}): number` (FNV-1a 32-bit over the JSON of those fields, a non-negative integer)
  - `MissedReason = 'runner offline' | 'agent stopped' | 'no turn started'`
  - `ScheduleView` becomes `Omit<Schedule, 'rule'> & {rule: ShownRule; source: 'canvas' | 'agent' | 'once'; setBy: string; lastRun: ScheduleRun | null; chatTitle: string; canEdit: boolean; canManage: boolean}`. `version` is the edit version. `createdBy` stays: the human id, or the agent name for `source: 'agent'`.
  - `ScheduleRun.status` drops `'booked'`; `ScheduleRun.id` is the trigger event id; `eventId` is the same id.

- [ ] **Step 1: Write the failing tests** (`schedule-cron.test.ts`)

```ts
it('maps every rule shape to cron', () => {
  expect(ruleToCron({kind: 'daily', time: '09:05'})).toBe('5 9 * * *');
  expect(ruleToCron({kind: 'weekdays', time: '18:30'})).toBe('30 18 * * 1-5');
  expect(ruleToCron({kind: 'weekly', days: [0, 2, 6], time: '09:00'})).toBe('0 9 * * 1,3,0');
  expect(ruleToCron({kind: 'monthly', dom: 28, time: '07:00'})).toBe('0 7 28 * *');
  expect(ruleToCron({kind: 'interval', mins: 15})).toBe('*/15 * * * *');
  expect(ruleToCron({kind: 'interval', mins: 60})).toBe('0 */1 * * *');
  expect(ruleToCron({kind: 'interval', mins: 720})).toBe('0 */12 * * *');
  expect(ruleToCron({kind: 'interval', mins: 1440})).toBe('0 0 * * *');
});
it('reads back what it writes, and nothing else', () => {
  for (const rule of SAMPLE_RULES) expect(cronToRule(ruleToCron(rule))).toEqual(rule);
  expect(cronToRule('0 9 * * 0,1')).toEqual({kind: 'weekly', days: [0, 6], time: '09:00'});
  expect(cronToRule('*/7 9-17 * * 1-5')).toBeNull();
  expect(cronToRule('0 9 31 * *')).toBeNull();
  expect(cronToRule('*/45 * * * *')).toBeNull();
  expect(cronToRule('not a cron')).toBeNull();
});
it('changes the edit version only with what people edit', () => {
  const base = {rule: {kind: 'daily', time: '09:00'} as const, prompt: 'Recap', agent: 'Pip', on: true};
  expect(editVersion(base)).toBe(editVersion({...base}));
  expect(editVersion(base)).not.toBe(editVersion({...base, prompt: 'Recap!'}));
  expect(editVersion(base)).not.toBe(editVersion({...base, on: false}));
  expect(Number.isInteger(editVersion(base)) && editVersion(base) >= 0).toBe(true);
});
```

In `schedules.test.ts`: `ScheduleRuleSchema` refuses `{kind:'interval', mins: 45}` and accepts each `INTERVAL_MINUTES` value; `parseScheduleText('every 45 min', …)` returns null and `'every 15 min'` parses; `nextRunAt({kind:'interval', mins: 15}, 'UTC', Date.UTC(2026,11,7,9,7))` is `Date.UTC(2026,11,7,9,15)` and `mins: 120` from `09:07` is `10:00` (clock-aligned from local midnight in the zone); `ruleText({kind:'cron', expression:'0 9 * * 1', timezone:'Europe/Sofia'})` is `'Cron 0 9 * * 1 · Europe/Sofia'`.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run packages/schemas/src/schedule-cron.test.ts packages/schemas/src/schedules.test.ts`
Expected: FAIL, `ruleToCron` not exported; interval 45 accepted.

- [ ] **Step 3: Implement** in `schedule-cron.ts` and `schedules.ts`. Nest days Mon=0…Sun=6 map to cron `(d + 1) % 7`; `cronToRule` returns weekly days sorted ascending in Nest order. `cronToRule` accepts only the exact field shapes `ruleToCron` writes (plus any day order), with numbers without leading zeros. The interval refine message: `Repeat every 5, 10, 15, 20 or 30 minutes, or every 1, 2, 3, 4, 6, 8, 12 or 24 hours`. The typed-repeat refusal reuses this text.

- [ ] **Step 4: Run to verify they pass**, then `npx tsc --noEmit -p packages/schemas`.
Expected: PASS; tsc clean for the package (dependants may now fail to compile; later tasks fix them).

- [ ] **Step 5: Commit** `feat(schemas): map canvas rules to cron and narrow intervals`

### Task 2: Engine schedule calls in orgops-client

**Files:**
- Modify: `packages/orgops-client/src/index.ts` (human calls), `packages/orgops-client/src/service.ts` (service calls)
- Test: `packages/orgops-client/src/service.test.ts` (or a new `schedules.test.ts` beside it, against a real engine)

**Interfaces:**
- Produces:
  - `type EngineSchedule = {id: string; name: string | null; channelId: string; targetAgentName: string; cronExpression: string; timezone: string; text: string; payload: Record<string, unknown>; status: 'ACTIVE' | 'PAUSED'; misfirePolicy: string; nextFireAt: number | null; lastOccurrenceAt: number | null; lastError: string | null; createdByType: 'HUMAN' | 'AGENT'; createdById: string | null; version: number; createdAt: number; updatedAt: number}` (match the engine's `rowToApi`; read it).
  - `type EngineScheduleInput = {name?: string; channelId: string; targetAgentName: string; cronExpression: string; timezone: string; text: string; payload?: Record<string, unknown>; status?: 'ACTIVE' | 'PAUSED'; misfirePolicy?: 'FIRE_ONCE'}`; `EngineSchedulePatch = Partial<EngineScheduleInput> & {version?: number}`.
  - On `OrgOpsClient`: `schedules: {list(headers: HeadersInit, channelId?: string): Promise<EngineSchedule[]>; create(headers, input: EngineScheduleInput): Promise<EngineSchedule>; patch(headers, id: string, patch: EngineSchedulePatch): Promise<EngineSchedule>; remove(headers, id: string): Promise<void>}`. Non-2xx throws `EngineError(status, path)`; `remove` treats 404 as done.
  - On `ServiceClient`: `schedules(): Promise<EngineSchedule[]>`, `patchSchedule(id: string, patch: EngineSchedulePatch): Promise<EngineSchedule>` (throws `EngineError` on non-2xx).

- [ ] **Step 1: Write the failing test**: create a schedule as a human through `client.schedules.create`, list it as that human and as the service, patch its status to `PAUSED` with the service, patch with a stale `version` and expect `EngineError` status 409, remove it twice (second is a no-op).
- [ ] **Step 2: Run** `npx vitest run packages/orgops-client` — Expected: FAIL, `schedules` undefined.
- [ ] **Step 3: Implement** with the existing `humanRequest`/`call` helpers.
- [ ] **Step 4: Run** the same command plus `npx tsc --noEmit -p packages/orgops-client` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(orgops-client): engine recurring schedule calls`

### Task 3: Schedule views, runs and the list route

**Files:**
- Create: `apps/api/src/flows/schedule-view.ts` (pure), `apps/api/src/flows/schedules.ts` (service and routes; replaces `scheduler.ts`)
- Delete: `apps/api/src/flows/scheduler.ts` (move `schedulePausedWhy` into `schedules.ts`; update the import in `hooks.ts`)
- Modify: `apps/api/src/flows/routes.ts` (register the new routes; Needs you calls `scheduleNeeds`), `apps/api/src/app.ts:29,149-157,195` (create the new service, no scheduler tick yet), `apps/api/src/server.ts` if it names the scheduler
- Test: `apps/api/src/flows/schedule-view.test.ts`, rewrite `apps/api/src/flows/schedules.test.ts` (keep its engine harness: `createEngine`, `RUNNER`, `login`, `chat`, `emit`, `turnStarted`; drive engine runs with `engine.recurringScheduler.tick()` under faked `Date`)

**Interfaces:**
- Consumes: Task 1 (`cronToRule`, `editVersion`, `ShownRule`, `ScheduleView`), Task 2 (`orgops.schedules`, `EngineSchedule`).
- Produces in `schedule-view.ts`:
  - `type NestMeta = {v: 1; rule: ScheduleRule; prompt: string; setBy: string; paused?: 'access' | 'unavailable'}`; `readNest(payload: unknown): NestMeta | null` (validates with Zod; anything else is null).
  - `scheduleFromEngine(s: EngineSchedule): Omit<ScheduleView, 'lastRun' | 'chatTitle' | 'canEdit' | 'canManage'>`: `source` is `'canvas'` when `createdByType === 'HUMAN'`, else `'agent'`; `rule` from `payload.nest.rule`, else `cronToRule`, else `{kind:'cron', expression, timezone}`; `prompt` from `payload.nest.prompt`, else `text`; `setBy` from `payload.nest.setBy`, else `createdById`; `on = status === 'ACTIVE'`; `nextAt = on ? nextFireAt : null`; `pausedReason`: `payload.nest.paused` if set, else `'agent-left'` when `status === 'PAUSED'` and `lastError` contains `is no longer an active AGENT participant`, else null.
  - `scheduleFromOnce(e: EngineEvent): ...same Omit type` with `source: 'once'`, `id = payload.scheduleId`, `nextAt = deliverAt`, `on: true`.
  - `newestRun(scheduleId: string, triggers: EngineEvent[], turns: EngineEvent[], agent: string, health: {runnerOnline: boolean; agentRunning: boolean}, now: number): ScheduleRun | null` — newest trigger with `payload.scheduleId === scheduleId`; `started` if a turn from `agent:<agent>` has `createdAt` in `[run.createdAt, run.createdAt + MISSED_GRACE_MS]`; `late` if one falls within 24 h after that; `missed` once `now > createdAt + MISSED_GRACE_MS` with no turn, reason `runner offline` / `agent stopped` / `no turn started` in that order. A newest run still inside its grace window with no turn is not settled: use the newest settled run before it (or null), so the strip keeps showing the previous state. `kind` is `'manual'` when `payload.kind === 'manual'`, else `'scheduled'`. `dueAt` is `payload.scheduledFor` when numeric, else `createdAt`.
  - `scheduleNeeds(views: ScheduleView[], viewer: Human): FlowNeed[]` — paused and missed items with today's keys, copy and gates; recipients: `source !== 'agent'` → only when `createdBy === viewer.id`; `source === 'agent'` → when `canManage`. Missed gate is `{kind:'missed', scheduleId, runId: run.id}`.
- Produces in `schedules.ts`: `createSchedules({store, orgops, token, switchyard, now, log})` returning `{list(headers, viewer, channels): Promise<{schedules: ScheduleView[]; agentMade: AgentMadeSchedule[]}>; needs(headers, viewer, channels): Promise<FlowNeed[]>; tick(): Promise<void>; now: () => number}`; `registerScheduleRoutes(routes, {store, orgops, switchyard, schedules, tools, triggers})`; `schedulePausedWhy` (unchanged).

List details: one `orgops.schedules.list(headers)`; one `/api/events?scheduled=1&limit=200` (agents' future events become `agentMade`, Switchyard ones with `payload.kind === 'once'` become one-off views); per chat with schedules, one trigger query `{channelId, type: 'agent.scheduled.trigger', after: <oldest of lastOccurrenceAt and 24 h ago, minus 60 s>, order: 'desc', limit: '200'}` and one turns query `{channelId, type: 'agent.turn.started', after: same}`, read with the service client (runner token sees `system:scheduler` events). Runner and agent health from the service snapshot (`runners()`, `agent(name)`), at most once per request. Rights: `canManage` = the flows rule's post access (`channelAccess(channel, viewer).member`); `canEdit` = `canManage && (source === 'agent' || createdBy === viewer.id)`.

- [ ] **Step 1: Write the failing pure tests** (`schedule-view.test.ts`): `scheduleFromEngine` for a canvas schedule with `payload.nest`, for an agent schedule with mappable cron (`0 9 * * 1` → weekly Monday 09:00, `setBy` = agent name, `source: 'agent'`), for an unmappable cron (rule `{kind:'cron', …}`), and for an engine-paused one (`pausedReason: 'agent-left'`); `newestRun` for started, late, missed with each reason, a run still inside its grace window (null), and a Run now newer than a scheduled run (`kind: 'manual'`).
- [ ] **Step 2: Run** `npx vitest run apps/api/src/flows/schedule-view.test.ts` — Expected: FAIL, module missing.
- [ ] **Step 3: Implement `schedule-view.ts`.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Write the failing engine tests** in `schedules.test.ts`:
  - `lists an agent's recurring schedule as set by the agent`: as runner, `POST /api/schedules` with header `x-orgops-source-agent: Pip`… (use whatever source header the engine reads for `sourceAgentName`; read `vendor/orgops/apps/api/src/app.ts` auth), cron `0 9 * * 1`; `GET /api/flows/schedules` as a member shows it with `source: 'agent'`, `setBy: 'Pip'`, `canEdit: true`, `canManage: true`, rule weekly.
  - `lists an unmappable cron as a cron rule`: cron `*/7 9-17 * * 1-5` → `rule.kind === 'cron'`.
  - `derives the newest run from engine fires`: create via engine as a human with `payload.nest`, set `Date` to the fire time, `engine.recurringScheduler.tick()`, emit `turnStarted` → `lastRun.status === 'started'`; next fire without a turn, advance 11 min → `missed`, reason `no turn started`, and `GET /api/flows/needs` for the creator holds `missed:<eventId>`, but not for another member; for an agent schedule the other member gets it.
  - `a viewer who left the chat no longer sees its items`.
- [ ] **Step 6: Run** `npx vitest run apps/api/src/flows/schedules.test.ts` — Expected: FAIL (routes still old or missing).
- [ ] **Step 7: Implement** `createSchedules().list/needs`, the `GET` route, Needs you wiring in `routes.ts`, the app wiring, and delete `scheduler.ts`. The mutation routes are Task 4's; until then they may answer 501 so the app compiles.
- [ ] **Step 8: Run** the schedules, schedule-view, hooks and app-triggers tests plus `npx tsc --noEmit -p apps/api` — Expected: PASS.
- [ ] **Step 9: Commit** `feat(api): list canvas schedules from engine recurring schedules`

### Task 4: Create, edit, pause, delete and Run now

**Files:**
- Modify: `apps/api/src/flows/schedules.ts`
- Test: `apps/api/src/flows/schedules.test.ts`

**Interfaces:**
- Consumes: Task 3's service, views and `readNest`; Switchyard `post(ServicePost)` with `deliverAt`, `type: 'agent.scheduled.trigger'`, `kind: 'run'`; service `deleteEvent(id)` (409 = already delivered).
- Produces: routes `POST /api/flows/schedules`, `PATCH /api/flows/schedules/:id`, `DELETE /api/flows/schedules/:id`, `POST /api/flows/schedules/:id/run`, same request and response shapes as today (`NewScheduleSchema`, `SchedulePatchSchema`, `ScheduleView`, 409 `{error: 'Schedule changed', current}`).

Behaviour:
- `POST`: validate `NewScheduleSchema`; refuse the Switchyard agent (400) and an agent not in the chat (409 `Add {agent} to the chat first`), joining it first when today's `join` allows; enforce both limits (409 with today's copy) counting views with `source !== 'agent'` (per chat) and `source !== 'agent' && createdBy === viewer.id` (per creator). Repeating rule → `orgops.schedules.create(viewerHeaders, {name, channelId, targetAgentName, cronExpression: ruleToCron(rule), timezone, text, payload: {nest: {v: 1, rule, prompt, setBy: viewer.username}}, misfirePolicy: 'FIRE_ONCE'})`. `once` → Switchyard post with `deliverAt = nextRunAt(rule, tz, now)` and the Global Constraints payload and key. Then post today's `Scheduled · …` note. Respond 201 with the view.
- `PATCH` settings: 404 when not visible; 403 unless `canEdit`; 409 with `current` when `body.version !== view.version`. Repeating: PATCH the engine with the engine `version`, new `text`, `name`, `cronExpression`, `targetAgentName` and `payload.nest` (keep the creator's `setBy`; an agent schedule gets `setBy` = its agent); on an engine 409, re-read, and if the edit version still matches retry once, else 409 `Schedule changed`. `once`: `deleteEvent`; 409 → answer 409 `Schedule changed` (`current: null`), post nothing; else post the new event under the same `scheduleId`.
- `PATCH` on/off (`on` alone, `version` ignored): 403 unless `canManage`; 400 for a one-off; PATCH `status`, and on resume drop `payload.nest.paused`.
- `DELETE`: `canManage`; repeating → `orgops.schedules.remove`; one-off → `deleteEvent` (409 fine).
- `POST /:id/run`: `canManage`; post the Run now trigger (payload in Global Constraints) to the schedule's agent; for a fired one-off listed in Needs you, repost its `nest` text.

- [ ] **Step 1: Write the failing engine tests:** `creates a weekly schedule on the engine` (engine row has cron `0 9 * * 1`, `createdByType: 'HUMAN'`, `payload.nest.setBy` = owner's username, text first line `Scheduled run · Every Monday at 09:00 · set up by owner`); `refuses a 45 minute interval` (400); `enforces the per-chat limit` (11th → 409); `a once schedule is one delayed Switchyard trigger` (one future trigger with the key `nest:once:<id>:<dueAt>`); `only the creator edits a canvas schedule; any poster edits an agent's` (mate gets 403, then 200 on the agent's); `stale edit version answers 409 with current`; `edit retries once when only the engine version moved` (fire a run between the GET and the PATCH); `editing a fired one-off answers 409 and posts nothing`; `resume clears both pause marks` (`payload.nest.paused` and engine `lastError`); `delete removes the engine row`; `Run now posts a manual trigger and clears the missed item`.
- [ ] **Step 2: Run** `npx vitest run apps/api/src/flows/schedules.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the routes.
- [ ] **Step 4: Run** the same plus `npx tsc --noEmit -p apps/api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): create and change canvas schedules on the engine`

### Task 5: The tick pauses schedules whose creator lost access

**Files:**
- Modify: `apps/api/src/flows/schedules.ts` (`tick`), `apps/api/src/app.ts` (flows tick calls `schedules.tick()` after `handoff.tick()`, under the existing lease)
- Test: `apps/api/src/flows/schedules.test.ts`

**Interfaces:**
- Consumes: service `schedules()`, `patchSchedule()`, `channels()`, `humans()`, `accessReader`/`channelAccess` from `./access`.
- Produces: `tick(): Promise<void>`; a flagged schedule's view has `pausedReason` set (`'access'` or `'unavailable'`) while `on` stays true, and Needs you shows today's paused item for it.

Behaviour: once per tick, list engine schedules with the service; for each ACTIVE one with `payload.nest` and `createdByType === 'HUMAN'`, find the creator (by `createdById`) and the chat. Chat gone → reason `unavailable`; creator gone or no post access by the flows rule → `access`. PATCH `{status: 'PAUSED', payload: {...payload, nest: {...nest, paused: reason}}, version}`. On `EngineError` (any status), keep a per-process `Map<scheduleId, reason>` of flags that `list` reads to set `pausedReason`, and log `[flows] schedule <id> could not be paused: engine status <n>` once per id. Drop flags for schedules that are gone or whose reason no longer holds. Agent-made schedules are skipped.

- [ ] **Step 1: Write the failing tests:** `pauses a schedule whose creator left the chat` (engine `status: 'PAUSED'`, `payload.nest.paused: 'access'`, creator's Needs you holds `schedule-paused:<id>`); `refused pause flags the schedule` (remove the target agent from the chat so the engine answers 400; view shows `pausedReason: 'access'`, `on: true`; a second tick logs nothing new; logs contain no prompt text); `skips agent-made schedules`; `the tick books nothing` (no new trigger events after a tick).
- [ ] **Step 2: Run** `npx vitest run apps/api/src/flows/schedules.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** `tick` and the app wiring.
- [ ] **Step 4: Run** the same plus `npx tsc --noEmit -p apps/api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): pause canvas schedules whose creator lost access`

### Task 6: Drop the product schedule tables

**Files:**
- Create: `packages/db/migrations/021_drop_schedules.sql`
- Modify: `packages/db/src/schedules.ts` (keep only trigger methods and their types; drop `ScheduleRecord` and the schedule methods), `packages/db/src/index.ts:34` (migration list) and `:56` (store wiring; keep the `schedules` key name unless renaming is trivial; a rename to `triggers` must update every caller), `packages/db/src/projects.test.ts:24` (migration list assertion), any remaining imports of `ScheduleRecord`
- Modify: `apps/api/src/flows/schedules.ts` (cancel queued events on the tick)
- Test: `packages/db/src/schedules.test.ts` (or wherever the store is tested), `apps/api/src/flows/schedules.test.ts`

**Interfaces:**
- Produces: table `product_schedule_cancels(event_id TEXT PRIMARY KEY)`; store methods `pendingCancels(): string[]`, `cancelled(eventId: string): void`.

Migration 021, in order: `CREATE TABLE product_schedule_cancels (event_id TEXT PRIMARY KEY)`; `INSERT OR IGNORE INTO product_schedule_cancels SELECT next_event_id FROM product_schedules WHERE next_event_id IS NOT NULL`; `DROP TABLE product_schedule_runs`; `DROP TABLE product_schedules`. The tick, before anything else, calls service `deleteEvent` for each pending id (404 or 409 count as done) and then `cancelled(id)`; a transport error keeps it for the next tick.

- [ ] **Step 1: Write the failing tests:** a DB opened at migration 020 with one schedule holding `next_event_id = 'e1'`, migrated to 021, has no `product_schedules`/`product_schedule_runs` tables and `pendingCancels()` is `['e1']`; `product_triggers` rows survive; API test `cancels events booked before the upgrade` (insert a pending id for a real future Switchyard event, tick, the event is gone and the queue empty).
- [ ] **Step 2: Run** `npx vitest run packages/db apps/api/src/flows/schedules.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the migration, store trim and tick step.
- [ ] **Step 4: Run** `npx vitest run packages/db apps/api/src/flows` and `npx tsc --noEmit -p packages/db -p apps/api` (one project each) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): drop product schedule tables`

### Task 7: Canvas UI for engine schedules

**Files:**
- Modify: `apps/user-ui/src/canvas/schedule-jobs.ts`, `apps/user-ui/src/canvas/SchedulePopover.tsx` (`MINUTES` stays `[5, 15, 30, 60]`; monthly keeps dom), `apps/user-ui/src/canvas/ScheduledList.tsx`, `apps/user-ui/src/canvas/CanvasView.tsx` (schedule handlers around :894-900, :967-988, :1451-1625), `apps/user-ui/src/canvas/flows-api.ts`, `apps/user-ui/src/canvas/dock-schedule.ts` (typed-repeat refusal copy), `apps/user-ui/src/canvas/timeline.ts` if run payloads differ
- Test: the colocated `*.test.ts(x)` of each changed module

**Interfaces:**
- Consumes: Task 1's `ScheduleView` (`source`, `setBy`, `rule: ShownRule`), `INTERVAL_MINUTES`.

Behaviour: `scheduleJobs` sets `setBy` to `s.setBy` for `source === 'agent'`, else today's creator rule; agent-made engine schedules count in `agentMadeCount` and the "Set by agents" filter and keep Pause, Delete and Run now; Edit is shown when `canEdit`. A `cron` rule renders with `ruleText`/`shortRule`; its edit opens the picker with a default rule (replacing it). One-offs (`source: 'once'`) hide Pause. A flagged schedule (`on` with `pausedReason`) shows the paused badge style. The typed-repeat refusal chip names the allowed lengths (Task 1's message).

- [ ] **Step 1: Write the failing tests:** `schedule-jobs.test.ts` — an agent schedule job has `setBy: 'Pip'` and counts in `agentMadeCount`; a cron rule job text is `Cron */7 9-17 * * 1-5 · UTC`; a flagged job reads as paused; dock-schedule refuses `every 45 min` with the allowed-lengths copy; ScheduledList shows no Pause for a once job.
- [ ] **Step 2: Run** `npx vitest run apps/user-ui/src/canvas` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same plus `npm run --workspace @nest/user-ui lint` (tsc) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(user-ui): show agents' recurring schedules on the canvas`

### Task 8: Browser scenarios and docs

**Files:**
- Modify: `tests/browser/canvas/schedules.ts` (7 scenarios: drive engine runs with `recurringScheduler.tick()` where the harness books runs today; add one for an agent-made recurring schedule shown as `set by`), `docs/SPEC.md` (migrations :743-744, data :1517-1528, access :1584-1589, needs :1677-1690, routes :1734-1780, scheduler :1912-1979, Needs you :2095, schedules on canvas :2166-2263, limits :2360-2379, operations :2435-2443), `docs/superpowers/specs/2026-11-08-switchyard-canvas-design.md` (U3 at :377 resolved), `docs/SUBMODULE_MIGRATION.md` (no new pin; schedules now use engine recurring schedules)

- [ ] **Step 1: Update the browser scenarios**; typecheck them with the browser tests' tsconfig (`npx tsc --noEmit -p tests/browser` or the repo's equivalent). Do not run the browser suite locally; CI runs it.
- [ ] **Step 2: Update the docs** to describe the final behaviour (one scheduler, clock-aligned intervals, one-offs as delayed events, derived runs, the tick's pause and flag, migration 021 and its cancel queue).
- [ ] **Step 3: Run** `npm test` for the touched workspaces only (`npx vitest run packages/schemas packages/orgops-client packages/db apps/api/src/flows apps/user-ui/src/canvas`) — Expected: PASS.
- [ ] **Step 4: Commit** `docs: canvas schedules run on engine recurring schedules` (and `test(browser): …` separately if the scenarios change much).
