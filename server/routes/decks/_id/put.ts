import { Hono } from 'hono';
import { type AuthExtension } from '../../../auth/auth.ts';
import { zValidator } from '@hono/zod-validator';
import { zDeckUpdateRequest } from '../../../../types/ZDeck.ts';
import { zDeckParam } from '../../../../types/DeckVersion.ts';
import { deckError, editDeck, nextDeckTimestamp } from '../../../lib/decks/deckEditing.ts';
import { eq } from 'drizzle-orm';
import { deck as deckTable } from '../../../db/schema/deck.ts';
import { updateDeckInformation } from '../../../lib/decks/updateDeckInformation.ts';
import { generateDeckThumbnail } from '../../../lib/decks/generateDeckThumbnail.ts';
import { runInBackground } from '../../../lib/utils/backgroundProcess.ts';
import { cardPoolDecks } from '../../../db/schema/card_pool_deck.ts';
import { publicToVisibilityMap } from '../../../../shared/types/visibility.ts';
import { assertDeckTextAllowed } from '../../../lib/moderation/content.ts';

export const deckIdPutRoute = new Hono<AuthExtension>().put(
  '/',
  zValidator('param', zDeckParam),
  zValidator('json', zDeckUpdateRequest),
  async c => {
    const paramDeckId = c.req.valid('param').id;
    const { expectedUpdatedAt, ...data } = c.req.valid('json');
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);

    const { updatedDeck, refreshThumbnail } = await editDeck(
      paramDeckId,
      user.id,
      expectedUpdatedAt,
      async (tx, parent, manager) => {
        if (!manager && data.public !== undefined)
          deckError(403, 'Only the owner can change deck visibility.');
        assertDeckTextAllowed(data.public ? { ...parent, ...data } : data);
        const [updatedDeck] = await tx
          .update(deckTable)
          .set({ ...data, updatedAt: nextDeckTimestamp })
          .where(eq(deckTable.id, paramDeckId))
          .returning();
        if (parent.cardPoolId && data.public !== undefined)
          await tx
            .update(cardPoolDecks)
            .set({ visibility: publicToVisibilityMap[data.public] })
            .where(eq(cardPoolDecks.deckId, paramDeckId));
        return {
          updatedDeck,
          refreshThumbnail:
            updatedDeck.leaderCardId1 !== parent.leaderCardId1 ||
            updatedDeck.baseCardId !== parent.baseCardId,
        };
      },
    );

    await updateDeckInformation(paramDeckId);

    // Generate deck thumbnail in the background if leader or base card has changed
    if (refreshThumbnail && updatedDeck.leaderCardId1 && updatedDeck.baseCardId) {
      runInBackground(generateDeckThumbnail, updatedDeck.leaderCardId1, updatedDeck.baseCardId);
      console.log('Deck thumbnail generation started in background');
    }

    return c.json({ data: updatedDeck });
  },
);
