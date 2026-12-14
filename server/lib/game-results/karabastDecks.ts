import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { deck } from '../../db/schema/deck.ts';
import { deckVersion } from '../../db/schema/deck_version.ts';
import {
  gameResult,
  type GameResultDeckInfo,
  type GameResultOtherData,
} from '../../db/schema/game_result.ts';
import type { IntegrationGameData } from '../../db/schema/integration.ts';
import type { DeckTransaction } from '../decks/deckEditing.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';
import { latestVersions, liveState, savedState, sealVersion } from '../decks/deckHistory.ts';
import { changesPlay, compareStates } from '../decks/versionState.ts';
import { normalizeKarabastDeckId, type IntegrationGameDataContent } from './karabastGameData.ts';

export function resolvePlayedDeck(id: string, userId: string) {
  return db.transaction(async tx => {
    const [forced] = await tx
      .select({ deckId: deckVersion.deckId })
      .from(deckVersion)
      .where(eq(deckVersion.id, id));
    return readPlayedDeck(tx, userId, forced?.deckId ?? id, forced ? id : null);
  });
}

async function readPlayedDeck(
  tx: DeckTransaction,
  userId: string,
  deckId: string,
  versionId: string | null,
) {
  const [parent] = await tx
    .select()
    .from(deck)
    .where(and(eq(deck.id, deckId), deckReadAccess(userId)))
    .for('update');
  if (!parent) return null;
  if (parent.cardPoolId) return { deckId, deckVersionId: null, deck: parent, decklist: [] };

  if (versionId) {
    // Read again under the lock in case an open version was just saved.
    const [row] = await tx
      .select()
      .from(deckVersion)
      .where(and(eq(deckVersion.id, versionId), eq(deckVersion.deckId, deckId)));
    if (!row) return null;
    const state = row.savedAt ? await savedState(tx, row) : await liveState(tx, parent);
    return {
      deckId,
      deckVersionId: row.id,
      deck: { ...parent, ...state.metadata },
      decklist: state.cards,
    };
  }

  const live = await liveState(tx, parent);
  const { open, last } = await latestVersions(tx, deckId);
  const selected = open
    ? changesPlay(compareStates(await savedState(tx, last), live))
      ? open
      : last
    : await sealVersion(tx, parent, live, null, null);
  return { deckId, deckVersionId: selected.id, deck: parent, decklist: live.cards };
}

// A retry needs only the attribution already recorded for this player. It
// never grants read access to a list, nor does it refresh private metadata.
export type PlayedDecks = Record<
  number,
  | {
      deckId: string;
      deckVersionId: string | null;
      deckInfo: GameResultDeckInfo;
      reused?: boolean;
    }
  | undefined
>;

export async function resolvePlayedDecks(record: IntegrationGameData, tx: DeckTransaction) {
  const decks: PlayedDecks = {};
  const data = record.data as IntegrationGameDataContent;
  const players = [record.userId1, record.userId2].flatMap((userId, index) => {
    const id = normalizeKarabastDeckId(data.players?.[index]?.data?.deck?.id);
    return userId && id ? [{ userId, index, id }] : [];
  });
  if (!players.length) return decks;
  const previous = await tx
    .select({
      userId: gameResult.userId,
      deckId: gameResult.deckId,
      deckVersionId: gameResult.deckVersionId,
      otherData: gameResult.otherData,
    })
    .from(gameResult)
    .where(
      and(
        inArray(
          gameResult.userId,
          players.map(player => player.userId),
        ),
        eq(gameResult.gameId, record.gameId),
        eq(gameResult.gameSource, 'karabast'),
      ),
    );
  const pending = [];
  for (const { index, userId, id } of players) {
    const saved = previous.find(row => row.userId === userId);
    const info = saved?.otherData as GameResultOtherData | undefined;
    if (
      // Browser estimates have no authoritative deckInfo or version binding.
      saved?.deckId &&
      !info?.fromKarabastBrowser &&
      info?.karabastLobbyId === record.lobbyId &&
      (saved.deckId === id || saved.deckVersionId === id)
    ) {
      decks[index] = {
        deckId: saved.deckId,
        deckVersionId: saved.deckVersionId,
        deckInfo: info.deckInfo ?? {},
        reused: true,
      };
      continue;
    }
    pending.push({ index, userId, id });
  }
  if (!pending.length) return decks;
  const versions = await tx
    .select({ id: deckVersion.id, deckId: deckVersion.deckId })
    .from(deckVersion)
    .where(
      inArray(
        deckVersion.id,
        pending.map(player => player.id),
      ),
    );
  const parents = new Map(versions.map(row => [row.id, row.deckId]));
  // Concurrent lobbies can play the same two lists in opposite seats.
  // Lock the parents in a consistent order, including for pinned references.
  const ordered = pending
    .map(player => ({
      ...player,
      deckId: parents.get(player.id) ?? player.id,
    }))
    .sort((a, b) => a.deckId.localeCompare(b.deckId));
  for (const { index, userId, id, deckId } of ordered) {
    const played = await readPlayedDeck(tx, userId, deckId, parents.has(id) ? id : null);
    if (played)
      decks[index] = {
        deckId: played.deckId,
        deckVersionId: played.deckVersionId,
        deckInfo: {
          name: played.deck.name,
          cardPoolId: played.deck.cardPoolId,
          formatId: played.deck.format,
        },
      };
  }
  return decks;
}
