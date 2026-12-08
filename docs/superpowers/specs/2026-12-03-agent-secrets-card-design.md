# Agent Secrets card (design)

## Intent

The owner of a private agent can't see or manage the agent's private secrets from the user UI. Admins can't see them either, because OrgOps has no admin override for PRIVATE agents. The in-chat secret form (spec 7.6) only appears when the agent asks for a key. The owner needs a place to check which keys are set, add one ahead of time, replace one after rotating it, and remove one.

## Goals

- A "Secrets" card in agent Settings, directly below the Skills card. It is shown only to the owner of a private native agent, the same `ownsNative` condition as Skills.
- The card lists the agent's private secret names with the date each was saved, and lets the owner add, replace and delete them.

## Non-goals

- Personal (human-scope) secrets shared across the owner's agents. Each agent needs `allowOwnerHumanSecrets`, an authority field only the System agent can set.
- Team or public secrets.
- Showing a stored value. The engine never returns values.

## Anti-goals

- A value must never appear in React state, the DOM, logs or storage beyond the password field it was typed into.
- Deleting Nest-managed credentials by hand must not be possible from this card, because it would silently break features.

## Approaches

1. **Chosen: the client talks to the engine's secrets API through the existing gateway forward.** `GET /api/secrets`, `POST /api/secrets` and `DELETE /api/secrets/:id` already enforce ownership, through `canViewAgent` for reading and `canManageAgent` for writing private scope. The chat form already uses this path. No engine or Nest API change is needed.
2. **A Nest owner-only route (`/api/agents/:name/secrets`).** This would add a server-side filter and a narrower response, but it duplicates checks the engine already makes. It's only worth it if the forwarded list exposed too much. It doesn't: it returns names and scopes the viewer may already read.
3. **Reuse the admin Secrets screen.** Rejected because admins can't see private-agent secrets, and owners shouldn't need the admin UI.

## Design

- **List.** `GET /api/secrets`, filtered client-side to `scope_type === 'private' && scope_id === <agent>`. Each row shows the name and the saved date (`created_at`, which the engine refreshes on replace), sorted by name.
- **Add.** A Name field (engine rule `^[A-Za-z0-9._-]{1,160}$`, the same `KEY_RE` as the chat form) and a password Value field. Save posts `{name, scopeType: 'private', scopeId: agent, value}`. If the name already exists, the engine replaces the value, so the form says "Replaces the saved value" when the typed name matches an existing row.
- **Replace.** The Replace button on a row opens the same form with the name fixed.
- **Delete.** Asks for confirmation in place ("Delete X? The agent loses access to it."), then calls `DELETE /api/secrets/:id`.
- **Managed rows.** `NEST_CONNECTION_TOKEN` (App access) and `X_OAUTH_BUNDLE` (X sign-in) show "Managed by Nest" and have no buttons. The add form refuses those names.
- **Value handling.** The value input is uncontrolled and is read only on submit, then cleared, as in `SecretInputForm`.
- **Errors.** A 403 shows "Only <agent>'s owner can change its secrets." Other failures show the engine's message. A load failure shows the error with a Try again button, and an unexpected response shape is an error, not a crash.
- **Refresh.** After any save or delete the list reloads. A successful chat-form save does not refresh the card; a reload does.

## Testing

- Component tests (static render) cover the list, managed rows, the add form's validation and replace hint, the delete confirmation, and that no `value=` attribute is rendered on the value field.
- An API test runs through the Nest gateway against the real engine. The owner can list (names only), add, replace and delete their private agent's secrets. Another member can neither see nor delete them.

## Left to the builder

Copy and layout follow the Skills card styles (`agents.css`).
