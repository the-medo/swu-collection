# Nightly card batch prices

## What a batch price buys

Price one copy of every displayed member of a named gallery batch from one official set. Keep a separate daily series for Cardmarket (EUR) and TCGplayer (USD). Use each source's existing headline price. Cardmarket uses its low price. TCGplayer prefers market price, followed by mid, low, high, then direct low. These are merchandise subtotals before shipping. [Cardmarket pairing](../server/lib/card-prices/pair-cardmarket-prices-to-database.ts) · [TCGplayer pairing](../server/lib/card-prices/pair-tcgplayer-prices-to-database.ts)

The shared implementation lives in `shared/lib/setCardBatches.ts`. It defines the gallery categories, treatments, labels, URL defaults and membership rules. `getSetCardBatch(printings, set, shortcut, treatment?)` resolves one named group. `getSetCardBatches(printings, set)` enumerates all 12 valid selections for a set, including empty selections. The gallery consumes those objects directly. [Shared batches](../shared/lib/setCardBatches.ts) · [Set gallery](../frontend/src/components/app/cards/CardHome/SetGallery.tsx)

Each batch has an ID derived from its canonical set, category and treatment. Display names can change independently. For Homeworlds, the group on `/cards/sets/hmw?csCategory=prestige&csVariant=standard-prestige` resolves as follows.

| Batch ID | Display name | Members in this catalog |
| --- | --- | ---: |
| `set:hmw:prestige:standard-prestige` | Homeworlds — Prestige · Standard Prestige | 48 |
| `set:hmw:prestige:foil-prestige` | Homeworlds — Prestige · Foil Prestige | 48 |
| `set:hmw:prestige:serialized-prestige` | Homeworlds — Prestige · Serialized Prestige | 48 |
| `set:hmw:leaders:showcase` | Homeworlds — Showcases · Showcase | 18 |

Category participates in the ID because `set:hmw:all:standard` and `set:hmw:leaders:standard` contain different cards. The legacy `showcases` shortcut resolves to `leaders:showcase`. Invalid category/treatment combinations use the existing gallery defaults before the ID is built. Keep persisted IDs stable when renaming labels. A deliberate change to a group's meaning requires a new key or an explicit history migration.

Resolve membership from `variant.set` and the shared treatment rules. Prestige batches keep distinct variants of the same card, including Serialized Prestige colour editions. All-cards and leader batches retain the gallery's deduplication by logical card. Membership includes matching token printings currently displayed by the gallery, such as Token Unit and Force Token. Those members participate in pricing and coverage. The nightly worker skips empty batches. Some cataloged Foil Prestiges have `hasFoil = false`, so exact treatment matching is important. [Shared selection rules](../shared/lib/setCardBatches.ts)

The shared resolver accepts a caller-supplied catalog. The browser uses its merged card list, and the pricing worker uses `server/db/lists.ts` for official cards. A preview-only gallery will display a price-history empty state until official quotes are available. If browser membership differs from a stored snapshot, the display must identify the snapshot's coverage. [Frontend catalog](../frontend/src/api/lists/useCardList.ts) · [Official catalog](../server/db/lists.ts)

Publish the sum of positive prices and the count priced. For example, in the November 11, 2026 sanitized data, the stored SEC Foil Prestige quotes sum to **€204.93 for 42/43** on Cardmarket and **$183.67 for 43/43** on TCGplayer. Label the former a partial subtotal. A batch with zero priced members has a null subtotal. Both importers can store zero when the source lacks a price. [Existing price-history convention](../frontend/src/components/app/cards/CardDetail/cardPriceHistorySeries.ts)

## Published card groups

Published editorial groups use the same pricing pipeline and table. `shared/lib/cardGroupBatches.ts` defines `group:<uuid>:nonfoil` and `group:<uuid>:foil`, with display names derived from the group's current title. Renaming or reordering a group keeps its identity and history. Each eligible saved variant ID counts once. Group membership uses the merged catalog on both the server and browser, while quote lookup remains official-only. Eligible preview cards and unresolved IDs remain unpriced members in coverage. Known foil-only/non-foil-only printings are excluded from the incompatible finish batch. Shared finish resolution respects treatment names, explicit flags and separately named foil siblings. Other promo printings without finish metadata can use explicitly labelled normal/foil provider quotes, but cannot use the dedicated-foil fallback.

