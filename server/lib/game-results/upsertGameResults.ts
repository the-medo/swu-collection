import { db } from '../../db';
import { gameResult } from '../../db/schema/game_result.ts';
import type { GameResult } from '../../db/schema/game_result.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { teamMember } from '../../db/schema/team_member.ts';
import { teamDeck } from '../../db/schema/team_deck.ts';
import { hasActiveGameResultSockets, publishGameResultUpserts } from '../ws/gameResultsRealtime.ts';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type GameResultWrite = GameResult & { skipTeamAutoAdd?: boolean };

export const upsertGameResults = async (results: GameResultWrite[]) => {
  if (!results.length) return;
  const rows = await db.transaction(tx => writeGameResults(tx, results));
  await notifyGameResultUpserts(rows);
};

export const writeGameResults = async (tx: Transaction, results: GameResultWrite[]) => {
  if (!results.length) return [];

  // ======== Overcomplicated logic of adding new decks to teams ============
  // - in case of data mocking, game results of multiple users can be upserted at once
  const distinctUserIds = [...new Set(results.map(result => result.userId))];
  const userTeamsWithAutoAddDeck = await tx
    .select({
      teamId: teamMember.teamId,
      userId: teamMember.userId,
    })
    .from(teamMember)
    .where(and(inArray(teamMember.userId, distinctUserIds), eq(teamMember.autoAddDeck, true)));

  if (userTeamsWithAutoAddDeck.length > 0) {
    const teamIdsByUserId = new Map<string, string[]>();
    userTeamsWithAutoAddDeck.forEach(userTeam => {
      const teamIds = teamIdsByUserId.get(userTeam.userId) ?? [];
      teamIds.push(userTeam.teamId);
      teamIdsByUserId.set(userTeam.userId, teamIds);
    });

    const teamDecksToAddByKey = new Map<string, { teamId: string; deckId: string }>();
    results.forEach(result => {
      // A retry must not re-share a removed or now private deck.
      if (result.skipTeamAutoAdd) return;
      const deckId = result.deckId;
      if (!deckId) return;

      const teamIds = teamIdsByUserId.get(result.userId) ?? [];
      teamIds.forEach(teamId => {
        teamDecksToAddByKey.set(`${teamId}:${deckId}`, {
          teamId,
          deckId,
        });
      });
    });

    const teamDecksToAdd = [...teamDecksToAddByKey.values()];

    if (teamDecksToAdd.length > 0) {
      await tx.insert(teamDeck).values(teamDecksToAdd).onConflictDoNothing();
    }
  }

  // ======================================================

  // The opponent's SWUBase URL can trigger a native report with no
  // deck ID for our JSON player. Keep their verified Companion selection.
  const sameKarabastGame = sql`excluded.game_source = 'karabast'
    AND ${gameResult.gameSource} = 'karabast'
    AND ${gameResult.otherData}->>'karabastLobbyId' = excluded.other_data->>'karabastLobbyId'`;
  const keepDeck = sql`${sameKarabastGame} AND excluded.deck_id IS NULL`;
  // A linked result can arrive before its counters, or be retried without
  // them. Replace a complete set as a unit, never sum the two sources.
  const keepCounters = sql`${sameKarabastGame}
    AND excluded.card_metrics = '{}'::jsonb AND ${gameResult.cardMetrics} <> '{}'::jsonb`;
  const keptCompanionCounters = sql`${keepCounters} AND (
    ${gameResult.otherData}->>'fromKarabastBrowser' = 'true' OR
    ${gameResult.otherData}->>'cardMetricsFromCompanion' = 'true')`;
  // ======== Insert game results
  return tx
    .insert(gameResult)
    .values(results.map(({ skipTeamAutoAdd: _, ...result }) => result))
    .onConflictDoUpdate({
      target: [gameResult.userId, gameResult.gameId],
      set: {
        deckId: sql`case when ${keepDeck} then ${gameResult.deckId} else excluded.deck_id end`,
        deckVersionId: sql`case when ${keepDeck} then ${gameResult.deckVersionId} else excluded.deck_version_id end`,
        matchId: sql`excluded.match_id`,
        gameNumber: sql`excluded.game_number`,
        leaderCardId: sql`excluded.leader_card_id`,
        baseCardKey: sql`excluded.base_card_key`,
        opponentLeaderCardId: sql`excluded.opponent_leader_card_id`,
        opponentBaseCardKey: sql`excluded.opponent_base_card_key`,
        hasInitiative: sql`excluded.has_initiative`,
        hasMulligan: sql`excluded.has_mulligan`,
        isWinner: sql`excluded.is_winner`,
        containsUnknownCards: sql`excluded.contains_unknown_cards`,
        gameSource: sql`excluded.game_source`,
        cardMetrics: sql`case when ${keepCounters} then ${gameResult.cardMetrics} else excluded.card_metrics end`,
        roundMetrics: sql`excluded.round_metrics`,
        otherData: sql`case when ${keptCompanionCounters}
          then excluded.other_data || '{"cardMetricsFromCompanion":true}'::jsonb
          else excluded.other_data end`,

        // exclude: sql`excluded.exclude`,
        // manuallyEdited: sql`excluded.manually_edited`,
        // userEventId: sql`excluded.user_event_id`,
        // note: sql`excluded.note`,

        updatedAt: new Date().toISOString(),
      },
    })
    .returning();
};

export const notifyGameResultUpserts = async (rows: Pick<GameResult, 'id' | 'userId'>[]) => {
  if (rows.length && hasActiveGameResultSockets()) {
    try {
      await publishGameResultUpserts(rows);
    } catch (error) {
      console.error('Failed to publish game result realtime update', error);
    }
  }
};
