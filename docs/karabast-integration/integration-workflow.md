# Karabast Integration Workflow

This document describes the workflow for linking a Swubase account with a Karabast account for stat tracking.

For self-service app registration, account linking, and generic game-result
submission, see [Third-party apps](../third-party-integrations.md). Those apps
have separate credentials and permissions; this legacy Karabast contract is
unchanged.

The legacy Karabast link uses one-hour access tokens and rotating refresh
tokens that expire 365 days after issue. Only confirmation or a successful
refresh starts a new window. Existing tokens keep their stored expiry until
renewed. An expired link requires a new approval in Karabast Preferences.

For the optional Chromium recorder and private visual replays, see the
[SWUBASE Companion development guide](browser-extension.md).

## Overview

The integration follows an OAuth2-like flow where Karabast redirects the user to Swubase for approval, and Swubase then provides a temporary token back to Karabast to finalize the link and exchange it for API tokens.

## Workflow Steps

### 1. Initiation (Karabast Frontend -> Swubase Frontend)
The user clicks "Link Swubase" button on Karabast. Karabast redirects the user to Swubase page:
`https://swubase.com/settings/link/karabast?response_type=code&client_id={KARABAST_CLIENT_ID}&redirect_uri={REDIRECT_URI}&scope={SCOPES}&karabast_user_id={KARABAST_USER_ID}`

### 2. User Approval (Swubase Frontend)
The user arrives at the Swubase `frontend/src/routes/_authenticated/settings/link/karabast/index.tsx` page.
- Swubase displays a confirmation card showing the requested `scopes`. The
  external user ID is currently accepted but not displayed.
- The user clicks the "Approve Link" button.

The approval page validates the request before creating a link. The only
production callback is `https://karabast.net/api/swubase`. Development builds
also allow `http://localhost:3000/api/swubase`.

### 3. Link Token Creation (Swubase Frontend -> Swubase Backend)
The Swubase frontend calls Swubase endpoint `POST /api/integration/link-create` with the following payload:
- `clientId`: The client ID received from Karabast.
- `externalUserId`: The `karabast_user_id`.
- `scopes`: The requested scopes.
- `integration`: "karabast"
- `metadata`: {}

The backend (`server/routes/integration/link-create/post.ts`):
- Validates the `clientId` against the environment variable `KARABAST_CLIENT_ID`.
- Generates a random `linkToken`.
- Encrypts the `linkToken` and stores it in the `user_integration` table along with the `externalUserId` and current `userId`.
- Clears the previous credentials immediately on reapproval, including when
  switching to another Karabast account. The link stays pending until confirmed.
- Returns the plain `linkToken` to the frontend. It expires after ten minutes.
- Returns 409 if another SWUBase account holds the link. Only an unrevoked
  approval with a link token and no access or refresh token can be confirmed
  before the ten-minute deadline or released after it. Links with credentials
  require explicit removal even after expiry. The external ID in an approval
  request alone cannot establish ownership.

An interrupted switch under the old flow could leave credentials for the
previous Karabast ID. Settings can show Connected until expiry even if Karabast
cannot use those credentials with the new ID. Disconnect in Settings →
Integrations on the SWUBase account holding the link, then start again from
Karabast Preferences.

### 4. Redirect back to Karabast (Swubase frontend -> Karabast )
The frontend redirects the user back to the `{REDIRECT_URI}` with the following parameters:
- `link_token`: The generated link token.
- `karabast_user_id`: The external user ID (for double-check).

### 5. Link Approval (Karabast backend -> Swubase Backend)
Karabast backend calls Swubase endpoint `POST /api/integration/link-confirm`
with the current snake_case wire payload:
- `integration`: `"karabast"`
- `client_id`: Karabast's configured client ID.
- `client_secret`: Karabast's configured client secret.
- `external_user_id`: The Karabast user ID.
- `link_token`: The single-use token received in the redirect.

The backend (Swubase) (`server/routes/integration/link-confirm/post.ts`):
- Validates `clientId` and `clientSecret`.
- Locks the matching Karabast link by external user ID, checks that the
  approval is pending and unrevoked, and compares the decrypted link token.
  The pending row's `updatedAt` records when approval started.
- Generates `accessToken` and `refreshToken`.
- Encrypts and stores the tokens, sets `linkedAt` timestamp, and clears the `linkTokenEnc`.
- Returns the tokens to Karabast.

### 6. Token Refresh (Karabast -> Swubase Backend)
[Karabast's submission handler](https://github.com/SWU-Karabast/forceteki/blob/13aa40548820dbef1644f7b8b475fafed8e717f9/server/utils/statHandlers/SwuBaseHandler.ts#L197-L239)
checks the cached access token when preparing a result. It refreshes a missing
token or one within five minutes of expiry. Karabast calls the SWUBase endpoint
`POST /api/integration/refresh-token` with the current snake_case wire payload:
- `integration`: `"karabast"`
- `refresh_token`: The current refresh token.
- `client_id`: Karabast's configured client ID.
- `client_secret`: Karabast's configured client secret.
- `external_user_id`: The external Karabast user ID.

The Swubase backend (`server/routes/integration/refresh-token/post.ts`):
- Validates credentials.
- Locks the matching Karabast link by external user ID. An unrevoked link and
  its current, unexpired refresh token are required. Older links may have a
  missing `linkedAt` after an interrupted reapproval. This timestamp records
  confirmation history only. Renewal clears any leftover approval code and
  preserves the original timestamp, including a missing one.
- Replaces both encrypted tokens in the same transaction. The caller must
  save the new refresh token. Concurrent exchanges of the same credential
  can succeed only once.
- Returns `access_token`, `refresh_token` and `expires_in` (3600 seconds).

### 7. Game results and disconnect

`POST /api/integration/karabast/game-result` checks each player's external ID
and access token independently. The link must still be active and both token
expirations must be in the future. A valid opponent can still receive a result
if the other player is disconnected. If neither player qualifies, the endpoint
returns 401 without saving a payload. Tokens are stripped before storage.

Karabast can remove a link with authenticated `POST /api/integration/unlink`.
In SWUBase, **Settings → Integrations** reads the signed-in user's status via
`GET /api/integration/karabast/connection` and can remove that user's link via
`DELETE` on the same path with `X-Requested-With: swubase`. Both paths remove
the stored credentials, including any pending approval. Previous results stay
in place and Companion recording remains separate. SWUBase cannot clear a
cached credential on Karabast's servers.

The route Zod schemas are the exact wire-contract source of truth. Keep this
document synchronized with them whenever request fields change.

## Security
- All tokens are encrypted using AES-256-CBC before storage in the database.
- Approval, confirmation and refresh responses use `Cache-Control: no-store`.
- The database row lock covers validation and token replacement. Unlinking
  deletes the row and a late exchange cannot recreate it.