Each import reads currently published groups and computes each nonempty finish alongside set batches, in the same atomic source/day replacement. No new cron or migration is needed for groups. The physical table keeps its existing `set_batch_price_daily` name and unrestricted text IDs. Historical snapshots survive later group edits; group membership hashes serialize sorted `[variantId, finish]` tuples, including unresolved members. Membership changes break chart lines and trigger the existing coverage warning.

`GET /api/card-groups/:id/prices?finish=nonfoil|foil&sourceType=cardmarket|tcgplayer&days=93` uses the common history response and validates current publication before reading any history. Unpublished/deleted groups return 404 even when older snapshots exist. Group gallery URLs use `cgFinish=foil` (default non-foil, falling back to the available finish when necessary). Impossible finishes are omitted from the selector and URL selections are normalized. The selector controls the batch chart; per-card price badges retain their existing current-price semantics. The chart shares styling, coverage, expansion, and responsive card flow with set galleries. Group history query keys share the `card-groups` prefix so admin mutations invalidate them.

## PostgreSQL schema

Keep the named presets in shared TypeScript and derive their members from the official catalog on each run. A new set then picks up the applicable batches automatically. The existing `card_group` stores editorially selected variant IDs. The existing `entity_price` stores one current value per UUID and source. A batch history needs a date in its key and coverage for each observation. [Card groups](../server/db/schema/card_group.ts) · [Entity prices](../server/db/schema/entity_price.ts)

```sql
CREATE TABLE set_batch_price_daily (
  batch_id text NOT NULL,
  membership_hash text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('cardmarket', 'tcgplayer')),
  price_day date NOT NULL,
  member_count integer NOT NULL CHECK (member_count > 0),
  priced_count integer NOT NULL CHECK (priced_count BETWEEN 0 AND member_count),
  subtotal numeric(16, 2),
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, source_type, price_day),
  CHECK ((priced_count = 0 AND subtotal IS NULL) OR
         (priced_count > 0 AND subtotal IS NOT NULL AND subtotal > 0))
);
```

`batch_id` is the canonical shared ID, such as `set:hmw:prestige:standard-prestige`. Save one row per batch, marketplace and UTC data day. Cardmarket and TCGplayer each produce their own observation, in EUR and USD respectively. A successful rerun atomically replaces that source/day's rows. The same primary key supports both a latest-price lookup and a chart query ordered by date. Derive missing count as `member_count - priced_count` and currency from the source. `membership_hash` identifies the members included in that observation, allowing the chart to identify membership changes even when the member count stays equal. [Source currencies](../types/CardPrices.ts)

The source import jobs call a shared recomputation service immediately after pairing succeeds. Each pairer returns its successfully processed quotes and the imported guide's UTC data date. The recomputation uses that exact quote set to calculate all batch totals for that source. This gives the aggregation a complete input from a single import, including clear missing-price coverage. [Cardmarket pairing](../server/lib/card-prices/pair-cardmarket-prices-to-database.ts) · [TCGplayer pairing](../server/lib/card-prices/pair-tcgplayer-prices-to-database.ts)

The batch table is the chart's source. Its observations remain readable as the underlying individual card prices change.

The worker and browser share `shared/lib/setBatchMembership.ts`. For each member, serialize `[card.cardId, variant.variantId, batch.variant]` with `JSON.stringify`. Sort those strings using JavaScript's default `.sort()` order, serialize the resulting string array with `JSON.stringify`, encode it as UTF-8 and compute SHA-256 as lowercase hexadecimal. Both the worker and browser use this helper, with a fixed golden test vector. The hash uses the displayed members before quote lookup, so price availability and provider aliases do not change it.

## Implemented pipeline

