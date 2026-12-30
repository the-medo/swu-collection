# Build a personal SWUBase library

A folder on your own computer can hold official cards, selected tournament results and,
with your permission, your own game summaries. Your agent can query those files or build
a dashboard even when you are offline. SWUBase never needs access to the folder.

## Start with cards

1. Choose a private project folder. Review the [project rules](https://swubase.com/mcp/project-rules.md)
   with your agent. Merge them into your existing instructions if you choose.
2. Download [swu.mjs](https://swubase.com/mcp/swu.mjs) into the project. Read the script
   before running it. It uses Node.js 22 or newer and has no package dependencies.
3. Run these commands from the project folder.

```sh
node swu.mjs init
node swu.mjs sync
node swu.mjs status
node swu.mjs explore Lando
node swu.mjs dashboard
```

Open the HTML file printed by `dashboard`. Search card names, logical IDs and sets,
or choose a tournament to see each leader’s share of recorded standings.
Each leader in a pair counts toward that leader’s share, just as in `get_meta_breakdown`.
The page works offline and makes no network requests. Regenerate it after a sync.

Only `sync` without `--stdin` makes network requests. It checks a small public
[official card descriptor](https://swubase.com/api/cards/official/manifest.json).
A verified current file costs zero additional card downloads. The helper retries the
descriptor once during a rollout and replaces damaged data only after verification.

## Ask an agent to add tournaments

> Find recent Premier events in France, save the three most recent tournament results
> with published lists and show me the leaders in their top eights. Use my project,
> cite the events, and keep the last verified data if a refresh fails.

The agent calls `get_sync_manifest`. This selection also requests the optional preview
catalog. Omit it if you want to use only official cards.

```json
{"selections":[{"selection":{"dataset":"events","filters":{"country":"FR","formatId":1}}},{"selection":{"dataset":"previews"}}]}
```

Read an event index with `read_dataset_page`. For each chosen ID, request a separate
manifest entry for `{"dataset":"tournament","tournamentId":"<event UUID>"}`.
A new index shows added or reclassified events. Check individual events too because
a corrected list or match can change without altering the index. Use the same filters
and add `knownVersion` beside each `selection` on later checks. A batch accepts up
to ten selections. You need `tournaments:read` for event data.

For each changed selection, pass the exact returned `selection` and `version` to
`read_dataset_page` with a limit of 1–100. Pass each `nextCursor` back as `cursor`.
Stop at null. On conflict start this selection again. Keep the returned objects in
order. Use the MCP structured result directly so JSON keys and numbers round-trip.

Pipe one JSON object with the manifest entry in `entry` and the array of page results
in `pages` to `node swu.mjs sync --stdin`. For `unchanged` or `removed` send just
the entry. The starter accepts the SWUBase MCP resource only. It checks page order, counts,
source, schema and SHA-256 before
switching the local manifest. An empty result has one page with zero items. A failed
lookup never removes a file. The starter accepts imports up to 32 MiB at a time.

Use `node swu.mjs dashboard --events=<index-key>` with a verified event index key from
`status` to restrict the chart to downloaded events still in that selection.
Without this option, all stored tournament snapshots count, including events saved
for other filters. A withdrawn event can be removed with its own `removed` entry.

## Keep game statistics private

Ask first. A local copy can remain after you disconnect. With `games:read`,
check `get_my_mcp_access` and use the exact `accountKey` for this connection.
A change of account, client, resource, consent or server signing key changes the key.
Stop using the old private partition if the live key changes. Sync the desired months
again in the new partition. Never put tokens, passwords or cookies in this folder.

```json
{"selections":[{"selection":{"dataset":"games","month":"2026-03","includeCounters":false}}]}
```

Use the same import procedure, adding `--private=<accountKey>` to `sync --stdin`,
`status`, `explore` and `dashboard`. The private dashboard filters by date, deck and
opposing leader. Each win rate uses wins divided by wins, losses and draws. Completed
games count even when the match is unfinished. Only completed matches count toward the
match record. Practice games and excluded results stay out of this export.

Recheck all relevant UTC months for corrections, including adjacent months of a match.
A finalized match can change an earlier month. If a game’s date changes, refresh both
months. Unknown versions stay separate. With `includeCounters` the export distinguishes
reported counters from complete Companion observations. Missing measures stay unknown.
Team statistics and replay analysis stay online.

## Files and joins

The helper manages only `.swu/public/` and `.swu/private/<accountKey>/` below the
chosen project. It writes `manifest.json`, `<key>-<version>.json` and an optional
`dashboard.html` per partition. Keep notes, reports and code outside `.swu/`.
Run one sync at a time. Avoid shared or automatically backed-up folders for private data.

- Version 1 entries carry `resource`, `selection`, `accountKey`, `key`, `schemaVersion`,
  `asOf`, `version`, `checksum`, `count` and `bytes`. The content hash is `sha256-`
  followed by lowercase hex over compact UTF-8 JSON. For official cards hash the
  HTTP-decoded original bytes. For other selections hash the array in order. A page
  checksum covers only its `items` array. Use the [JSON schema](https://swubase.com/mcp/workspace.schema.json)
  to read a manifest.
- Official cards are an object keyed by logical `cardId`. A `variantId` identifies a
  printing. Optional previews are a separate array. The starter marks them
  with “(preview)” and gives official IDs precedence.
- Events are an array of event metadata. A tournament file starts with a `tournament`
  row containing URLs and coverage. Join `standing` and `list` rows by `tournamentId`
  and public `deckId`. Board 1 is main and 2 is sideboard. Join `match` IDs to bracket
  `matchIds`. Some standings and matches have no public deck ID.
- Game arrays contain `gameKey`, `matchKey`, UTC `playedAt` and `updatedAt`, `source`,
  `deckId`, `versionId`, `outcome` and `match`. Group by `matchKey` once across months.
  Keep opaque keys as strings. Do not infer opponents, missing versions or deck lists.

### A rebuildable SQLite index

Run this from the project folder with SQLite JSON functions and the shell’s `readfile`
function. This example creates a temporary public index in memory. Use only a verified
starter manifest. Keep any personal database separate.

```sh
sqlite3 :memory: <<'SQL'
CREATE TEMP TABLE cards AS
SELECT c.key AS card_id, c.value ->> '$.name' AS name, c.value ->> '$.cost' AS cost
FROM json_each(readfile('.swu/public/manifest.json')) AS m,
     json_each(readfile('.swu/public/' || (m.value ->> '$.key') || '-' ||
                        (m.value ->> '$.version') || '.json')) AS c
WHERE m.value ->> '$.selection.dataset' = 'cards';
CREATE UNIQUE INDEX card_lookup ON cards(card_id);
SELECT name, cost FROM cards WHERE name LIKE '%Lando%' ORDER BY name;
SQL
```

Use `node swu.mjs purge --confirm` for managed public snapshots, or add
`--private=<accountKey>` to remove that private partition’s managed snapshots.
This also clears managed leftovers from interrupted downloads. Use the equals sign
in `--private=<accountKey>`. The result names the selected partition. Check the
`kept` count for files and links outside the starter’s management. Your own files,
copied reports and backups remain your responsibility. No background
sync runs. If your client has no file access, ask for a targeted lookup instead.
