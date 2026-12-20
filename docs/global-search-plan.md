# Global search implementation plan

Players should be able to open a known card, find an event by city, look up a nickname across events, or narrow public decks by performance and contents. All entry points work signed out.

## Delivery sequence

1. **Public search contract and PostgreSQL queries.** Validate short, literal queries and structured filters through a shared schema. Return bounded groups with deterministic order and a next-page indicator. Search event titles, country names/codes and available city and venue metadata. Keep public profiles separate from Melee names in imported standings. Use PostgreSQL indexes for common substring lookups. Relevant skills are `swubase-architecture`, `swubase-backend-endpoints`, `swubase-auth-permissions`, `swubase-database-migrations` and `swubase-tournament-imports`.
2. **Deck discovery.** Combine tournament, nickname, date, placement, format, leader, base and card filters. Use only public decks. Check actual deck contents, including Limited, and skip empty tournament placeholders in deck results. Preserve standings even when no list was published. Follow `swubase-decks` and `swubase-card-catalog`.
3. **Quick search.** Put a trigger below the desktop brand, keep it in the collapsed sidebar and add a mobile header button. Support Ctrl/Command+K outside editors. Offer recent searches, grouped keyboard navigation, category shortcuts and links to full results. Keep card suggestions local and leave card-only pickers unchanged. Follow `swubase-frontend-components`, `swubase-browser-storage` and `swubase-frontend-api`.
4. **Advanced search.** Give /search shareable filters, category navigation, ordering and pagination. Reuse the card database for full card filtering. Link from all tournaments, an event, public decks and the decks tab of a card. Use `swubase-frontend-routing` for route ownership and `swubase-documentation` for this plan.
5. **Verify.** Use an isolated worktree, migration checks, fixture tests, a frontend build, focused lint, and desktop/mobile browser checks. Inspect the diff and run an independent read-only review. Follow `swubase-worktree-dev`, `swubase-development-data`, `swubase-validation` and `swubase-change-review`.

## Acceptance cases

- Searching Prague shows tournaments ahead of the many imported deck titles that repeat the city. Users can narrow to Top 8, select a main-deck card, and share the URL.
- `PQ Prague` and `RC Prague` narrow the results by tournament type. `São Paulo` and `Sao Paulo` find the same events, even when the words appear in a different order.
- A Melee name leads to the events recorded under that spelling. Show the best public finish per event, attendance, the win–loss–draw record when available and a link with leader and base art for a published deck. Different people may use the same name. Never infer a verified identity or merge a nickname with a SWUBase account.
- Private and unlisted decks, maybeboard entries, zero quantities and unused pool cards do not appear in public deck discovery. Only display names are searchable for profiles.
- Select leaders and bases through the shared dialogs. Use the existing card search command to add up to 20 exact card filters. A deck must meet every minimum and maximum on the specified boards. Exclusions default to zero allowed copies. Different cards titled Luke Skywalker remain independent.
- In Decks, type GNK. Enter searches deck titles by default. Picking GNK Power Droid searches deck contents by card ID and preserves the other rules. Quick search offers the same shortcut.
- Share a deck query with GNK Power Droid and HK-47 required and Luke Skywalker, Jedi Knight excluded. Refresh, change one card's board or quantity, then remove a single filter above the results with the mobile filter panel collapsed. Existing single-card links still load.
- Opening a card preserves the current page. Full results survive refresh, browser back and mobile navigation. Clearing filters resets pagination.
- Sorting or paging preserves pending edits. Only applying the filters changes the query used for results. The chosen sort order survives applying the edits.
- Ctrl/Command+K shows up to five recent terms with their categories. Choosing an entry restores the term and category for editing. A user can remove an entry or clear the list. Only searches submitted or selected in quick search or on the search page are recorded. The browser keeps separate local lists for each account and guests. Search still works with storage disabled.

Database text searches require two characters. They match all words as case-insensitive substrings, ignoring common Latin accents. Percent signs and underscores are literal. A tournament query can combine a type abbreviation, title, venue, city and country. Exact nickname links preserve the spelling in imported standings. Single-character queries can still find cards locally. Two-character deck suggestions favor recent matches while users type. The full page ranks exact titles and prefixes first. Alias reconciliation, inferred venue data and typo correction are separate decisions. The discovery and scope assessment used `swubase-product-discovery` and `swubase-task-discovery`.

## Deck query behavior

The route stores card filters in the `cards` array. The GET request serializes that array as JSON. Each entry has a card ID and optional board, copy threshold and exclusion flag. The threshold is inclusive for required cards. For excluded cards it is the first disallowed count, one more than the maximum shown in the UI.

PostgreSQL intersects the requirements. Exclusions that allow zero copies on the same board share an existence check. For long lists the database can use the deck index to check an individual candidate. Quantity checks sum copies per deck for a single card. Limited decks use their physical cards in the deck. Searches with card filters disable JIT compilation and set a five-second statement timeout inside their own transaction. Other searches keep the connection's usual settings.

## Verification and rollout

Run these checks in an isolated worktree with its database migrated and the app running. The browser test uses historical results from the sanitized snapshot.

```bash
SEARCH_DB_TEST=1 bun --env-file=.env.worktree test server/routes/search.db.test.ts
GLOBAL_SEARCH_BROWSER_TEST=1 bun --env-file=.env.worktree frontend/tests/global-search.browser.ts
bun run --cwd frontend build
```

Migration `0103_global_search` enables `pg_trgm` and builds indexes on decks and tournament entries. Migration `0104_search_accents` replaces the two text indexes with indexes on the normalized deck title and Melee nickname. It uses PostgreSQL's built-in Unicode normalization. Confirm the database uses UTF-8 and the migration role can enable `pg_trgm` before deployment.

The app runs both pending migrations in one transaction at startup. Dropping the old indexes takes an exclusive table lock that can block reads and writes to `deck` and `tournament_deck` until commit. Schedule a quiet window and check for long-running transactions first. In a PostgreSQL 16 rehearsal with 80,389 sanitized deck rows and 64,801 tournament entries, both migrations together took 2.67–2.92 seconds across three runs. Actual duration depends on data, load and lock waits.
