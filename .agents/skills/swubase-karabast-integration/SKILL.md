---
name: swubase-karabast-integration
description: Change SWUBASE Karabast account linking, encrypted tokens, credentials, game-result ingestion/deduplication, card-ID mapping, mocks, or unlink/refresh flows.
---

# SWUBASE Karabast integration

Use this skill for Karabast routes, settings UI, integration tables, token
utilities, game-result transformation, or preview-card ID mapping. Before
acting, read both files completely:

- `docs/karabast-integration/integration-workflow.md`
- `docs/karabast-integration/notes-and-improvements.md`

Treat the Zod schemas in `server/routes/integration/` as the exact wire-contract
source of truth. In particular, current server-to-server link-confirm and token
refresh payloads use snake_case fields.

## Security and data invariants

- Approval invalidates the previous grant and issues a ten-minute link token.
  Preserve the transactional row lock through confirmation and refresh rotation.
  Access tokens last one hour and each new refresh token lasts 365 days.
- Keep owner disconnect scoped to the signed-in user and server unlink scoped
  to the authenticated Karabast integration. Both remove pending and active
  credentials while preserving imported results.
- Store only encrypted tokens. Keep `TOKEN_ENCRYPTION_KEY` stable and in the
  environment; changing it invalidates existing integrations.
- Validate the Karabast client ID/secret on every server-to-server route. Do not
  log credentials, plaintext tokens, or inbound player access tokens.
- Strip player access tokens before saving `integration_game_data`.
- Scopes are stored but are not universally enforced today. Any new
  integration-accessible resource must define and enforce its required scope.
- Ingestion checks both expirations and revocation per player. Treat `linkedAt`
  as historical metadata. Legacy links can have working credentials and a
  missing timestamp. Confirm or clean up pending approvals only when neither
  access nor refresh credentials remain. Preserve valid opponent results.
- Validate the exact Karabast callback before creating an approval. Keep the
  loopback callback limited to development builds. Rate limiting remains open.

Game ingestion resolves official card UIDs first, active preview inbound IDs
second, and a trimmed raw ID last. Basic bases may require their special key.
Preserve deterministic preview collision handling and lobby-match legacy alias
deduplication. Keep the advisory-lock/transaction behavior that prevents two
games from creating conflicting match identities, and publish realtime results
only after upsert.

Load `swubase-preview-cards` for preview mappings,
`swubase-websockets` for game-result events, and
`swubase-development-data` for retention/sanitization changes.

## Validation

Run:

```bash
bun test server/lib/game-results/resolveKarabastCardId.test.ts
KARABAST_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree test server/lib/karabast/tokens.db.test.ts
```

Then exercise link create/confirm,
refresh, unlink, invalid credentials, expired refresh token, duplicate lobby
ingestion, and token stripping against development credentials only. Never send
a test payload to production unintentionally.

`server/lib/game-results/test-karabast-integration-data-post.ts` decrypts a
stored token and inserts integration/match/game-result data.
`test-karabast-transform.ts` can insert `karabast_lobby_match` rows even without
`--upsert`. Both are mutating and may run only against an isolated disposable
worktree database.