1. The source cron obtains a per-source PostgreSQL advisory lock on a reserved connection. An overlapping run skips before any fetching or pairing.
2. The fetcher downloads a complete guide and returns its UTC data day. Cardmarket uses the guide's `createdAt`; TCGplayer captures the UTC day once at the start of the download. Cardmarket preserves both regular and foil fields. TCGplayer retains every subtype and only caches a versioned combined file after all groups succeed. Legacy single-price objects remain available to existing consumers but are not used to calculate batch prices.
3. Pairing updates current card prices and individual-card history in a transaction, then returns the exact successfully paired sample with explicit normal/foil quotes. Unlabeled or conflicting TCGplayer finishes count as missing. A dedicated foil product with only one unambiguous Normal quote may use it only when every mapping confirms foil; this covers SEC Weekly Play Foil products labelled Normal. The reverse fallback is forbidden: a non-foil batch never borrows a Foil-only quote. Dedicated Cardmarket foil products can use regular fields when foil fields contain no quotes; products mapped to both finishes cannot use this fallback.
4. `recomputeBatchPrices` enumerates nonempty set batches from the official catalog and both finishes for published card groups, sums positive prices using integer cents, and writes decimal strings. It tries the displayed variant first, then aliases with the same card ID, official SWU ID, printing set, collector number and requested treatment/finish. Each displayed member counts once. Missing and zero quotes count as unpriced.
5. All observations for a source/data day are replaced in one transaction. A transaction-scoped lock also serializes direct calls to the recomputation service. A failed write preserves the previous observations. Reruns update existing dates and remove obsolete batches for that date. No historical observations are synthesized from current prices.
6. The cron logs its source, data day, total batches, complete batches, partial batches and unpriced batches. It marks Sentry successful only after the snapshot commits, flushes monitoring before exit, and exits nonzero on failure. TCGplayer uses its own monitor slug.

Existing individual-card prices retain their established selection rules: the last TCGplayer subtype in provider order, and Cardmarket's legacy regular/foil bucket selection. Finish-specific matching applies to the batch observations.

The public `GET /api/set/:set/prices` endpoint accepts `csCategory`, `csVariant`, `sourceType` and `days` (1–93, default 93). It uses the same canonical selection defaults as the gallery and returns `{ data: { batchId, name, sourceType, currency, startDay, endDay, points } }`. Points are ordered by UTC data day and include subtotal, coverage, membership hash and computation time. Missing dates are omitted, and the frontend renders gaps.

The gallery panel uses a query key containing batch ID, marketplace and date window. Selecting Standard Prestige, Foil Prestige or Serialized Prestige loads its own series. The chart shows Cardmarket (EUR, left axis) and TCGplayer (USD, right axis) together, using the same colours, solid lines and tooltip styling as individual-card price history. Colour squares beside the marketplace totals identify the plotted lines without a duplicate legend; a square stays hidden when its marketplace has no line. The compact panel occupies two card columns and one row beside portrait cards, or two rows when all cards beside it are landscape leaders/bases. The row span follows the neighboring cards at each grid breakpoint. Its plot fills the available height, and cards use the full width below it. When both histories are empty or fail without cached data, the panel keeps its natural height. On mobile the panel occupies one full row. Its expand control fills the gallery width in a single row while retaining at least the current compact plot height; switching batches resets the panel to compact view. Available marketplaces have currency axes with the same rounded numeric range and compact tick labels; values remain in their native currencies without exchange-rate conversion. Each marketplace shows its name and latest total on one compact line. A coverage warning appears only when some members lack a price; last-recorded dates are in the “About these prices” popover, and the tooltip retains per-point coverage. Missing samples and membership changes break only the affected marketplace’s line. A browser membership change marks the info button with a warning and names the affected marketplaces in its accessible label and popover. Loading, failed requests, retries, empty history and stale cached history have independent marketplace states so available history remains visible.

## Scheduling and rollout

