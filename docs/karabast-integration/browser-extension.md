# SWUBASE Companion development build

The desktop extension for Chromium and Firefox records the player's view of a two-player Karabast
game. Completed games appear in personal Statistics history, with playback
on the Crossfire board. The recording contains a sequence of positions.
Crossfire does not execute the game or allow play from a position.

For store builds, see the [Chrome Web Store submission guide](chrome-store.md)
or the [Firefox release guide](firefox.md).
The release archive uses the production origin and is separate from the worktree build.

## Unlisted production test

Share the unlisted `/extension` page directly.
Anyone with the URL can download the ZIP, including signed-out visitors.
Keep it out of navigation, search and sitemaps. The page and ZIP both use
`X-Robots-Tag: noindex, nofollow`. The URL can be forwarded. The popup includes help and privacy.

The public `/companion` page shares the packaged guide’s help, privacy and
contact content. Keep `/companion#help`, `/companion#privacy` and
`/companion#contact` accessible without signing in. The website privacy
policy links to `/companion#privacy`. Neither page links to the unlisted ZIP.

The overview shows store screenshots until the user signs in and the
extension signals readiness on this exact origin. Test the personalized
view with an unpacked build configured for the worktree URL. The three
panels show the player’s latest distinct Karabast decks, their selected
team’s shared activity and their latest recordings. Results without
recordings still count for decks. Reading the roster does not publish
presence or join a lobby.

The app image runs `python3 extension/store/package.py --download-only` before
removing the frontend sources. Run that command locally to prepare the download
for a worktree too. It builds for **https://swubase.com**, even on a preview.
Bump `extension/version.ts` when shipping changes. The manifest, file name and
download endpoint use the same version. Only the production extension ZIP is
served, through `/api/extension/download`. The store kit stays outside the web root.
Unpacked builds from 0.15.0 check for a newer ZIP on popup open, even when
signed out. The anonymous check caches a successful release for six hours
per origin. Dismissal applies to that version. It never replaces files.
Testers on 0.14.2 need one manual upgrade to receive notices. Finish the game
and wait for uploads before following `/extension#update`. Keep the original
directory to retain settings and refresh both tabs after reloading Companion.
Chrome handles Store updates separately.

