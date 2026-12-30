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

### Collect by tournament and current username

Use the standings workflow for the historical run. It reads public Melee pages without credentials. A single worker waits **1–1.25 seconds after each response**, including retries. It preserves any longer `Retry-After` delay, backs off at least a minute on 429 and pauses on a second 429 before ten consecutive successes. It allows up to three retries on transient failures and stops on sustained errors, access denials, redirects, parser changes or contradictions. Each request has a 20 second timeout and a 2 MB response limit.

First run the small live check. It uses two events near opposite ends of the inventory, preferring events with 40–150 eligible lists. It cross-checks up to five player detail responses against public profiles. The command can adopt a saved inventory or a paused decklist pilot with no existing GUIDs or conflicts. Once selected, the standings workflow locks that snapshot against replacement. A separate inventory needs a separate private state directory.

```bash
bun --no-env-file "$cli" standings --check
bun --no-env-file "$cli" status
```

Look for `check-passed`, the expected profile count, complete sample list coverage and no unresolved conflicts before launching the full collection. Use `--limit N` to cap HTTP attempts in either command that fetches standings. Repeat the same command after a cap or interruption. The service below starts or resumes full collection from the saved checkpoint. It exits on a safety stop and never automatically resumes.

```bash
bun_bin=$(bun --no-env-file -e 'console.log(process.execPath)')
systemd-run --user --collect --unit=swubase-melee-backfill --working-directory="$PWD" \
  --property=UMask=0077 --property=TimeoutStopSec=45 \
  --property="UnsetEnvironment=TOURNAMENT_COOKIE TOURNAMENT_ORIGIN" \
  --setenv="XDG_STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}" \
  "$bun_bin" --no-env-file "$cli" standings
bun --no-env-file "$cli" status
```

Use `systemctl --user stop swubase-melee-backfill` to finish the active request and pause. Check `systemctl --user is-active swubase-melee-backfill` and CLI status before restarting. A killed worker can leave the reason as `running`. The process lock releases when it exits. Keep the worktree and development host available until collection finishes. Review the stop reason before resuming. Never bypass an access block.

An access refusal or challenge stops the whole worker and holds that job. Resolve the cause before continuing. After investigation, a normal restart leaves held jobs aside. Use `bun --no-env-file "$cli" requeue --reason REASON` offline to requeue the held jobs matching a reason in `status`, then repeat `standings --check` for an unfinished sample or `standings` for the full run. Events restart at their round selector. The cooldown survives. This command cannot release identity conflicts.

The worker processes event pages before the remaining account lookups. Each eligible link needs the exact event, round and list GUID, one player, and a matching event-scoped player ID. The worker groups fresh usernames case-insensitively within the run and checks one entrant's player details per group, including the username, list and account GUID. It keeps older tournament labels unchanged. A stored name or a placement cannot establish ownership or a persistent link.

Compare `sampleExpected` with `sampleLinked` during the check. For events processed so far, `expected` counts eligible lists, `linked` counts exact matches, and `missing` includes unmatched lists and held events. `partialEvents` counts events with some missing lists and at least one match. `accounts` counts successful individual lookups. `resolved` includes other appearances grouped with those accounts, which require separate review. The number of distinct usernames and the remaining time estimate become meaningful after all events have been scanned. Check held jobs, missing links and contradictions before using the results.

### Export for offline review

After completion, use `bun --no-env-file "$cli" export`. Each export writes `evidence.jsonl` and `manifest.json` into a new private subdirectory. Version 2 distinguishes directly verified `player-details` rows from `standings-username` candidates. Candidates carry `requiresReview: true`, the directly verified list reference and both observation times. Handle reuse or changes during collection can invalidate these associations. Keep them out of automatic production writes. Held jobs and incomplete events are excluded. Verify scope, totals, format and SHA-256 before any transfer. The CLI has no production import operation.

### Original single-list workflow

For a separate inventory, `pilot`, `run` and `resume` still use one request per list plus any profile checks, with the same pacing and safety stops. `requeue --state unresolved` (or `failed` or `unavailable`) applies only to that workflow. Its version 1 export contains direct decklist evidence. Use `bun --no-env-file test scripts/worktree-dev/melee-backfill/backfill.test.ts` for offline regression checks.

## 3. Rehearse, then import into production

### Local evidence review

