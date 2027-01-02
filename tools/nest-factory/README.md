# Nest Factory

A local visual workflow editor for projects that supply their own actions. It runs with an installed [Nest checkout](../../README.md) and its pinned OrgOps engine. Nest serves the editor as a published artifact and OrgOps runs the project's agents and schedules. The optional native Canvas workspace uses [Canvas card tools](../../docs/SPEC.md#optional-canvas-card-tools).

Nest's [chat canvas](../../packages/schemas/src/flows.ts) links conversations and controls when to hand off a result, summary or transcript. Open the factory editor from **Files** to edit action parameters and conditional routes. Each project validates the routes, runs the actions and ties approvals to specific run versions.

## Run locally

Use Node 24. Start in the **Nest repository root**. If the submodule or dependencies are missing, follow [Nest's setup instructions](../../README.md#get-started) first.

The tool lives outside the npm workspaces. Use [`.nvmrc`](.nvmrc) with `nvm use` if needed. Run subsequent commands in `tools/nest-factory`.

```sh
cd tools/nest-factory
NEST_ROOT=../.. npm run setup
npm run build
npm start -- --repo examples/checklist
```

Open [the local factory](http://127.0.0.1:4890/). Start **Room inspection**, inspect the recorded checklist item, then approve or cancel the sign-off. Duplicate the workflow, edit an item or insert another one, and save. This example needs no credentials for external services.

**Do not run `npm install` or `npm ci` in the companion directory.** Setup links this directory's `node_modules` to the installed Nest workspace, including its local packages. With no `NEST_ROOT`, setup reuses an existing link or looks for a sibling `../nest` on first use. Setup refuses to replace a different link or an existing directory. Build and start reuse the selection.

Press Ctrl+C to stop the launcher. To open another trusted project, run

```sh
npm start -- --repo /absolute/path/to/project
```

Use `--port 4891` after the project path to select another loopback port. Saving writes the selected checkout's workflow file. Review that file with Git. The editor checks the graph and revision before saving. Existing runs use the project's saved run snapshots.

## Operate a project on native Canvas

Stop the standalone launcher first. Use a Nest checkout that includes the Canvas card tools extension. After setup and the editor build above, run these commands from the companion.

```sh
npm run build:nest
npm start -- --canvas --repo examples/checklist
```

The local build sets `VITE_CANVAS_TOOL_PATH=/demo/software-factory` for the Nest user UI. Open [the native board](http://127.0.0.1:4890/). The example has a **Run workflow** button in the inspector chat and **Review runs** in its review chat. Start a test inspection, close the panel and open **Review runs** to sign off.

Each link transfers a summary from its source chat through Nest's Switchyard. Use the link's popover to pause transfers, require approval before sharing a result or send it manually. Approving a handoff shares the result with another chat. The project still requires its own explicit run approval. Typing in a chat cannot start a workflow.

Projects can add several source roles. When a project defines reports, each source card opens its own workflows and the connected inbox shows only that role’s reports. **Needs you** opens the current report with exceptions or the latest failed scheduled check for the configured workflow and source. While the schedule remains enabled, a subsequent successful run for that workflow and source clears the failure, including a manual retry. An empty report remains available as evidence of a completed check. Adding roles preserves existing card positions and handoffs. Use **Fit** after adding roles to a saved board.

Open **Runs** to filter by **Automatic** or **Needs you** when the project has matching runs. A parent run or its report can link directly to a run it started. The review card highlights the most recent unresolved automatic failure for each record. A later successful run for that role, source and record clears the alert. Waiting approvals take priority. Completed runs have no approval controls.

Select an image in a run to enlarge it. Use the replay controls to inspect a recording. If a file is missing or fails verification, the rest of the run remains available.

Immediately after a restart, the first handoff may wait for the previous worker's 60-second lease to expire. Check the existing run in the review panel while it catches up. You do not need to start it again.

Open the [workflow editor](http://127.0.0.1:4890/demo/software-factory) to edit the project's steps and schedules. Canvas displays engine schedules. The local gateway blocks changes via chat schedules or webhooks to keep the repository's workflow file authoritative.

## Runtime boundaries

The launcher starts private local Nest and OrgOps processes. A local account signs in to Nest's artifact routes. The gateway exposes the editor at `/demo/software-factory`, its assets, a filtered artifact listing and the factory API. The browser does not receive the account password or an engine token. This is a single-user local service. Keep it on loopback and do not tunnel it or expose it to other users.

With `--canvas` the same local account opens the Nest workspace. The gateway also serves the built UI, permits Canvas reads, layout changes, chat messages and handoffs, and connects live workspace and presence sockets. The Nest session stays on the server. Agent administration, external integrations and file uploads are outside the prototype. The launcher enables Canvas only in its private Nest process. The two modes have separate engine data and share the checkout's startup lock, workflow file and run history.

Each checkout has its own private runtime directory under `.state/`. The project owns its own run history. The example uses `examples/checklist/.factory/.state/`. Keep both state directories out of version control. Stop the launcher before moving a checkout. A moved checkout gets a different runtime directory.

Each declared role maps to a default wrapped OrgOps agent. Native Canvas reserves the stopped service agent names `CanvasSystem` and `Switchyard`. Workflows using the same agent share a queue. Only roles that supply schedule settings can schedule a workflow. Schedules use wall time in the selected timezone and require a running local launcher. One missed occurrence may run at restart. Check for other schedulers before enabling one. Stopping a queue watch leaves the request queued.

The launcher imports project code with the current user's permissions. Only run a checkout you trust. Project adapters control their own external actions, approvals, credential use and evidence. Check each project's documentation before dispatching live work. This launcher does not change any hosted Nest instance.

### Using an existing Nest installation

Nest already connects to OrgOps. The local launcher creates an isolated workspace to keep test agents and schedules separate. A hosted integration would need to serve the editor and card endpoints under the signed-in user's existing Nest session, check project and canvas permissions on every operation, and send work to a trusted runner with the project checkout. Choose one scheduler for each workflow before enabling it. The loopback gateway assumes one local user and should stay private.

## Add a project

Start from [the checklist adapter](examples/checklist/.factory/project.mjs) and its [workflow definition](examples/checklist/.factory/workflows.json). Provide these named exports in `.factory/project.mjs`.

| Export | Responsibility |
| --- | --- |
| `project` | Public ID, title, roles, sources and optional record dispatch labels. Each role has a unique ID and agent name. Include schedule defaults for schedulable roles. |
| `runnerEnv` | Array of environment variable **names** needed by project workers. Use an empty array when none are required. |
| `createFactory()` | Open project state and return `getState`, `validateDefinition`, `saveDefinition`, `dispatch`, `approve`, `cancel`, `resume` and `close`. Persist run IDs and versions across processes. |
| `validateDispatch(kind, input)` | Synchronously check the entire command, including the workflow, revision, request ID, optional trigger and project-specific input. Reject unknown fields and unauthorized operations. |
| `present(snapshot)` | Return browser-safe project metadata, editable definition, catalog, dispatch choices, connection readiness, reports and normalized runs. Restrict results to approved fields and links. |

See the [server protocol](server/protocol.ts) and [browser data contract](ui/contract.ts). The gateway adds `repo` and `engine`. Use a v2 definition with workflows, entry nodes, catalog actions and explicit links. The project validates the supported graph and executes its handlers. A role can choose a source or take a record from a report. A record role can also expose a direct URL field. Enforce eligibility in the adapter before starting work.

Set `project.reports.producer` to the primary source role. For additional read-only reports, use `dispatch: 'source'` on each role, match each report ID to its run ID and set `dispatchable: false`. Use `attention` for the number of items requiring human attention. Only current reports with a positive count appear in **Needs you**. Return reports and runs newest first and mark the latest completed report per workflow and source as `current`. Reject advisory IDs in the adapter as well as the UI. The available record picker excludes read-only reports, and the gateway rejects dispatches from them.

Use a `workflow` field to reference another workflow. Set `kind` to restrict the list to a role and `required: true` when the user must select a target before saving. Validate the reference in the project adapter. For older definitions the editor displays catalog defaults for missing fields and fills them in when the user edits that step’s configuration. Keep adapter defaults consistent with the catalog.

Set an action's catalog entry to `ports: []` if it must end a path. The editor omits output handles and prevents inserting that action on an existing connection. Reject outgoing links from these actions when validating definitions.

Use stable request IDs for retries. Save definitions against the supplied revision, tie controls to a run ID and version, and reject stale edits. Throw errors with a safe message and a supported HTTP status such as 400 for invalid input or 409 for conflicting changes.

### Assign workflows, runs and steps

Projects can opt in by declaring `project.agents`, a list of distinct agent names that includes each role's default. The bundled checklist uses role defaults. For projects that expose the list, use **Workflow agent** for saved and scheduled runs, **Step agent** for a particular action, or **Agent for this run** for a one-time manual override. Explicit step assignments and action defaults take precedence over the workflow agent.

Store `assignee` on workflows and nodes in the definition. Validate assignments in the adapter, including any separation of duties. Expose eligible manual overrides in `dispatch[].allowedAgents` and enforce them in `validateDispatch`. The role still controls input validation and Canvas placement. Workers post summaries in their own chats. Assigning a different agent leaves existing handoff links in place. Use **Runs** for the complete history across agents.

The worker calls `createFactory({actor})`. Save the run's assignee and the resolved steps in the project snapshot so subsequent edits cannot reroute the run. To switch agents, persist a running record with `pendingAgent` and a new version. Implement `continueRun({id, version})` to claim that version atomically for the designated actor. The engine reconciles pending records on restart. A stale delivery must never repeat an action. Include `executedBy` on completed steps in the public view.

### Optional automatic runs and media

The adapter owns eligibility and creates automatic runs internally. Set `trigger: 'automatic'` on the child and include its ID as `childId` on the parent's public run. Supply the same stable `input.id`, role and source in stored and public runs. The editor cannot request an automatic trigger.

Expose images and video as a media panel on a run or step.

```json
{
  "type": "media",
  "title": "Browser check",
  "value": [
    {"name": "before.png", "title": "Before"},
    {"name": "after.png", "title": "After"},
    {"name": "replay.webm", "title": "Replay"}
  ]
}
```

Implement `factory.media(id, name)` as a synchronous function that verifies the attachment belongs to the specified run and is unchanged, then returns a bounded `Buffer`. Keep storage paths private. Run IDs and filename stems start with an alphanumeric character and may also contain hyphens or underscores. The limits are 128 characters for IDs and 64 for stems. Use lowercase PNG or WebM extensions. The gateway checks the public panel, file signature and size before serving same-origin, uncached bytes. It accepts PNG files up to 8 MiB and 32 megapixels, and WebM files up to 32 MiB. Projects may impose tighter limits.

## Checks

After setup and build, run the unit tests, type checks and browser smoke test. Browser tests require Playwright Chromium. The default smoke test uses the bundled checklist.

```sh
npm test
npm run check
npm run smoke
```

After both UI builds, `npm run smoke:canvas` tests the real native board with a disposable copy of the Checklist project and temporary local engine data. It requires Playwright Chromium and free loopback port 4932. It checks a workflow run, sign-off, the Switchyard handoff, both live sockets and session isolation.

For an optional project smoke test, the trusted checkout must provide `.factory/ui-smoke.mjs` exporting `fixture()` and `exercise()`. See the [checklist fixture](examples/checklist/.factory/ui-smoke.mjs). The fixture supplies a test definition and an `allow(input)` check for safe dispatches. Stub any external readers and workers.

**Verify isolation before running the project smoke test.** The harness passes temporary `stateDir` and `definitionPath` values to `createFactory()`. The adapter must use both for all test reads and writes. Ignoring either can modify the real workflow file or run history.

```sh
npm run smoke -- /absolute/path/to/project
```
