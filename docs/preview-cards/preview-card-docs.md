# Preview Cards

Preview cards are temporary, admin-managed SWU cards for spoiler season. They let users search, deckbuild, save decks, and export decks with cards that are not in the official generated card list yet.

The key rule is:

- Official cards stay in the generated `server/db/json/card-list.json`.
- Preview cards live in the database as JSON payloads.
- Runtime consumers usually see one merged card list: active preview cards plus official cards, with official cards winning on `cardId` collisions.

## Data Model

Preview rows are stored in the `preview_card` table, defined in
`server/db/schema/preview_card.ts` and created by
`drizzle/0054_pink_jack_power.sql`.

Columns:

- `id`: UUID primary key.
- `card_id`: internal SWUBase card slug, unique and indexed.
- `status`: `active`, `migrated`, or `archived`; defaults to `active`.
- `official_card_id`: filled when a preview row is migrated to an official card.
- `payload`: JSONB card payload.
- `created_at` / `updated_at`: timestamps; `updated_at` is indexed and drives preview cache versioning.

The JSON payload is shaped like `CardDataWithVariants<CardListVariants>`, with preview extensions:

- `preview: true`
- `previewStatus: "active"`
- `karabast_id?: string`
- `karabast_id_to_swubase_id?: string`
- variants may also contain `preview: true`

`cardId` is the internal SWUBase slug, usually derived with `transformToId(payload.name)`. It is not `SET_###`. Set/card-number data belongs on the default/Standard variant.

Karabast metadata has two directions:

- `karabast_id` is outbound metadata. SWUBase uses it when exporting a preview card to Karabast.
- `karabast_id_to_swubase_id` is inbound metadata. SWUBase uses it when Karabast sends a temporary preview ID back in game results and that ID should resolve to this preview card's SWUBase `cardId`.

Preview payload validation lives in `server/lib/cards/previewCardPayload.ts`. It requires a usable `cardId` or `name`, at least one variant, known `SwuSet` values from `setInfo`, matching variant keys/`variantId`s, and the normal card-list fields that the UI expects. `cardNo: 0` is allowed for early spoilers where the printed number is unreadable.

Because sets are still compile-time data, a brand-new set must be added to `types/enums.ts` and `lib/swu-resources/set-info.ts` before admins can publish preview cards from that set.

## Backend Flow

`server/lib/cards/cardListProvider.ts` is the central runtime provider.

It exposes:

- `getOfficialCardList()` and `getOfficialCardListVersion()`
- `getPreviewCardList()` and `getPreviewCardListVersion()`
- `getMergedCardList()`
- `getCardFromMergedList(cardId)`
- `invalidatePreviewCardCache()`

The official list is the existing static import from `server/db/lists.ts`. The preview list is loaded from `preview_card` on first access, cached in memory, and invalidated after admin create/update/archive/migrate actions. Only `active` rows are exposed publicly. Invalid active rows are skipped during public cache loading, logged, and surfaced in the admin table as validation errors.

Merge precedence is intentional:

```ts
{ ...previewCards, ...officialCards }
```

This means official data replaces preview data as soon as the official card list contains the same `cardId`.

The official version is the SHA-256 digest of the normalized official JSON, prefixed with `sha256-`. Compare it by equality. An unchanged catalog keeps its version across restarts. The preview version comes from the newest `updated_at` among preview rows, or `1970-01-01T00:00:00.000Z` when there are no rows.

## `/api/cards`

The browser sends its stored versions to `POST /api/cards`. The response has separate official and preview sections and uses `Cache-Control: no-store`.

```json
{
  "officialLastUpdated": "...",
  "previewLastUpdated": "..."
}
```

Response:

```json
{
  "official": {
    "needsUpdate": false,
    "lastUpdated": "..."
  },
  "preview": {
    "needsUpdate": true,
    "lastUpdated": "...",
    "cards": {}
  },
  "karabast_unimplemented": {}
}
```

Each section includes `cards` only when that section is stale. The legacy `lastUpdated` request field still maps to the official version. An empty request object still returns both sections in full.

### Public official download

Vite embeds the official filename, version and fetch integrity metadata in the app. When the browser needs that catalog it requests `GET /api/cards/official/<version>.json.gz` without credentials and includes the optional `officialAssetVersion` in the concurrent POST. If either the stored or requested version matches, the POST omits the official payload. Otherwise it sends the current official cards inline, including during a deployment with mixed app and server versions.

Only the exact current filename serves public, immutable JSON. The server compresses the snapshot once and serves gzip to clients that accept it. Cloudflare [caches the GZ extension by default](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/). Unknown versions return a non-cacheable 404. Keep previews, Karabast flags, card discussions and the POST outside this shared cache.

After deploying, repeat a GET of the same versioned URL through Cloudflare and check for `CF-Cache-Status: HIT`. A catalog change creates a new URL automatically. Rebuild the app and restart the backend together after changing static data.

## Backend Consumers

