# Nest development

Nest owns the product UI/API and uses **untouched OrgOps as a Git submodule** at
`vendor/orgops`. Read `docs/SPEC.md` and `docs/SUBMODULE_MIGRATION.md` before
architectural changes. Keep them synchronized when APIs or runtime behavior change.

## Boundaries

- `apps/api`: Nest Hono API and WebSocket gateway. No engine DB reads here.
- `packages/orgops-client`: all engine HTTP/credential adaptation.
- `packages/db`: Nest SQLite settings, projects/tasks/reviews, private community packages/tokens and product audit; never engine state.
- `packages/schemas`: product schemas for branding, projects and community.
- `apps/admin-ui`, `apps/user-ui`, `apps/nest-brand`: Nest-owned React interfaces.
- `apps/cli`: Nest installer/operator CLI using upstream LLM library.
- `scripts/start-orgops.ts`: launcher/configuration adapter for upstream processes.
- `vendor/orgops`: upstream API, runner and packages; **do not edit or patch**.

OrgOps owns humans, permissions, sessions, agents, events, channels, files,
secrets, runner assignment and execution. Nest calls HTTP/WS for those features.
Engine improvements belong in OrgOps first, followed by a reviewed submodule bump.
Read the submodule's `AGENTS.md` for upstream internals, not as permission to edit it.

## Commands

Use npm, not pnpm. Clone recursively or run `npm run engine:install` before
`npm ci`. The parent npm lockfile includes selected upstream workspaces.

```sh
cp .env.example .env
npm run dev:all
npm test
npm run test:engine
npm run lint
npm run build
npm run --workspace @nest/cli test
```

When working from an agent checkout on a host running a live Nest instance, run
full builds, full test suites and browser validation in GitHub Actions or on a
separate bounded build runner. Do not run them alongside the live APIs/agents on
that host. Push the PR and verify required CI results; this changes where
checks run, not whether they are required.

Track numbered product migrations under `packages/db/migrations`; keep product
types in `packages/schemas` synchronized. Project UI work follows `docs/ROADMAP.md`.

Tests are colocated. `npm test` excludes vendor tests; `test:engine` runs them
separately. The CLI uses node:test. Scripts use Node 22.12+ / tsx. Test the actual
adapter/engine boundary rather than mocking away the ownership separation.

## State and compatibility

- `.nest-product/nest.sqlite`: Nest product state, including canvas flows (links,
  forks and webhook token hashes). Canvas schedules and their runs live in the
  engine (recurring schedules and scheduled events).
- `.nest-product/context-files/`: canvas context uploads (`NEST_CONTEXT_FILES_DIR`); back up with the product DB.
- `.nest-data/nest.sqlite`: engine state (legacy location kept intentionally).
- `.nest-data/engine/skills`: writable runtime skill copies.
- `files/`: uploads. All runtime directories are gitignored.

NEST environment variables, headers and cookies are translated at boundaries.
Offline migration moves old branding and adds aliases to stored wrapped commands;
never silently migrate a running production DB. Preserve runner IDs, workspaces,
Codex logins, demos and private deployment credentials during upgrades.
Also preserve the `switchyard.agent` product setting and the stopped engine agent
it names (`NEST_SWITCHYARD_AGENT_NAME`, default `Switchyard`): never start, rename
or delete it, since it has joined every chat with a link, fork, schedule or webhook.

The Docker image can run both APIs and the runner under one supervisor or point
Nest at an external engine via ORGOPS_URL. Host self-deployment needs recursive
submodule checkout, a product volume and snapshots of **both** databases. Updating
controller source does not install it on the host.

Use functional factories and dependency injection. Conventional commits. Do not
maintain CHANGELOG.md by hand. Never expose credentials in logs or commits.

## Pull request descriptions

Apply this guidance to new PRs; do not rewrite existing PR descriptions solely to
retrofit it.

- Lead with the intent: the concrete problem and the resulting behavior. Explain
  what changed and why, so a reviewer can compare the implementation with that
  intent without reading the conversation.
- Check the existing API, event contracts and repository boundaries before
  proposing a change. Describe the final implementation, not abandoned plans.
- Keep descriptions proportional to the change. A small PR can use a few
  sentences and validation; larger PRs can use What, Why and Validation sections.
  Avoid repeating the same explanation under multiple headings.
- Report actual validation commands and results, including relevant failures and
  checks not run. Distinguish required dependencies from optional follow-ups;
  state deployment status when relevant. Do not claim checks or deployment that
  have not happened.
