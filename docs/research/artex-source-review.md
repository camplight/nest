# ARTEX source review for the isolated Nest assessment

**Review date:** 2026-12-06
**Repository:** <https://github.com/BaaRai/ARTEX>
**Reviewed commit:** `6fadfa2e12fa04fffed34bd41afdf93adfec0828`
**Review mode:** primary-source read only; no ARTEX installer, binary, container, or scan executed

## Summary

ARTEX is an LLM-driven exploration panel with an authenticated web/API UI,
PostgreSQL, and a default-required Docker task sandbox. It is not a single
fire-and-forget CLI scan. An operator creates and scopes a task through the UI or
API, and the panel drives model/tool activity. This assessment must therefore
approve a concrete task-creation/control procedure rather than assume a CLI
target flag.

The current default Compose UI port (`8787`) conflicts with Nest's API. ARTEX's
UI and recording proxy must be remapped to unused loopback ports before startup.

## Verified facts

### Installation and runtime

- `README.md` and `docker-compose.yml` require PostgreSQL, Docker Compose, an
  `ARTEX_RUNNER_TOKEN`, and the panel/runner plus build-only worker/egress-proxy
  images. `ARTEX_SANDBOX=required` is the default; missing sandbox infrastructure
  prevents task execution rather than silently falling back to local commands.
- The documented manual build path is `docker compose build artex artex-runner`,
  `docker compose --profile build-only build artex-worker artex-egress-proxy`,
  then `docker compose up -d`. The one-click `install.sh` can install Docker and
  includes a `get.docker.com | sh` path; it is not approved for this assessment.
- `Dockerfile` pins base-image digests, third-party scanner versions and SHA-256
  values, the sqlmap commit, and nuclei-template tag/commit. The Go module and
  frontend lockfiles are present. This supports a source build at the reviewed
  commit, but does not by itself prove every transitive dependency safe.
- Compose publishes the panel and proxy on loopback by default. PostgreSQL has no
  host port. The runner mounts the host Docker socket and is a privileged control
  plane; worker containers are non-root with resource restrictions. This is a
  containment layer, not a reason to run ARTEX on a production host.

Sources: `README.md` Installation and Container Sandbox sections,
`docker-compose.yml`, `Dockerfile`, `docs/SANDBOX.md`.

### LLM configuration and data handling

- Exploration requires an LLM. Generic OpenAI-compatible providers use a base
  URL ending in `/v1`; ARTEX appends `/chat/completions` (or `/responses` for the
  Responses format).
- Approved Fireworks mapping for this exercise:
  - `ARTEX_LLM_PROVIDER=openai`
  - `ARTEX_LLM_BASE_URL=https://api.fireworks.ai/inference/v1`
  - `ARTEX_LLM_MODEL=accounts/fireworks/models/kimi-k3p1-pro`
  - `ARTEX_LLM_PROXY` empty
  - the Fireworks token supplied through ARTEX's generic `OPENAI_API_KEY` slot
- The base URL and empty proxy must be verified **before** injecting the token.
  The variable name does not mean the token should be sent to OpenAI.
- ARTEX sends model prompts and tool results to the configured provider. In this
  exercise those can include synthetic target content, findings, and disposable
  test credentials. Production data/credentials are prohibited.
- LLM keys, task credentials, proxies, related settings, and evidence snapshots
  are encrypted at rest with AES-256-GCM using `keys/secret.key` or
  `ARTEX_SECRET_KEY`. The first-run `/setup` requires a one-time token; login
  returns a JWT. These protections do not make raw reports safe to publish.

Sources: `README.md` Configuration, Backups, and Security sections;
`.env.example`; `docker-compose.yml`; `server/auth.go`.

### Scope and redirect enforcement

- Scope rows define the exploration coverage boundary. The target gate can reject
  declared targets, but it is not the worker's network firewall.
- In required sandbox mode, only operator-approved task scope rows or task allow
  rules grant worker/WebFetch/shared-browser egress. Agent-added and auto-added
  scope rows are coverage-only and cannot widen network access. No approved
  scope means default deny.
- `POST /api/tasks/{id}/scope` is the operator scope-approval path. The target
  gate should be enabled as an additional layer, not treated as sufficient.
- WebFetch applies the egress policy at each redirect and final dial. The egress
  proxy supports domain/CIDR rules and permitted-address dialing. Private,
  loopback, link-local, and metadata destinations are denied by default, but an
  explicit CIDR grant can authorize them; this assessment must deliberately
  approve only its loopback target CIDR and use host firewall rules for port and
  provider restrictions.
