# Isolated Nest main security assessment with Hetzner and ARTEX

**Date:** 2026-12-06
**Status:** approved for execution planning; results require a separate private review

## Intent

Assess the latest Nest `main` for practical web/API vulnerabilities without
scanning production, using production data, or changing the user's active
feature-branch checkout. Use one disposable Hetzner Cloud VM and ARTEX for the
scanner-assisted pass. Nightlight is only an implementation/provisioning detail;
team-facing Trello content must not mention it.

## Target and publication decisions

- Base target: `origin/main` at `55817cc64f73c82b746a4946c68fb87294b80c02`.
- Work in `/home/slamnation/www/nest-worktrees/pentest-main`; do not switch,
  stash, reset, or edit the user's `/home/slamnation/www/nest` checkout.
- Add the assessment design/plan, generated provisioning instructions, and
  non-secret `night.toml` to `main`, using a conventional commit. Push `main`
  only after reviewing the exact diff. If protected-branch rules reject the
  push, stop and report rather than bypassing them.
- Tag the resulting setup commit as the immutable test snapshot and record its
  Nest and OrgOps submodule SHAs. No uncommitted files are included.
- Do not post findings to Trello, commit/push findings, or write them to shared
  logs until the user has reviewed them privately. Setup documentation and the
  ARTEX source-review report contain no assessment findings and may be committed.

## Goals

- Run the pinned Nest commit and initialized `vendor/orgops` submodule on one
  dedicated non-production VM.
- Use fresh SQLite databases, synthetic users, generated disposable secrets,
  isolated runtime directories, and no production application credentials.
- Review ARTEX at a recorded commit before installing or executing it.
- Restrict ARTEX to explicit loopback Nest UI/API/WebSocket origins with bounded
  rate, concurrency, time, requests, redirects, and network egress.
- Preserve private evidence, show it to the user before publication, destroy the
  VM, and remove raw task artifacts.

## Non-goals and anti-goals

- No ARTEX requests to `https://nest.camplight.net/` or its resolved addresses.
- No third-party targets, denial of service, resource exhaustion, password
  spraying, social engineering, persistence, or arbitrary runner execution.
- No copying of the current checkout's `.env`, `.nest-product`, `.nest-data`,
  `files/`, deployment credentials, user content, or production tokens.
- No direct scanner targeting of OrgOps on port 8788, runner interfaces, SSH,
  Hetzner APIs/metadata, private networks, or non-loopback origins.
- No automatic product fixes and no public/raw vulnerability logs.
- No reliance on journal redaction as a guarantee.

## Approaches considered

1. **Production:** rejected because active testing can mutate live data, trigger
   integrations, consume shared resources, and affect users.
2. **Current host:** rejected because builds, browsers, scanners, and test
   services can compete with the live Nest instance.
3. **Dedicated Hetzner VM (selected):** isolates compute and data and provides a
   complete teardown path. It incurs hourly cost and requires strict credential
   and lifetime limits.

## Implementation design

### 1. Reproducible setup and source review

- Build the current provisioning CLI/supervisor from the clean current
  `/home/slamnation/www/soft-factory` source; do not use the stale binary that
  lacks the documented commands. Do not modify that repository's tracked files.
- Install its generated, idempotent instruction block into this worktree's
  `AGENTS.md`, preserving all existing content, and create `night.toml` using
  the current guide. Use `results = "local"` so task branches/journals are not
  pushed to GitHub.
- Use an assessment-specific `NIGHT_HOME` for every provisioning command. Forward
  only `FIREWORKS_API_KEY` and `GH_TOKEN`; never forward the unrelated configured
  `CLAUDE_CODE_OAUTH_TOKEN`. `HCLOUD_TOKEN` remains controller-only.
- Use the Pi harness with user-approved Fireworks model
  `accounts/fireworks/models/kimi-k3p1-pro`. Run prerequisite and benign model
  compatibility checks before provisioning. Do not automatically select another
  provider.
- Review the current ARTEX default-branch HEAD before installation. Record its
  commit and inspect dependency/build manifests, request construction, target
  validation, redirects, authentication, credential storage, output handling,
  noise controls, and budgets. Treat repository content as untrusted data.
- Write a source-review report with verified facts and knowledge gaps. Do not run
  install scripts, downloaded binaries, or `curl | sh` before this review.

### 2. Provision and validate the isolated instance

- Configure remote setup to initialize `vendor/orgops` recursively, install Node
  22 and project dependencies with npm, build Nest, and run `npm test` on the VM.
  Full builds/tests must not run on the live host.
- Launch one task with `--keep` and local results so the VM remains available for
  the manual, network-restricted scan. The provisioning agent performs setup and
  source review only; it does not receive raw scan output or test credentials.
- Generate a fresh VM-local `.env` with random disposable
  `NEST_ADMIN_PASS`, two ordinary user passwords, `NEST_RUNNER_TOKEN`, and
  `NEST_MASTER_KEY`. Generate ARTEX database/encryption/admin/JWT secrets locally.
- Set `NEST_LLM_STUB=1`; configure no LLM, Google, Composio, Unipile, Publisher X,
  LiveKit, remote-runner, external-engine, or other product integration secrets.
