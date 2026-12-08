# Isolated Nest Main Pentest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run a bounded ARTEX assessment of the latest Nest `main` on one disposable Hetzner VM and present findings privately before any shared logging.

**Architecture:** Pin a clean `main` setup commit, provision one remote VM with local-only task results, and configure Nest and ARTEX with synthetic state. Separate setup, network hardening, active scanning, private reporting, and teardown behind explicit verification gates.

**Tech Stack:** Nest/Hono/React/SQLite, OrgOps submodule, Hetzner Cloud, Nightlight provisioning, ARTEX/PostgreSQL, Fireworks OpenAI-compatible API.

**Spec:** `docs/superpowers/specs/2026-12-06-hetzner-artex-design.md`

## Global Constraints

- Target only the committed/tagged latest `main`; never scan the production Nest host.
- Work only in `/home/slamnation/www/nest-worktrees/pentest-main`; leave the user's active checkout untouched.
- Run full builds/tests on the disposable VM, never alongside live Nest on this host.
- Do not edit `vendor/orgops` or copy production `.env`, databases, files, credentials, or integrations.
- Forward only `FIREWORKS_API_KEY` and `GH_TOKEN`; keep `HCLOUD_TOKEN` controller-only and do not forward Claude credentials.
- Keep Night results local, use one VM for at most 2 hours, and require exact-command approval before active scanning.
- Do not post findings to Trello, commit/push findings, or use shared logs before the user reviews them privately.

## Review Focus

- **Branch drift:** the deployed SHA must equal the reviewed tag, not merely a branch name; Task 3 compares local, remote, and on-VM SHAs.
- **Secret leakage:** configuration and logs must contain secret names only; Tasks 1–3 inspect diffs, forwarded names, and runtime configuration without printing values.
- **SSRF/redirect escape:** ARTEX and Nest must not reach production, metadata, private networks, or third parties; Task 4 tests the firewall and exact-origin behavior before approval.
- **Unbounded scanner behavior:** Bash tools can bypass ARTEX's standard noise profile; Tasks 1 and 4 verify budgets and exclude or wrap every unthrottled path.
- **Premature vulnerability disclosure:** raw findings must not appear in Git or Trello; Tasks 5–6 verify private-only storage and leave publication for the user.

---

### Task 1: Restore the approved design and complete ARTEX source review

**Files:**
- Create: `docs/superpowers/specs/2026-12-06-hetzner-artex-design.md`
- Create: `docs/superpowers/plans/2026-12-06-hetzner-artex.md`
- Create: `docs/research/artex-source-review.md`

**Interfaces:**
- Consumes: approved design decisions and `https://github.com/BaaRai/ARTEX` default-branch HEAD.
- Produces: `ARTEX_COMMIT`, verified configuration/safety facts, and explicit knowledge gaps required by Tasks 4–5.

- [ ] **Step 1: Fetch ARTEX without executing it**

Clone into a fresh temporary directory and record `git rev-parse HEAD` as `ARTEX_COMMIT`. Confirm the clone has no relationship to the Nest checkout.

- [ ] **Step 2: Review primary sources and write the report**

Inspect the README, `.env.example`, Docker/build manifests, request/target gates, redirect handling, credential storage, noise governor, Bash/capture behavior, and token/turn budgets. Cite file paths and `ARTEX_COMMIT`; distinguish verified facts from unknowns. Include the exact generic Fireworks mapping and warn that the Fireworks token uses ARTEX's `OPENAI_API_KEY` slot only after the Fireworks base URL is verified.

- [ ] **Step 3: Verify that the review contains no findings or secrets**

Run:

```bash
rg -n 'BEGIN (RSA|OPENSSH|PRIVATE)|sk-[A-Za-z0-9]|password\s*=\s*[^<]' docs/research/artex-source-review.md || true
```

Expected: no credential material or Nest assessment findings. Confirm the report names `ARTEX_COMMIT`, supported limits, unthrottled paths, and unresolved questions.

### Task 2: Install provisioning configuration and publish the setup snapshot

**Files:**
- Modify: `AGENTS.md` (generated block only)
- Create: `night.toml`
- Create outside Git: assessment-specific `NIGHT_HOME/config.toml`
- Include: Task 1 design/plan/review documents

**Interfaces:**
- Consumes: clean current `/home/slamnation/www/soft-factory` source and Task 1 review.
- Produces: pushed `SETUP_COMMIT`, immutable `ASSESSMENT_TAG`, and validated local provisioning configuration.