The main app applies `drizzle/0100_dapper_stark_industries.sql` through its normal startup migration runner before serving requests. Confirm `Migration complete` and `Server running` in the deployed app logs before running the new jobs or backfill. Keep the existing price-import schedules in Coolify; batch recomputation is part of these commands, so it needs no separate scheduled task:

| Reference UTC schedule | Command | Monitor |
| --- | --- | --- |
| `0 4 * * *` | `bun server/crons/fetch-cardmarket-pricing.ts` | `cron-fetch-and-pair-cardmarket-pricing` |
| `0 21 * * *` | `bun server/crons/fetch-tcgplayer-pricing.ts` | `cron-fetch-and-pair-tcgplayer-pricing` |

Existing Coolify tasks retain their current schedules; the table gives reference UTC times, not verified deployment settings. Check the actual schedule and timezone of each task in Coolify, and match its Sentry monitor to those settings. This implementation does not change deployed schedules. Jobs need the existing database and price-import R2 configuration. Running either command manually follows the same lock, pairing and snapshot path. A delayed Cardmarket guide retains its original data day. Nightly jobs collect new history; the one-time backfill below reconstructs older totals from archived quotes.

No new environment variables are introduced. Before merging, verify that the job environment has `DATABASE_URL`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. The R2 credentials must allow reading and writing price archives in `swu-images`; the backfill itself only reads archives. Monitoring continues to use the existing optional `SENTRY_BACKEND_DSN` and `ENVIRONMENT`. Verify or create the `cron-fetch-and-pair-tcgplayer-pricing` monitor using the actual TCGplayer task schedule and timezone. Also check `cron-fetch-and-pair-cardmarket-pricing` against the Cardmarket task: this PR corrects TCGplayer's previous use of the Cardmarket monitor slug, so it will stop receiving TCGplayer check-ins.

