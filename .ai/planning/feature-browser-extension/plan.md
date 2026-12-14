# SWUBASE Companion implementation plan

## Goal and scope

A signed-in player explicitly enables automatic recording in a Chromium extension,
plays a two-player Karabast game, then opens the game from personal statistics
and steps through the board they saw. The owner can review their own hand and
resources. Replays are private and visual only. Engine inputs, practice from
a position, opponent hand reconstruction, public sharing, automated play and
live advice are outside this scope.

Use swubase-task-discovery, swubase-architecture, swubase-product-discovery,
swubase-karabast-integration, swubase-card-catalog and swubase-online-play for
the workflow and visibility model. Use swubase-worktree-dev,
swubase-auth-permissions, swubase-backend-endpoints, swubase-database-migrations,
swubase-development-data and swubase-websockets for persistence and delivery.
Use swubase-browser-storage, swubase-frontend-api, swubase-frontend-routing
and swubase-frontend-components for client changes. Use swubase-documentation,
swubase-validation and swubase-change-review for handoff.

## 1. Capture and playback proof of concept

- Build an unpacked Manifest V3 extension with an explicit SWUBASE origin.
  Let the extension use the player's existing SWUBASE browser session and
  confirm the account in the popup. Do not copy cookies or ship a client secret.
  Pin queued uploads to that account and stop on sign-out or account changes.
- Observe inbound Karabast game and lobby updates at document start. Keep a
  strict list of board fields. Exclude spectators, chat, credentials, invite
  URLs, usernames, deck order and opponent private faces. Translate player IDs
  into seats, keep visible instances distinct and ignore redundant prompts.
- Define a bounded, versioned recording format independent of Crossfire's
  protocol. Map snapshots into browser GameView objects using the catalog
  and render BoardPosition read-only. Expose play, pause, step and seek.
- Prove this with synthetic games through a real unpacked extension, local
  session, API, database and browser. Compare live consenting captures to
  the board before promising compatibility with deployed Karabast versions.

## 2. Personal history and results

- Store a compressed private recording separately from game_result. Limit
  payload and frame sizes, validate ownership server-side on every operation,
  exclude recordings from development exports and telemetry, and cascade
  deletion. Never accept captures into the native Crossfire journal.
- Reconcile on account and Karabast game ID in either arrival order. Keep the
  existing server submission authoritative for outcomes and per-card counters.
  Create a browser-sourced fallback for missing submissions. Preserve user
  notes, deck attribution, exclusions and independent rematches.
- Track BO1 and BO3 with lobby wins and explicit completion reasons. Test
  conversion of BO1 to BO3, concessions between games, draws, timeout,
  undo, sideboarding, missing frames and duplicate uploads. Mark uncertain
  states as incomplete. Never award a match for a lead in an unfinished set.
- Add private replay links to personal history. Display observed HP, resource
  counts and initiative on the timeline. Keep estimates separate from server
  counts. Reuse existing post-commit statistics invalidation.

## 3. Release gates and follow-up analytics

- Compare representative real BO1, BO3, undo, reconnect and non-Premier
  recordings against what the player saw and the existing server data.
  Confirm coverage for triggers, pile changes, upgrades, tokens and captures.
  Measure compressed size, upload retries and playback responsiveness.
- Review permission disclosures, retention, deletion, capture controls and
  Karabast compatibility before store submission. Distribution, external
  uploads and communication with maintainers require a separate release step.
- Add round summaries and action annotations only where observations support
  them. Calibrate resource spending, mulligans and play attribution before
  including estimates in aggregate win rates. Later add card-to-position
  navigation, graphs and cross-browser packaging.

## 4. Deck library and tournament lists

Use swubase-decks, swubase-tournament-imports, swubase-frontend-components,
swubase-karabast-integration, swubase-auth-permissions, swubase-backend-endpoints,
swubase-card-catalog, swubase-browser-storage, swubase-validation and
swubase-change-review for this workflow.

- Keep Library as the default. Match the green accent and tilted leader and
  base artwork on SWUBASE. Support nested folders and favorites across views.
- Separate a browser's last confirmed deck from recent linked Karabast games.
  Fall back to All decks when no games qualify. Page results on the server
  in batches of 24, including folder, favorite, search and format filters.
  Verify counts and scrolling with a 604-deck account.
- Fetch public top cuts from completed imports for the current Premier meta.
  Include country flags and show main and sideboard artwork with copy counts.
  Allow list inspection, starring and selection without copying a deck.
  Load the selected event's elimination bracket on demand. Share winner and
  round ordering with tournament detail and link only usable public lists.
  Compare match results with tournament detail and test mobile round navigation.
- Exercise account changes, revoked access, cut boundaries and the controlled
  host form through the unpacked extension.

- Load the last deck into both home tabs automatically. Create a private
  best-of-three lobby through Karabast's own controls only on request.
  Let players explicitly import another deck when the lobby allows it.

## Recording format v2

Use swubase-decks with the recording, API and replay skills listed above.
Keep v1 readable and store v2 in the existing compressed payload.

1. Project the player's full lobby list, public announcements and visible
   animation references. Timestamp every retained position in the worker.
2. Freeze the game list, compare quantities across a series, record the
   opening and replacement hands, and retain the evidence for round numbers.
3. Validate picker attribution against SWUBASE permissions and versioned
   contents. Suppress estimated counters for uncertain rollbacks and gaps.
4. Use recorded intervals, explicit rounds and structured actions in
   Crossfire. Exercise both recording formats and a complete browser upload.

## Recording storage and deck statistics

Use swubase-cron-jobs and swubase-decks alongside the database, development
data, API, authentication, browser, frontend and validation skills above.

1. Keep compressed PostgreSQL storage for the trial. Gzip the extension
   upload and measure actual sizes, position counts and partial games.
2. Calculate per-game card and round rows on save. Rebuild stale versions
   from private recordings in bounded batches.
3. Select by player and deck ID, default to the current meta for each format
   and offer current set and all-time views. Retain older data for comparison.
4. Verify archive reads, failures, retries and deletion locally. Before public
   rollout configure a dedicated private R2 bucket, validate in staging and
   schedule the maintenance job. Keep deletion active if transfers pause.

## Checks

Run focused parser, visibility, match grouping and adapter tests, migration
checks against the worktree database, owner/other/anonymous API checks, the
frontend build and a browser smoke test. Review both upload orders, refresh
and account changes. Run the independent read-only review and document any
remaining gaps before handoff.

## Current checkpoint

The unpacked extension, authenticated API, personal history and read-only
Crossfire player are implemented for the first development trial. See the
[development guide](../../../docs/karabast-integration/browser-extension.md)
for build instructions, data boundaries and local tests. Synthetic playback
and upload reconciliation are covered. Live compatibility and the release
checks in section 3 remain open.