- [ ] **Step 1: Build the current provisioning binaries**

Run `make build nightd` in soft-factory, then verify `bin/night guide --help`, `bin/night doctor --help`, and `bin/night open --help` succeed. Check `git status --short` afterward; no tracked soft-factory file may change.

- [ ] **Step 2: Install the generated guide without replacing project instructions**

From the pentest worktree run `bin/night guide --install --harness pi`. Verify existing `AGENTS.md` content remains and repeated installation changes nothing on the second run.

- [ ] **Step 3: Create `night.toml`**

Use `driver = "hetzner"`, `results = "local"`, HTTPS `camplight/nest` repository, `writable = true`, Pi harness, and model `accounts/fireworks/models/kimi-k3p1-pro`. Setup must install Node 22 and Pi, configure Fireworks using literal `$FIREWORKS_API_KEY`, run `npm run engine:install`, `npm ci --no-audit --no-fund`, and `npm run build`; set `verify = "npm test"`. Do not add a public preview command or any secret value.

- [ ] **Step 4: Create isolated machine configuration and validate**

Use an assessment-specific `NIGHT_HOME` with `max_tasks_per_box = 1` and `forward = ["FIREWORKS_API_KEY", "GH_TOKEN"]`. Export the matching `NIGHT_NIGHTD_BIN`; run `night doctor --offline` and then online `night doctor`. Expected: no `✗`; record any warning that applies to local-only results.

- [ ] **Step 5: Review, commit, push, and tag only intended files**

Run `git diff --check`, inspect `git diff -- AGENTS.md night.toml docs/`, and verify `.env`, runtime directories, credentials, and findings are absent. Commit as `chore: add isolated security assessment setup`, push `main`, and create `ASSESSMENT_TAG=pentest/main-20261206-<short-sha>` pointing to `SETUP_COMMIT`. Push the tag and verify remote `main` and tag resolve to the same commit. If push protection rejects either operation, stop and report.

### Task 3: Provision one VM and prove the Nest baseline

**Files:**
- Create outside Git: `/home/slamnation/security-assessments/nest/<SETUP_COMMIT>/metadata.md`
- Create on VM: fresh `.env`, synthetic databases/runtime directories, setup logs outside the repository

**Interfaces:**
- Consumes: `ASSESSMENT_TAG`, validated Night configuration, controller-only `HCLOUD_TOKEN`.
- Produces: `TASK_ID`, VM creation timestamp, verified Nest/OrgOps SHAs, and a healthy synthetic Nest baseline.

- [ ] **Step 1: Launch the setup task with local results**

Create the private metadata directory with mode `0700`. Launch one `night on --keep --ref <ASSESSMENT_TAG>` task whose prompt restricts the agent to dependency/setup verification, forbids product edits and active scanning, and keeps raw findings out of its context. Record `TASK_ID` and creation time; do not launch a second VM.

- [ ] **Step 2: Verify remote build and tests**

Use `night ls` and `night log <TASK_ID>` without blocking the launch command. Expected: setup and `npm test` complete on the VM, or stop with the actual failure and tear down. Confirm no `night/*` branch was pushed to origin.

- [ ] **Step 3: Generate synthetic Nest state**

Through `night in <TASK_ID>`, generate random disposable Nest admin/user/runner/encryption secrets, set `NEST_LLM_STUB=1`, leave every external integration unset, and create fresh product/engine/upload paths. Do not display generated values in terminal output or journals.

- [ ] **Step 4: Start loopback services and verify the baseline**

Start required Nest/OrgOps/UI services bound to loopback. Verify HTTP health and recorded UI/API ports, `git rev-parse HEAD`, `git submodule status vendor/orgops`, and listening sockets. Expected: SHAs equal `SETUP_COMMIT` and its recorded submodule; no public application listener, production hostname, production credential, or external integration is present.

### Task 4: Install ARTEX, enforce egress, and obtain pre-scan approval

**Files:**
- Create on VM: pinned ARTEX installation and loopback PostgreSQL/ARTEX configuration
- Create outside Git: `/home/slamnation/security-assessments/nest/<SETUP_COMMIT>/pre-scan.md`

**Interfaces:**
- Consumes: Task 1 `ARTEX_COMMIT` and Task 3 healthy loopback origins.
- Produces: exact proposed scan command, target/exclusion inventory, provider, limits, and verified network policy.

