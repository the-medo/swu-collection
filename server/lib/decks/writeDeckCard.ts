import { and, eq } from 'drizzle-orm';
import { deck } from '../../db/schema/deck.ts';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckError, editDeck, nextDeckTimestamp } from './deckEditing.ts';

export async function writeDeckCard(
  deckId: string,
  userId: string,
  expectedUpdatedAt: string | undefined,
  input: { board: number; cardId: string; note?: string | null; quantity?: number },
  mode: 'add' | 'set',
) {
  return editDeck(deckId, userId, expectedUpdatedAt, async (tx, parent) => {
    if (parent.cardPoolId) deckError(409, 'Edit this deck through its card pool.');
    const { cardId, board } = input;
    const where = and(
      eq(deckCard.deckId, deckId),
      eq(deckCard.cardId, cardId),
      eq(deckCard.board, board),
    );
    const [existing] = await tx.select().from(deckCard).where(where);
    const quantity =
      mode === 'add'
        ? (existing?.quantity ?? 0) + (input.quantity ?? 0)
        : (input.quantity ?? existing?.quantity ?? 0);
    const note = input.note ?? existing?.note ?? '';
    const data = { deckId, cardId, board, note, quantity };
    if (
      (!existing && !quantity) ||
      (quantity && quantity === existing?.quantity && note === existing.note)
    )
      return { data, updatedAt: parent.updatedAt };
    if (!quantity) await tx.delete(deckCard).where(where);
    else if (existing) await tx.update(deckCard).set({ note, quantity }).where(where);
    else await tx.insert(deckCard).values(data);
    const [updated] = await tx
      .update(deck)
      .set({ updatedAt: nextDeckTimestamp })
      .where(eq(deck.id, deckId))
      .returning({ updatedAt: deck.updatedAt });
    return { data, updatedAt: updated.updatedAt };
  });
}