Any signed-in SWUBASE account can use Companion. A signed-out request to
`/api/karabast-recordings/account` must get HTTP 401. Team features require
current membership. Notes, bookmarks and detailed recording statistics are owner-only.
The maintenance dashboard remains admin-only. Leave storage on PostgreSQL
until the [archive rollout](#private-r2-rollout-before-general-release).

To build an unpacked production copy from the repository root with root and
frontend dependencies installed, run the following command.

```bash
bun run extension:build https://swubase.com .swubase/companion-production
```

Disable any development copy first. In `chrome://extensions`, enable
**Developer mode**, choose **Load unpacked** and select the folder containing
`manifest.json`. If using the production ZIP from `bun run extension:store`,
extract the inner extension ZIP first and choose its extracted folder.
Keep that folder in place. Sign in at `https://swubase.com` in the
same browser profile, reopen the popup and follow the recording steps below.
Reload open Karabast tabs. Finish pending uploads before updating the files and
clicking **Reload** in Chrome. This installation requires no store submission.

## Team play during deployment

An admin can view aggregate team activity and control the countdown at
`/admin?page=companion`. See the [Coolify setup](../deployment.md#companion-countdown-on-the-main-app).
When the warning appears, new invitations and teammate spectator links pause
immediately. A pending invite can still be accepted and an existing pair can
join during the countdown, subject to normal invite expiry. At zero, Companion
cancels outstanding pairs, including those waiting for another match to end,
and removes unjoined lobby links. Hosts can close empty native lobbies in
Karabast. Existing games and spectators continue. The deck picker, notes,
bookmarks and recording remain enabled. Team tabs reconnect after cutover.

## Try it in a worktree

Start the [worktree app and database](../../scripts/worktree-dev/README.md)
with development sign-in configured. From the repository root, build for
that app's exact frontend origin.

```bash
set -a
source .env.worktree
set +a
bun run extension:build "$BETTER_AUTH_URL"
```

1. On the Chrome extensions page, enable Developer mode, select **Load
   unpacked** and choose `extension/dist`. Reload the extension after rebuilding.
2. Open the extension and choose **Sign in to SWUBASE**. Sign in to this development
   instance in the same browser profile. Open the popup again, verify the
   avatar and name. **Save game results** and **Game recording** start on.
   Recording requires results. Turn recording off to keep results and card totals or
   turn results off to disable both. The deck picker is independent.
3. Open a deck in SWUBASE and click **Play on Karabast**, or reload Karabast and start a fresh game. The extension expects the lobby
   and game to appear in the same tab. Look for **Recording this game…** in
   the popup, **REC** on the pinned toolbar icon and the indicator above chat.
   Type a **Game note** there or in **Preferences → Current Game**. Check for
   **Saved locally**. Use **Bookmark position** separately to mark a replay
   position. On supported dialog layouts, the game or series result appears
   above Karabast’s controls. The note stays editable after upload, alongside
   the session totals and **Watch replay** link.
4. After a game that reached round 2, choose **Watch latest replay** or open **Statistics →
   History** and select a replay. Use the arrow buttons to step, the slider
   to seek, or jump to a round or bookmark. Open **Private note** to review your text. Holding Shift with an arrow key
   moves five positions when the board has focus. For v2 games, turn on
   **Recorded timing** to replay the actual intervals at your chosen speed.
   The default advances one position per second at 1×.
5. If an upload failed, sign back in to the original account. Companion
   retries automatically. Choose **Retry uploads** for an immediate attempt.
   Switching off recording or results clears local
   drafts and pending uploads after confirmation. Games already on SWUBASE stay saved.

Companion uploads a completed game only when its final position confirms round 2
or later. A game ending in setup, round 1 or an unknown round shows **Not saved**.
The note stays in the tab until the next game or tab closure. The game, note and
bookmarks stay out of the upload queue, including after a best-of-three score
change. The API rejects ineligible uploads with HTTP 422. Legacy v1 recordings lack
round and undo data, so the API looks for a regroup-to-action transition
anywhere in their history. Existing replays stay readable.

The popup links to Karabast, your decks, history and deck statistics.
**Today** counts individual, included standard Karabast games since local midnight,
including each game in a set. **This deck** covers all dates and saved versions
of the linked parent. The popup uses the last selection and the game summary
uses the recorded deck. The API counts result rows once across both sources.
The tracker and private deck statistics exclude earlier short games using the
reported round or the calculated rounds of complete browser recordings. An old
partial recording with no known round keeps its original result.
**Last deck** opens the most recent picker selection in SWUBASE if you still
have access. Only that deck summary is requested. Expand **Privacy & deck
sharing** for details about automatic deck loading and saved games.

## Results and replay controls

From 0.16.0 a first signed-in Karabast visit or popup open pins the SWUBASE
account and enables both features. An existing account stays pinned. An
explicit off choice (including a stored null owner from older builds) stays
off. A different account cannot receive a queued game. Change settings
before entering a lobby and reload the tab after signing in.

With recording off, Companion compares consecutive positions in the game
tab to count cards drawn, played and resourced. It keeps only the last
position in memory. A late start, missed updates or an undo can leave the
totals unavailable. Authenticated `POST /api/karabast-recordings/result`
accepts the game and series identity, timing, round, format, outcome, matchup,
optional card totals by UID and a matching deck selection with its list
for verification. Main-deck UIDs include undrawn cards for the inclusion
count even without a deck selection. An omitted total map leaves earlier
counts intact. An explicit null retracts Companion totals after an undo.
The server saves no replay or automatic deck version.
A native report without a deck ID can retain the verified browser association.
Karabast can still send linked account reports independently with both
switches off.

A successful replay upload saves the result in the same transaction. The
recorder also projects the final outcome separately in case the board fails
validation. For best-of-one games a fresh lobby winner can settle a known
game if the winning board never arrives. The lobby retains the winner
across rematches, so the same winner requires a winning board or a new
rematch request before Companion can settle the next game. A recovered
replay is partial.
A rejected or oversized replay can fall back to a result, and a temporary
replay failure can save the result while the private upload retries.

## Teammate invitations

Both players need Companion access and membership in the same SWUBASE team.
Companion checks membership when Karabast opens, even before you open the popup.
It selects your first team if you have no active selection. All four settings
start on for each team. Use the popup to change teams or turn individual settings
off. Companion remembers your choices per account and team in this browser.
Without a team, the switches stay hidden and Public Games stays in place.

**Show online teammates**
replaces Public Games on Karabast’s homepage. **Games in progress** still opens
the native spectator list. **Appear online** enables invitations and shares your
availability while Karabast is open. **Share match details** optionally adds
leader, base, format, game and round. These controls are separate from recording.

**Appear online** and **Let teammates spectate** together share live games
that allow spectators, including private games. The **Spectate** button appears
beside **Invite** during play. It disappears between games and at game end.
Viewers can appear offline. The roster carries a temporary reference. On click,
SWUBASE checks current membership and the reference before returning the
lobby ID. Companion opens Karabast’s own spectator page in the same tab.
Karabast handles sign-in and spectator limits. Turning off sharing removes
the shortcut but cannot revoke an ID already received or disconnect viewers.

With the panel and presence enabled, select your deck, check Karabast’s format,
then choose **Invite to game** and an available match length. The recipient
can decline or accept for their next match. Leave the inviting tab open with
the same deck. Companion waits until both players are available and submits
the host’s verified private Create Game form once. Complete any native prompts.
At match end it uses Return Home when available. If Karabast needs a manual
exit, return home after the match. The guest opens the private lobby via its
Karabast ID. Both players choose when to mark themselves ready. If Karabast
rejects the join or the host reloads during creation, send a new invitation.
When several Karabast tabs are open, the API prioritizes a running game,
then the most recently focused eligible tab. Teammates never see tab activity.

With either team switch enabled, the background script opens one WebSocket per
Karabast tab at `/api/ws/companion`. It obtains a single-use ticket from
`POST /api/karabast-recordings/teams/socket` using the signed-in user’s session
and account header. A ticket expires in 15 seconds and is bound to the exact
extension origin, session, account, team and tab. Firefox assigns a different
`moz-extension://` UUID to each profile. The first frame carries
the ticket. Keep it out of URLs, logs and page messages.

The worker sends changes and commands on the socket. Each tab gets its own
view of the roster and its invitations. The server checks session validity
and team membership before delivery. A 20-second heartbeat keeps the worker
and tab lease alive. The worker checks the browser’s signed-in account on
that heartbeat, sharing the check between tabs. The API also checks each
active team every 20 seconds to detect membership and access changes even
when players are idle. An explicit departure removes
presence immediately. A broken connection can recover its tab lease for up
to 75 seconds since the last update.

If a socket is unavailable, the worker falls back to the existing HTTPS
`/api/karabast-recordings/teams` endpoint at five-second intervals, or two
seconds during invitations. It retries the socket with increasing delays.
A lost command reply triggers a state refresh without repeating the command.
Access denial stops the connection. Completed recordings still use HTTPS.

The API keeps the team state in one process. Invitations expire after 90
seconds without a reply, after 90 minutes waiting for a match, after 90 seconds
creating a lobby or after two minutes waiting for the guest. The invitation
delivers the lobby ID only to the accepted guest tab until joining, cancellation
or expiry. Spectator sharing has its own switch.
A restart drops invitations. Use shared ephemeral storage before adding API
replicas. Run `bun run test:browser:team` with the local extension build and
worktree running to exercise two isolated profiles against fabricated Karabast
controls and packets.

## Deck picker

Sign in to the configured SWUBASE instance and open a Karabast deck form.
**Play on Karabast** on a deck detail page reserves a new tab and passes
the account and deck reference through extension session storage for up
to a minute. A saved version page loads that exact snapshot. It uses the
same last-choice setting as the picker. No list or token goes into the URL.
The **Deck version** dropdown appears for decks with saved versions.
**Current** follows the editable deck. A numbered choice stays pinned until
you change it. Accessible saved versions are loaded on demand.
The picker works independently of game recording. On the Karabast home
page, Quick Match and Create Lobby share a picker. A recent deck can be
preselected in the dialog. After the sharing disclosure and a manual selection,
Companion fills the native New Deck input on future visits with that account's
last selection in this browser. If the selection becomes inaccessible, a
fallback or a choice from an older version requires manual confirmation.
**Karabast can read the selected list automatically**, including its name,
ID, main deck and sideboard, even for private decks. Loading the deck does
not join a queue or start a game. The automatic loading notice is
informational. Dismissing it only hides the notice on future visits.

**Library** is the default layout. Open **Recent** to see up to 12 distinct
decks linked to Karabast results in the past 30 days, newest first. The picker
opens here automatically when there are recent decks. Otherwise it opens
**All decks**, which includes the player's own private and public decks.
Choosing a deck alone does not count as a game. Selecting a folder includes
its descendants. Use the chevron to collapse a branch. **No folder** shows
decks outside folders and links to SWUBASE for setup when there are no folders.

The picker starts with counts, folders and up to 12 linked deck summaries.
It fetches a saved selection separately if necessary and keeps that deck first
when it matches the filters. **All decks**, folders
and **Favorites** load 24 results at a time as you scroll. **Load more**
also works from the keyboard. Search and format filters apply across the
selected group, including decks beyond the loaded pages.

**Favorites** includes starred decks from other players while the signed-in
account has access. Stars use the same favorite action as the SWUBASE website.
**Tournaments** shows the current Premier meta and its imported events with
public Top 4, Top 8 or Top 16 lists and country flags where available. A partial
cut shows how many lists are available. Events without a recorded cut or any
usable public lists are omitted.
Pick an event, search its cut by player or deck, then star a deck or use it
directly. **View list** shows the main deck and sideboard as card images
with copy counts and separate totals. If artwork fails, the name stays visible.
Choose **Bracket** beside the event name to load that event's elimination
matches. The bracket shares its winner and round ordering with SWUBASE
tournament detail. Hover over or focus a player to follow their path.
On small screens, swipe across the bracket or jump to a round by name.
Select a player with a public list to inspect their cards. Close the list
to star or select that deck, or choose **Back to decks** to return to the
standings. Browsing and starring leave Karabast's active deck unchanged.
Missing scores leave the standings available without guessing any pairings.

**Gallery** shows a grid of decks. **Spotlight** groups **View list**, **Cancel**
and **Select deck** under the deck preview in the right column. On narrow
screens these controls sit below the results. Use the arrow keys in the search
field to highlight a deck and press Enter to confirm it.

All layouts support search, format filters and **Karabast controls** to
restore the original form. Choose **Select deck** to change the selection.
In production, public and unlisted decks use the native
`https://swubase.com/decks/<id>` URL with the selected parent or saved version.
This lets Karabast recognize SWUBase for its linked Premier statistics.
Private decks and local builds use JSON. The native JSON parser may reject
long decks or unsupported card IDs. The
original form stays available on unfamiliar layouts and when signed out of SWUBASE.

With a deck ready, choose **Join queue** to refresh that deck or saved version
and submit Karabast’s Quick Match form with its current settings. If Create Lobby
is open, Companion switches to Quick Match first. A disabled or missing queue
button stops the shortcut.

**Private Bo3** refreshes the selected deck and switches to Create Lobby.
The shortcut uses Karabast's current format and checks the Private and
Best-of-Three radio buttons before submitting the native Create Game form.
Karabast sign-in and format restrictions apply. Complete any native prompts,
then use **Copy Invite Link** in the lobby. This shortcut does not share the invite link.

**Change lobby deck** opens the same library when Karabast enables deck
changes. Use **Import deck** or Enter in search to send the selection
through Karabast's own import button. Karabast handles deck validation and
sideboarding rules. Reopening the lobby, becoming unready or returning
after a game never imports a deck automatically.

Run `bun run extension:preview` and open `/.swubase/deck-picker.html` on
the worktree frontend to compare the layouts with sample data. Use
`?page=tournaments`, `?page=favorites` or `?page=all` for direct previews. Add
`?page=all&large` for 604 sample decks without folders, `?inline` for the home
selector or `?inline&lobby` for the lobby selector. Use `?first-use` to see the initial sharing notice.
Use `?page=bracket` to open a sample Top 8 directly. Use the URL fragments
`#Library`, `#Gallery` and `#Spotlight` to open a specific layout.

## Recording format v2

The worker timestamps observations on receipt, before asynchronous network and
storage work. Each distinct board, recognized action batch or result gets an
ISO timestamp and sequence number. The elapsed time includes network delays
and pauses. It measures the interval between visible updates. It cannot
separate actual thinking time from disconnections or other delays.

- The **deck snapshot** supplies the leader, optional
  second leader, base, main deck and sideboard with set codes, UIDs and copy
  counts. The extension matches the tab's SWUBASE selection against this list.
  The server independently checks deck access, version and contents. In later
  games of a best of three it compares the combined card pool. A complete
  browser-only result for your own deck automatically saves a version if
  the playable list differs from the last saved one or has never been saved.
  Card-pool decks and shared lists without matching history can have a deck
  ID without a version. The recorded list stays fixed if the deck is edited.
- **Sideboarding changes** include additions and removals by quantity when
  consecutive games share a series, leaders, base and total card pool. Empty arrays mean no changes. A null value means no reliable
  comparison was available.
- The **mulligan record** includes the player's original and replacement
  hands with one UID per visible copy. A game announcement determines keep or redraw.
  An unseen hand or decision stays null.
- The observer recognizes **game actions** from typed messages for plays,
  attacks, ability uses and explicit resource costs. It uses visible card
  references for sources and targets. Damage and defeat animations provide
  actual amounts, sources and batches where available. Resource exhaustion
  is recorded independently. Effects can exhaust cards without paying costs.
- **Round announcements** take priority over phase-based
  estimates. The recorded source distinguishes explicit, inferred and
  unknown rounds.
- An **undo** alert or animation epoch change triggers a
  search for a matching earlier board. Playback retains the original
  moves and the undo. Statistics follow only the surviving branch. Missing
  or ambiguous restore points and dropped batches mark the game partial.
- Up to 40 **bookmarks** refer to recorded sequence numbers, including
  positions later undone. The worker preserves marked positions when
  thinning frames. A **private note** of up to 2,000 characters is editable
  above chat or in the game dialog. During play the extension saves edits
  in browser session storage for the recording account, tab and game. A page
  reload keeps the draft. The final position moves it into the upload together
  with the game. Later edits autosave to the owner-only note endpoint.
  An unsuccessful edit shows **Unsaved** and a **Retry** action.
  The text stays in private recording metadata
  so editing it after upload does not rewrite an archived replay. History
  exposes the count and presence flag only. The owner replay endpoint
  joins the note back into the response.
- The API accepts **v1 and v2**. An older client cannot
  overwrite an existing v2 replay. Existing v1 games retain fixed timing
  and phase-based round navigation.

The parser follows the upstream [game state](https://github.com/SWU-Karabast/forceteki/blob/e596ffc6b036d7ef7afbafa601367f42abc0dc67/server/game/core/Game.ts#L1877)
and [animation payload](https://github.com/SWU-Karabast/forceteki/blob/e596ffc6b036d7ef7afbafa601367f42abc0dc67/server/game/core/animation/AnimationTypes.ts).
Capture depends on which updates the running server makes available.

## Data and limits

- The extension uses the signed-in SWUBASE session. It stores the enabled recorder
  account ID and, per account, the layout, last chosen deck ID
  and whether the automatic loading notice has been dismissed.
  The worker rechecks that account at game start and periodically during play.
  Every upload requires the matching session.
  No password or session token is stored by the extension.
  The popup loads your avatar from SWUBASE, Google or GitHub over HTTPS
  without sending a referrer. The image host receives your IP address.
  If the image is unavailable, the popup displays your initials.
- The observer projects inbound lobby and board updates on Karabast. The
  recording includes public boards, the owner's deck snapshot, hand and
  resources, counts, recognized events, game identifiers and score. It
  excludes chat, player names, credentials, deck order and private opponent
  hand and resource faces. A spectator does not receive the player's deck validation fields.
- The worker keeps the selected deck per tab and active games in browser session
  storage. Closing the game tab or restarting Chrome can discard unfinished games.
  Before upload, eligible completed games go into the extension's IndexedDB,
  scoped to SWUBASE origin, account and game. Pending edits replace that entry.
  Chrome alarms retry one game per minute while the queue has work. Startup
  and extension updates also check for pending games. The worker verifies the
  original account before retrying and the API checks the pinned account on
  every upload. Malformed, conflicting or oversized uploads require a manual
  retry. If IndexedDB cannot be written, the worker still tries the upload
  and warns the player to retry in the current browser session.
  Successful uploads, short-game rejections and resumed games
  leave the queue. Confirming discard disables recording and clears local games.
  If Chrome cannot delete the records immediately, a local cleanup marker
  blocks their upload until deletion succeeds. Uninstalling clears local data. Long
  games may lose intermediate positions or hit storage limits. Both formats
  accept up to 1,500 positions and 6 MiB of JSON per game.
- The API saves the compressed replay in private R2 or PostgreSQL. Deleting
  the underlying game result removes replay access. Personal history includes
  replay metadata. Only the owner can fetch replay annotations.
- Any current member can open **Replay** in team history or deck match history
  for past and future recordings. The team query returns a replay link
  without annotations. Each replay request checks both memberships and the
  deck link in that team before loading the recording. Teammates see the recording
  player’s hand, resources, mulligan and actions. The server omits notes,
  bookmarks, deck and sideboard lists. Hidden opponent cards stay hidden.
  Live spectating settings do not control finished games. Linked Karabast results
  can auto-add played decks. Check **Auto-add decks** in **Team → Members**.
  Turning it off leaves existing links in place. Members can also link public
  and unlisted decks. Notify existing users about replay sharing before release.
- The [server integration](integration-workflow.md) takes precedence for
  game results and card counters on the same account and Karabast game ID.
  Personal and team Card Statistics read the same `game_result.card_metrics`.
  If Karabast sends no counters, a complete replay or the results upload can
  supply them. A populated Karabast report replaces those totals, in either
  arrival order. Empty retries preserve existing counts. Games without counts
  still contribute to the record. Both Companion modes use observed moves and
  play messages. Moving a card from hand to discard alone does not establish
  whether the card was played or discarded. Detailed replay analysis stays
  in the separate private recording panel.
- This is a development build. Validate with consenting live games before
  distribution. Reconnects, changed packet formats, incomplete series and
  undo can cause gaps. The page can forge observations, so treat browser
  results as personal data and avoid using them for competitive verification.

## Private deck statistics

Open **Statistics → Decks**, select a deck and expand **Karabast recording
statistics** under **Card stats**. Only your complete, included, standard
Karabast games with a linked deck ID and the current calculation version
qualify. The panel combines versions. The existing pre/post-sideboard control
applies. Other history filters affect the main table separately. A shared deck never grants access to another player's
recording statistics.

**Current meta** starts on the latest effective meta date for the result's
format. **Current set** includes earlier metas for that set, such as games
from before a ban. Both use UTC game start time, so delayed uploads land in
the original period. **All time** also includes formats without a configured
meta. Changing the calendar requires no replay reprocessing.

The authenticated endpoint
`GET /api/karabast-recordings/decks/:id/statistics` accepts
`period=meta|set|all`, `stage=all|pre|post` and an optional `versionId`.
It selects by account and deck on the current game result, so reassigning
or excluding games takes effect on the next query. It aggregates small
per-game card and round rows without opening replay files.

- Card rows include observed draws, resources, plays, first play round,
  attacks, abilities, explicitly paid resources, single-source damage and
  sideboarding quantities. A missing payment or transition is unknown.
- Round rows use the last observed board for each round. Duration excludes
  gaps leading into an undo. Action counts cover recognized plays, attacks
  and abilities for each seat. Only the surviving line of play contributes.
- v1 can supply observed movements and inferred rounds. Fields requiring
  v2 evidence remain unknown. Partial recordings remain available for
  playback and contribute to the quality report. Result-only games keep
  their existing statistics.

## Storage, measurement and recalculation

Apply migration `0101_karabast_recordings` before deploying the API. For local testing leave
`KARABAST_REPLAY_STORAGE=postgres` (the default). The worker sends gzip when
smaller. The API accepts older JSON clients and limits both upload and
uncompressed JSON to 6 MiB. It records both lengths, position count, compressed
storage size and the partial flag. Stored gzip includes SWUBASE card mappings
and can differ from the upload.

The API and the scheduled job each read `KARABAST_REPLAY_STORAGE` from
their own environment. Credentials alone do not enable uploads.

| Mode | API saves | Scheduled maintenance |
| --- | --- | --- |
| `postgres` (default) | PostgreSQL only | Rebuilds statistics before cutover. Refuses a batch if any object records exist. |
| `r2` | Direct private R2 upload with PostgreSQL fallback | Retries local copies, migrates older games, rebuilds statistics and removes detached files. |
| `cleanup` | PostgreSQL only | Continues rebuilds and deletion without moving new replays. |

In `r2` mode, the API reserves an opaque object ID before the recording
transaction. It checks the result and deck version under the usual locks,
compresses the replay without the private note, writes it to R2 and reads
it back to verify its SHA-256 digest. Only verified files are attached.
The transaction commits the result, metadata, statistics and file reference
together. An identical retry can reuse a verified file.

The API allows three direct uploads at a time per process. Upload and
verification share a three-second deadline. If those slots are busy, storage
configuration is missing, or writing or verification fails, the same
transaction saves the compressed data in PostgreSQL and marks it ready for
retry. The game is immediately playable from the database. A database failure
still fails the request so the extension can retry.

A reserved key starts detached. A row lock keeps cleanup away during the
upload. A rollback or interrupted request leaves the key eligible for deletion
after a one-minute grace period. Reservations can briefly appear in the
deletion counters. Replacements and game deletion detach existing files for
cleanup. Access to the old replay ends when the transaction commits.

Run the following from the server with the intended database configured.
For a local worktree, load the worktree environment as above and check the
database target first.

```bash
bun run server/crons/karabast-recordings.ts --report
bun run server/crons/karabast-recordings.ts --limit 50
bun run server/crons/karabast-recordings.ts --rebuild "$RESULT_UUID"
```

The report counts one latest accepted recording per retained player result.
It gives averages, p95 stored size, the partial percentage, the ratio of
total raw bytes to transferred bytes, and archive and rebuild counts.
The admin-only **Administration → Companion** page uses the same query via
`GET /api/admin/companion/recordings?period=30d`. Choose `7d`, `30d` or `all`
(the API and CLI default). Date filters include today and the preceding
UTC calendar days up to now. Undated games only appear under All time.
The report refreshes once per minute while visible or on demand.
Storage counts, compressed payload bytes and queues always cover all retained
games. The ratio uses only recordings with both wire measurements.
Historical uploads lack wire measurements. The partial rate excludes
recordings that never reached SWUBASE. To estimate monthly replay storage,
multiply average stored bytes by expected player recordings per month.
Allow additional space for PostgreSQL rows, indexes and backups.

Increment `calculationVersion` in
`server/lib/karabast-recordings/statistics.ts` when interpretation changes.
New uploads use that version immediately. Run the bounded maintenance command
until pending rebuilds reach zero. Each recalculation replaces derived rows
atomically from the saved replay. Older calculations stay out of the panel
during the rebuild. Use `--rebuild` with a result UUID to redo one recording.
Game results and server-provided card counters are preserved.

## Private R2 rollout before general release

1. Use dedicated private buckets. Production uses `swu-replays` and the
   isolated integration test uses `swu-replays-dev`. Keep public domains and
   r2.dev access off. Avoid expiration rules on active objects. Plan recovery
   for matching database and object snapshots. Keep credentials server-side.
2. Before merging, stage `KARABAST_REPLAY_STORAGE=r2` on the existing
   production Coolify app with the four runtime variables `KARABAST_REPLAY_R2_ACCOUNT_ID`,
   `KARABAST_REPLAY_R2_BUCKET`, `KARABAST_REPLAY_R2_ACCESS_KEY_ID` and
   `KARABAST_REPLAY_R2_SECRET_ACCESS_KEY`. Exclude builds and previews.
   The API and scheduled command run in the same container. They share a
   single object read/write key restricted to the production replay bucket.
   This also grants the API object deletion privileges. The API reads archived
   games using those credentials regardless of the worker mode.
   Leave the running container alone and **Companion replay archive** disabled.
   Check backup coverage for both the database and bucket before merging.
3. The merge deployment enables direct uploads for new games. Check the
   running API's storage mode and save a disposable game while the job is
   still disabled. Verify that the R2 count increases in Administration →
   Companion, the owner can play the replay and another account cannot.
   Delete the game and confirm access ends immediately. The file stays
   queued for deletion until maintenance runs.

   For the first batch of historical or fallback recordings, run the following
   commands in the deployed container. The limit applies separately to
   deletions, statistics rebuilds and transfers.

   ```bash
   bun run server/crons/karabast-recordings.ts --report
   env KARABAST_REPLAY_STORAGE=r2 bun run server/crons/karabast-recordings.ts --limit 1
   bun run server/crons/karabast-recordings.ts --report
   ```

   Verify deletion, owner playback of the transferred replay and all-time
   counts against Administration → Companion.
4. Enable **Companion replay archive** in Coolify every 15 minutes
   (`*/15 * * * *`). This command sets the mode for the job only.

   ```bash
   env KARABAST_REPLAY_STORAGE=r2 bun run server/crons/karabast-recordings.ts --limit 50
   ```

   The worker handles historical games, fallback uploads, recalculation and
   deletion. It verifies remote
   bytes before releasing a local copy. Monitor the `karabast-recordings`
   Sentry check-in, exit status, pending work and retry counts. Failed
   worker items wait 15 minutes before becoming eligible again.
5. To pause transfers, set the runtime mode to `cleanup` and redeploy.
   Also change the scheduled command's explicit override to `cleanup`.
   Keep the shared key and the schedule so archived games remain readable
   and deletions continue. Switching modes does not restore moved files
   to PostgreSQL.

## Run checks

```bash
bun run extension:check
bun test extension/testing/updates.test.ts
bun run test:browser:extension
bun run test:browser:team
COMPANION_REPORT_TEST=1 bun --env-file=.env --env-file=.env.worktree test server/lib/karabast-recordings/report.db.test.ts
COMPANION_ARCHIVE_TEST=1 bun --env-file=.env --env-file=.env.worktree test extension/testing/direct-upload.db.test.ts
```

The report test uses temporary tables on the local worktree database.
The direct upload tests use disposable games and an in-memory archive.
To exercise real storage, supply only short-lived credentials scoped to the
development bucket in the process environment. Never copy production secrets.
The following opt-in smoke test uploads a synthetic game directly, verifies owner-only
playback and recalculation, restores a paired recording and object snapshot,
and checks deletion. It leaves unrelated games and queues alone.

```bash
COMPANION_R2_TEST=1 KARABAST_REPLAY_R2_BUCKET=swu-replays-dev \
  bun --env-file=.env --env-file=.env.worktree extension/testing/r2-smoke.ts
```

The browser check requires the running isolated worktree above, a matching
unpacked build and Playwright's full Chromium. Set `CHROMIUM_PATH` to the
browser executable if necessary. It uses synthetic Karabast traffic, creates
temporary local users and sessions, and removes them after the run. It covers
the unlisted ZIP, ordinary accounts, session revocation, launching saved versions from deck detail, switching between versions,
expired launch requests, recording status, end-game summaries, early concessions,
Deck Stats provider messages, session counts,
private notes, bookmarks, score corrections and retries after closing the tab.
It also covers personal playback, filtered team playback, revocation, result reconciliation and playback from
history on desktop and a mobile viewport. It checks private
deck aggregates and exercises R2 transfers, retries, integrity checks and
deletion against a loopback S3 fixture with disposable data.