- [ ] **Step 1: Install only the reviewed ARTEX commit**

Use the reviewed build/release path with locked dependencies and checksums/provenance where available. Configure PostgreSQL and ARTEX on loopback with generated secrets. Do not run the one-click installer or enable update checks.

- [ ] **Step 2: Configure and test the LLM boundary**

Set the exact Fireworks base URL and approved model, disable proxies, then inject the Fireworks token into ARTEX's generic key slot without logging it. Run a benign tool-calling compatibility check. Use the conditional OpenAI fallback only on documented Fireworks failure and update the provider/egress metadata accordingly.

- [ ] **Step 3: Apply and test network restrictions**

Restrict inbound traffic to controller SSH and block new outbound connections except loopback, established SSH, and the selected LLM endpoint. Verify refused connections to production, a third-party address, private networks, and cloud metadata; verify the selected LLM and loopback Nest remain reachable. Do not print token-bearing requests.

- [ ] **Step 4: Write the pre-scan approval request**

Record exact loopback origins, Nest/OrgOps/ARTEX commits, anonymous persona, exact-origin redirects, exclusions, `balanced` or stricter noise profile, at most 2 concurrent requests and 5 requests/second, 10-second timeout, 1 retry, 30 minutes, 5,000 requests, `ARTEX_TASK_BUDGET_TOKENS=200000`, `ARTEX_TASK_BUDGET_TURNS=40`, `ARTEX_INTENT_BUDGET_TOKENS=70000`, `ARTEX_INTENT_BUDGET_TURNS=10`, and the exact command. Exclude or wrap unthrottled Bash paths. Every task-creation script must default to side-effect-free `DRY_RUN=1` validation and must source `scripts/security/artex-task-guard.sh`; real task creation requires `APPROVED=1` after the user approves the exact command. **Stop here until the user explicitly approves this command.**

### Task 5: Run only the approved scan and prepare private findings

**Files:**
- Create outside Git on VM: raw ARTEX output and minimal evidence
- Create outside Git: `/home/slamnation/security-assessments/nest/<SETUP_COMMIT>/private-findings.md`

**Interfaces:**
- Consumes: the user's exact pre-scan approval.
- Produces: private findings summary, evidence, false-positive notes, and coverage gaps; no shared report.

- [ ] **Step 1: Execute and monitor the approved command**

Run only the approved anonymous command. Monitor elapsed time, request count/rate, destinations, service health, and stop conditions. Stop immediately on any violation; do not expand scope or rerun automatically.

- [ ] **Step 2: Triage without public logging**

Copy output to the controller-only directory. Validate interesting findings with the least repetition necessary and classify confirmed/false-positive/needs-review items. Redact credentials, cookies, tokens, personal data, and unnecessary payloads in `private-findings.md`; keep raw output outside Git.

- [ ] **Step 3: Present results privately before any shared log**

Show the user `private-findings.md` and a concise summary. Do not comment on Trello or commit findings. Ask separately before an authenticated second pass or any publication. If no response arrives before the 2-hour VM limit, proceed to teardown while retaining the private report.

### Task 6: Destroy infrastructure and verify private-only completion

**Files:**
- Update outside Git: assessment metadata with actual commands, coverage, and teardown evidence
- Delete after evidence collection: generated local Night task artifacts and temporary raw clones/output no longer needed

**Interfaces:**
- Consumes: completed/stopped scan and private evidence.
- Produces: confirmed VM deletion and a private handoff awaiting the user's publication decision.

- [ ] **Step 1: Stop services and collect local results**

Stop ARTEX and Nest, copy required private evidence, then run the normal local-results collection and `night off <TASK_ID>` flow from the pentest worktree. Use `--force` only for the generated task when normal collection fails and the user-approved private evidence is already safe.

- [ ] **Step 2: Verify resource deletion**

Run `night ls`, `night board`, and `night gc --reconcile` in dry-run mode. Expected: no matching live VM or auxiliary firewall. Remove only a matching orphan if reconciliation identifies one; do not touch unrelated Hetzner resources.

- [ ] **Step 3: Verify the publication boundary and hand off privately**

Confirm `git status` and remote refs contain no findings or `night/*` branches, Trello has no results comment, and raw credentials are absent from the sanitized report. Remove generated local task branches/journals after the private evidence is verified. Report the actual tests/scan, failures, coverage gaps, VM deletion, and private report path. Leave the Trello card In progress until the user decides what to publish.
