# Preparing SWUBASE decks for Crossfire

The private [deck reader](../../server/lib/crossfire/readDeckInput.ts) reads
SWUBASE deck metadata and contents in one repeatable-read transaction. Its caller
must provide the authenticated session's user ID and a
[preview-aware catalog](../../server/lib/crossfire/catalog.ts). The API resolves
official identities and active previews at admission. A new deck can use an
active [SKY preview](sky-cards.md) when its exact ID is implemented in the
selected bundle. The reader takes an injected Drizzle database and does not
import the main application or read credentials.

Private decks are readable by their owner. Public/unlisted decks are readable by
an authenticated caller with the ID; unlisted access does not imply discovery.
Missing and inaccessible decks both return `null`, with no card details. Limited
decks additionally require consistent ownership/pool metadata and visibility in
`card_pool_decks`; one stale public metadata record cannot expose a private deck.
No special administrator bypass is added.

| Source                       | Mainboard       | Inactive cards                     | Omitted                                  |
| ---------------------------- | --------------- | ---------------------------------- | ---------------------------------------- |
| Normal `deck_card` rows      | Board 1         | Board 2 sideboard                  | Zero quantities and board 3              |
| Limited physical pool copies | Location `deck` | Location `pool`, stored as reserve | Location `trash`; leader/base slot cards |

Limited copies are resolved against their own pool and aggregated by logical
card ID. An unresolved non-trash physical reference is an error, not a silently
shorter deck. Pool reserve is never treated as a constructed sideboard. Neither
model mutates the source deck or relies on its `updatedAt` timestamp.

[prepareDeckSnapshot](../../play/admission/decks.ts) validates the resulting input
against the explicitly selected Crossfire format and pinned card bundle.
`core-practice` requires one implemented leader, one base and 6–120
implemented non-token main-deck cards. Data Vault raises that minimum to sixteen.
The upper limit stays 120. Admission rejects missing or unknown identities,
unsupported main cards, invalid roles/quantities, a second leader and other
requested gameplay formats. Premier, Limited, rotation, ban-list and
card-specific construction legality are outside the scope of practice matches.
The source SWUBASE format is retained as metadata and does not silently select a
rules implementation.

A successful snapshot is detached and recursively frozen. It includes canonical
mainboard/sideboard/reserve rows, executable pins, the merged catalog's identity
and type hash, and a private content hash. Equivalent reordered/split rows share
a hash. Source deck IDs are excluded from that content identity. The snapshot
stores used identities and types in `cardIdentities` so decoding can recover
an admitted deck after a preview is retired or renamed. The card bundle pins
mechanical behavior. Subsequent deck edits leave the snapshot unchanged.

In [best-of-three matches](matches.md), sideboarding stays within the frozen
pool. Inactive cards have a separate unsupported-card report and must pass
validation before joining the main deck. Unsupported reserve cards do not
prevent playing an otherwise supported limited main deck. The source deck ID, complete lists and
hashes are private admission data and must not appear in opponent lobby metadata,
viewer projections or contributor dumps.

The [lobby service](lobbies.md) now persists these snapshots with accepted seats
and atomically creates the initial game when both players join. The private
[connection service](connections.md) issues and redeems admission tickets;
[HTTP admission](http-admission.md) exposes lobby operations and ticket issuance
when enabled. The [game worker](worker.md) accepts the ticket over WebSocket.

The local integration suite (`bun run play:storage:test` with an explicit local
`CROSSFIRE_TEST_DATABASE_URL`) covers private/public/unlisted access, normal and
limited storage, both limited visibility copies, dangling physical references,
zero/maybeboard/trash exclusions, unsupported cards/formats and stable snapshots
through source edits and preview retirement. The [stored SKY deck test](../../play/integration/deck-admission.test.ts)
checks admission under both 1.5 and 1.6. Run the suite against an isolated
worktree database with the local worker stopped, since the metrics tests
also exercise offline detection. Restore the app with
`scripts/worktree-dev/swubase-worktree-dev up` after testing.
