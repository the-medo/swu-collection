# Melee player identity and historical results

Proposed implementation for contributors and the operator running the backfill. The goal is for one Melee account to keep one tournament history through username and display-name changes, even before its owner joins SWUBase.

**Delivery order** — capture reliable identifiers during ordinary imports first. Run a resumable historical lookup on the development machine next. Rehearse a separate, offline import locally and apply the reviewed results to production last. Release public identity features once we can measure coverage and mistakes.

## What we know

- [Profile verification](../server/lib/melee/profile.ts) already extracts the account GUID from the Melee CDN image path. [Linking](../server/lib/melee/connection.ts) checks a bio challenge before saving that GUID in [`melee_connection`](../server/db/schema/melee_connection.ts). Only that verification flow can establish ownership.
- [Final imports](../server/lib/imports/tournamentImportLib.ts) store `DisplayName` in `meleePlayerUsername`. The numeric `Team.Players[0].ID` identifies an entrant within a tournament. [Search](../server/lib/search/search.ts) groups by spelling, [live watches](../server/db/schema/tournament_weekend.ts) use display names, and [profile deck matching](../server/lib/melee/tournamentDeck.ts) uses name and placement. These can split a renamed account or combine different players.
- In public samples, the same account had different numeric entrant IDs at two events. Both `Player/GetPlayerDetails` responses contained the same account GUID in `profileImageSource`. Two SWU decklist pages each had an `img.decklist-profile-image` inside the author's profile link with the same GUID as that author's public profile. Sampled standings and pairings lacked it. These are observed formats. Verify a known rename in the pilot and tolerate missing or changed markup.

### Size of the first pass

Read-only counts from the sanitized worktree snapshot examined on 2026-12-27, with imported deck entries through 2026-12-20. Recompute before starting. The pilot will measure how often these references yield a reliable account match.

| Scope | Count | Treatment |
| --- | ---: | --- |
| Imported tournament deck entries across 964 events | 64,729 | Keep every existing result |
| Entries with a valid-looking Melee decklist GUID | 62,402 (96.41%) | Potential lookups |
| First-pass candidates | 62,174 (96.05%) | One eligible imported event per Melee event ID and a unique decklist GUID |
| Entries in four tournaments sharing two Melee event IDs | 240 | Hold for review, including 228 with a decklist GUID |
| Entries without a GUID in otherwise unambiguous events | 2,315 | Separate follow-up |
| Additional imported events with matches only | 29 | Outside the deck-entry denominator |

The three disjoint groups of 62,174, 240 and 2,315 reconcile to 64,729. Repeated names are insufficient evidence, even within one event.

## 1. Capture new appearances

**Data model.** Add separate, server-side Drizzle tables. The current [deck endpoint](../server/routes/tournaments/_id/decks/get.ts) selects whole rows and the [blob exporter](../server/routes/tournaments/_id/export-to-blob/post.ts) serializes tournament data. Keeping the new records separate avoids accidentally publishing identity data or copying it to a different tournament.

| Proposed record | Key and purpose |
| --- | --- |
| `melee_player` | Internal UUID and unique, normalized Melee account GUID. A player can exist without a SWUBase account. Join verified connections by GUID. |
| `melee_appearance` | Internal ID, tournament FK, optional event-scoped numeric entrant ID, optional player FK, original observed tournament label and observation time. Unique per tournament and entrant when known. Index by player and tournament. |
| `melee_appearance_deck` | Map each existing `(tournament_id, deck_id)` to at most one appearance in that tournament. Keep the source decklist GUID for reconciliation. Support multiple lists per entrant and appearances without decks. |
| `melee_name_observation` | Record username and display name separately, with source, observation time and optional appearance or import batch. Derive first/last seen from deduplicated observations. |

