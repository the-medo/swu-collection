import { and, eq, sql } from 'drizzle-orm';
import type { GameSummary } from '../../../shared/karabast/recording.ts';
import { db } from '../../db';
import { gameResult, type GameResultOtherData } from '../../db/schema/game_result.ts';
import { karabastRecording } from '../../db/schema/karabast_recording.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { createKarabastCardIdResolver } from '../game-results/resolveKarabastCardId.ts';
import { notifyGameResultUpserts } from '../game-results/upsertGameResults.ts';
import { companionCounters, resolveCompanionMetrics } from './results.ts';
import { prepareSelection } from './selection.ts';

// Use the recording writer's lock order. No replay row, private notes,
// or automatic version creation for a summary alone.
export async function saveGameSummary(userId: string, summary: GameSummary) {
  const resolve = await createKarabastCardIdResolver();
  const cardMetrics = resolveCompanionMetrics(
    summary.cardMetrics ?? {},
    uid => resolve(uid) ?? uid,
  );
  const catalog = summary.selection ? await getMergedCardList() : null;
  const { gameId, lobbyId, gameNumber, seriesId, roundNumber, startedAt, finishedAt, outcome } =
    summary;
  const data = await db.transaction(async tx => {
    const finalize = catalog
      ? await prepareSelection(tx, userId, { ...summary, partial: true }, catalog)
      : null;
    const selection = finalize ? await finalize(false) : null;
    const values = {
      userId,
      gameSource: 'karabast',
      gameId,
      gameNumber,
      matchId: 'karabast-browser:' + seriesId,
      format: summary.format,
      isWinner: outcome === 'draw' ? null : outcome === 'win',
      leaderCardId: resolve(summary.leader),
      baseCardKey: resolve(summary.base, true),
      opponentLeaderCardId: resolve(summary.opponentLeader),
      opponentBaseCardKey: resolve(summary.opponentBase, true),
      otherData: {
        fromKarabastBrowser: true,
        karabastLobbyId: lobbyId,
        roundNumber,
        startedAt,
        finishedAt,
      },
    };
    const [inserted] = await tx
      .insert(gameResult)
      .values({ ...values, cardMetrics, ...selection })
      .onConflictDoNothing({ target: [gameResult.userId, gameResult.gameId] })
      .returning({ id: gameResult.id });
    if (inserted) return { id: inserted.id, selection };
    const [prior] = await tx
      .select()
      .from(gameResult)
      .where(and(eq(gameResult.userId, userId), eq(gameResult.gameId, gameId)))
      .for('update');
    const info = prior?.otherData as GameResultOtherData | undefined;
    if (prior?.gameSource !== 'karabast' || info?.karabastLobbyId !== lobbyId) return null;
    const [replay] = await tx
      .select({ id: karabastRecording.resultId })
      .from(karabastRecording)
      .where(eq(karabastRecording.resultId, prior.id));
    if (!prior.manuallyEdited && !replay) {
      // A late browser retry can fill missing attribution but never replace
      // native counters or change the deck on an already attributed result.
      const fill = !prior.deckId && selection;
      const counters = companionCounters(
        prior,
        info,
        summary.cardMetrics === null ? null : cardMetrics,
      );
      if (info.fromKarabastBrowser || fill || counters)
        await tx
          .update(gameResult)
          .set({
            ...(info.fromKarabastBrowser ? values : {}),
            ...counters,
            ...(fill || {}),
            updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'`,
          })
          .where(eq(gameResult.id, prior.id));
    }
    return { id: prior.id, selection };
  });
  if (data) await notifyGameResultUpserts([{ userId, id: data.id }]);
  return data;
}
