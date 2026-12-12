import { deckError, nextDeckTimestamp } from './deckEditing.ts';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { deck as deckTable } from '../../db/schema/deck.ts';
import { deckCard as deckCardTable } from '../../db/schema/deck_card.ts';
import { deckImportSource } from '../../db/schema/deck_import_source.ts';
import { deckFolderDeck } from '../../db/schema/deck_folder.ts';
import { requireDeckFolderForCreation } from './deckFolders.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import {
  type DeckBuilder,
  type ExternalDeck,
  parseImportedDeck,
  type ParsedImportedDeck,
} from './deckBuilders.ts';
import { updateDeckInformation } from './updateDeckInformation.ts';
import { assertDeckTextAllowed } from '../moderation/content.ts';

type ImportTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Shared persistence for interactive imports and the trusted creator worker. */
export async function insertImportedDeck(
  tx: ImportTransaction,
  {
    userId,
    builder,
    deckId,
    parsedDeck,
    format,
    folderId,
    visibility = 2,
  }: {
    userId: string;
    builder: DeckBuilder;
    deckId: string;
    parsedDeck: ParsedImportedDeck;
    format: number;
    folderId?: string | null;
    visibility?: 1 | 2;
  },
) {
  const description = describeImportErrors(parsedDeck.errors);
  assertDeckTextAllowed({ name: parsedDeck.name, description });
  const now = new Date();
  await requireDeckFolderForCreation(tx, userId, folderId);
  const [createdDeck] = await tx
    .insert(deckTable)
    .values({
      userId,
      format,
      name: parsedDeck.name,
      leaderCardId1: parsedDeck.leaderCardId1,
      leaderCardId2: parsedDeck.leaderCardId2,
      baseCardId: parsedDeck.baseCardId,
      public: visibility,
      description,
    })
    .returning();

  if (!createdDeck) throw new Error('Failed to create imported deck.');
  if (folderId) await tx.insert(deckFolderDeck).values({ deckId: createdDeck.id, folderId });

  if (parsedDeck.cards.length > 0) {
    await tx
      .insert(deckCardTable)
      .values(parsedDeck.cards.map(card => ({ ...card, deckId: createdDeck.id })));
  }

  await tx.insert(deckImportSource).values({
    deckId: createdDeck.id,
    source: builder.source,
    sourceDeckId: deckId,
    createdAt: now,
    refreshedAt: now,
  });

  return createdDeck;
}

export const importDeckForUser = async ({
  userId,
  builder,
  deckId,
  sourceDeck,
  format,
  folderId,
}: {
  userId: string;
  builder: DeckBuilder;
  deckId: string;
  sourceDeck: ExternalDeck;
  format: number;
  folderId?: string | null;
}) => {
  const parsedDeck = parseImportedDeck(sourceDeck, await getMergedCardList());
  const description = describeImportErrors(parsedDeck.errors);
  assertDeckTextAllowed({ name: parsedDeck.name, description });

  const newDeck = await db.transaction(async tx => {
    return insertImportedDeck(tx, { userId, builder, deckId, parsedDeck, format, folderId });
  });

  await updateDeckInformation(newDeck.id);
  return { deck: newDeck, errors: parsedDeck.errors };
};

export const refreshImportedDeckForUser = async ({
  deckId,
  userId,
  parsedDeck,
  expectedUpdatedAt,
}: {
  deckId: string;
  userId: string;
  parsedDeck: ParsedImportedDeck;
  expectedUpdatedAt: string;
}) => {
  const refreshedDeck = await db.transaction(async tx => {
    const [updatedDeck] = await tx
      .update(deckTable)
      .set({
        leaderCardId1: parsedDeck.leaderCardId1,
        leaderCardId2: parsedDeck.leaderCardId2,
        baseCardId: parsedDeck.baseCardId,
        updatedAt: nextDeckTimestamp,
      })
      // Compare under the UPDATE lock. PostgreSQL may have microseconds
      // beyond the revision reported to the client by a JS Date.
      .where(
        and(
          eq(deckTable.id, deckId),
          eq(deckTable.userId, userId),
          sql`date_trunc('milliseconds', ${deckTable.updatedAt}) = ${expectedUpdatedAt}::timestamp`,
        ),
      )
      .returning();

    if (!updatedDeck)
      deckError(409, 'The deck changed. Review the latest edits before refreshing the import.');

    await tx.delete(deckCardTable).where(eq(deckCardTable.deckId, deckId));
    if (parsedDeck.cards.length > 0) {
      await tx.insert(deckCardTable).values(parsedDeck.cards.map(card => ({ ...card, deckId })));
    }
    await tx
      .update(deckImportSource)
      .set({ refreshedAt: new Date() })
      .where(eq(deckImportSource.deckId, deckId));

    return updatedDeck;
  });

  await updateDeckInformation(refreshedDeck.id);
  return { deck: refreshedDeck, errors: parsedDeck.errors };
};

export const describeImportErrors = (errors: string[]) =>
  errors.length > 0
    ? `There was a problem pairing these cards to our system. Please add them manually: ${errors.join('; ')}`
    : '';
