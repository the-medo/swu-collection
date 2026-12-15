---
name: swubase-official-card-import
description: Fetch, stage, merge, validate, and publish new or corrected official SWU cards, variants, playable sets, images, and derived default-variant data.
---

# SWUBASE official card import

Use this skill only for deliberate official-catalog ingestion. Always load
`swubase-card-catalog` first. This workflow reads a live upstream API, writes
ignored staging files and tracked catalog data, can upload public R2 objects,
and can mutate PostgreSQL derived data.

New official cards are generated into tracked static JSON, not inserted into a
PostgreSQL card table. Database work in this workflow is only for dependent
projections/references.

An official-card or set import includes publishing its reviewed card images to
R2 and verifying that the public image URLs work. The import request authorizes
that upload; do not ask for separate confirmation. Skip publication only when
the user explicitly requests a dry run, staging-only work, or no uploads. If
credentials or upload failures block publication, report the import as
incomplete rather than silently handing off a catalog with missing images.

## Before fetching

For a new playable set, add and review its `SwuSet` value in `types/enums.ts`
and complete metadata/rotation membership in `lib/swu-resources/set-info.ts`.
Check `types/Format.ts` and `lib/swu-resources/card-pool-info.ts`; update limited
support, latest-set UI defaults, logos, or statistics presets only when the new
set should actually affect them. Verify the upstream set and expected count.

The official card database uses string set and printing IDs.
`lib/swu-resources/lib/officialApi.ts` resolves codes and known legacy expansion
numbers against the English filters. Check its label overrides and promo list
when onboarding a set. The importer requests all printings and pages through
leaders, bases and other cards separately. Counts include alternate printings.

`processCard.ts` resolves saved card IDs using printing IDs, UID aliases and
the title/subtitle slug. `processVariantWithoutImages.ts` reuses saved printing
identities. New image names derive from `variantFilename.ts`. Check set codes,
numbers, names and foil pairing before publishing. A printing's `swuId` is a
legacy number when available or a string for a new printing. `processPrintings.ts`
uses `setInfo.sortValue` to choose the newest recognized playable set.

If `lib/swu-resources/output/` exists, inspect it first. It is ignored,
persistent staging; the merger and image uploader consume every applicable file
there. Do not delete or mix another developer's staged output. Establish the
exact known set of staged card JSON and images before continuing.

## Ingestion sequence

1. Use explicit `--key=value` arguments. For a small staging check, run
   `bun lib/swu-resources/raw-data-parser.ts --expansions=ash --limit=1`
   with the intended set code, legacy number or official set ID. Omit
   `--limit` to stage the full selection. `--start` is one-based. Both count
   logical cards across requested sets, including skipped cards. A single
   logical card can have printings across many sets. Run one parser at a time.
   API and image requests share a per-process queue with a two-second gap.
2. Use `--skipExisting=false` to refresh completed staged JSON. By default
   the parser skips completed files under `output/cards` and retries failures
   or incomplete cards. PNGs can be reused for unchanged source URLs. Inspect
   `lib/swu-resources/output/parsed`, `output/cards`, PNGs, WebPs, logs, counts,
   orientation and missing images. Confirm the playable set for each promo.
3. Review UID aliases including leading zeros and any changes to gameplay
   fields. Check for missing or collapsed aspects and omitted upgrade bonuses,
   especially on new cards, pilots and upgrades. Compare symbols with the
   printed card. For example, HMW 104 and 231 show the unique symbol where
   the API labels it Cunning. Confirm leader costs, reverse faces and rulings.
   Check that bases and leader fronts are upright in the generated WebPs.
   The CDN can supply a sideways PNG for a horizontal card. Existing scalar
   UIDs are normalized to arrays when merging a refreshed card.
4. Transient API and CDN failures retry up to three times with at least five
   seconds between attempts. A Retry-After delay longer than five minutes stops
   the import. Wait until the requested time before resuming. Failed
   cards are written to `output/logs/failed-cards.json` and fail that run.
   A bounded run may leave earlier failures in this log. Inspect and resolve
   them before publication. A failed refresh can leave older staged files.
5. Review the staged WebP set and run
   `bun lib/swu-resources/upload-images.ts` before merging, unless the user
   explicitly excluded publication. The uploader writes every file in
   `output/images/webp` to bucket `swu-images` under `cards/`, overwrites
   existing same-key objects, and has no dry run. Confirm that the directory
   contains only the reviewed images for this import. Use the configured
   `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in the upload
   process without printing them or copying them into tracked files or a
   worktree's persistent environment. Confirm that the success count matches
   the reviewed file count and that no uploads failed. Verify representative
   new front/back images at `https://images.swubase.com/cards/<filename>` and
   in the app without local image interception.
6. Only after reviewing every staged card file and completing image publication
   (unless explicitly excluded), run
   `bun lib/swu-resources/card-merger.ts`. It rewrites the tracked
   `server/db/json/card-list.json`, merges all staged cards, unions old/new
   `cardUid` values, and deliberately restores old variants missing upstream.
7. Review the catalog delta by changed card and variant IDs rather than only a
   raw multi-megabyte JSON diff. Unexpected additions, retained stale variants,
   renames, or number changes need an explicit decision.
8. `bun lib/swu-resources/variant-checker.ts --set=ash` is read-only, but replace
   the example set and remember the script currently checks only the hard-coded
   `Hyperspace Foil` variant. It is a diagnostic, not complete validation.

Finish the import with image publication, local merge, semantic review, and
validation. Production deployment and database changes remain separate actions.

## Optional application/database rollout — explicit authorization required

1. Deploy/restart production only when requested so the static import and
   startup-time official version change.
2. After adding cards or changing default variants, run
   `bun server/crons/update-card-standard-variants.ts` only when an intended
   database update was requested. It upserts projections but does not remove
   obsolete rows.
3. The Admin Variant Checker reports current `collection_card` and
   `card_variant_price` references only; it is not proof that history, standard
   variants, user/browser overrides, or future reference tables are clean. An
   ID deletion/replacement requires a broader reference audit and explicit
   cleanup.
4. If an official card overlaps a preview, run
   `bun server/lib/cards/previewCardMigration.ts` report-only first. Use
   `--apply` only with separate authorization for the intended database.

## Critical hazards

- The parser requires `--expansions=...`. Use `--help` to inspect options
  without contacting the website. A custom `--urlfile` supplies only the
  list template, with `{expansionId}` replaced by the official string set ID.
- The merger and uploader exit non-zero on failure, but still inspect their
  output and counts. The variant checker can log important failures without
  reliably returning a failing exit code.
- The merger does not remove absent upstream cards and restores absent old
  variants. Deletion or replacement therefore needs explicit migration work.
- The parser validates upstream API responses with Zod. The merger reads
  staged and tracked JSON without runtime validation. Verify saved IDs,
  variant keys, image paths and UID arrays in the merged data.
- Image upload and the standard-variant cron are external mutations, not
  validation commands. A local PostgreSQL container does not isolate R2 or
  Sentry traffic.

Load `swubase-preview-cards` for preview reconciliation,
`swubase-karabast-integration` for UID mappings, and `swubase-cron-jobs` when
changing the default-variant job itself.

## Validation

Finish with `git diff --check`, inspect ignored/generated state as well as Git
status, and validate the exact changed catalog entries using the card-catalog
skill. Run the frontend build, preview payload tests, and Karabast resolver
tests when relevant. Smoke card search, deck input, collection set/number input,
card detail, and export for representative new cards. Never upload images or
run a production-connected cron merely to prove a code change builds.