- A target contacted by ARTEX can itself contact a second host. ARTEX cannot
  control that remote second hop. Nest must therefore have no production
  configuration, credentials, or external integrations.

Sources: `README.md` Control without slowing down and Container Sandbox;
`docs/SANDBOX.md` Security Hardening Notes;
`docs/managed-execution-scope-and-audit.md`; `server/server.go` scope routes.

### Rate, concurrency, time, and request limits

- `quiet` is the strictest built-in noise profile: **2 requests/second per host,
  burst 4, 1 in flight**, with jitter and 429/503 backoff. `balanced` permits
  5 requests/second, burst 10, and 2 in flight. The first pass should use
  `quiet`, with one work agent, which is stricter than the approved maximum.
- The governor covers ARTEX's WebFetch, HTTP custom tools, and enrichment probe.
  With capture enabled, proxy-respecting Bash HTTP clients are paced on a
  best-effort basis. Raw scanners, proxy bypasses, and all Bash traffic with
  capture off are not paced. The low-and-slow prompt is guidance, not a security
  boundary. These paths must be excluded or independently approval-gated.
- Task and intent token/turn budgets are unset/unlimited by default. Approved
  values for the first pass are `ARTEX_TASK_BUDGET_TOKENS=200000`,
  `ARTEX_TASK_BUDGET_TURNS=40`, `ARTEX_INTENT_BUDGET_TOKENS=70000`, and
  `ARTEX_INTENT_BUDGET_TURNS=10`.
- ARTEX documents no complete aggregate request/byte/time quota across every
  execution path. A 30-minute external stop watchdog remains necessary. At
  `quiet`'s 2 requests/second per host, 30 minutes provides a theoretical paced
  budget below 5,000 requests before bounded burst/retry overhead; the watchdog
  and observed counters must still be checked.
- DNS enrichment is a separate egress path. Set `ARTEX_DNS_RESOLVERS=off` for
  the literal-loopback first pass. Disable update checks and avoid runtime
  dependency downloads.

Sources: `.env.example`; `README.md` Noise profile, DNS enrichment egress, and
Run budgets; `docs/managed-execution-scope-and-audit.md` remaining budget and
audit contracts.

### State-changing and destructive capabilities

- ARTEX includes scanners and command execution capable of creating synthetic
  state and affecting services. Target approval does not authorize every action.
  Command interception supports human approval and exact argv-prefix rules, but
  wrappers/compound commands can bypass prefix matching.
- The first pass must use non-destructive HTTP exploration only, with Bash/raw
  scanners excluded or held for human approval. No nmap, hydra, hashcat, sqlmap
  exploitation, resource exhaustion, service control, persistence, arbitrary
  runner commands, or external callbacks is approved.
- The worker has CPU/memory/PID limits and bounded execution output, but the
  source explicitly leaves whole-task network quotas and complete action/policy
  coverage open. Host-level stop/teardown remains mandatory.

Sources: `README.md` Control without slowing down and Container Sandbox;
`Dockerfile` runtime tool list; `docs/managed-execution-scope-and-audit.md`.

## Required deployment decisions

1. Remap ARTEX UI/proxy away from Nest's ports; keep every listener on loopback.
2. Use the reviewed source-build path, never the one-click installer.
3. Use `quiet`, one work agent, explicit token/turn budgets, DNS enrichment off,
   update checks off, and an external 30-minute stop watchdog.
4. Create the task with target gate enabled and operator-approved loopback scope
   only. Verify actual egress decisions before active exploration.
5. Exclude or human-gate every Bash/raw-scanner path; do not rely on prompt
   instructions alone for throttling or safety.
6. Keep raw output outside Git and show findings to the user before any Trello or
   repository reporting.

## Knowledge gaps to close before the pre-scan approval

- Whether Kimi K3.1 Pro through Fireworks reliably supports ARTEX's exact tool
  calling/streaming behavior must be tested with a benign request.
- The concrete authenticated task-creation, operator-scope, constraint, and stop
  API sequence must be validated on the deployed ARTEX commit.
- The exact loopback UI/API/WebSocket ports and Compose override needed to avoid
  the Nest/ARTEX port conflict must be verified with listening-socket checks.
- The external watchdog and any Bash approval/deny configuration must be shown
  to stop or prevent unapproved execution, not merely configured by name.
- Browser subresources, remote second hops, and some MCP/file paths do not have a
  universal containment guarantee. They remain outside the first-pass coverage
  unless separately proven and approved.

No Nest vulnerability findings are present in this document.
