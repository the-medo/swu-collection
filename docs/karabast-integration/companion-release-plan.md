# SWUBASE Companion release plan

Start from the unlisted 0.14.2 ZIP. Keep the beta usable throughout. Anyone
with the link can download it, any signed-in SWUBASE account can use it, and
team features still require membership. Recording started off in 0.14.2 and 0.15.0. See the [current controls](browser-extension.md#results-and-replay-controls) for 0.16.0.

| Order | Deliverable | Ready when |
| --- | --- | --- |
| 1 | Admin recording health | We can measure the PostgreSQL baseline and spot a stalled archive. |
| 2 | Popup update notices | A tester running the first notification build can discover the next ZIP safely. |
| 3 | Private R2 rollout | Playback, recalculation, deletion and recovery work across both storage locations. |
| 4 | Chrome Web Store | Reviewers can test the exact package and the publisher can release it deliberately. |

Start the popup and Store preparation alongside the dashboard. Keep PostgreSQL
for the beta while testing R2. Complete the storage checks before wider distribution.

## 1. Show recording health in Administration → Companion

The [CLI report](../../server/lib/karabast-recordings/maintenance.ts) already
counts retained recordings and retries. The [admin page](../../frontend/src/components/app/admin/CompanionPage.tsx)
also shows live team activity and maintenance.

- [x] Add a read-only `GET /api/admin/companion/recordings` under the
  [existing admin checks](../../server/routes/admin/companion.ts). Share the
  aggregate query with `recordingReport()` and keep the CLI output compatible.
  Use a separate typed query with manual refresh and a one-minute refresh
  while visible. Keep the existing three-second presence poll lightweight.
- [x] Show retained recordings, partial count and percentage, average positions,
  average and p95 stored size, and upload compression. Offer 7 days, 30 days
  and all time by UTC game start. Show sample sizes and exclude unknown sizes
  from averages. Compare summed raw and uploaded bytes for the same measured
  rows. Undated legacy games count only in all time.
- [x] Keep storage and queue totals global. Show PostgreSQL and archived counts
  and compressed bytes, pending statistics rebuilds, pending object deletions,
  recording retries and deletion retries. Label these as retained payload sizes.
  Failed client uploads and actual bucket billing are outside this report.
  Surface the latest successful fetch time and preserve the maintenance controls
  during errors. Use the existing Sentry check-in to detect a missed worker run.
- [x] Compare all-time totals with the CLI on fixtures covering empty data,
  partial games, missing legacy counters, replacements and mixed storage.
  Check anonymous and regular accounts are denied. Return aggregates only.
  Exclude replay contents, player identifiers, notes, object keys and credentials.
  Measure the query against a representative data set before adding indexes.

## 2. Notify unpacked users in the popup

- [x] In [popup.ts](../../extension/src/popup.ts), read the installed manifest
  version and use [getSelf()](https://developer.chrome.com/docs/extensions/reference/api/management)
  to identify unpacked installs without adding a permission. Check the existing
  [release endpoint](../../server/routes/extension.ts) on popup open, including
  while signed out. Omit credentials, set a short timeout and cache successful
  checks per origin for six hours. Leave recording and team controls usable offline.
- [x] For unpacked installs, show a compact **Update available** row only for a
  newer valid [Chrome version](https://developer.chrome.com/docs/extensions/reference/manifest/version)
  with a nonempty ZIP. Compare numeric components, padding missing parts with
  zero. Link to the fixed SWUBASE `/extension` instructions. Allow dismissal for
  that version. Tell players to finish any active game and clear pending uploads
  before replacing files in the original folder, reloading and refreshing tabs.
- [x] Let [Chrome manage Store updates](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle).
  Never prompt Store users to install a ZIP or force an extension reload.
  Skip the notice when install type or availability is unknown.
- [x] Test older, equal, newer, malformed and missing releases, 0.9 versus 0.10,
  offline startup, dismissal, pending uploads and both install types. Exercise
  two successive builds in one profile. **0.14.2 needs one manual update**
  to acquire this feature.
- [ ] Tell the beta group when 0.15.0 is deployed.

## 3. Move verified replay payloads to private R2

Use the [existing rollout runbook](browser-extension.md#private-r2-rollout-before-general-release),
[storage adapter](../../server/lib/karabast-recordings/archive.ts) and
[maintenance job](../../server/crons/karabast-recordings.ts). Keep metadata,
results and derived statistics in PostgreSQL. When enabled the API uploads
the compressed replay directly to R2 and verifies it before committing a link.

- [x] Save a local copy for retry when R2 is unavailable, corrupt, slow
  or busy. Check concurrent submissions, replacement, cleanup after rollback
  and recovery of fallback games. Keep the existing replay read contract.

- [x] Capture the production baseline and provision private development and
  production buckets. Disable both [public access paths](https://developers.cloudflare.com/r2/buckets/public-buckets/)
  and avoid expiry rules on live objects. Use [bucket-scoped credentials](https://developers.cloudflare.com/r2/api/tokens/).
  The API and job share one runtime-only production object read/write key
  in the existing Coolify app.
- [x] Stage `KARABAST_REPLAY_STORAGE=r2` before merge. Keep the running
  container unchanged and the 15-minute job disabled.
- [x] Run the local [archive fixtures](../../extension/testing/archive.ts), then
  verify a [disposable staging replay](../../extension/testing/r2-smoke.ts)
  in the development bucket. The smoke test targets one ID without draining
  any other queues. Verify owner playback and statistics rebuilds
  before and after transfer, cross-account
  denial, interrupted writes, corrupt reads, replacement, overlapping runs and
  retry after deletion failure. Deleting a game must revoke access immediately.
  Verify the worker subsequently removes the detached object.
- [x] Restore a paired recording row and object in isolation and verify
  playback, recalculation and deletion.
- [ ] Verify backup coverage before merging. The merge deployment enables
  direct uploads for new games.
- [ ] Verify a new recording reaches R2 while the job is disabled. Check
  playback, access control and deletion. Run the first bounded transfer
  for existing recordings and compare the dashboard with the report.
- [ ] Enable the Coolify schedule with `--limit 50` per operation every
  15 minutes. Monitor `karabast-recordings` in Sentry, retries and pending
  deletions.
- [ ] If verification or playback fails, use `cleanup` on both the API and job, keep
  archive reads and deletions working and investigate before resuming.
  Switching to `postgres` alone cannot restore archived bytes. Keep rollback
  images compatible with mixed storage.

## 4. Submit one unlisted Chrome Web Store item

- [x] Reuse [CompanionGuide](../../frontend/src/components/app/companion/CompanionGuide.tsx)
  on a signed-out `/companion` route. Check direct loads of `#privacy`, `#help`
  and `#contact` and link from `/privacy` when ready for submission. Keep
  `/extension` out of navigation and search.
- [ ] Verify the production URLs after deployment and confirm the support mailbox works.
- [x] Update the [submission kit](chrome-store.md) and screenshots to match the
  release. Check [disclosures and consent](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)
  against actual behavior, especially default team presence, spectating eligible
  private games, private deck sharing, optional recording, retention and deletion.
- [ ] Confirm publisher registration, contact verification, distribution regions,
  rights and declarations with the account owner.
- [x] Bump `extension/version.ts` to 0.15.0. Build the store kit and
  test the inner ZIP in a disposable Chromium profile.
- [ ] Match the deployed ZIP to its version, commit and checksum. Repeat the
  live checks in Chrome. Use an ordinary reviewer account with a sample deck and
  consented replay. Put credentials only in Google's [private test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions).
- [ ] With publisher approval, upload the extension ZIP, choose
  [Unlisted](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)
  and request [deferred publishing](https://developer.chrome.com/docs/webstore/publish).
  After approval, publish to the link audience first. Verify fresh install,
  login, invitations, recording and replay. For ZIP users, drain uploads and
  disable the unpacked copy first. Check preferences in the Store install
  before playing. Keep the manual channel available during transition.
  Decide on public visibility separately after reviewing the pilot metrics.

## Implementation and verification

Follow `swubase-architecture`, `swubase-karabast-integration` and
`swubase-documentation`. For the dashboard use `swubase-backend-endpoints`,
`swubase-auth-permissions`, `swubase-frontend-api` and `swubase-frontend-components`.
For popup persistence use `swubase-browser-storage`. For the worker use
`swubase-cron-jobs`. For the public guide use `swubase-frontend-routing`
and `swubase-frontend-components`.

Use `swubase-worktree-dev`, `swubase-validation` and `swubase-change-review`
for implementation. Run focused report and authorization tests, the
[Companion checks](browser-extension.md#run-checks) and
`bun run --cwd frontend build` for web changes. No migration is expected for
the first pass. Revisit that if measured query costs justify a schema change.
