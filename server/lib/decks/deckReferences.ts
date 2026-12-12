import { groupRows } from './groupRows.ts';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../db';
import { deck } from '../../db/schema/deck.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckVersion } from '../../db/schema/deck_version.ts';
import { deckImportSource } from '../../db/schema/deck_import_source.ts';
import { userDeckFavorite } from '../../db/schema/user_deck_favorite.ts';
import { user } from '../../db/schema/auth-schema.ts';
import { cardPoolDeckCards } from '../../db/schema/card_pool_deck.ts';
import { cardPoolCards } from '../../db/schema/card_pool.ts';
import { selectUser } from '../../routes/user.ts';
import { selectEntityPricesArrayFor } from '../entity-prices/selectEntityPrices.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { deckReadAccess } from './deckFolderAccess.ts';
import { teamEditor, type DeckTransaction } from './deckEditing.ts';
import { transformCardPoolDeckCardsToDeckCards } from './transformCardPoolDeckCards.ts';
import { savedCards } from './versionCards.ts';
import { versionCards } from './versionState.ts';
import type { DeckReference } from '../../../types/DeckVersion.ts';
import type { DeckCard } from '../../../types/ZDeckCard.ts';

// Favorites and team statistics always reference the parent. Callers still
// check access to that deck before creating an association.
export async function parentDeckId(id: string) {
  const [version] = await db
    .select({ deckId: deckVersion.deckId })
    .from(deckVersion)
    .where(eq(deckVersion.id, id));
  return version?.deckId ?? id;
}

async function loadCards(tx: DeckTransaction, refs: DeckReference[], pools: Set<string>) {
  const saved = await savedCards(
    tx,
    refs.filter(r => r.kind === 'saved').map(r => r.versionId!),
  );
  const liveIds = [
    ...new Set(refs.filter(r => r.kind !== 'saved' && !pools.has(r.deckId)).map(r => r.deckId)),
  ];
  const cards = liveIds.length
    ? await tx
        .select()
        .from(deckCard)
        .where(and(inArray(deckCard.deckId, liveIds), gt(deckCard.quantity, 0)))
    : [];
  const live: Record<string, DeckCard[] | undefined> = groupRows(cards, card => card.deckId);
  if (pools.size) {
    const rows = await tx
      .select({
        deckId: deck.id,
        cardId: cardPoolCards.cardId,
        location: cardPoolDeckCards.location,
      })
      .from(deck)
      .innerJoin(cardPoolDeckCards, eq(cardPoolDeckCards.deckId, deck.id))
      .innerJoin(
        cardPoolCards,
        and(
          eq(cardPoolCards.cardPoolId, deck.cardPoolId),
          eq(cardPoolCards.cardPoolNumber, cardPoolDeckCards.cardPoolNumber),
        ),
      )
      .where(inArray(deck.id, [...pools]));
    const cardList = await getMergedCardList();
    for (const [id, group] of Object.entries(groupRows(rows, row => row.deckId)))
      live[id] = transformCardPoolDeckCardsToDeckCards(group, id, cardList);
  }
  const result: Record<string, DeckCard[]> = {};
  for (const ref of refs) {
    const id = ref.versionId ?? ref.deckId;
    if (ref.kind === 'parent') result[id] = live[id] ?? [];
    else {
      const rows = saved.get(id) ?? versionCards(live[ref.deckId] ?? []);
      result[id] = rows.map(row => ({ ...row, deckId: id }));
    }
  }
  return result;
}

// One snapshot across ID resolution, access, metadata and contents. In particular
// an open link cannot switch to a different list while it is being sealed.
export async function readDecks(ids: string[], viewerId?: string, includeCards = true) {
  return db.transaction(
    async tx => {
      const previous = alias(deckVersion, 'previous');
      const next = alias(deckVersion, 'next');
      const versions = await tx
        .select({ version: deckVersion, previousId: previous.id, nextId: next.id })
        .from(deckVersion)
        .leftJoin(
          previous,
          and(
            eq(previous.deckId, deckVersion.deckId),
            eq(previous.number, sql`${deckVersion.number} - 1`),
          ),
        )
        .leftJoin(
          next,
          and(eq(next.deckId, deckVersion.deckId), eq(next.number, sql`${deckVersion.number} + 1`)),
        )
        .where(inArray(deckVersion.id, ids));
      const byId = new Map(
        versions.map(row => [
          row.version.id,
          { ...row.version, previousId: row.previousId, nextId: row.nextId },
        ]),
      );
      const parentIds = [...new Set(ids.map(id => byId.get(id)?.deckId ?? id))];
      const parents = await tx
        .select({
          deck,
          user: selectUser,
          importSource: deckImportSource,
          teamEditor: teamEditor(viewerId),
          isFavorite: userDeckFavorite.createdAt,
          entityPrices: selectEntityPricesArrayFor(deck.id),
        })
        .from(deck)
        .innerJoin(user, eq(user.id, deck.userId))
        .leftJoin(deckImportSource, eq(deckImportSource.deckId, deck.id))
        .leftJoin(
          userDeckFavorite,
          viewerId
            ? and(eq(userDeckFavorite.userId, viewerId), eq(userDeckFavorite.deckId, deck.id))
            : sql`false`,
        )
        .where(and(inArray(deck.id, parentIds), deckReadAccess(viewerId)));
      const accessible = new Map(parents.map(parent => [parent.deck.id, parent]));
      const details = ids.flatMap(id => {
        const version = byId.get(id);
        const parent = accessible.get(version?.deckId ?? id);
        if (!parent || (version && parent.deck.cardPoolId)) return [];
        const reference: DeckReference = {
          deckId: parent.deck.id,
          versionId: version?.id ?? null,
          number: version?.number ?? null,
          previousId: version?.previousId ?? undefined,
          nextId: version?.nextId ?? undefined,
          kind: !version ? 'parent' : version.savedAt ? 'saved' : 'open',
        };
        return [
          {
            ...parent,
            reference,
            deck: {
              ...parent.deck,
              ...version?.metadata,
              id,
              updatedAt: version?.savedAt ?? parent.deck.updatedAt,
            },
            importSource: version ? null : parent.importSource,
            teamEditor: !version && parent.teamEditor,
            entityPrices: version ? [] : parent.entityPrices,
          },
        ];
      });
      const pools = new Set(parents.filter(p => p.deck.cardPoolId).map(p => p.deck.id));
      const cards = includeCards
        ? await loadCards(
            tx,
            details.map(d => d.reference),
            pools,
          )
        : {};
      return { decks: Object.fromEntries(details.map(d => [d.deck.id, d])), cards };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