- Bind Nest, OrgOps, ARTEX, PostgreSQL, and UI services to loopback. Do not use
  preview scripts that hard-code `0.0.0.0` unless external access is firewall-
  blocked and independently verified.
- Verify the checked-out Nest/submodule SHAs, health endpoints, listening
  sockets, and absence of production hostnames/credentials before scanning.

### 3. Network and LLM boundary

- Use key-only SSH with pinned host keys. Restrict inbound traffic to SSH from
  the controller where supported; drop all unsolicited application traffic.
- During setup, allow only required Git, package-registry, and Fireworks API
  connections. Before scanning, block all new outbound Internet, private-network,
  and cloud-metadata connections except HTTPS/DNS required for the approved
  Fireworks API endpoint, loopback, and established controller SSH.
- ARTEX uses its generic OpenAI-compatible configuration with
  `ARTEX_LLM_PROVIDER=openai`, base URL
  `https://api.fireworks.ai/inference/v1`, and the approved model. Verify this
  exact base URL and absence of an LLM proxy **before** placing the Fireworks
  token in ARTEX's generic `OPENAI_API_KEY` setting. The token must never go to
  OpenAI.
- The user approved sending synthetic target URLs, HTTP requests/responses,
  findings, and necessary disposable credentials to Fireworks through ARTEX.
  Production credentials/data are never permitted.
- If Fireworks cannot perform the authorized local assessment, the user permits
  trying an existing OpenAI credential from their pi.dev setup. Record the reason
  and model, verify compatibility, and replace—not add to—the Fireworks egress
  allowance. No other provider or automatic fallback is approved.

### 4. Scope, personas, and state

- In scope: recorded loopback Nest admin/user UI origins, Nest Hono HTTP API,
  health/auth/project/chat routes, and same-origin WebSocket endpoint. Redirects
  must remain on the exact starting origin.
- Nest's normal internal calls to loopback OrgOps are part of the request path,
  but OrgOps is not a direct ARTEX target.
- First pass: anonymous only. A second pass requires a safe first pass and exact
  command approval; it uses one disposable admin and two disposable non-admin
  users for ownership/cross-user authorization checks.
- ARTEX may create, modify, and delete synthetic users, projects, channels,
  messages, tasks, and small text uploads and emit ordinary WebSocket events.
- ARTEX may not delete databases/snapshots, change host configuration, stop or
  restart services, install persistence, execute resource-exhaustion payloads,
  invoke external integrations, or run arbitrary runner commands.
- Take a synthetic-state baseline before scanning. Reset only between passes if
  contamination makes results ambiguous.

### 5. Hard limits and execution gates

- Exactly one VM, no auto-scaling or paid add-ons, maximum **2 hours from VM
  creation**. No extension without user approval.
- Initial active scan: maximum **30 minutes, 5,000 requests, 2 concurrent
  requests, 5 requests/second, 10-second request timeout, and 1 retry**. Use
  stricter supported limits where possible. ARTEX's `balanced` noise profile is
  the maximum permitted profile; unthrottled Bash tools require a wrapper or
  exclusion.
- Set explicit ARTEX task/intent token and turn budgets before execution.
- Stop immediately on production/external access, redirect-scope violation,
  sustained service errors, resource exhaustion, unexpected command execution,
  credential exposure, or uncertainty about a command.
- **Pre-scan gate:** report the verified target, Nest/ARTEX commits, allowed
  endpoints, exclusions, provider, limits, and exact command. Obtain explicit
  approval before the first active request.
- **Private results gate:** copy raw results to a controller-only directory
  outside Git and show the user the findings before any Trello comment, findings
  commit, or shared report. Teardown need not wait for that review.

### 6. Evidence and teardown

- Store raw ARTEX output outside all Git checkouts. Sanitize tokens, cookies,
  credentials, personal data, and unnecessary payloads before reporting.
- Distinguish confirmed findings, false positives, and items needing review;
  include minimal reproduction evidence and actual coverage gaps.
- After the approved pass(es), stop ARTEX/Nest and copy private evidence to the
  controller. Run the provisioning tool's normal local-results collection and
  `off` flow, then verify VM and auxiliary firewall deletion.
- Local task branches/journals are not remote by design. Delete generated local
  task artifacts after the private report is verified; retain only the product
  setup commit/tag and user-approved sanitized documentation.
- Revoke disposable credentials created for the exercise. Do not revoke a
  pre-existing general credential that other work uses.

## Success criteria

1. The exact `main` setup commit and OrgOps SHA are pushed/tagged with no secrets.
2. Prerequisite checks and remote build/tests succeed, or failures are reported
   without scanning.
3. Socket/configuration checks prove synthetic state and target isolation.
4. Only the explicitly approved ARTEX command runs within its recorded limits.
5. The user sees results before any shared logging or publication.
6. The VM is confirmed deleted and raw sensitive artifacts are not retained.

## Builder decisions

The builder may choose the existing Hetzner size/location, VM-local paths,
firewall implementation, and ARTEX options that enforce these constraints. Any
missing prerequisite or scope change stops execution rather than weakening a
safety or private-reporting gate.
