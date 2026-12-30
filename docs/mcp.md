# SWUBASE MCP

The separate Bun/Hono service lives in `mcp/` and exposes Streamable HTTP at
**`https://mcp.swubase.com/mcp`**. Its tools cover cards, tournament results,
meta analysis, deck history and editing, inventory and prices, personal and
team statistics, participant replay review, sealed pools, account access,
articles and Canvas authoring.

The [public MCP page](https://swubase.com/mcp) includes setup, example conversations,
an [agent guide](../frontend/public/mcp/guide.md), and a filterable tool directory.
After changing tool definitions, run `bun mcp/tools/publicDirectory.ts` to regenerate
the public JSON snapshot. `bun run mcp:check` verifies it against the registry.
Connected clients should use `tools/list` for live input schemas.
After `bun run --cwd frontend build`, run `bun frontend/tests/mcp-guide.browser.ts`
to check the public guide in Chromium with isolated API fixtures.

## Data, analysis and editing

The [agent guide](../frontend/public/mcp/guide.md) covers complete player workflows.
See the [workspace guide](../frontend/public/mcp/workspace.md) for a local project,
verified files, offline charts and removal. The optional [Node starter](../frontend/public/mcp/swu.mjs)
stores data in the player’s chosen directory. The tool service receives no local paths.
The official descriptor at `/api/cards/official/manifest.json` and the immutable
gzip asset are public. The checksum covers the decoded UTF-8 bytes.
Use `get_sync_manifest` and `read_dataset_page` for bounded exports. Check both the
filtered event index and each chosen event. Game months are private and keyed by
account, client, resource and effective grant. A failed request never means removal.

| Area | Consent in addition to the base connection |
| --- | --- |
| Workspace | Official cards and optional previews use `cards:read`. Every selection in a batch must be authorized. |
| Events and meta | `tournaments:read` for finalized public results, winning lists, matchups and card popularity. Private Melee data remains separate. |
| Decks | `decks:read` for analysis, comparisons and individual references. `decks:history` for history and change notes. Saving and editing notes also require `decks:write` and ownership of the parent. |
| Inventory | `collections:read` and, for deck inputs, `decks:read`. Tournament candidates also require `tournaments:read`. Creating and editing lists requires `collections:write`. |
| Prices | `prices:read` for stored quotes. Estimates also need `decks:read` and missing-only estimates need `collections:read`. Report currencies and missing coverage separately. |
| Games | `games:read` for personal results and private exports. Deck statistics also need `decks:read`. Only `replays:read` enables replay references and participant views. |
| Teams | `teams:stats:read` for current memberships and aggregate statistics. Small groups are suppressed. |

An open deck version follows its parent. A saved version fixes the main deck and
sideboard. Use the edit preview before applying swaps. For photos, the agent
resolves printing details in its client and submits structured data only. Show
the proposed collection or wantlist edits before committing. Reuse an identical
`requestId` and payload after a timeout. Conflicts require a new review. Private
notes, raw recordings and opponents’ hidden cards stay outside tool results.
Replay review is limited to finished games, the caller’s authorized perspective
and the surviving history after undo. Neither analysis nor pricing verifies legality.

## Original discovery and authoring

The four original discovery tools are read-only. See
[article authoring](mcp-articles.md) for the 22 article, template and image tools:

| Tool            | Scope        | Behaviour                                                                                                                                                                                 |
| --------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_cards`  | `cards:read` | Search the official catalog by name/ID, rules text, aspects, keywords, traits, type, arena, set and numeric stats.                                                                        |
| `get_cards`     | `cards:read` | Fetch full details for up to 25 exact logical card IDs; preserve requested order, deduplicate and report `missingCardIds`.                                                                |
| `list_my_decks` | `decks:read` | List only the authenticated user's decks, including private decks; filter by name, leader/base ID and format.                                                                             |
| `get_deck`      | `decks:read` | Read a deck by UUID using the main app's ownership, visibility and folder-sharing access rule. Return leader/base, format, description and separate main/sideboard/maybeboard quantities. |

Every connection requires `cards:read`. Deck tools additionally require
`decks:read` in **both** the token and the user's live consent. Existing card-only
connections keep working; calling a deck tool returns an insufficient-scope
challenge so the client can request fresh consent. The consent screen describes
private and shared deck access only when deck permission is requested. If a client
asks for both, users can approve card access only, including refresh support when
requested, without approving deck reads.
Preview cards are excluded from card discovery and details. Deck reads retain
unknown/preview IDs and quantities with `catalogAvailable: false` and
`missingCardIds`; agents must not invent their text.

## Collection ownership

Three tools require additional `collections:read` consent:

- `list_my_collections`: paginated owned lists, defaulting to normal collections;
  `type` can also select `wantlist`, `card-list`, or `all`.
- `get_card_ownership`: browse owned logical cards or filter up to 100 `cardIds`;
  retain each holding's collection, printing, foil, condition and language.
- `get_deck_missing_cards`: compare an accessible normal deck with the current
  user's collections; also requires `decks:read`.

Ownership defaults to normal collections marked `forDecks`. Set `forDecksOnly`
to false to include other normal collections, and optionally narrow with
`collectionIds` (all must be owned normal collections). Only positive `amount`
counts; secondary amounts, wantlists and card lists are excluded. Holdings never
include notes or prices. Unknown/preview IDs keep their saved quantities with
`catalogAvailable: false`. Reads use a consistent database snapshot.

Missing-card checks sum main and sideboard quantities by default and include
leaders/base. Select `boards` or disable `includeLeadersAndBase` explicitly to
change that. All printings/conditions/languages count by logical card ID; copies
are not reserved across other saved decks. Pool decks use their own limited
inventory and are rejected by this check. Results are inventory comparisons,
not deck-legality certification.

Both list tools return `total`, `limit` and `offset`; read all relevant pages
before treating an absent requested card as unowned. Pages cap at 100 logical
cards/lists and 1,000 printing rows; narrow the selection if printing/output
limits are exceeded. These tools do not change collections or wantlists.

Deploy the main app with the new consent scope, reapply `mcp/deploy/grants.sql`,
then deploy MCP. Existing clients registered before a scope was introduced may
need to reconnect with a new client registration to request it. The default
card-only grant is unchanged. No database migration is required for these reads.

## Deck creation and editing

Four tools require both `decks:read` and `decks:write` in the token and live consent:

- `create_deck`: create an owned normal deck with metadata and up to 500 card/board
  rows, private by default. Empty and unfinished decks are allowed.
- `duplicate_deck`: copy an accessible normal deck into the current user's
  account, private by default. Supply a new name and the source's revision.
  All three boards and saved IDs are preserved, including archived cards;
  private card notes, folder membership and import links are omitted.
- `update_deck`: patch an owned deck's name, description, format, leaders/base
  or visibility. Omitted fields are preserved; null clears a leader/base.
- `update_deck_cards`: atomically set absolute quantities for up to 100 unique
  card/board pairs. Zero removes a card, omitted pairs remain unchanged, and
  existing notes survive quantity changes. Supply both source and destination
  quantities together to move cards between boards.

`export_deck` needs only `decks:read` and accepts `native`, `json` or `text`.
Native export preserves logical card IDs, metadata and all three boards; pass
its metadata/cards to `create_deck` with a new request ID (omit the export's
`version`). JSON/text use the app's export conventions and omit maybeboard.
Exports report missing/preview IDs and omit private notes and folder/import
metadata. JSON includes only the author's public display name.

Read `get_deck` before editing or duplicating and pass its opaque `revision` as
`expectedRevision`. A conflict returns 409 without partial changes: read again,
reconcile, and submit a new UUID `requestId`. Every write requires a UUID
`requestId`; retries must reuse the same ID and identical input. Durable receipts
are isolated by user and client, and replay checks current ownership. A replay
returns the original result/revision even if the deck has since changed; read
again before making another edit. Receipts store IDs, revisions and change
summaries, without deck names, descriptions or notes.

Only owned normal decks can be edited, even when another user's deck is public
or shared. Limited/card-pool decks are excluded from these five tools. New cards
and leader/base selections use the merged official and active-preview catalog;
unknown saved IDs can be duplicated, exported or removed. Creates allow formats
1, 2, 5, 6, 7 and 8; a second leader requires Twin Suns (2). Quantities range from
0 to 1,000. These tools validate card types and bounds, not deck legality.

Creation and metadata edits maintain aspect/base metadata without resetting
favorites, comments or score. Changed decks bump `updatedAt` for list ordering
and price freshness. A legacy deck missing its metadata row must first be saved
in the main app, which coordinates counter repair. Open browser tabs may need a refresh to see agent edits;
MCP does not push frontend cache updates or generate thumbnail images.

Deploy the main app with `decks:write` consent support, reapply
`mcp/deploy/grants.sql`, then deploy MCP. The grants include the existing deck
insertion trigger's empty discussion/binding writes. These deck tools reuse the
existing mutation-receipt table and require no new migration or package upgrade.

## Sealed-pool assistance

`list_my_card_pools` and `get_card_pool` require `card-pools:read` consent.
Listing shows only your pools, with literal-name, set, type, status and visibility
filters; archived pools are excluded unless requested. Pages default to 10 and
cap at 25. Get accepts an owned or public/unlisted pool by ID, matching the app's
visibility rule, including archived pools when addressed directly.

A pool read returns the entire stored inventory, grouped by logical card ID with
quantities and exact physical `cardPoolNumbers`, plus full official/active-preview
card details. Leaders and bases remain in the inventory. Unknown IDs keep their
copies with null details and appear in `missingCardIds`. Separate `basicBaseOptions`
use the app's set-specific catalog and are not extra physical copies. Reads fail
above 1,000 physical cards or the shared output-size limit, without truncating
inventory. In-progress pools may be incomplete.

An agent can propose alternative builds using these reads; a physical copy may
appear only once within each build. These tools do not save pool decks or certify
event legality. Pool descriptions are capped at 4,000 characters with an explicit
truncation flag; owner IDs and other users' private pools are not returned.
Reapply the grant script and deploy main-app consent support before MCP. No new
migration is needed.

## Canvas authoring

All Canvas tools require `canvases:read` in both the token and current consent.
They operate on the caller's own canvases. Use `canvases:write` for creation,
edits and restores. Link management requires `canvases:publish`.

### Prepare and inspect

Call `get_canvas_authoring_guide` for layout conventions, aspect colors,
selection filters and a safe preview workflow.

- `list_my_canvases` lists private metadata. `get_canvas` returns the editable
  draft, stable IDs, revision, URL and link metadata without the secret URL.
  The draft includes off-page notes and slides hidden in Classic mode. Treat
  all text as user content. Pass `revision` to read a retained version.
- `prepare_canvas` creates an unsaved draft. Choose a blank, a template
  (`hand`, `sideboard`, `breakdown` or `combo`), an accessible `deckId`
  with `decks:read` or a `poolId` with `card-pools:read`. Templates accept
  normal decks or sample cards. `create_canvas` saves a private draft.
- `preview_canvas` returns a JPEG as MCP image content. Supply a saved
  `canvasId` and optional `revision`, or an unsaved `draft`. Choose
  `scope: "page"` with optional `pageId` or `scope: "everything"`.
  Results include IDs crossing the page edge and up to 20 largest overlaps
  per slide, measured as a percentage of the smaller bounding box. Grouped
  fans, spreads, cascades, rings and stacks have a separate overlap count.
  Check `issues` for font compression, inconsistent card or header sizes
  and poor contrast. Contrast estimates sample the rendered background
  behind each label. Treat these suggestions as visual checks. They never
  change a design automatically.
- `list_canvas_backgrounds` requires `images:read`. Use an owned `imageId`
  from that list. Attaching an upload in a new draft, replacement page or
  `background` operation also requires `images:read`. The image stays in
  the owner's upload library with no additional copy.

### Edit and verify

`preview_canvas_edit` accepts `canvasId`, `expectedRevision` and 1–100
ordered `operations`. Include `render: {}` for the first page, or set
`render` to a scope and page ID to see the proposed result. Set `compare`
to true for the original on the left and proposal on the right. The `review`
field covers the right-hand image. Correct issues
by previewing a revised batch against the same starting revision.
`update_canvas` commits the batch atomically. Omit `render` and `compare` on save.
Every write requires a fresh UUID `requestId`. Reuse it for identical
retries. After a conflict, read again, preview and use a new request ID.

Pages measure 1920 × 1080. Coordinates are centers in pixels and may lie
outside the page. Each placement has its own ID. Use `pageId` and an
array of object `ids` for multi-object commands. Most edits also accept a
`select` filter instead of IDs. `select_canvas_objects` resolves a filter
across the document, including inactive slides, or on one `pageId`.
Combine kind (including leader, base and group header), group name or UUID,
aspect, card ID, cost range, text or name, visibility and lock state. Filters
match all conditions and use the merged card catalog. For example, choose
`{"kind":"card","group":"Resources","cost":{"max":2}}`. Select Cunning
for yellow cards. Use explicit IDs for copying and duplication.

| Operation | Inputs and behavior |
| --- | --- |
| `addCard`, `addText` | Supply `cardId` and optional `variantId`, or `kind` (title, text, note) and `text`. Both accept a new UUID `id` and `position` with `x` and `y`. |
| `move`, `resize`, `rotate`, `setText` | Translate by `dx` and `dy`, scale around the selection center by `factor`, set absolute `degrees` or replace `text`. |
| `align`, `distribute` | Set `edge` to left, right, top, bottom, centerX or centerY, optionally `relativeTo` page. Distribute by `axis` x or y with an optional pixel `gap`. |
| `matchSize`, `matchFont` | Match a `referenceId` or the first selected item. Cards retain orientation. For a fixed font size supply `fontSize`. Use `kind` header for section labels. |
| `fit`, `center` | Use a `rect` with top-left `x`, `y`, `width` and `height`. Fit scales with optional `padding`. Center preserves size and defaults to the full page. Full groups include their header. |
| `flip`, `changeVariant`, `setCount` | Flip a two-sided leader, choose `variantId` for the same card or set `amount` and/or `showAmount`. |
| `layout`, `sort` | Choose a group `id` or select cards with `ids` across groups. Set `layout` with optional `gap` and `spread`. Sort once `by` cost, type, aspect, name or amount. Supply the temporary layout on sort if applicable. These actions create no folders or sort rules. |
| `lock`, `unlock` | Protect objects from accidental edits or explicitly unlock them before later operations. |
| `reorderPage`, `reorderLayers` | Use zero-based `index` after removing the selection. Layers run from back to front and move as a block. |
| `duplicatePage`, `duplicate`, `copyFromCanvas` | Duplicate a slide or selection, or copy `ids` from `sourceCanvasId`, `sourceRevision` and `sourcePageId` to `pageId`. Optionally set a destination `position` for objects. Copies receive stable new IDs across preview and save. Whole groups and internal arrow anchors follow the copies. |
| `background` | Replace `background` with ordered `aspects`, `grain` and optional `color` and `imageId`. Omit the image to clear it. Set `allPages` to apply the same background to every slide. |
| `title`, `type`, `putPage`, `putObject`, `putGroup` | Rename, switch between Classic and Presentation or supply complete native items. Use the corresponding `remove` operations for pages, objects and groups. |

### Synchronize a deck or pool

Regular imports made in the web editor and `prepare_canvas` record `page.source`.
The source remembers grouping, optional boards and imported object IDs.
Themed sample presentations represent selected cards and have no automatic
source binding.

1. Call `preview_canvas_sync` with `canvasId`, `expectedRevision` and
   `source` containing `pageId` and the linked `deckId` or `poolId`.
   Sync requires an existing link in `page.source`.
2. Review `changes` for additions, removals, transfers, counts and display
   settings. `visual: true` renders a side-by-side image. Matching placements
   keep their IDs, printings and positions. Physical copies match by number.
   A removed arrow target detaches in place. New cards use vacant slots,
   nearby space or the pasteboard if the page is full. Use a one-time `sort`
   after sync to change the order. Untracked objects
   stay independent. Move tracked cards back from other slides before sync.
3. Call `sync_canvas` with the same revision and source, the preview's
   `syncKey` and a fresh `requestId`. A stale preview returns a conflict.
   Both tools check current source access and require `decks:read` or
   `card-pools:read`. Live links use the same explicit confirmation as
   other writes. The deck or pool stays unchanged.

### Reuse a design

Save a private template using `save_canvas_template` with `canvasId`,
`revision`, `name` and `requestId`. The snapshot contains the entire
layout, including notes, and remains available if the original is deleted.
Backgrounds still depend on the owner's existing uploads.

Find its `snapshotId` with `list_canvas_templates`. Call `prepare_canvas_template`
with just that ID to inspect the original page, text and group IDs in `slots`.
Repeat with a new `title`, an optional `text` array of `{id,text}` replacements
and an optional `source` using the original page ID and a new deck or pool.
Imported sections refill automatically. For hand-built designs, map custom
groups using `source.slots`. Any mapped sections on a linked template
keep the remaining bindings intact. The response includes `changes` and
`omittedText` IDs for headers removed by the new source. Preview the
returned draft and pass it to
`create_canvas`. Each prepared copy has fresh IDs. Up to 100 templates
can be saved per owner.

### History, files and publishing

- `name_canvas_version` pins or renames a revision by number. Choose a
  `name` and supply `canvasId`, `revision` and `requestId`. Up to 50 named
  versions per canvas survive history rotation. Deleting the canvas removes
  them. `delete_canvas_snapshot` takes `snapshotId` and `requestId` and can
  remove a template or a named version. Unpinning an older version outside
  the automatic history permanently drops it.
- `fork_canvas` creates a private branch from any retained `revision`.
  Groups, source bindings and connectors receive fresh IDs. Links and
  history stay with the original.
- `list_canvas_versions` returns the current save, up to 25 recent saves
  and named versions. `compare_canvas_versions` compares `fromRevision` to
  `toRevision` (defaults to current) by stable ID, order and changed fields.
  Set `visual: {}` to compare the first visible pages or pass a scope,
  `pageId` and optional `toPageId` for a side-by-side comparison.
  `restore_canvas_version` takes `restoreRevision` and `expectedRevision`.
  It creates a new revision, maps migrated printings where possible and
  reports missing uploaded backgrounds. Unlock affected items first.
- `export_canvas` returns a private embedded MCP resource with PNG, WebP or
  PDF pixels. Use `page` for a single Full HD frame, `everything` to include
  off-page content around all visible slides, or `presentation` for a PDF
  with a page per visible slide. Attachments are limited to 24 MiB.
- `create_canvas_share` requires `expectedRevision`, an explicit scope and
  `mode` of `fixed` or `live`. It renders the saved content and returns a
  view-only URL. Anyone with that URL can see the published pixels.
  `get_canvas_share` retrieves the active URL. `revoke_canvas_share` uses `shareId`
  to revoke that exact link even after further saves. Revoke before replacing it.
- Fixed snapshots stay unchanged. For edits or restores with an active
  live link, review the scope in `get_canvas`, supply `publishLive: true` and
  `expectedShareId` and authorize both writing and publishing. The document
  and all new frames commit together. Rendering failures preserve the old
  version and the 100 MiB per-owner share limit applies across both apps.
  Revoke the link before removing or hiding its page.

For rollout, apply `0102_canvas` with the web database owner,
reapply `mcp/deploy/grants.sql`, verify the main application and deploy the
MCP image manually. Reconnect clients to approve the new scopes.

## Account access and usage

`get_my_mcp_access` works with default `cards:read` consent. It reports the
current client's ID, the account's public display name, supported resource scopes and
which are effective for this request, and the configured rolling one-minute
budget shared across all clients for that user. Effective permissions are the
intersection of token scopes and live consent; ownership, membership and resource
state checks still apply. Missing scopes require reconnection/approval, not an
account-role upgrade.

`get_my_mcp_usage` requires separate `usage:read` consent because it can expose
activity across clients. It defaults to the current client and the last seven
days; select `clients: "all"` to include all of your clients, and `days` from 1 to 90. Optional exact `tool` filtering and grouping by `tool`, `client`, or UTC `day`
are supported. Group pages cap at 100. Totals always cover the complete filtered
period, independent of pagination; each response uses one database snapshot.

Counts include admitted successful, failed and unfinished tool calls. Unfinished
means no final outcome was recorded, including interrupted requests. Discovery,
authentication/scope failures and rate-limit rejections are excluded. Both report
tools consume the normal rate budget, so the current report may appear unfinished
in its own totals; they cannot bypass an exhausted budget. Remaining capacity is
a snapshot, not reserved capacity. Deleted client IDs remain in historical usage.
Result counts have tool-specific units, and durations measure server execution;
these reports do not contain prompts, credentials, model token counts or costs.

Deploy the main app with the new consent description and reapply the usage-column
SELECT grants before MCP. These tools reuse the existing usage ledger without a
schema migration or package upgrade.

## Tool inputs and examples

Search requires a name/ID `query` or at least one filter. All filter groups combine
with AND. `query` and `text` require every supplied word; text covers card text,
rules, deploy box and epic action. `keywords`, `traits`, `cardTypes`, `arenas` and
`sets` each match any requested value. Labels are case-insensitive. Aspects use
canonical names: green=`Command`, blue=`Vigilance`, red=`Aggression`,
yellow=`Cunning`, white=`Heroism`, black=`Villainy`.
`aspectMatch` defaults to `all`, including repeated aspects; `any` matches one and
`exact` excludes additional aspects. Numeric `cost`, `power` and `hp` accept
inclusive `{min, max}` bounds and exclude cards without that stat. Sort by `name`
(default) or `cost`, ascending (default) or descending; missing costs sort last.
Search and deck listing default to `limit: 10`, cap it at 25, and allow `offset`
up to 10,000. Results include totals and SWUBASE links.

For “green cards with Ambush for my Qui-Gon deck”, an agent can:

1. Call `list_my_decks` with `{"query":"Qui-Gon"}` and select the intended deck.
2. Call `get_deck` with `{"deckId":"UUID_FROM_LIST"}` to read its actual leader,
   base and boards.
3. Call `search_cards` with
   `{"aspects":["Command"],"keywords":["Ambush"],"cardTypes":["Unit"],"cost":{"max":5},"sort":"cost","limit":25}`.
4. Call `get_cards` with `{"cardIds":["coruscant-guard","agent-kallus--seeking-the-rebels"]}`
   for exact candidates or deck references.

The search matches catalog keywords, including conditional keywords, and printed
costs. It does not decide deck legality, aspect penalties or whether an ability
will be active; the agent must reason from the returned text and deck context.

Deck-name `query` is a literal, case-insensitive substring. Optional
`leaderCardId` matches either leader, `baseCardId` matches the base, and `formatId`
uses SWUBASE's format IDs (for example Premier=1, Twin Suns=2, Eternal=6).
Listing sorts by latest update, then UUID; its owner comes from authentication,
not a tool argument. Foreign private decks and nonexistent IDs produce the same
error. Public/unlisted decks and decks shared through a link or the user's team
are readable by ID; revoking a folder share or team membership removes that
access on the next request. Listing does not discover other users' decks.

Normal deck boards 1/2/3 map to main/sideboard/maybeboard; zero quantities are
omitted. Limited/card-pool reads join physical card numbers within the deck's
own pool, aggregate duplicates and map `deck` to main and `pool`/`trash` to
sideboard, matching the app's location mapping. Official leaders/bases and the
selected leader/base IDs are omitted. Other unknown/preview IDs retain their
quantity and an unverified type; this can include unselected preview leaders or
bases that the app's merged preview catalog would hide. Agents must not treat
unclassified rows as confirmed units. Reads fail explicitly above 500
normal card rows or 1,000 physical pool cards rather than silently truncating.
Descriptions are capped at 4,000 characters with `descriptionTruncated`; card
notes, user identifiers and folder metadata are not returned. Collection and
deck-write tools are described above. Server-computed legality analysis is not
included in this version.

Login stays on the main application. The Better Auth MCP/OAuth provider uses
existing Google/GitHub accounts, signed consent requests, authorization codes and
PKCE S256. Clients discover the issuer and register dynamically. The provider
limits dynamic registration to five requests per IP per minute in
production. No automatic cleanup of abandoned client registrations is included;
review their retention with an owner/admin connection.
`cards:read`, `decks:read`, `decks:write`, `collections:read`, `card-pools:read`, `usage:read`, `articles:read`, `articles:write`,
`articles:publish`, `images:read`, `images:write`, `melee:read`,
`canvases:read`, `canvases:write`, `canvases:publish`, `tournaments:read`,
`decks:history`, `collections:write`, `prices:read`, `games:read`,
`teams:stats:read`, `replays:read` and optional `offline_access` are available.
Client-credentials grants are disabled. Dynamic registration preserves the full
supported capability set even when SDK clients submit only the initial card
scopes; user consent still determines which scopes tokens may use. See
[Better Auth registration scopes](https://better-auth.com/docs/plugins/oauth-provider#dynamic-client-registration-scopes). Dynamic client names are self-reported and shown with their client ID.
The initial authentication challenge requests `cards:read` and `offline_access`;
Additional permissions are requested when the corresponding tool is first called,
while preserving existing approved scopes. Both challenges include
`offline_access`, so discovery-driven
clients receive a refresh token. Access tokens last five minutes. The MCP service also checks the live user,
session, client, resource and consent on every request, so bans, expired/deleted
sessions, disabled clients and removed consent deny access immediately.

The MCP runtime creates its own Drizzle client over a PostgreSQL pool capped at
four connections. It reuses the main application's table definitions with the
restricted MCP database role, without importing the main application's connection
or auth configuration. Queries use Drizzle's typed builders; PostgreSQL SQL
fragments handle UTC timestamp expressions and the transactional per-user lock.

This uses Better Auth 1.7.7 on both sides, Drizzle 0.45.2, Zod 4.6.5 and the MCP
SDK 2.3.1. The SDK serves both 2025 and 2026 protocol formats in stateless mode.
The [Better Auth MCP documentation](https://better-auth.com/docs/plugins/mcp) and
[MCP server guide](https://modelcontextprotocol.io/docs/develop/build-server)
describe the underlying authorization and transport.

## Enabling connected operations on an existing installation

Before merging, confirm that GitHub Actions owns deployments and Coolify Auto
Deploy is off for MCP. Pause further pushes during rollout. A push changing
`mcp/deploy/grants.sql` holds the MCP request in Actions. Direct Coolify
triggers, later pushes and manual deployments can bypass that hold.

1. Reapply [the complete restricted grants](../mcp/deploy/grants.sql), including
   the Canvas grants, as the database owner. For this release the required tables
   already exist and the grants are additive. Apply them before merging. With
   the connection set to the intended SWUBase database, run
   `psql -X -v ON_ERROR_STOP=1 --single-transaction -f mcp/deploy/grants.sql`.
   Verify these reads as the restricted MCP login. Even an ordinary `get_deck`
   looks up a version ID. A successful health check alone cannot verify access.

   ```sql
   SELECT id, deck_id, version_number, metadata, saved_at, automatic, change_note FROM deck_version LIMIT 0;
   SELECT version_id, card_id, board, quantity FROM deck_version_card LIMIT 0;
   SELECT card_id, variant_id FROM card_standard_variant LIMIT 0;
   SELECT card_id, variant_id, source_type, updated_at, price, data FROM card_variant_price LIMIT 0;
   ```

   The role cannot read private card notes, game records or replay payloads,
   or write versions or collection rows. No new migration is needed.
2. Keep `MCP_RESOURCE_URL` identical in both runtimes. The MCP issuer must be the
   main app’s `BETTER_AUTH_URL` origin with `/api/auth` appended. Set a new random
   `MCP_OPERATIONS_SECRET` of at least 32 characters on both services using runtime
   secret storage. Generate it separately from Better Auth and database credentials.
   Share the same value across replicas. Never place it in a frontend variable,
   build argument, client configuration or tracked file.
3. Roll out the main app with consent support and the service route before MCP.
   Verify the new revision in Coolify and HTTP 200 from `/api/health/ready`.
   Check any other selected services in the [deployment plan](deployment.md).
   Allow HTTPS from MCP to `POST /api/mcp/operations` on that exact issuer origin.
   The main app authenticates the signed body and expiry, rechecks the live grant,
   runs only explicitly registered handlers and checks access again before returning
   a result. Browser cookies, browser origins and bearer headers are refused here.
   Keep the body and `x-mcp-operation` header out of proxy logs.
4. Run **Deploy changed services** manually on `main` for `mcp` only with
   **dry run** unchecked. MCP omits connected tools when its secret is absent or
   too short. These tools cover collection creation, previews and writes, version saves and note edits,
   game and team statistics and replay review. Private game sync via the shared
   manifest tools is unavailable in that mode. Direct reads and existing tools
   remain usable. A mismatched key fails closed. Rotation expires pending
   previews and cursors and changes the private workspace key. Sync the desired
   months into the new partition after rotation.
5. For staged availability set `MCP_DISABLED_TOOLS` on MCP to a comma-separated
   list of registered names, for example `save_deck_version,apply_collection_edit,analyze_replay`.
   An unknown name prevents startup. Verify `/tools.json` on the MCP host and
   the authenticated `tools/list`. The website snapshot represents the build.
   Check its release ID against the live directory. Test an existing client's
   `get_deck`, then try a price, a Canvas read and a connected read with consent.
   If a new permission returns `invalid_scope`, remove the old client registration
   in the AI app and add the server again. Signing in again with the same client
   ID keeps its original scope list. Resume pushes after verification.
   Native Crossfire review also requires the existing enabled Crossfire services
   and participant access. Companion imports remain usable independently.

## First production rollout

1. Pause the maintainer's scheduled sanitized export until its updated cleanup
   is deployed. It must remove OAuth credentials, signing keys, usage and mutation receipts from
   new backups; guards also support backups taken before MCP existed. Keep
   further production pushes paused until the migration handoff completes.
2. In the **existing main app**, add the runtime environment variable:

   ```dotenv
   MCP_RESOURCE_URL=https://mcp.swubase.com/mcp
   ```

   Keep its current `BETTER_AUTH_URL=https://swubase.com`, auth secret and provider
   credentials. Do not enable cross-subdomain cookies. Google/GitHub callbacks
   stay on the main app; no new provider callback for the MCP hostname is needed.

3. Deploy the main app after merging this branch. Migration `0089_mcp` adds the OAuth
   tables, usage ledger, retry receipts and two restricted row-lock/quota functions.
   It does not modify existing account tables, rewrite articles or upgrade Better
   Auth. Startup completes migrations before auth initialization and HTTP admission. Verify
   `Migration complete` and `Server running` in Coolify, then check
   `https://swubase.com/.well-known/oauth-authorization-server/api/auth` returns JSON
   with issuer `https://swubase.com/api/auth` and a registration endpoint.
4. Create a dedicated database login using an owner/admin `psql` connection to
   the **existing SWUBASE database**. Choose a generated password and enter it
   interactively; do not commit it:

   ```sql
   CREATE ROLE swubase_mcp LOGIN CONNECTION LIMIT 8;
   \password swubase_mcp
   \i mcp/deploy/grants.sql
   ```

   The grant script permits article draft/publication writes, history, image rows,
   Melee cache refreshes, retry receipts and metering, plus collection ownership reads
   and normal deck writes. It cannot read session tokens, OAuth secrets, signing keys,
   email addresses, card notes or collection prices. Album metadata is readable for
   article widgets. Card-pool content is SELECT-only. Deck writes cannot change
   ownership, delete decks or update favorites/comment counters;
   folder/team columns are restricted to those needed for access checks.
   The service verifies Canvas ownership and supplies the authenticated owner
   ID to functions for share storage and link lookup. There is no direct SELECT
   on token or image columns. Other functions lock user and quota rows and
   initialize default quotas.
   MCP has no permission to update auth records or storage allowances. No schema ownership or migration rights
   are required. Apply the script using a checkout containing this branch, or
   copy its SQL into your administrator session. `DBNAME` is a built-in psql
   variable for the connected database.

   Drizzle includes defaulted ledger fields in its insert statement, so the script
   grants INSERT permission for each current usage column. SELECT and UPDATE stay
   limited to the columns needed by MCP. If the MCP role already exists, reapply
   `mcp/deploy/grants.sql` before deploying this version. Creator claim support
   additionally requires the main-app claim migrations first; the role receives
   SELECT on `creator_claimed_deck.deck_id` so creator article publication and
   validation can preserve explicit links to unlisted decks.

## Coolify application

Create a **new Git-backed Application** in the same project/server and private
network as PostgreSQL. Use this repository and `main`; leave the existing backend
as its own application. Set:

| Setting                        | Value                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------- |
| Build pack                     | Dockerfile                                                                              |
| Base directory                 | `/`                                                                                     |
| Dockerfile location            | `/Dockerfile.mcp`                                                                       |
| Container port / Ports Exposes | `3210`                                                                                  |
| Domains                        | `https://mcp.swubase.com:3210`                                                          |
| Health check                   | Use the image's built-in Bun health check; leave Coolify's separate HTTP check disabled |
| Persistent volumes             | None                                                                                    |

The port in Coolify's domain selects the **container** port; public clients use
HTTPS on 443. Route the whole hostname, including both well-known discovery
paths. Do not add a `/mcp` path prefix or strip paths. See
[Coolify domains and target ports](https://coolify.io/docs/core/networking/domains).

Add these **runtime** variables, with the database URL using the private database
hostname and the new role's URL-encoded password:

```dotenv
DATABASE_URL=postgresql://swubase_mcp:YOUR_URL_ENCODED_PASSWORD@YOUR_PRIVATE_DB_HOST:5432/YOUR_DATABASE
MCP_RESOURCE_URL=https://mcp.swubase.com/mcp
MCP_AUTH_ISSUER=https://swubase.com/api/auth
MCP_HOST=0.0.0.0
MCP_PORT=3210
MCP_CALLS_PER_MINUTE=60
```

The image defaults to `0.0.0.0:3210`; setting the values explicitly makes the
Coolify configuration visible. The service needs outbound HTTPS to the main
app's JWKS endpoint, the connected operations route when enabled, and `images.swubase.com`, plus private PostgreSQL access. It needs no Better Auth secret,
Google/GitHub credentials, frontend build variables or public host-port mapping.
For image uploads, also supply the existing image-storage runtime variables
`R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, with access to the
`swu-images/user-files/` objects. Image browsing and article editing work without
these credentials; uploads report storage unavailable. The image pipeline uses
the same public `images.swubase.com` URLs and quotas as the main app.
Native MCP clients do not need `MCP_ALLOWED_ORIGINS`. For a browser-based client,
add its exact HTTPS origin to that comma-separated variable. Wildcards are refused.

## Cloudflare DNS and TLS

1. In the `swubase.com` zone, add an **A** record named **`mcp`** pointing to the
   public IP of the server running Coolify's proxy. Add AAAA only if that server
   also accepts IPv6. Initially use **DNS only** while checking the origin route
   and certificate. If the deployment uses Cloudflare Tunnel instead of a public
   IP, add this hostname to the existing tunnel and route it to the Coolify proxy.
2. Save the HTTPS domain in Coolify and deploy. Allow inbound 80/443 to its proxy
   so automatic certificate issuance can complete.
3. You may then enable Cloudflare proxying. Use **Full (strict)** with a valid
   origin certificate; keep both browser-to-Cloudflare and Cloudflare-to-origin
   connections encrypted. See [Cloudflare Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/).
4. Ensure cache rules bypass `mcp.swubase.com`, and exclude this API hostname from
   interactive browser challenges or Cloudflare Access login pages. Preserve
   Authorization headers and the app's OAuth error responses. The main app's
   `/api/auth/*` and authorization-server discovery route must also remain usable
   by MCP clients. The API sets `Cache-Control: no-store`.

Verify the public discovery document and an unauthenticated request:

```bash
curl -i https://mcp.swubase.com/.well-known/oauth-protected-resource/mcp
curl -i -X POST https://mcp.swubase.com/mcp \
  -H 'Content-Type: application/json' -d '{}'
```

Expect JSON metadata naming the main-app issuer, then HTTP **401** with a
`WWW-Authenticate` header pointing to that metadata. A 404 at `/` or a 405 for an
authenticated GET `/mcp` is normal: this is an API, and it keeps no HTTP sessions.
Connect an OAuth-capable agent to `https://mcp.swubase.com/mcp`, sign in, approve
access, and call `search_cards` with `{"query":"Darth Vader","limit":5}`.
Native clients registering HTTP loopback callbacks should send
`application_type: "native"` and a loopback IP redirect URI.

## GitHub deployment wiring

Add Actions secret **`COOLIFY_WEBHOOK_MCP`** with this new application's
authenticated deployment webhook. Use the existing `COOLIFY_TOKEN`; keep
`COOLIFY_DEPLOY_ENABLED` as the deployment switch. Disable the new application's
Coolify Auto Deploy if GitHub Actions owns deployments, as described in
[deployment.md](deployment.md).

`Dockerfile.mcp*` selects MCP. Most `mcp/` changes select only MCP. Shared handlers, schemas and helpers imported by the main app also select the main service. Root dependencies, shared contracts,
auth, database schema and catalog changes also select MCP, as do the shared
deck-access, metadata/export, card-pool conversion, creator, catalog, Melee, moderation and image
services copied into the MCP image. The Canvas scene, card image helpers,
deck image style and Canvas storage helpers trigger both services. The
`renderMcp.tsx` browser entry point triggers only MCP.
The image build imports the database and app modules to catch missing runtime files.
The workflow offers a
manual `mcp` selection. Migration pushes hold **both MCP and Crossfire** until the
main app's migrations are verified. Crossfire uses the existing protected
approval job; MCP is omitted from the automatic deployment matrix and requires
a manual run for service `mcp` after verification. Re-running the push retains
the MCP hold. Changes to `mcp/deploy/grants.sql` also hold MCP.
Follow the [existing installation steps](#enabling-connected-operations-on-an-existing-installation)
to verify the restricted role and main app before the manual run.
A separate `Check MCP` workflow runs the
focused typecheck, unit tests, deployment selection tests and a Docker image build with an import smoke test without database or production credentials.
OAuth, reconnect challenges, revocation, collection/deck privacy, write retries
and conflicts, folder-sharing access and database grants are covered by the
opt-in local database integration tests, which CI skips. The maintainer is selected
for sanitizer changes; re-enable its schedule after migrations and its deployment
finish.

## Tool results and errors

Successful calls return the tool's data in `structuredContent` and the same data
as JSON in text content. Result fields, links and usage counts are defined by
each tool; the transport does not infer them from property names.

Execution failures return `isError: true`, a readable text message, and
`structuredContent` containing `code`, `status`, `message` and `retryable`.
`status` describes the tool failure; it does not change a successful MCP
transport response into an HTTP error.

| Code                                  | Status   | Client action                                                                        |
| ------------------------------------- | -------- | ------------------------------------------------------------------------------------ |
| `invalid_request`, `validation_error` | 400      | Correct the input; validation errors include up to ten `issues` with paths/messages. |
| `unauthenticated`, `forbidden`        | 401, 403 | Reconnect or obtain access.                                                          |
| `not_found`                           | 404      | Check the ID and access; private and nonexistent resources share this response.      |
| `conflict`                            | 409      | Reread and reconcile content/ownership revisions or request-ID reuse.                |
| `too_large`                           | 413      | Reduce input/output size or resolve the reported storage quota limit.                |
| `rate_limited`                        | 429      | Wait before retrying; admission denials include `retryAfterSeconds: 60`.             |
| `timeout`, `unavailable`              | 408, 5xx | Retry later with backoff.                                                            |

Only rate limits, timeouts and temporary service failures have `retryable: true`.
For article mutations, retries must keep the same `requestId` and arguments;
after reconciling a conflict, use a new ID. An unavailable response can follow a
committed write if recording usage failed. Unexpected exceptions return a generic
message and are not included in logs or responses.

Authentication/scope challenges still use HTTP status and `WWW-Authenticate`.
Malformed protocol requests and input rejected by the MCP SDK retain its error
format; clients must also handle failures without our structured error fields.

## Usage and revocation

`mcp_tool_usage` stores user ID, registered client ID, tool, start time, outcome,
result count and duration. It records admitted, validated tool executions,
including empty searches and failures. Counts mean returned cards for card tools,
returned summaries for list tools, physical cards for `get_card_pool`, groups for
`get_my_mcp_usage`, and one for `get_deck`/`get_my_mcp_access`. Authentication failures, discovery,
validation failures and rate-limit denials are not tool executions. Browser and
server telemetry omit OAuth pages, API requests and their signed query strings. Admission is
limited per user across clients/replicas (60 per minute by default); it is not a
billing system. Queries, arguments, tokens and headers are never stored.

Inspect usage through an **owner/admin database connection**:

```sql
SELECT u.display_name, t.user_id, t.client_id, t.tool, count(*) AS calls,
       count(*) FILTER (WHERE t.outcome = 'success') AS successful,
       sum(t.result_count) AS results_returned, sum(t.duration_ms) AS total_ms
FROM mcp_tool_usage t JOIN "user" u ON u.id = t.user_id
WHERE t.started_at >= now() - interval '30 days'
GROUP BY u.display_name, t.user_id, t.client_id, t.tool
ORDER BY calls DESC;
```

A `started` row means execution was admitted but did not finish recording, for
example because the process stopped. Account deletion cascades usage deletion.
No retention job or dashboard is included; keep an operational retention policy
and remove old rows with the database owner when appropriate. Contributor dumps
always clear the whole ledger, OAuth records and signing keys, regardless of opt-in.

The provider's authenticated `/api/auth/oauth2/delete-consent` endpoint removes
consent, which immediately denies MCP access. It does **not** invalidate existing
refresh tokens: approving the same client again can make those tokens usable
again. For a permanent disconnect, an operator must remove both consent and
refresh tokens for that user/client using an owner/admin connection:

```sql
BEGIN;
DELETE FROM oauth_refresh_token WHERE user_id = 'USER_ID' AND client_id = 'CLIENT_ID';
DELETE FROM oauth_consent WHERE user_id = 'USER_ID' AND client_id = 'CLIENT_ID';
COMMIT;
```

Alternatively, disable the `oauth_client` to deny all its users. There is no
connected-apps management UI in this first version. Logging out or ending the
granting SWUBASE session also stops access. Revoking only a refresh token prevents
future refresh; an already issued JWT can survive for its remaining five-minute
lifetime while its session and consent remain live.

## Adding or changing tools

[The registry](../mcp/tools/registry.ts) combines direct tools with narrowly
scoped operations defined in `mcp/owner/` and `mcp/deck-analysis.ts`.
Use `bindOperation` to bind a connected handler on the main app. Keep shared
imports in [deployment selection](../scripts/deploy/services.mjs) and the
selective MCP image consistent. Rebuild the public directory after changes.
Each `defineTool` declaration supplies its name, strict input schema, scopes,
annotations, typed execution handler and explicit result-count function. Declare
argument-dependent permissions through `additionalScopes`; both OAuth challenges
and execution checks use that function with validated input and defaults. Invalid
arguments cannot execute a handler. Ownership and membership checks remain in
the domain services.

The registry derives `McpToolName`, registers tools with the SDK, and supplies
request-size limits (350 KB by default, 550 KB for Canvas drafts and edits, 14 MB for image uploads). Handler output
types are retained through metering and result serialization; only the SDK
boundary erases them to its generic structured-content type. Add any editor or
public links in the relevant handler and update the compatibility/integration
tests when intentionally changing the public contract.

## Local development and validation

Canvas previews, exports and share publication require Chromium. The MCP
Docker image includes Chromium and fonts. For local MCP and integration
tests, run `bunx playwright install chromium` or set `MCP_CHROMIUM_PATH`
to a working Chromium executable. Rendering uses the shared Canvas scene,
fetches approved image assets in the host process and gives Chromium no
database or storage credentials. The renderer permits two concurrent jobs,
each with a 90-second deadline.

Bootstrap a worktree using the supported worktree tools. Set
`MCP_RESOURCE_URL=http://localhost:3210/mcp` in that worktree's development `.env`
and `MCP_AUTH_ISSUER` to the worktree's exact **public frontend origin** plus
`/api/auth` (see `swubase-worktree-dev status`). The frontend proxy must serve
`/.well-known/oauth-authorization-server/api/auth` as well as `/api/auth`; the
development Vite configuration includes this route. Start the existing app with
`scripts/worktree-dev/swubase-worktree-dev up`, then start MCP separately:

```bash
bun --env-file=.env --env-file=.env.worktree run mcp:start
bun run mcp:check
SWUBASE_MCP_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree test mcp/oauth.db.test.ts
SWUBASE_MCP_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree test $(find mcp -name '*.db.test.ts' ! -name oauth.db.test.ts ! -name sanitization.db.test.ts)
SWUBASE_MCP_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree test mcp/sanitization.db.test.ts
SWUBASE_MCP_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/scripts/mcp-auth-smoke.ts
node --test scripts/deploy/*.test.mjs
docker build -f Dockerfile.mcp -t swubase-mcp:local-check .
bun run --cwd frontend build
bun frontend/tests/mcp-guide.browser.ts
bun frontend/tests/mcp-workspace.browser.ts
```

The DB integration test refuses a non-loopback or non-worktree database, uses
synthetic users and local HTTP servers, exercises the actual auth configuration,
and removes its fixtures. The sanitizer test executes the real cleanup and
privacy assertions in a transaction that always rolls back; run it separately
from the OAuth tests and browser check. The browser check uses the running app,
real signed login/consent requests and a synthetic session. It verifies initial
load, refresh, social sign-in initiation, card-only versus deck consent, reduced approval for scope-less clients, approval/denial and the agent's PKCE
exchange without completing a real Google login, and removes its fixtures.
Keep each simultaneous worktree's MCP port and resource
URL distinct; the worktree launcher does not allocate or start MCP. Apply migrations
with the development/owner connection; use the restricted role only for the MCP
runtime. When generating auth schema, enable `MCP_RESOURCE_URL` explicitly and
reconcile the output with SWUBASE's custom auth fields and enum/indexes.
