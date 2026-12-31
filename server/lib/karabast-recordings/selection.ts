import { and, eq } from 'drizzle-orm';
import { cardPoolDeckCards } from '../../db/schema/card_pool_deck.ts';
import { cardPoolCards } from '../../db/schema/card_pool.ts';
import { transformCardPoolDeckCardsToDeckCards } from '../decks/transformCardPoolDeckCards.ts';
import { deck } from '../../db/schema/deck.ts';
import { deckVersion } from '../../db/schema/deck_version.ts';
import type { RecordingV2 } from '../../../shared/karabast/recording.ts';
import { matchesExport } from '../../../shared/karabast/composition.ts';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import { createDeckJsonExport } from '../decks/deckExport.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';
import { latestVersions, liveState, savedState, sealVersion } from '../decks/deckHistory.ts';
import { changesPlay, compareStates, type VersionState } from '../decks/versionState.ts';
import type { DeckTransaction } from '../decks/deckEditing.ts';

// An open version follows the editable parent. Only return a stable ID to
// the picker. Browsing a list must never create a new history entry.
export async function versionForList(tx: DeckTransaction, id: string, state: VersionState) {
  const { open, last } = await latestVersions(tx, id);
  if (!open) return null;
  return changesPlay(compareStates(await savedState(tx, last), state)) ? null : last.id;
}

export async function prepareSelection(
  tx: DeckTransaction,
  userId: string,
  recording: Pick<RecordingV2, 'selection' | 'deck' | 'match' | 'gameNumber' | 'partial'>,
  catalog: CardList,
) {
  const { selection, deck: observed } = recording;
  if (!selection || !observed) return null;
  const { deckId, deckVersionId } = selection;
  const [parent] = await tx
    .select()
    .from(deck)
    .where(and(eq(deck.id, deckId), deckReadAccess(userId)))
    .for('update');
  if (!parent) return null;
  const sideboarded = recording.match.bestOf === 3 && recording.gameNumber > 1;
  if (parent.cardPoolId) {
    if (deckVersionId) return null;
    const cards = await tx
      .select({ cardId: cardPoolCards.cardId, location: cardPoolDeckCards.location })
      .from(cardPoolDeckCards)
      .innerJoin(
        cardPoolCards,
        and(
          eq(cardPoolCards.cardPoolId, parent.cardPoolId),
          eq(cardPoolCards.cardPoolNumber, cardPoolDeckCards.cardPoolNumber),
        ),
      )
      .where(eq(cardPoolDeckCards.deckId, deckId));
    const exported = createDeckJsonExport(
      parent,
      transformCardPoolDeckCardsToDeckCards(cards, deckId, catalog),
      { displayName: '' },
      catalog,
    );
    return matchesExport(observed, exported, sideboarded)
      ? async () => ({ deckId, deckVersionId: null })
      : null;
  }
  const [pinned] = deckVersionId
    ? await tx
        .select()
        .from(deckVersion)
        .where(and(eq(deckVersion.id, deckVersionId), eq(deckVersion.deckId, deckId)))
    : [];
  if (deckVersionId && !pinned?.savedAt) return null;
  const state = pinned?.savedAt ? await savedState(tx, pinned) : await liveState(tx, parent);
  const exported = createDeckJsonExport(
    state.metadata,
    state.cards.map(c => ({ ...c, deckId })),
    { displayName: '' },
    catalog,
  );
  if (!matchesExport(observed, exported, sideboarded)) return null;
  // Wait until the game identity, writer and completeness checks pass
  // before making any change to an owned deck's history.
  return async (browserOwned: boolean) => {
    if (pinned) return { deckId, deckVersionId: pinned.id };
    const { open, last } = await latestVersions(tx, deckId);
    const previous = open ? await savedState(tx, last) : undefined;
    if (previous && !changesPlay(compareStates(previous, state)))
      return { deckId, deckVersionId: last.id };
    if (!browserOwned || parent.userId !== userId || recording.partial)
      return { deckId, deckVersionId: null };
    const saved = await sealVersion(tx, parent, state, null, null, open, previous);
    return { deckId, deckVersionId: saved.id };
  };
}
