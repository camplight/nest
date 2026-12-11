# Per-agent reply streaming

## Intent

Live reply streaming (an agent's reply shown while the model writes it) should be something you switch on per agent, so you can judge where it actually works better. The engine (OrgOps) must not force it on every agent: it stays a flexible, generic engine where nothing changes for anyone who doesn't opt in.

## Decisions (agreed with the user, 2026-12-11)

- **Engine (OrgOps PR 136): opt-in per agent.** A generic agent setting `streamReplies`, off by default for existing and new agents.
  - With it off, the runner calls the model as before (no streaming) and sends no `reply_draft` messages.
  - With it on, that agent streams its model call and its drafts.
  - The rest of the PR (provider keep-alive, bundled fixes) is not gated: it doesn't change how agents reply.
  - Turn timing (time to first token) measures the stream, so only streaming agents record it.
- **Nest: the control.** "Stream replies" in the agent's settings under Advanced, for native agents. It's saved through the existing `PATCH /api/agents/:name` passthrough, and the engine decides who may change it.
  - It's shown only when the engine reports the field, so with older engines there's no toggle.
  - Nest keeps no setting of its own.
- **Unaffected by the switch:** the other chat improvements in Nest PR 125 (working-row motion, row placement, scroll following, memoised rendering) apply to everyone.

## Approaches considered

1. **Nest-only display switch, engine always streams.** Rejected: OrgOps would still stream every agent's model call, and turning an agent "off" in Nest wouldn't stop that.
2. **Engine-wide environment flag.** Rejected: once enabled, every agent streams again.
3. **Per-agent engine setting, controlled from Nest.** Chosen. It's the only place that can stop the model call streaming, and it's off by default.

## Rollout

Both parts stay local until the user has tested them. Then push PR 136, merge it upstream, bump the engine pin in Nest, and deploy together with PR 125.