- Use [OrgOps #51](https://github.com/camplight/orgops/pull/51) as a small-PR
  example and [OrgOps #76](https://github.com/camplight/orgops/pull/76) as a
  larger-PR example. Follow their level of useful detail, not a mandatory template.

## Pull request screenshots

Include screenshots only when a PR changes visible UI. Capture the implemented
screens on desktop and mobile; include before/after views when useful. Use images
uploaded directly to GitHub PR attachments, not committed to the repository. Keep
captures in a temporary directory outside the checkout and use `gh pr edit --attach`
(or the browser upload) to embed them. Do not use repository branches, Git LFS, or
committed screenshot folders as attachment storage. Label test data and design
references accurately, exclude credentials and private tenant content, and capture
the final implementation after checks pass.

For API, worker, infrastructure, tests, documentation and other changes without a
visible UI change, report verification as text with relevant CI/check links. Do not
create or commit screenshots of terminal output, test results or validation cards.
Do not add unchanged UI screenshots merely to satisfy a PR checklist.

<!-- BEGIN night guide (generated by `night guide --install`; edit in the night source, not here) -->

# Driving Nightlight (`night`) — a guide for AI assistants

`night` runs coding agents on remote machines you control. From inside a repo
you farm work out to disposable boxes: an agent works the repo, and the result
comes back as a Git branch. You are
the operator — you dispatch tasks, watch them, review results, and shut boxes
down.

## Mental model

- **`night on` is fire-and-forget.** By default it picks a box and starts the agent
  detached, prints a short task id, and returns. The work continues in the
  background after the command exits. **Never block or wait on it** — poll with
  `night ls`.
- **Results come back as the git branch `night/<id>`** — pushed to `origin`
  (`--results push`, the default), or, with `--results local`, kept on the box
  until you `night pull <id>` them into your clone. The repo's `night.toml` can
  set the default with a top-level `results = "local"` (`night init` asks); an
  explicit `--results` flag beats it. Review them with git, not by editing the
  box.
- **Night collects for you.** When a task finishes, a small background helper on
  this machine brings the work home and turns the box off, as long as this
  laptop is on. While it's off the box keeps billing; the next night command
  (`ls`, `board`, `on`, `log`, `pull`, `off`, `gc`) restarts the helper.
  `--keep` leaves the box up.
- **Boxes can cost money** (cloud VMs). A box lives until it's turned off: by
  the helper when the task finishes, or by you. **If a task gave up or used
  `--keep`, shut its box down when you're done.**

## The loop

1. **Start** — `night on "<prompt>"`
   Write a complete, self-contained prompt: the box has none of this
   conversation's context. State the goal, the constraints, and how to verify
   success. It prints a task id (e.g. `a1b2`).
   **Where does the work go?** If the human hasn't said, ask: "push the result
   to GitHub, or bring it back to this machine?" and map the answer to
   `--results push|local`. Setting a repo up without launching a task doesn't ask.
   If `night.toml` already has `results = "local"` that is the default: only pass
   `--results` to override it.
   Useful flags: `--config <file>` (default `night.toml`), `--driver fake|ssh|hetzner`
   (default: `driver` in `night.toml`, then `~/.night/config.toml`), `--ref <branch>`
   (start from a branch other than the one in `night.toml`; `--ref HEAD` means
   "the commit I'm on"). If the human wants
   to provision first or gives you a box ID, see [Use a box reserved in advance](#use-a-box-reserved-in-advance).
   `--keep` leaves the box up after the task finishes (the work still comes
   home): use it when the human will want `night in` afterwards.
   On success it prints:
   `task <id>    (detached; ^C is safe) — night brings the work home and turns the box off when it finishes`
   With `--keep`:
   `task <id>    (detached; ^C is safe) — night brings the work home when it finishes and leaves the box up (night off <id>)`
   If no helper started (launched outside a clone, or the helper couldn't
   start), the line says so instead and ends with what to run when the task
   finishes (`night off <id>`, or `night pull <id>, then night off <id>` for
   a `--results local` task).
   **Code that isn't on origin.** `night on` runs what's on this laptop when
   origin doesn't have it: unpushed commits, a branch that's ahead of or has
   diverged from origin, a commit that isn't at a branch or tag tip, or a repo
   with no remote. It bundles the commit's history and uploads it to the box,
   and prints, to stderr:
   `uploading local code: <label> @ <sha7> (2 commits not on origin, 14 KB); results stay on the box until night pull <id>`
   (`1 commit not on origin` for one; `on origin, but not at a branch or tag tip`
   when the commit is on origin but nothing points at it; just the size when
   there's no origin). Results are then local: the helper brings `night/<id>`
   home, or run `night pull <id>`. `--results push` is refused for such a task,
   because pushing `night/<id>` would publish your unpushed commits
   (`--results push needs the commit on origin; push it, or drop --results push to keep the result local`).
   When this laptop can't read origin, a plain `night on` starts as before
   without uploading; an explicit `--ref` fails with git's error.
   Only commits are uploaded: uncommitted and untracked changes aren't
   (`note: uncommitted changes aren't included; commit them first if the task needs them`),
   and neither are submodules or Git LFS files
   (`note: submodules and Git LFS files aren't uploaded; the task gets only what's in the commits`).
   A shallow clone can't be uploaded: `git fetch --unshallow` first. A repo with
   no remote works: omit `url` on the writable `[[repo]]`.
2. **Watch** — `night ls` (tasks for this repo) or `night board` (every
   registered repo). Shows each task's state: provisioning → working →
   ready / failed. A task that finished and is already home and torn down is
   simply gone from the list; the helper does that by itself.
3. **Read progress** — `night log <id>` (add `-f` to stream). This is the
   task's journal: setup steps, agent activity, verify, and the result.
4. **Inspect (optional)** — `night open <id>` previews the task's running app
   in your browser (needs a `[preview]` block in `night.toml`; `--port` to
   pick the local port). `night in <id>` opens a shell inside the box.
5. **Collect** — night does this by itself when the task finishes: a local task
   is pulled to `night/<id>`, a push task counts as home once `ready` (a `failed`
   push task gets a workspace check), and then the box is turned off. If it
   can't (the clone is gone, the branch diverged, the box is unreachable), the
   helper gives up, leaves the box up, and `night ls` / `night board` say why.
   For a local task:
   `task <id> finished; its work is only on the box — night pull <id> (helper stopped: <reason>)`
   For a push task whose workspace check found work that isn't on origin:
   `task <id> finished, but its work didn't reach origin; it's only on the box — night in <id> (helper stopped: <reason>)`
   A push task the helper stopped on for another reason (box unreachable,
   clone gone) gets no note, and `off` and `gc` treat it as before.
   A give-up is final: nothing turns the box off automatically afterwards. Fix
   the cause, then `night pull <id>` for a local task; that brings the work home
   and clears the note, but the box stays up until `night off <id>`. For a push
   task whose work didn't reach origin, `night in <id>` to rescue it, or
   `night off --force <id>` to discard it. If the work is home but turning the
   box off failed (say, no `HCLOUD_TOKEN` in the helper's environment), `night ls` says:
   `task <id>'s work is home, but turning its box off failed: <reason> — night off <id>`
   The work is safe; run `night off <id>`. By hand: when a task is `ready`, a push task's work is on the git branch
   `night/<id>` at `origin`: fetch and review it like any branch. A
   `--results local` task's work is only on the box: run `night pull <id>` inside
   the repo's clone. It brings the result to local `night/<id>` (fast-forward
   only; it refuses if diverged or checked out), or a snapshot to
   `night/<id>.partial` when there's no result, and the log to local
   `night/<id>.journal`. Running it again says "up to date" once the result is
   home; without a result it takes a fresh snapshot and replaces
   `night/<id>.partial`. `night pull <id> --merge` also merges a `ready` result
   into your branch (it needs no uncommitted changes to tracked files; untracked
   files are fine; conflicts are left as git leaves them). `night ls` / `night board` flag
   uncollected local work: `task <id> finished; its work is only on the box`.
6. **Stop** — normally the helper already did. `night off <id>` stops the task and destroys its box (add
   `--purge` to also delete the remote `night/<id>` branches; it deletes nothing
   for a local task). For an uncollected local task, `off` pulls first and
   refuses if the pull fails or you're outside the clone; `--force` destroys the
   work anyway. On a still-running local task, `off` brings home a snapshot and
   then destroys the box, so anything done after that snapshot is lost. To sweep every finished task's box at once: `night gc` (run
   `--dry-run` first to preview, `--yes` to skip the prompt; it skips, and
   names, uncollected local tasks). `night gc --reconcile` also destroys orphaned
   VMs this machine created that the index no longer tracks.
   A push task whose work didn't reach origin is protected: `off` refuses
   (`night in <id>` to look, `night off --force <id>` to discard) and `gc` keeps it.

Resume a task whose box died: `night on --resume <id>` rebuilds the box from
the last checkpoint. (Not available for `--results local` tasks.)

**A local task is not sandboxed from GitHub.** The box never pushes — git
refuses from any clone on it, and the agent is told not to — but the forwarded
token is still on it, so an agent that set out to could still write: through
GitHub's web API, or by deliberately undoing git's push block. Only a read-only
token makes a write impossible.

## Rules that keep you (and the bill) safe

- **Don't leave boxes running.** The helper turns a box off once the work is
  home, but not for `--keep` tasks or after a give-up: for those, once you've
  collected the branch, `night off <id>` it — or run `night gc`. When unsure
  what's still up, run `night ls` / `night board`. **A box stays up (and a Hetzner
  VM keeps billing) until it's turned off: if the helper gave up or the laptop
  was off, `night off <id>`.**
- **The prompt is the whole spec.** The box cannot see this conversation. Put
  everything the agent needs into the prompt.
- **Parallelize by launching several `night on` calls** — each is an
  independent task and box. Then watch them all with `night ls`.
- **Never put secrets on the command line.** Secrets reach boxes by *name* via
  `[secrets] forward` in `~/.night/config.toml`; you never pass their values.
- **Review results in git.** Don't hand-edit the box to "fix" its output —
  re-run the task with a sharper prompt, or branch from `night/<id>`.

## Setting up a project

A project needs a `night.toml` in the repo, and the machine needs
`~/.night/config.toml` (forwarded secret names + driver settings). Two ways to
create them:

- **Human:** `night init` — an interactive wizard.
- **You (the agent):** follow the recipe below, then run `night doctor`. This is
  usually the better path — you can detect most of it from the machine and repo.

### Initialize a project (agent recipe)

When the human asks you to set night up for a repo:

1. **Detect, silently** (report names only — never print secret values):
   - which agent *you* are (Claude Code, Codex, pi, OpenCode);
   - which harness CLIs are installed: `command -v claude pi codex opencode`;
   - which credentials exist in the environment — run exactly this (it prints
     names only, never values):

     ```sh
     for v in CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY FIREWORKS_API_KEY GH_TOKEN HCLOUD_TOKEN; do printenv "$v" >/dev/null && echo "$v set" || echo "$v unset"; done
     ```

     "Unset" only means unset in *your* environment. If your session started before
     the human exported it, you can't see it. So say "not visible in my session" and
     ask; don't tell them to mint a new one;
   - where tasks could run: `HCLOUD_TOKEN` set → `hetzner`; `docker` on PATH →
     `fake` (local containers); `[[ssh.hosts]]` in `~/.night/config.toml` → `ssh`;
   - the repo URL — `git remote get-url origin`, converting SSH→HTTPS
     (`git@github.com:org/repo.git` → `https://github.com/org/repo.git`) so a
     forwarded `GH_TOKEN` can clone a private repo;
   - the current branch (`git branch --show-current`) and the verify command
     from the stack: `package.json` test script → `npm test`; `go.mod` →
     `go test ./...`; a `Makefile` `test` target → `make test`.
2. **Ask the human** — at most four short questions, offering only options you
   detected, each with your recommended default. Never silently reuse an
   existing provider just because its key is already forwarded: who pays is the
   human's call.
   1. *Which agent does the work, and who pays?* List yourself first as "your
      current agent". E.g. "1) Claude Code — your current agent, on your Claude
      subscription (needs a one-time `claude setup-token`) 2) pi on Fireworks —
      pay-per-token, key already set".
   2. *Where do tasks run?* E.g. "Hetzner VMs (token found) / local Docker / your
      SSH box".
   3. *Where does the work go?* — only if you're about to launch the first task
      and they haven't said: "push the result to GitHub, or bring it back to this
      machine?" (`--results push|local`). Setting up without a task doesn't ask.
   4. *What counts as done?* — only if the tests currently fail or none were
      found: use the test command anyway, or a lighter check for now. If you
      keep a test command that fails today, say plainly that no task can reach
      `ready` until those tests pass (see "One task, a different check").