Preview cards are not only frontend data. Server paths that need card metadata use the merged provider:

- `/api/deck/:id/json` loads `getMergedCardList()` before building public JSON exports.
- `server/lib/decks/deckExport.ts` formats preview cards with `karabast_id` first, then `SET_###`, then the internal `cardId` fallback.
- `server/lib/decks/updateDeckInformation.ts` uses merged cards for preview leaders and bases.
- `server/lib/decks/generateDeckThumbnail.ts` uses merged cards for leader/base images.
- `server/routes/card-pools/_id/cards/put.ts` validates custom card-pool card IDs against the merged list.
- `server/routes/collection/_id/import/post.ts` validates imported collection `cardId`/`variantId` pairs against the merged list.

`server/db/lists.ts` remains official-only. Use the provider when preview cards should participate.

## Admin API and UI

Admin routes live under `server/routes/admin/preview-cards` and all require `requireAdmin`.

Endpoints:

- `GET /api/admin/preview-cards`: list all rows and return the JSON template.
- `POST /api/admin/preview-cards`: create a row.
- `PATCH /api/admin/preview-cards/:id`: update `cardId`, `status`, `officialCardId`, or payload.
- `DELETE /api/admin/preview-cards/:id`: archive the row by setting `status = "archived"`.
- `POST /api/admin/preview-cards/archive-active`: archive every currently active preview row.
- `POST /api/admin/preview-cards/import`: fetch and map one externally defined card into the preview payload template, including R2 image ingestion.
- `POST /api/admin/preview-cards/:id/image`: upload an image to R2.
- `POST /api/admin/preview-cards/:id/migrate`: migrate saved references to an official card.

The admin page is the `Preview Cards` tab in `frontend/src/components/app/admin/PreviewCardsPage.tsx`.

The editing surface is a JSON textarea prefilled from `createPreviewCardPayloadTemplate()`. The frontend parses JSON before sending it, then the server performs full Zod validation. The page also has row selection, duplicate, status, `cardId`, `officialCardId`, archive, migrate, image upload, and `CardImage` preview controls.

The external import surface accepts a card URL and a private, pasted JSON definition. Definitions are used for the import request but are not persisted server-side. They declare a source URL template, an HTTP request, named value mappings, a partial preview payload template, and optional front/back image URL templates. Expressions support response-field selection, URL variables, string interpolation, constants, array wrapping, named mappings, and the allowlisted `lowercase`, `uppercase`, `integer`, `stripPairedTags`, and `cardId` transforms. Array wrapping omits null and blank-string entries. The import-only `cardId` transform trims leading and trailing hyphens while preserving separators inside the ID. An explicitly blank subtitle is omitted; when the definition renders its name as `Title, `, that trailing empty-subtitle delimiter is also removed. This is deliberately declarative and cannot execute code.

When the admin clicks Import, the definition text is saved only in that
browser's origin-scoped local storage under
`swubase:admin:preview-cards:import-definition` and restored on the next visit.
The source URL is not persisted, and unavailable browser storage does not block
an import.

When an imported definition leaves Karabast metadata empty, SWUBASE prefills
`karabast_id` as `SET_###` from the imported variant and derives
`karabast_id_to_swubase_id` from the title and subtitle using Karabast's current
mock-card convention: join the two parts with `#`, normalize accents, lowercase,
remove punctuation and underscores, replace whitespace with hyphens, and append
`-id`. Explicit non-empty values from the definition take precedence. The
derived inbound value is a convenience for current preview cards and should be
checked if Karabast assigns an exceptional or official ID.

External requests accept public HTTPS destinations only. Loopback, private, link-local, metadata-style, and non-HTTPS destinations are rejected; redirects are revalidated, and response time and size are bounded. Imported images must be PNG, JPEG, or WebP, are resized and converted to WebP, then uploaded under `cards/preview/`. Image upload happens during import, before the admin reviews and explicitly saves the returned preview payload, so abandoning an import may leave unreferenced image objects.

Image upload accepts PNG/JPEG/WebP, converts to WebP, stores under `cards/preview/...` in R2, and returns the relative `preview/...webp` path plus orientation. The UI injects that path into the textarea, but the preview row is not updated until the admin saves the JSON.

Successful preview mutations invalidate the admin query and the `['cardList']` React Query cache. Migration also invalidates deck, card-pool, and collection query families because saved references may have been rewritten.

## Frontend Flow

Frontend card-list caching is split in `frontend/src/dexie/cardList.ts`:

- `official-card-list`
- `official-card-list-version`
- `preview-card-list`
- `preview-card-list-version`

`frontend/src/api/lists/loadCardList.ts` checks both sections, retries the original POST without the asset hint if the download or integrity check fails, and keeps the stored copies available offline. Dexie reads and writes payloads with their versions in transactions. A current official cache needs only the live POST.

`frontend/src/api/lists/useCardList.ts` merges previews and official cards in memory, applies the live Karabast flags, and rebuilds the existing derived data.