Keep the original private standings export unchanged. Save the SHA-256 printed at export time separately. The verifier takes an export directory name inside the private state directory and checks the entire JSONL file against that digest before opening the worktree database. It checks row shape, provenance, uniqueness within events and the direct reference behind each grouped appearance.

Use the [review bundle builder](../scripts/worktree-dev/melee-backfill/reviewBundle.ts) for independently checked additions. It accepts fresh standings and event-scoped player details. A detail check must contain the exact list, entrant, matching username and account GUID. Check the tournament and round when collecting standings. If final standings are empty, use the most recent nonempty earlier round. Where a standing has no list, require the event entrant's own details to contain an eligible list from that event. A label or rank can help select a record to inspect but cannot support a link. Keep contradictory cases separate until corroborated.

The version 3 review bundle records the original digest and permits multiple independently verified appearances per account. Both versions keep `standings-username` rows under review. Verifying one of those rows does not promote other rows in its group.

### Local rehearsal

Run these commands from the worktree that supplied the sanitized snapshot. Set `bundle` to the private export directory name and `digest` to the independently retained SHA-256. Only the matching worktree's labelled local PostgreSQL container is supported.

```bash
tool=scripts/worktree-dev/melee-backfill/rehearse.ts
bun --no-env-file "$tool" --export "$bundle" --sha256 "$digest"
bun --no-env-file "$tool" --export "$bundle" --sha256 "$digest" --rehearse
```

By default the tool stages data in temporary tables and reads the target tables in a read-only transaction. Check the counts for missing or changed keys, duplicates, active imports, conflicts and rows needing review. A label difference is informative only. Existing appearances that match the event, entrant and deck but have no account are reported as `unresolved-existing` and left alone.

The optional rehearsal exercises the real identity constraints inside a transaction, starts with one event, processes the rest, checks a repeat application and rolls back. Only new direct links are eligible. Original labels, accounts and tournament results stay unchanged. There is no commit or production option.

Run the classification and rollback regression tests on a migrated worktree with `SWUBASE_MELEE_DB_TEST=1 bun --no-env-file test scripts/worktree-dev/melee-backfill/rehearsal*.test.ts`. The database test uses temporary tables and synthetic identities.

### Offline importer and recovery

The [operator CLI](../scripts/melee-backfill/import.ts) reads the reviewed version 3 bundle and uses the existing PostgreSQL connection. It never calls Melee or runs a tournament import. Only new, direct player-detail evidence can be inserted. The grouped rows remain review candidates, even when other appearances from that account passed spot checks. To verify more appearances, collect exact evidence and review a new file separately.

**Before a production run**

1. Deploy the [development-data sanitizer](../scripts/remote-dev/sql/001-core-data.sql) separately and verify journal and identity rows are removed from contributor dumps. Apply migration `0105_melee_backfill_journal` through the usual deployment process. The migration creates an empty journal.
2. Confirm the application release, intended database, backup and recovery point. Use a single direct database session with temporary table permissions. A transaction-pooling proxy cannot preserve this session's lock and staging tables. Avoid overlapping manual reimports and maintenance.
3. Transfer just the export directory containing `manifest.json` and `evidence.jsonl` over the private connection. Put it under `${XDG_STATE_HOME:-$HOME/.local/state}/swubase/melee-backfill/` outside the checkout. The operator must own the base and export directories (0700) and both files (0600). Keep the reviewed SHA-256 separately. Leave the local collection databases on the development machine.
4. Run from the deployed repository root with its configured `DATABASE_URL` already in the environment. The URL must explicitly name the host, user and database. Only the optional `sslmode` query parameter is accepted. Set `target` independently to the expected `HOST:PORT/DATABASE`, `bundle` to the export directory name and `digest` to the retained SHA-256. Do not put credentials on the command line.

**Preview and apply**

Use `--env-file=/dev/null` with the deployment image's Bun 1.2.19 to keep checkout environment files out of this command.

```bash
run_melee_import() {
  bun --env-file=/dev/null scripts/melee-backfill/import.ts \
    --target "$target" --export "$bundle" --sha256 "$digest" "$@"
}
run_melee_import
```

The preview validates the entire file before connecting. It stages evidence in session-local tables and reads the target in a read-only transaction. Compare `records`, `direct`, `requiresReview`, `outcomes`, `labelDifferences` and `eligible` against the local rehearsal. Investigate unexpected changes, conflicts and active jobs. The journal tracks previously accepted rows even after a tournament clear. Only `eligible` counts fresh inserts.