3. **Write `night.toml`** in the repo (schema below): `driver`, the `[[repo]]`,
   `[agent]`, and `[env] setup` assembled from the copy-paste blocks below, then
   the project's own dependency install (e.g. `npm ci`), and `verify`. It
   doesn't need to be committed: `night on` uploads the local file to the box.
4. **Add secret NAMES to `[secrets] forward`** in `~/.night/config.toml` (merge;
   don't clobber other sections). This list is **shared by every repo** on the
   machine: adding `ANTHROPIC_API_KEY` for one repo switches every claude-code
   repo here to API billing, and removing a name breaks the repos that use it.
   Tell the human before you change it. Don't change its top-level `driver` — that is
   the machine-wide default for every repo; this repo's choice lives in
   `night.toml`.
5. **Validate with `night doctor`.** Fix every `✗` (it also checks the chosen
   agent has a credential, that a Fireworks model still answers, and that the
   forwarded git token can push to the repo). A `⚠` on a secret means it isn't in
   *this* shell. If the human already exported it, your session simply predates
   it. Have them run `night doctor` in a new terminal. Or prefix your own `night`
   commands with `source <their secrets file> &&`, if they tell you where it is.
   A `⚠` that both `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` are forwarded
   means API billing silently wins: ask which billing the human wants and remove
   the other name from `forward` (remember it's shared by every repo).
6. Offer the first task: `night on "<prompt>"`, adding `--results local` if
   they want the work brought back to this machine instead of pushed, and
   `--ref <branch>` to work from their current branch (if it isn't on the
   remote, `night on` uploads the local commits instead; see "Code that isn't
   on origin").

### Copy-paste setup blocks

Assemble `[env] setup` from these, in this order. Each line is one TOML string.

**Base — every driver** (boxes run as root; the Hetzner driver already waits for
cloud-init to finish before it hands over the box, so setup needs no wait of its
own; `DPkg::Lock::Timeout` still guards against other apt users, and the apt line
is still needed for `curl`). On an
`ssh` host whose user isn't root, these `apt-get` and `npm install -g` lines fail:
ask the human whether to prefix them with `sudo` (passwordless) or whether the
tooling is already installed there, and drop the lines that aren't needed:

```toml
"apt-get -o DPkg::Lock::Timeout=300 update -qq && apt-get -o DPkg::Lock::Timeout=300 install -y -qq curl ca-certificates git",
```

**Node** (both harnesses below are npm packages; add `build-essential python3` to
the apt line if the project builds native modules). The download and the run are
separate lines on purpose: piped into `bash`, a failed download would be masked
and setup would go on to install the distro's old Node without npm:

```toml
"curl -fsSL -o /tmp/nodesource.sh https://deb.nodesource.com/setup_22.x",
"bash /tmp/nodesource.sh >/dev/null",
"apt-get -o DPkg::Lock::Timeout=300 install -y -qq nodejs",
```

**Agent: Claude Code** — `[agent] harnesses = ["claude-code"]` (no `model`
needed):

```toml
"npm install -g @anthropic-ai/claude-code >/dev/null 2>&1",
```

Forward **one** credential: `CLAUDE_CODE_OAUTH_TOKEN` for subscription billing
(the human mints it once with `claude setup-token` and puts it in their
environment), **or** `ANTHROPIC_API_KEY` for pay-per-token API billing. Never
both — `ANTHROPIC_API_KEY` takes precedence and silently switches billing.

**Agent: pi on Fireworks** — `[agent] harnesses = ["pi"]`,
`model = "accounts/fireworks/models/kimi-k3"`, forward `FIREWORKS_API_KEY`:

```toml
"npm install -g @earendil-works/pi-coding-agent >/dev/null 2>&1",
"mkdir -p $HOME/.pi/agent",
"printf '%s' '{\"providers\":{\"fireworks\":{\"baseUrl\":\"https://api.fireworks.ai/inference/v1\",\"api\":\"openai-completions\",\"apiKey\":\"$FIREWORKS_API_KEY\",\"models\":[{\"id\":\"accounts/fireworks/models/kimi-k3\",\"name\":\"kimi-k3\",\"contextWindow\":1048576,\"maxTokens\":8192}]}}}' > $HOME/.pi/agent/models.json",
```

Keep `$FIREWORKS_API_KEY` literal — pi reads it from the forwarded environment.

**Project dependencies last**, e.g. `"npm ci --no-audit --no-fund"`.

### `night.toml` schema (the project file)

```toml
driver = "hetzner"                         # optional, top-level (above [[repo]]): fake | ssh | hetzner
results = "push"                           # optional, top-level: push | local. Default push; --results wins; an upload always runs local

[[repo]]
url = "https://github.com/org/repo.git"   # HTTPS so a forwarded token can clone a private repo
writable = true                            # exactly one writable repo
# url may be omitted on the writable repo when the clone has no remote: tasks upload its commits, results stay local
# ref = "main"                             # optional: branch/tag to start from (default: the remote's default)

[agent]
harnesses = ["pi"]                         # pi | claude-code | codex | opencode
model = "accounts/fireworks/models/kimi-k3"   # optional; harness-specific

[env]
setup  = ["…the copy-paste blocks above…"]
verify = "npm test"                        # the gate: a task reaches `ready` only if this passes
```

Extra non-writable `[[repo]]` blocks are dependency checkouts (optional
`up`/`port`); a `[preview]` block (`cmd`/`port`) enables `night open`.

### `~/.night/config.toml` schema (the machine file)

```toml
driver = "fake"                 # machine-wide default; a repo's night.toml overrides it

[secrets]
forward = ["CLAUDE_CODE_OAUTH_TOKEN", "GH_TOKEN"]   # env var NAMES, shared by every repo; values are read from your env at launch

# driver-specific (only the one you use):
[hetzner]
  max_tasks_per_box = 1
[[ssh.hosts]]
  name = "devbox"
  addr = "1.2.3.4"
```

### Change how this repo runs

Any choice above can change later. When the human asks ("switch this repo to pi",
"run locally from now on", "use my subscription"):

1. Edit `night.toml` — `driver`, `[agent]`, and swap the matching setup block.
2. Adjust `[secrets] forward` names in `~/.night/config.toml` for the new agent.
3. Run `night doctor` until there's no `✗`.

For a single task, override without editing anything: `night on --driver <d>`,
`night on --ref <branch>`.

### One task, a different check

`verify` is the gate for every task. When one task needs a different check —
a review whose output is a file, or work on a branch whose tests already fail —
give that task its own copy of the config instead of editing `night.toml`:

```sh
sed 's/^verify = .*/verify = "test -s REVIEW.md"/' night.toml > /tmp/review.night.toml
night on --config /tmp/review.night.toml --ref <branch> "<prompt that writes and commits REVIEW.md>"
```

### Working on a branch

`night on --ref <branch> "<prompt>"` starts the box from that branch. The box
clones from the remote, so **push the branch first** — unpushed commits aren't
there. Boxes clone **shallow, single-branch**, so when the task needs a diff
against main (a code review, say), tell the agent in the prompt to run

```
git fetch --unshallow origin '+refs/heads/main:refs/remotes/origin/main'
```

first, then compare `git diff origin/main...HEAD`.

### Use a box reserved in advance

If the human gives you a box ID, use that reservation; skip creation. Otherwise,
create one only when the human wants to reserve compute before starting a task.
Confirm before renting a billable VM.

1. **Reserve** — run `night box create --driver fake` for local Docker, or use
   `--driver ssh` for an existing host slot or `--driver hetzner` for a VM.
   Without the flag, the machine default applies. No repo, `night.toml`, or
   `NIGHT_NIGHTD_BIN` is needed to reserve. Record the box ID; `night box ls`
   shows existing reservations.
2. **Start one task** — from the configured project, run
   `night on --box <box-id> --ref <pushed-branch> "<prompt>"`. Omit `--ref` to
   use the project's normal ref. The reservation's driver wins; `--box`
   cannot be combined with `--driver` or `--resume`. This does not upload
   local commits or edits: the box still clones the repo and ref from a
   reachable Git remote. Use the returned **task ID** for the rest of the loop.
3. **Release** — use `night off <task-id>` after reviewing the result. If no
   task was started, release an unused reservation with `night box rm <box-id>`.
   Ordinary `night gc` does not reap unused reservations, and idle Hetzner VMs
   keep billing.

If Nightlight reports an **unresolved start**, repeat the original launch
command from the same repo with the same prompt to check its status. If it
is still pending, report the box and task IDs. Only with the human's explicit
approval to discard any work, use `night box rm --force <box-id>` for an
unregistered launch. For a registered task, use `night off <task-id>`.

### Validate & debug

- **`night doctor`** — checks the config parses, the driver and its prerequisites
  (docker for fake, a token for hetzner, hosts for ssh), `NIGHT_NIGHTD_BIN`
  (`night on` uploads that binary), the forwarded secrets are in your
  environment, the agent has a credential, the configured Fireworks model
  still answers, and the git token can push to the repo (a token that can't only
  warns, since local tasks don't need it; `--offline` skips those two network
  calls). Run it before `night on`.
- A task failed? `night log <id>` shows where; on Hetzner, `night off <id>` next
  so its VM stops billing, if the helper hasn't already.
- Full help for any command: `night <command> --help`.

<!-- END night guide -->
