# Agent Secrets Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners of a private native agent can list, add, replace and delete that agent's private secrets from agent Settings.

**Architecture:** This is a user-UI card that calls the engine's existing `/api/secrets` endpoints through the Nest gateway's generic engine forward. The engine enforces ownership. No server code changes; a gateway test proves the ownership boundary.

**Tech Stack:** React 18 and TypeScript in `apps/user-ui`, with vitest (`renderToStaticMarkup`). The Nest API is Hono, tested against an in-process OrgOps engine.

**Spec:** `docs/superpowers/specs/2026-12-03-agent-secrets-card-design.md`

## Global Constraints

- Name rule: `KEY_RE = /^[A-Za-z0-9._-]{1,160}$/`, imported from `apps/user-ui/src/chat/secret-input.ts`.
- Managed names, with no buttons and refused by the add form: `NEST_CONNECTION_TOKEN` and `X_OAUTH_BUNDLE`. Both show "Managed by Nest".
- The save body is `{name, scopeType: 'private', scopeId: agent, value}`. Delete is `DELETE /api/secrets/:id`.
- The value input is uncontrolled: no React state, no `value=` attribute. It is cleared after a successful save.
- The 403 message is exactly: `Only <agent>'s owner can change its secrets.`

## Review Focus

- **The engine list also contains other scopes and other agents' private secrets.** Only rows with `scope_type==='private' && scope_id===agent` may show. Covered by `readAgentSecrets` filtering in Task 1.
- **A malformed list response.** It must become the card's error, not a page crash (the Skills card regression). Covered by `readAgentSecrets` throwing, tested in Task 1.
- **Saving a name that already exists.** The engine replaces the value, so the form must say so before saving. Covered by the replace-hint test in Task 1.
- **The owner typing a managed name.** The form must refuse it. Tested in Task 1.
- **A non-owner member.** They can neither see nor delete the secrets. Covered by the gateway test in Task 3.

---

### Task 1: Secrets logic and view

**Files:**
- Create: `apps/user-ui/src/AgentSecrets.tsx`
- Test: `apps/user-ui/src/AgentSecrets.test.tsx`

**Interfaces:**
- Produces:
  - `type AgentSecret={id:string;name:string;savedAt:number;managed:boolean}`
  - `readAgentSecrets(body:unknown,agent:string):AgentSecret[]`. It filters private rows for the agent, sorts them by name, and throws `Error('Unexpected secrets response')` when `body` is not an array of rows that each have string `id`, `name` and `scope_type` and a number `created_at`.
  - `secretNameProblem(name:string,existing:AgentSecret[]):string|null`. It returns null when the name is OK. Otherwise it returns `'Use letters, numbers, dots, dashes or underscores.'` for an invalid name, or `'Nest manages this secret.'` for a managed name.
  - `AgentSecretsView(props)`: the pure view.
  - `AgentSecrets({name})`: the stateful container, used by Task 2.

- [ ] **Step 1: Write failing tests** in `AgentSecrets.test.tsx`:
  - **`readAgentSecrets` filtering.** Given rows for `Pip` (private), `Other` (private), a `public` row and a `human` row, it returns only Pip's rows sorted by name. `NEST_CONNECTION_TOKEN` gets `managed:true`. It throws `'Unexpected secrets response'` for `{}`, `null` and `[{name:'x'}]`.
  - **`secretNameProblem`.** It returns null for `X_API_KEY`, the invalid-name text for `'bad name!'` and `''`, and the managed text for `NEST_CONNECTION_TOKEN` and `X_OAUTH_BUNDLE`.
  - **The view lists rows.** Each row shows its name and has Replace and Delete buttons. A managed row shows "Managed by Nest" and no buttons. The static markup has no `value=` on any `type="password"` input.
  - **Add form, replace hint.** With `draftName:'X_API_KEY'` and an existing `X_API_KEY` row, the form shows `Replaces the saved value`.
  - **Add form, Save disabled.** Save is disabled while the name is invalid or the value is empty (`filled:false`).
  - **Delete confirmation.** With `confirming:'<id>'`, the row shows `Delete X_API_KEY? The agent loses access to it.` with Delete and Cancel buttons.
  - **Errors.** A load error with no list shows the error and a "Try again" button.

