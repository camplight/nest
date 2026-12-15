# App Access Renewal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A member's agent app access (the 30-day `nest_connection_` token) stays alive while the member keeps visiting Nest, and lapses 30 days after their last visit.

**Architecture:** Every shell load calls `GET /api/onboarding/summary` as the signed-in member. That route now also extends the member's live connection tokens to `now + 30 days`. Expired and revoked tokens are never revived. The existing manual "Renew app access" stays as the fallback. There is no migration: the visit itself is the "last seen" signal.

**Tech Stack:** Hono API (`apps/api`), Nest product SQLite (`product_connection_tokens`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md` ("App access expiry" and the decision list: "Automatic renewal of app access is in scope", "App access renewal stops 30 days after the member's last visit").

**Ruling (deviation from the spec's mechanism, same behaviour):**
- **What the spec says:** extend a token when it is used, gated by a per-human last-seen time stored in a new table.
- **What this plan does:** extend the member's live tokens when they visit.
- **Why it's the same:** access ends 30 days after the last visit either way. A visit can only extend tokens that are still live.
- **Why it's better:** no migration, no new table, and no write on every agent tool call.
- **Cost if wrong:** a token nobody uses is also kept alive while its owner visits. That's harmless, because it is the owner's own agent access.

## Global Constraints

- Window: `APP_ACCESS_TTL_MS = 30 * 86_400_000`. Token creation (`apps/api/src/integrations/routes.ts:500`) uses the same constant.
- Renew only rows with `owner_id = <member>`, `revoked_at IS NULL` and `expires_at > now`. Never touch other members' rows, revoked rows or expired rows.
- Write only when it moves the expiry forward by at least an hour (`expires_at < now + TTL - 3_600_000`), so repeated shell loads don't write.
- A renewal failure never fails the summary response: catch it and move on.
- Never edit `vendor/orgops`. No AI attribution in commits. Conventional commits.

## Review Focus

- A member whose token expired yesterday visits today. The token stays expired (no silent revival); the manual Renew is the way back. Covered by test `does not revive expired or revoked access`.
- Two members, one visits. Only the visitor's tokens move. Covered by test `renews only the visiting member's access`.
- Repeated summary calls within an hour cause no writes. Covered by test `skips the write when access was renewed within the hour` (`changes === 0`).
- An auto-failed token row (`auto_failed_at` set, already revoked) is never extended. It's covered by the revoked rule; assert it in the expired/revoked test.
- The UI's "access until" date reflects the renewal, because `GET` agent access reads `expires_at` (`routes.ts:425`). Assert the new expiry through the API in the summary test.

---

### Task 1: Renew a member's app access on each visit

**Files:**
- Create: `apps/api/src/integrations/access-renewal.ts`
- Create: `apps/api/src/integrations/access-renewal.test.ts`
- Modify: `apps/api/src/integrations/routes.ts:500` (use `APP_ACCESS_TTL_MS`)
- Modify: `apps/api/src/onboarding.ts` (`/summary` calls `renewAppAccess`)
- Test: `apps/api/src/onboarding.test.ts` (one end-to-end case)
- Docs: `docs/PERSONAL_AGENTS.md:116` ("Automatic app-access renewal is later work") and the access section near `:355`; the matching `docs/SPEC.md` passage about connection-token expiry.

**Interfaces:**
- Produces: `export const APP_ACCESS_TTL_MS = 30 * 86_400_000;`
- Produces: `export function renewAppAccess(db: Pick<DatabaseSync, "prepare">, ownerId: string, now: number): number`. It returns the number of rows extended, and is a single `UPDATE product_connection_tokens SET expires_at=? WHERE owner_id=? AND revoked_at IS NULL AND expires_at>? AND expires_at<?`. Use the same database type `routes.ts` uses.

- [ ] **Step 1: Write failing unit tests** in `access-renewal.test.ts`, against a fresh product DB created the way other `apps/api` tests create one, with rows inserted directly:
  - `renews only the visiting member's access`: owner A's live token (expires in 2 days) becomes `now + TTL`, and owner B's live token is unchanged.
  - `does not revive expired or revoked access`: three rows for A stay as they were: one with `expires_at < now`, one with `revoked_at` set, and one with `revoked_at` and `auto_failed_at` set.
  - `skips the write when access was renewed within the hour`: a token at `now + TTL - 1_000` gives a return value of 0.
- [ ] **Step 2:** Run `npx vitest run apps/api/src/integrations/access-renewal.test.ts` and expect it to fail (the module is missing).
- [ ] **Step 3:** Implement `access-renewal.ts`. Use `APP_ACCESS_TTL_MS` in `routes.ts` token creation. In `onboarding.ts` `/summary`, call `renewAppAccess(<product db>, human.id, Date.now())` inside a try/catch before responding.
- [ ] **Step 4:** Add a test to `onboarding.test.ts` named `a visit keeps the member's app access alive`.
  - Give the member a live connection token, through the existing grant and enable path if the test file already has helpers, else by inserting the row.
  - Set its `expires_at` to `now + 2 days`.
  - Call `GET /api/onboarding/summary` as the member.
  - Assert `expires_at` is now within a minute of `now + 30 days`.
- [ ] **Step 5:** Run `npx vitest run apps/api/src/integrations/ apps/api/src/onboarding.test.ts` and expect PASS.
- [ ] **Step 6:** Update the docs.
  - Replace "Automatic app-access renewal is later work" with the rule: each visit extends live access to 30 days from that visit, and access lapses 30 days after the last visit. Expired or revoked access stays off until Renew.
  - Add one line to the access section.
  - Add the same rule to `docs/SPEC.md` where connection-token expiry is described.
- [ ] **Step 7:** Run `npm test` (the whole suite) and `npm run lint`. Both should exit 0; report any unrelated timeouts. Commit: `feat(integrations): keep a member's app access alive while they visit`.
