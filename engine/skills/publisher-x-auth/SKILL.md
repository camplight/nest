---
name: publisher-x-auth
description: Connect Publisher to the configured X account with owner-approved OAuth2 PKCE and obtain refreshed access for fixed publishing scripts.
---

Only Publisher may use this skill. Publishing authorization is separate from connecting X.
The platform endpoint verifies the signed-in Publisher owner, the X account
`the configured account`, the full scopes, and stores the token pair atomically as the
agent-private `X_OAUTH_BUNDLE` secret. Do not display or inspect that secret.

After the platform release is deployed and configured, the redirect URI is
`https://nest.example/api/publisher/x/callback`. Verify deployment before
asking the owner to register it. The owner provides `X_CLIENT_ID` and
`X_CLIENT_SECRET` through two secure forms explicitly scoped to Publisher.
Never ask for `X_USER_ACCESS_TOKEN`, an authorization code, or a refresh token.

Send the owner `https://nest.example/api/publisher/x/connect` after both
client credentials exist. The owner must be signed in to Nest. This generates
single-use state, a fresh PKCE S256 challenge, and the X authorization link. The
owner authorizes as @the configured account. Scopes are exactly:
`tweet.read tweet.write users.read offline.access media.write`.

Fixed publishing scripts may import `accessToken` from `scripts/token.mjs` and
supply its return value directly to the X client. Never print the result. Call it
immediately before an X operation; refresh occurs when expiry is within two
minutes. Do not use a stale environment token as a fallback. No automatic retry
on errors. An interrupted or uncertain refresh requires reconnecting; this is
intentional protection against refresh-token reuse. Network and storage errors
must block X alone, not cause another channel to publish twice.

This skill does not install a scheduler or authorize a live post. The existing
publishing approval, deadline, quota, ledger and duplicate guards still apply.