On separate approval for production writes, take the operation-specific confirmation from the reviewed preview. Each value binds the action to the digest, target and direct rows. It is a stale-plan check. It conveys no database permissions.

```bash
run_melee_import --canary --confirm "$canary_plan"
run_melee_import
```

The canary commits one event with at most 25 eligible entries. Check the inserted count and sampled histories, preserved labels, unchanged results and connection isolation. Check that the journal has no protected rows. Use the new preview's `approvals.apply` only after reviewing the canary.

```bash
run_melee_import --apply --confirm "$apply_plan"
run_melee_import
```

Each event holds row locks, checks for active jobs and reclassifies the current targets. The importer commits the new appearances, observations, deck associations and journal entries together. It leaves tournament rows and account connections alone. Check that the final preview has zero eligible entries or review any newly eligible events. A fresh preview is required after a timeout, interruption or changed plan. Earlier events may already be committed. Only unjournaled eligible rows can resume. If a previously written row has changed or rollback has begun, automatic continuation is disabled.

**Recovery**

Use the same file, target and verified checksum. Review a new preview and the backup before authorizing recovery. Use `approvals.rollback` to undo **all recoverable rows from that file**, including the canary.

```bash
run_melee_import --rollback --confirm "$rollback_plan"
run_melee_import
```

Recovery checks the original keys, account, label, observations, links and PostgreSQL row versions. A later update, additional observation or match, changed target, missing row or active import can protect a receipt. Review `journal.protected` manually. Restoring a dump can change row versions and prevent automatic recovery. Newly created players are removed only while unchanged, unreferenced and unconnected. Previously existing players stay intact. Review a fresh preview to resume interrupted recovery. Retain the artifact throughout the recovery window. The journal stores line numbers, the digest, internal IDs and transaction metadata so a cleared or reverted row cannot be recreated from the same file.

Run the committed-restart and recovery fixtures only on a migrated local worktree using `SWUBASE_MELEE_DB_TEST=1 bun --env-file=.env.worktree test scripts/melee-backfill/*.test.ts`. They use a temporary isolated schema in the labelled worktree database.

## 4. Show the history on SWUBase

Use the internal player ID for a stable player page, search grouping and eventually watches. Show results, records and public decks across confirmed appearances. Keep unresolved nickname searches available and distinguish different accounts sharing a label. Keep account GUIDs out of public URLs and payloads. Respect existing profile publication and unlink behavior. Invalidate affected player, search and profile queries on changes. If linked identities enter cached tournament responses, bump `tournament.updatedAt` and refresh Query and Dexie data for the affected events.

Proposed privacy default — show the owner their recorded names. Let a verified owner opt in to a public “Also played as” list and alias search. Avoid exposing previously hidden names through search suggestions, linked event labels or generated deck titles. Preserve existing standalone tournament records. Validate the public presentation with renamed players before rollout.

Migrate live watches separately. The current display-name primary and foreign keys span standings, matches and watches. Preserve unresolved watches, let users resolve ambiguous ones and test private live patches and cache invalidation. Defer career leaderboards and head-to-head statistics until match coverage is understood.

## Checks and repository skills

- **Identity and imports** — use `swubase-architecture`, `swubase-tournament-imports`, `swubase-live-tournaments`, `swubase-decks` and `swubase-auth-permissions`. Test with fixed HTML/JSON fixtures, including same GUID under two names, reused handle with different GUIDs, duplicate display names, missing image, wrong author, reimport, clear, clone, unlink and private decks.
- **Database and backfill** — use `swubase-database-migrations`, `swubase-development-data` and `swubase-worktree-dev`. Test local migration and sanitized export, fake-clock pacing, blocked responses, restart during cooldown, artifact corruption, stale targets, concurrent capture, idempotency and guarded rollback.
- **Public surfaces** — use `swubase-backend-endpoints`, `swubase-frontend-api`, `swubase-frontend-components`, `swubase-frontend-routing` and `swubase-user-settings`. Add `swubase-browser-storage` and `swubase-websockets` for cached tournament data and live watch updates. Check signed-out, owner and unrelated-user views, alias opt-in and withdrawal, refresh and mobile layouts.
- **Delivery** — use `swubase-validation` and `swubase-change-review` for implementation changes. Run focused tests, worktree migrations, the frontend build for UI changes and the independent review. Use `swubase-documentation` to replace the proposed operator steps with tested commands and recovery instructions once the tools exist.
