# Connected-account agent readiness

A personal agent can fail to use newly linked apps even though each account
connection succeeded. Linking an account, granting tool permissions and enabling
the connection skill are separate steps; a callback itself never grants tool
permissions.

Typical evidence for this failure mode: linked account records exist but the
agent has zero tool grants, the failed turn's prompt has an empty enabled-skill
index, or the connection token was activated after the turn began. The agent may
then try an unrelated CLI path rather than the Nest adapter, with no Nest
connection-helper calls in that turn. None of this indicates a broken OpenRouter
key or a failed OAuth connection. Google Workspace sign-in credentials are for
sign-in and do not authorize the personal assistant's Gmail access.

A separate response-format symptom can also occur: the agent emits a chat reply
through `events_emit`, then exhausts the runner's three final-event validation
attempts. The runner emits its response-format fallback and marks the turn
`completedWithFallback`; attempt telemetry reports `stop`, not a provider outage,
and does not store the rejected final model event. This is the existing OrgOps
final-event contract. Nest does not patch it, suppress its message or claim that
connection setup fixes every model formatting failure.

The Nest correction makes account consent, saved tool permissions and skill
activation visible as separate steps. Saving tools for an agent turns on app
access automatically the first time, so an owner who never clicks Enable app
access is no longer left with grants the agent cannot use. The rule: when a
grant save (`PUT /api/integrations/agents/:name/grants/:id`) stores at least one
tool and no `product_connection_tokens` row has ever existed for that agent and
owner, Nest runs the same enable flow as `POST /agents/:name/skill` (new token,
private `NEST_CONNECTION_TOKEN` secret, `nest-connections` enabled and preloaded)
and audits it as `audit.connection.skill.enabled` with `auto: true`. Any earlier
row, even revoked or expired, means the owner already managed access, so a later
save leaves it off. A failed automatic attempt revokes its own token and marks
the row `auto_failed_at` (migration `020_connection_token_auto_failed`); that row
stays as evidence but does not count, so the next save retries. A failed manual
Enable is not marked and does count. The save itself always succeeds; its
response adds `appAccess: { enabled, expiresAt, autoEnabled?, error? }`. Activation rejects empty grants and
configures the enabled `nest-connections` skill to preload its full instructions
using OrgOps's public agent API. This gives the next turn the actual integration
workflow instead of relying on the model to discover it. Existing prompts,
workspace restrictions, unrelated skills and installed skill copies are retained.

For the owner after upgrading:

1. Open Agents, choose the personal agent and find Connected apps.
2. Under each account, click Give all access, or open Choose specific actions
   and save only the actions the agent should use. For narrower access, start
   with the read tools needed for the intended task.
3. The first save turns app access on; if that reported an error, the next save
   retries. If the agent had access before, click Enable app access, or Renew
   app access for an existing credential.
4. Send a new request in the owner-only private chat. Changes do not update a
   model turn that is already running.

Regression checks use the real Nest API, unchanged OrgOps API and unchanged
runner prompt composer. Only the external provider/model response is a test
fixture. They verify zero-grant denial, no implicit permissions, renewal,
retention of other skills and the full helper instructions in the actual model
prompt. Browser checks cover unsaved selection, saved permissions, legacy renewal,
disconnect and desktop/mobile agent settings. No real external tool is executed
by these checks.