- [ ] **Step 2: Run and confirm they fail.** Run `npx vitest run apps/user-ui/src/AgentSecrets.test.tsx`. Expected: it FAILs because the module is not found.

- [ ] **Step 3: Implement `AgentSecrets.tsx`.**
  - **View and container.** The view gets `{agent, secrets:AgentSecret[]|null, error, busy:boolean, confirming:string|null, draftName, nameLocked:boolean, filled:boolean, formOpen:boolean, formError, rowError, valueRef}` plus callbacks.
  - **Container state.** The container holds that state and loads with `apiJson<unknown>('/api/secrets')`, ignoring the result once the request is aborted. It saves with `apiFetch('/api/secrets',{method:'POST',...})` and deletes with `apiFetch('/api/secrets/'+encodeURIComponent(id),{method:'DELETE'})`. It reloads after each change.
  - **Error mapping.** It uses `apiErrorStatus(error)===403` for the owner message and otherwise parses `{error}` from the message, as `SecretInputForm` does.
  - **Card markup.** It reuses the Skills card markup classes (`dashboard-card`, list rows).

- [ ] **Step 4: Run the tests and the type check.** Run `npx vitest run apps/user-ui/src/AgentSecrets.test.tsx` and `npx tsc --noEmit -p apps/user-ui`. Expected: PASS.

- [ ] **Step 5: Commit** with `feat(agents): add owner Secrets card view and logic`.

### Task 2: Mount the card in agent Settings

**Files:**
- Modify: `apps/user-ui/src/Agents.tsx`, the line after `{ownsNative && <AgentSkills name={name}/>}`.
- Modify: `apps/user-ui/src/agents.css`, adding styles next to `.agent-skills`.
- Modify: `tests/browser/connection-projects.mjs`, adding a mock for `/api/secrets` (an empty array) so the Connections-tab browser test stays green.

**Interfaces:**
- Consumes: `AgentSecrets({name})` from Task 1.

- [ ] **Step 1: Render `{ownsNative && <AgentSecrets name={name}/>}`** directly below the Skills card.
- [ ] **Step 2: Add the CSS.** Rows, buttons and the inline form reuse the Skills card spacing, and the layout must work at 390px width.
- [ ] **Step 3: Run the UI suite and the type check.** Run `npx vitest run apps/user-ui/src --exclude '.claude/**'` and `npx tsc --noEmit -p apps/user-ui`. Expected: PASS.
- [ ] **Step 4: Commit** with `feat(agents): show the Secrets card to private agent owners`.

### Task 3: Gateway ownership test and docs

**Files:**
- Modify: `apps/api/src/secret-input.test.ts`, adding a new `it` in the existing describe.
- Modify: `docs/SPEC.md`, extending the owner Skills/agent Settings description with the Secrets card, and `docs/ROADMAP.md`, marking it implemented for review.

- [ ] **Step 1: Write the test** `it('lets only the owner of a private agent list, replace and delete its secrets through the gateway')`:
  - Create a private agent `Vault` with `ownerHumanId` set to the owner's id.
  - The owner POSTs `X_API_KEY` twice with different values. The engine has one row.
  - The owner's `GET /api/secrets` includes `{name:'X_API_KEY',scope_type:'private',scope_id:'Vault'}` with no `value` or ciphertext field.
  - The member's `GET` excludes it.
  - The member's `DELETE /api/secrets/:id` gets a 403.
  - The owner's `DELETE` gets a 200 and the row is gone.
- [ ] **Step 2: Run the test.** Run `npx vitest run apps/api/src/secret-input.test.ts`. Expected: PASS. No server code changes are expected; a failure means the gateway forward is wrong, so stop and report.
- [ ] **Step 3: Update the docs**, then commit with `test(agents): prove secrets ownership through the gateway; document the Secrets card`.
