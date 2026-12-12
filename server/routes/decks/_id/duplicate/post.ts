import { Hono } from 'hono';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { zValidator } from '@hono/zod-validator';
import { zDeckParam } from '../../../../../types/DeckVersion.ts';
import { eq } from 'drizzle-orm';
import { db } from '../../../../db';
import { deck as deckTable } from '../../../../db/schema/deck.ts';
import { deckCard as deckCardTable } from '../../../../db/schema/deck_card.ts';
import { updateDeckInformation } from '../../../../lib/decks/updateDeckInformation.ts';
import { cardPoolDecks, cardPoolDeckCards } from '../../../../db/schema/card_pool_deck.ts';
import { CardPoolLocation } from '../../../../../shared/types/cardPools.ts';
import { readDecks } from '../../../../lib/decks/deckReferences.ts';
import { assertDeckTextAllowed } from '../../../../lib/moderation/content.ts';
import { getDefaultLimitedDeckFolder } from '../../../../lib/decks/deckFolders.ts';
import { deckFolderDeck } from '../../../../db/schema/deck_folder.ts';

export const deckIdDuplicatePostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('param', zDeckParam),
  async c => {
    const paramDeckId = c.req.valid('param').id;
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);

    const { decks, cards } = await readDecks([paramDeckId], user.id);
    const sourceDeck = decks[paramDeckId]?.deck;
    if (!sourceDeck) {
      return c.json({ message: "Source deck doesn't exist" }, 404);
    }

    // 3. Create a new deck as a copy
    const newDeckName = `Copy of ${sourceDeck.name}`;
    assertDeckTextAllowed({ name: newDeckName, description: sourceDeck.description });

    const newDeck = await db.transaction(async tx => {
      const folderId = sourceDeck.cardPoolId
        ? await getDefaultLimitedDeckFolder(tx, user.id)
        : null;
      const newDeck = (
        await tx
          .insert(deckTable)
          .values({
            userId: user.id,
            format: sourceDeck.format,
            name: newDeckName,
            description: sourceDeck.description,
            leaderCardId1: sourceDeck.leaderCardId1,
            leaderCardId2: sourceDeck.leaderCardId2,
            baseCardId: sourceDeck.baseCardId,
            public: 2, // Always set new copies to unlisted
            cardPoolId: sourceDeck.cardPoolId,
          })
          .returning()
      )[0];

      // 4. Check if source deck is associated with a card pool
      const sourcePoolDeck = (
        await tx.select().from(cardPoolDecks).where(eq(cardPoolDecks.deckId, paramDeckId))
      )[0];

      if (sourcePoolDeck) {
        if (folderId) await tx.insert(deckFolderDeck).values({ deckId: newDeck.id, folderId });
        // Source is a card pool deck
        // 4a. Create a new row in card_pool_decks for the duplicated deck
        await tx.insert(cardPoolDecks).values({
          deckId: newDeck.id,
          cardPoolId: sourcePoolDeck.cardPoolId,
          userId: user.id,
          visibility: 'unlisted',
        });

        // 4b. Copy all rows from card_pool_deck_cards for the new deck too,
        // keeping 'deck' as 'deck' and moving all others to 'pool'
        const sourceCpCards = await tx
          .select()
          .from(cardPoolDeckCards)
          .where(eq(cardPoolDeckCards.deckId, paramDeckId));

        if (sourceCpCards.length > 0) {
          await tx.insert(cardPoolDeckCards).values(
            sourceCpCards.map(cp => ({
              deckId: newDeck.id,
              cardPoolNumber: cp.cardPoolNumber,
              location: cp.location === 'deck' ? CardPoolLocation.Deck : CardPoolLocation.Pool,
            })),
          );
        }
      } else {
        const sourceCards = cards[paramDeckId];
        if (sourceCards.length > 0) {
          await tx.insert(deckCardTable).values(
            sourceCards.map(card => ({
              deckId: newDeck.id,
              cardId: card.cardId,
              board: card.board,
              note: card.note ?? '',
              quantity: card.quantity,
            })),
          );
        }
      }

      return newDeck;
    });

    // 6. Update deck information
    await updateDeckInformation(newDeck.id);

    return c.json(
      {
        message: 'Deck duplicated successfully',
        data: newDeck,
      },
      201,
    );
  },
);