1. Extract one strict CDN path parser from the existing verification code. Limit each caller to its own evidence, including the author link on a decklist, the specific entrant's details, or the expected public profile. Reject invalid, empty, shared placeholder or conflicting IDs. An account-specific photo URL can still identify a player whose image fails to load. Preserve the existing profile username, bio and verification checks. Never fetch the image.
2. In [the import workflow](../server/lib/imports/tournamentImportWorkflow.ts), return identity evidence alongside the deck text and collect it from existing player-detail responses. Keep the real username, event display label and numeric entrant ID distinct. **Add zero HTTP requests to normal imports or live polling.** An unresolved identity must leave a valid result importable. Count failures by reason.
3. Use the event entrant ID or exact event/deck association to reconcile an appearance. Record the first available historical label before a rerun can replace it. A page fetched today supplies a name observed today. It cannot date a rename. Keep the event date separate. A conflicting GUID goes to review and never replaces an existing link automatically. Keep dictionary keys based on display names out of the identity path, including when a placeholder deck is filled.
4. Upsert identity records together in a short transaction after resolving the relevant tournament rows. Recheck source keys while writing. Make retries idempotent and preserve untouched rounds. Remove dependent links on clear/delete, reconcile changed deck references, and keep unrelated appearances intact. Do not copy identity associations through the five-file blob clone. Preserve system deck ownership, deck visibility, matches and statistics.
5. In [Limited](../server/lib/imports/limitedTournamentImport.ts), preserve entrant IDs when available and associate each match side by event and entrant using a separate match-side mapping. Handle byes and replaced match IDs. Leave historical name-only sides unlinked. Never require a deck to identify an entrant.
6. Join [profile results](../server/lib/melee/tournamentsCore.ts) and [reports](../server/lib/melee/tournamentReportCore.ts) by verified GUID first. A known mismatch vetoes name or placement fallback. Leave existing presentation fallback only for unresolved legacy rows, without persisting an identity from it. Check the current handle still resolves to the connected GUID before replacing a saved results snapshot. If it changed, accept a newly observed handle only after confirming the same GUID, or let the owner supply the new handle. Preserve saved results on failure. Unlinking still clears account-specific history and the public account association.