- `cardIds`
- `cardsByCardNo`
- `cardsByCardType`
- `allTraits`
- `allKeywords`
- `allVariants`

`allTraits`, `allKeywords`, and `allVariants` remain `Set<string>` values for fast lookup.

Most screens automatically see preview cards because they already consume `useCardList()`. Preview badges are currently shown in advanced search results, card detail, deck input results, and deck card layouts. Deck and export areas also show warnings when preview cards are present.

Collections and card pools consume preview cards where they already use the merged card list. There is no separate preview-card collection UI; preview-card pricing should be expected to be missing until official pricing data exists.

## Exports and Karabast

Deck JSON export uses this ID priority:

1. For preview cards, `karabast_id` when present.
2. The default variant's `SET_###` value when `cardNo > 0`.
3. The internal SWUBase `cardId` as a last fallback.

Text export uses card names from the merged card list.

Frontend export menus and deck pages use `frontend/src/lib/cards/previewCardWarnings.ts` to warn when a deck contains preview cards, when Karabast IDs will be used, when provisional set/card numbers are used, or when a preview card has no reliable export ID.

Karabast still needs to know the preview card on its side. `karabast_id` only helps SWUBase export the ID Karabast expects.

Karabast game-result imports resolve inbound IDs separately. For `game_result.leader_card_id`, `game_result.base_card_key`, `game_result.opponent_leader_card_id`, `game_result.opponent_base_card_key`, and `cardMetrics` keys, SWUBase resolves IDs in this order:

1. Official `cardUid` lookup.
2. Active preview cards whose `karabast_id_to_swubase_id` matches the inbound Karabast ID.
3. The trimmed inbound Karabast ID as fallback.

Null, missing, or whitespace-only inbound IDs are dropped before this resolution order runs. Base fields still use SWUBase's special base keys, so an inbound preview mapping to a basic base card can resolve to values like `Vigilance` when the target column expects a base key. If duplicate active preview mappings exist, SWUBase logs a warning and uses the lexicographically lowest SWUBase `cardId` as the deterministic winner. Migrated and archived preview cards do not participate in inbound mapping.

Separately from card-ID resolution, Karabast lobby-match deduplication automatically checks legacy raw-ID lookup aliases. This lets game results processed before `karabast_id_to_swubase_id` existed resolve to the same match IDs without admin action.

## Migration to Official Cards

When official data arrives, the preferred path is that the official `cardId` matches the preview `cardId`. In that case, official data wins automatically in the merged list, and migration mainly marks the preview row as `migrated`.

When the IDs differ, admins use the migrate action with the official `cardId`. `server/lib/cards/previewCardMigration.ts` performs the migration transaction:

- rewrites `deck.leaderCardId1`, `deck.leaderCardId2`, and `deck.baseCardId`
- merges `deck_card` rows by deck/card/board
- updates `card_pool_cards.cardId`
- rewrites comma-separated `card_pools.leaders`
- updates Canvas card and printing references on every slide, preserving individual
  placement IDs and arrow targets, and advances affected document revisions
- migrates `collection_card.cardId` and maps preview variant IDs to official variant IDs
- marks the preview row as `migrated` and stores `officialCardId`

If a player has unsaved Canvas edits when the migration runs, their next
save reports a revision conflict. **Save as copy** uses the migrated preview
row and the same printing map to recover the draft with official references.
Unsupported document versions are skipped without rewriting their contents.

Variant mapping prefers matching `variantName`. If no match is found, the variant is mapped to the official default variant when one exists. That fallback applies to all unmatched preview variants, not only the preview default variant; the original preview variant ID is kept only when there is no official default variant.

After the transaction, affected deck information is refreshed best-effort with `updateDeckInformation()`. A failure there is logged but does not roll back the reference migration.

Migration does not rewrite card links in saved comment documents. Comment saves
validate links against the official and active-preview catalog, so archiving a
preview or migrating it to a different card ID requires authors to replace its
link with an available card before saving further comment edits. See
[posts and discussions](../posts.md).

The same file also contains a reconciliation runner. Without `--apply`, it reports active preview rows that match official cards by `cardId` or default variant `set + cardNo`; with `--apply`, it migrates matched rows.

## Operating Checklist

1. Add the upcoming set to `SwuSet` and `setInfo` before publishing previews for it.
2. Open Admin -> Preview Cards and start from the generated JSON template.
3. Fill the card payload, including `karabast_id` when SWUBase needs to export Karabast's temporary preview ID.
4. Fill `karabast_id_to_swubase_id` when Karabast sends a temporary preview ID in game-result data that does not resolve through official `cardUid`; this usually shows up as raw/unrecognized Karabast IDs in imported game-result rows.
5. Upload images if needed, then save the JSON after the returned paths are injected.
6. Verify the card appears in search/deckbuilder and that deck export warnings make sense.
7. When official data lands, migrate the preview row to the official card.
8. Check the admin table for validation errors after card-list type or set metadata changes.