This PR includes a migration, so follow the existing [deployment migration handoff](deployment.md#migration-handoff): after the main app migration is verified, approve the held Crossfire deployment and manually deploy MCP. This feature does not introduce new GitHub deployment variables or secrets. Run the historical backfill below after migration, then verify both marketplace histories and their coverage in a set gallery and a published group.

## One-time historical backfill

Run `bun run prices:backfill` from the repository root in an environment configured with the intended `DATABASE_URL` and existing `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Only read access to price archives in `swu-images` is needed. The default is a dry run for both marketplaces over the last **30 completed UTC days**, ending yesterday. Add `--apply` to insert missing observations:

```bash
# Inspect the available historical data and proposed inserts.
bun run prices:backfill
# Fill missing daily totals; existing rows and their timestamps remain unchanged.
bun run prices:backfill --apply
# Optional bounded window and marketplace selection.
bun run prices:backfill --days 30 --end-date 2026-12-11 --source cardmarket --apply
```

The script covers all nonempty set batches and both eligible finishes of currently published editorial groups. It uses the current catalog, provider mappings and group membership for every requested date, so these points describe **historical prices for today's membership**, not a reconstruction of past group edits or publication dates. Normal/foil selection, aliases, coverage and exact-cent totals use the same functions as nightly imports. Current individual-card prices and their history are never changed.

Cardmarket reads `card-prices/cardmarket/raw/YYYY-MM-DD.json` and checks its `createdAt` against the requested UTC day. TCGplayer reads the complete `card-prices/tcgplayer/v2/YYYY-MM-DD.json` when present; older dates are reconstructed from `card-prices/tcgplayer/raw/groups/YYYY-MM-DD.json` and every listed group's `card-prices/tcgplayer/raw/<groupId>-YYYY-MM-DD.json`. The older combined single-subtype files and individual-card history cannot reliably distinguish finishes and are never used as fallbacks. The script does not fetch today's provider prices or upload to R2.

A missing archive skips that source/day and leaves a chart gap. Incomplete TCGplayer group archives cannot produce a partial import. Malformed files and unsuccessful provider payloads are also skipped and reported, so later dates and the other marketplace can still be filled. After processing the window, any invalid archive produces exit **1**, otherwise missing archives produce exit **2**; complete runs and successful no-op reruns exit **0**. Storage/access failures and database errors stop the run immediately with exit **1**. Read failures name the archive key. Each processed day reports inserts (or proposed inserts), preserved rows and complete/partial/unpriced coverage. Already committed days survive later errors, and rerunning fills only missing rows. Backfill writes share the nightly job's source/day transaction lock and primary key, making overlapping runs safe.

`--days` accepts 1–93, `--end-date` must precede today UTC, and `--source` accepts `all`, `cardmarket` or `tcgplayer`. For an isolated worktree or offline validation, use a local directory containing the same archive keys rather than R2:

```bash
bun --env-file=.env --env-file=.env.worktree scripts/backfill-batch-prices.ts --archive-dir /path/to/archives
```

This also defaults to a dry run; `--apply` is required to write to the configured local database. No migration or new scheduled job is needed for the backfill.

## Validation

The local migration was checked and applied against this worktree's isolated database. Focused tests pass, along with frontend lint/build and the live browser acceptance check (desktop and mobile). A read-only check of the public SEC Weekly Play guide confirms 20/20 foil members priced with the single-finish fallback. Independent Claude review and a focused follow-up were completed; the reported implementation findings were corrected. The full repository typecheck still reports unrelated existing errors; no changed-file errors remain with the frontend router types loaded. Focused tests cover exact cents, finish separation, HMW Prestige membership, alias-only mappings (TWI Padawan Starfighter and SHD Hunting Nexu), reprints, empty and partial batches, source import failure/retry, UTC data dates, hash stability, same-day replacement, transaction rollback, source locks, API validation and chart gaps. Run:

```bash
bun test shared/lib/cardGroupBatches.test.ts shared/lib/setCardBatches.test.ts shared/lib/setBatchMembership.test.ts server/lib/card-prices/setBatchPricing.test.ts server/lib/card-prices/priceImports.test.ts server/lib/card-prices/backfillBatchPrices.test.ts server/routes/card-groups/prices.test.ts server/routes/admin/card-groups/router.test.ts server/lib/cards/previewCardPayload.test.ts frontend/src/components/app/cards/CardHome/setBatchPriceSeries.test.ts
SET_BATCH_PRICE_DB_TEST=1 bun --env-file=.env.worktree test server/lib/card-prices/setBatchPrices.db.test.ts server/lib/card-prices/priceCrons.db.test.ts server/lib/card-prices/backfillBatchPrices.db.test.ts
bunx drizzle-kit check --config=drizzle.config.ts
bun --env-file=.env.worktree run db-migrate
bun run --cwd frontend build
SET_BATCH_PRICE_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/set-batch-prices.browser.ts
SET_BATCH_PRICE_BROWSER_TEST=1 bun --env-file=.env --env-file=.env.worktree frontend/tests/group-batch-prices.browser.ts
```

Database tests require a loopback worktree database, use reserved fixture dates, and restore temporary provider mappings. Backfill CLI tests use March 2001 dates, verify dry-run/apply/error exit codes and concurrent reruns, and fingerprint individual-card prices/history and unrelated batch rows to check that they remain unchanged. The acceptance check is to open `/cards/sets/hmw?csCategory=prestige&csVariant=standard-prestige`, switch to Foil Prestige, and verify for both marketplaces that gallery membership, canonical API ID and chart series follow the selection.

A provider-data follow-up remains for A Lawless Time Weekly Play C-3PO #13: its reviewed TCGplayer mapping points to foil product `686245`; the corresponding Normal product is `686244`, and foil #33 is unmapped. This change leaves those conflicting/missing mappings unpriced in batch totals. Correcting provider mappings is separate from the schema and pricing deployment.

Relevant repository skills: `swubase-card-catalog`, `swubase-preview-cards`, `swubase-frontend-components`, `swubase-frontend-routing`, `swubase-database-migrations`, `swubase-cron-jobs`, `swubase-backend-endpoints`, `swubase-frontend-api`, `swubase-validation` and `swubase-change-review`.