**Release gate.** Follow [the migration guide](migrations.md) for additive schema changes. Keep network activity and historical imports out of migrations. Update [the sanitizer](../scripts/remote-dev/sql/001-core-data.sql) with existence guards, removal of new identity, observation, mapping and batch data, and assertions that none remain. Test old and new schemas and ensure the [separately deployed publisher](deployment.md#development-database-publishing) has these protections before production starts collecting data. Verify a normal import, rerun and partial import locally before enabling capture.

### Phase 1 rollout

1. Apply migration `0104_melee_player_identity` and reapply [the MCP grants](../mcp/deploy/grants.sql) before starting the updated services. The MCP role can match decks against a verified connection. It cannot read historical names or change that connection.
2. Deploy the updated development-data publisher separately. Verify that a sanitized dump contains no rows in `melee_player`, `melee_appearance`, `melee_appearance_deck`, `melee_appearance_match` or `melee_name_observation`.
3. Set `MELEE_IDENTITY_CAPTURE=1` on services running tournament imports after those checks pass. Capture defaults on for `ENVIRONMENT=local` and off elsewhere. Set it to `0` to stop new writes while retaining previously captured records. Inspect the aggregate counts in the import logs. Investigate conflicted appearances before using them. A normal retry will preserve the conflict.

The importer reuses existing Melee responses. Explicit history refreshes check the connected profile before replacing saved results. If the handle is gone or belongs to someone else, the main application can verify one recently observed replacement. A failed check keeps the saved snapshot. Public alias display and historical lookup remain separate phases.

## 2. Run the historical lookup on this machine

### Prepare a private queue offline

Run the [local Bun CLI](../scripts/worktree-dev/melee-backfill/cli.ts) from the worktree root on Linux. Use a worktree bootstrapped from the verified public sanitized generation. Inventory checks the worktree path, database identity, dump digest in the setup metadata and Docker ownership labels. It reads event IDs, dates and list references through a read-only PostgreSQL transaction in that container. Other commands need only the local checkpoint and Bun. Do not copy production credentials or supply a Melee cookie.

```bash
cli=scripts/worktree-dev/melee-backfill/cli.ts
bun --no-env-file "$cli" inventory
bun --no-env-file "$cli" inventory --save
bun --no-env-file "$cli" status
```

With no arguments the CLI counts candidates only. Inventory accepts inclusive `--from YYYY-MM-DD`, `--to YYYY-MM-DD`, `--event ID` and `--limit N` filters. It checks uniqueness across all imported events first. Each saved candidate has one Melee event ID and a unique decklist GUID. Ambiguous events, duplicate or missing lists and match-only events stay out of the queue. Rerunning `inventory --save` after completion replaces the selection while retaining outcomes for previously seen keys. Newly imported lists can be added this way. An interrupted run must be resumed first.

Private state lives under `${XDG_STATE_HOME:-$HOME/.local/state}/swubase/melee-backfill/`. Use the same state directory for all commands. Keep it outside checkouts, restrict it to the owner and never publish it. The SQLite database contains identifiers and observed handles. It stores no HTML, bios, cookies or SWUBase user IDs.

### Pilot and review

Only start this step when ready to make live requests. The pilot samples at most 100 pending lists across the date-ordered inventory and checks up to five authors against their public profiles. Use `--include DECKLIST_GUID` to include a known rename in both samples. Treat the observed handle as current on the lookup date. The event date cannot establish when a rename occurred.

```bash
bun --no-env-file "$cli" pilot --size 100 --checks 5 --limit 3
bun --no-env-file "$cli" status
```

Inspect the first three attempts before continuing. If the public pages and evidence look correct, use `bun --no-env-file "$cli" resume --limit 102` to finish the sample within 105 total attempts. If retries consume the budget, review the results before authorizing more requests.

For `pilot`, `run` and `resume`, `--limit` caps HTTP attempts in this invocation, including profile checks and retries. A capped pilot stays a pilot on resume. Check the success rate among completed keys, profile confirmations, conflicts, missing authors, mean response time and throttling before starting full collection. Investigate contradictions and page changes first. An account appearing on two different lists in the same event puts both rows on hold. Missing lists and match-only entries need a separate evidence and request budget. Never infer identity from labels or placement.

### Collect, pause and recover

After reviewing the pilot, use `run` for the whole saved inventory. Confirm the working directory and state location first. To keep the process alive after closing the terminal, run it as a transient user service. It exits on a safety stop and never automatically resumes.

```bash
bun_bin=$(bun --no-env-file -e 'console.log(process.execPath)')
systemd-run --user --collect --unit=swubase-melee-backfill --working-directory="$PWD" \
  --property=UMask=0077 "$bun_bin" --no-env-file "$cli" run
bun --no-env-file "$cli" status
```

Use `systemctl --user stop swubase-melee-backfill` or Ctrl+C in the foreground to finish the active request and pause. Check `status` and `systemctl --user status swubase-melee-backfill` before restarting. A killed process may leave the last reason as `running`. The process lock releases when the writer exits. Use the same service command with `resume` in place of `run`, or resume in the foreground with a small cap.

```bash
bun --no-env-file "$cli" resume --limit 10
```

One writer makes one request at a time with a 20 second timeout and a 2 MB body limit. It waits 3–4 seconds after each response, including retries. The first 62,174 lookups require about 60 hours of waiting plus latency, retries and pauses. The estimate excludes future errors. The worker honors `Retry-After` across the queue, backs off at least a minute on 429 and pauses on another 429 before ten consecutive successful responses. It retries timeouts, 408 and 5xx up to three times with increasing delays. It pauses on sustained failures, redirects, blocked pages, missing event markup or conflicting identity evidence. Checkpoints preserve the cooldown through restart. 404 and 410 are recorded as unavailable. Exit code 2 indicates interruption or a safety stop. Reaching the request limit returns success with reason `request-limit`.

A 401, 403, challenge, redirect, unrecognized profile or missing event marker stops the worker and marks the item unresolved. Investigate access and page changes before resuming. Never bypass a block. After review, `resume` proceeds with the remaining items and leaves the unresolved page alone. Conflicting evidence stays quarantined.

Use `bun --no-env-file "$cli" requeue --state unresolved` only after reviewing the cause. The command works offline and selects all items in that state within the current pilot or run. It also accepts `failed` or `unavailable`. It keeps the global cooldown, skips confirmed and conflicting items, and preserves list evidence if only a profile check needs retrying. Use `resume` with a small limit to retry.

### Export for offline review

After a completed pilot or full collection, run `bun --no-env-file "$cli" export`. Each export writes only confirmed rows for that scope into a new private subdirectory with `evidence.jsonl` and `manifest.json`. Each row retains the source generation and parser version from its own list observation. Check the scope, counts and SHA-256 before any transfer. The CLI has no production import operation. Run the fixture suite offline with `bun --no-env-file test scripts/worktree-dev/melee-backfill/backfill.test.ts`.

## 3. Rehearse, then import into production

1. **Export minimal evidence.** Produce a private, versioned JSONL file and manifest with run ID, source generation, parser version, counts and SHA-256. Each first-pass row carries the external Melee tournament ID, decklist GUID, account GUID, source, observation time and observed username if available. Keep any later entrant-based records in a separately validated format. Exclude local database IDs, SWUBase users, verification data, raw responses and unrelated tournament data.
2. **Rehearse offline.** Use the same strictly validated importer locally and in production. Default to a read-only dry run. Validate the entire file, trusted checksum and uniqueness before writing. Resolve the current target by Melee tournament ID plus decklist GUID. Compare the target's stored tournament label with fresh observations without changing the label. Report new links, identical links, missing or changed rows, duplicates, conflicts and skipped active imports. Reconcile totals. Test a second application with zero changes, interruption/resume and batch rollback.
3. **Apply separately after review.** Confirm the intended production target, deployed schema, recovery point and reviewed manifest. Transfer only the private artifact through the existing private connection. Repeat the dry run against current rows, review differences from the local rehearsal and start with a small canary. Require explicit apply mode bound to the reviewed checksum. Use short transactions per event with row locks and a fresh check for concurrent imports or changed keys. Never overwrite newer, conflicting or ambiguous links. Persist a batch journal of accepted changes. No Melee calls, full tournament reimports, screenshots, notifications or account linking during this operation.
4. **Verify and recover.** Compare coverage, rejected rows and unchanged original results. Check sampled histories, account isolation and a repeat dry run. Revert only changes still owned by the batch, preserving later evidence, existing players and unrelated links. Send divergent rows to review. Retain the private artifact through verification and the rollback window, then remove it and the local checkpoints. Reconcile new events since the snapshot against normal capture.

## 4. Show the history on SWUBase

Use the internal player ID for a stable player page, search grouping and eventually watches. Show results, records and public decks across confirmed appearances. Keep unresolved nickname searches available and distinguish different accounts sharing a label. Keep account GUIDs out of public URLs and payloads. Respect existing profile publication and unlink behavior. Invalidate affected player, search and profile queries on changes. If linked identities enter cached tournament responses, bump `tournament.updatedAt` and refresh Query and Dexie data for the affected events.

Proposed privacy default — show the owner their recorded names. Let a verified owner opt in to a public “Also played as” list and alias search. Avoid exposing previously hidden names through search suggestions, linked event labels or generated deck titles. Preserve existing standalone tournament records. Validate the public presentation with renamed players before rollout.

Migrate live watches separately. The current display-name primary and foreign keys span standings, matches and watches. Preserve unresolved watches, let users resolve ambiguous ones and test private live patches and cache invalidation. Defer career leaderboards and head-to-head statistics until match coverage is understood.

## Checks and repository skills

- **Identity and imports** — use `swubase-architecture`, `swubase-tournament-imports`, `swubase-live-tournaments`, `swubase-decks` and `swubase-auth-permissions`. Test with fixed HTML/JSON fixtures, including same GUID under two names, reused handle with different GUIDs, duplicate display names, missing image, wrong author, reimport, clear, clone, unlink and private decks.
- **Database and backfill** — use `swubase-database-migrations`, `swubase-development-data` and `swubase-worktree-dev`. Test local migration and sanitized export, fake-clock pacing, blocked responses, restart during cooldown, artifact corruption, stale targets, concurrent capture, idempotency and guarded rollback.
- **Public surfaces** — use `swubase-backend-endpoints`, `swubase-frontend-api`, `swubase-frontend-components`, `swubase-frontend-routing` and `swubase-user-settings`. Add `swubase-browser-storage` and `swubase-websockets` for cached tournament data and live watch updates. Check signed-out, owner and unrelated-user views, alias opt-in and withdrawal, refresh and mobile layouts.
- **Delivery** — use `swubase-validation` and `swubase-change-review` for implementation changes. Run focused tests, worktree migrations, the frontend build for UI changes and the independent review. Use `swubase-documentation` to replace the proposed operator steps with tested commands and recovery instructions once the tools exist.
