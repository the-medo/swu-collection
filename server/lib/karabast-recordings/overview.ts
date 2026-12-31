import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { deck } from '../../db/schema/deck.ts';
import { gameResult as game } from '../../db/schema/game_result.ts';
import { karabastRecording as recording } from '../../db/schema/karabast_recording.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { selectDefaultVariant } from '../cards/selectDefaultVariant.ts';
import { deckReadAccess } from '../decks/deckFolderAccess.ts';

// Use the recording time when available, including for delayed uploads. Results
// from linked accounts and games saved without recording still count for decks.
export async function companionOverview(userId: string) {
  const personal = and(eq(game.userId, userId), eq(game.gameSource, 'karabast'));
  const played = sql`coalesce(${recording.playedAt}, ${game.createdAt} at time zone 'UTC')`;
  const latest = sql`max(${played})`;
  const [decks, replays, catalog] = await Promise.all([
    db
      .select({
        id: deck.id,
        name: deck.name,
        leader: deck.leaderCardId1,
        base: deck.baseCardId,
      })
      .from(game)
      .innerJoin(deck, eq(game.deckId, deck.id))
      .leftJoin(recording, eq(recording.resultId, game.id))
      .where(and(personal, deckReadAccess(userId)))
      .groupBy(deck.id)
      .orderBy(desc(latest), deck.id)
      .limit(3),
    db
      .select({
        id: game.id,
        leader: game.leaderCardId,
        opponent: game.opponentLeaderCardId,
        winner: game.isWinner,
        playedAt: sql<string>`${played}`,
      })
      .from(game)
      .innerJoin(recording, eq(recording.resultId, game.id))
      .where(personal)
      .orderBy(desc(played), desc(game.createdAt), game.id)
      .limit(3),
    getMergedCardList(),
  ]);

  const card = (id: string | null) => (id ? catalog[id] : undefined);
  return {
    decks: decks.map(({ id, name, leader, base }) => {
      const primary = card(leader);
      return {
        id,
        name: name.trim() || primary?.title || 'Untitled deck',
        leader: primary?.title,
        base: card(base)?.title,
        image: primary?.variants[selectDefaultVariant(primary) ?? '']?.image.front,
      };
    }),
    replays: replays.map(({ leader, opponent, playedAt, ...game }) => ({
      ...game,
      leader: card(leader)?.title,
      opponent: card(opponent)?.title,
      playedAt: new Date(playedAt).toISOString(),
    })),
  };
}
