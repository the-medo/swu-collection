import { type IntegrationGameData } from '../../db/schema/integration.ts';
import type { GameResultWrite } from './upsertGameResults.ts';
import type { CardMetrics } from '../../../shared/types/cardMetrics.ts';
import type { PlayedDecks } from './karabastDecks.ts';
import type { IntegrationGameDataContent } from './karabastGameData.ts';
import type { KarabastCardIdResolver } from './resolveKarabastCardId.ts';

/**
 * Transforms data from the integrationGameData into game result table.
 * One row in integration game data can have one or two rows in game results table,
 * based on the number of players available - every player has to have his own row in game results!
 */
export const transformKarabastGameDataToGameResults = async (
  integrationData: IntegrationGameData,
  resolvedMatchIds: Record<number, string>,
  resolveKarabastCardId: KarabastCardIdResolver,
  decks: PlayedDecks,
): Promise<GameResultWrite[]> => {
  const data = integrationData.data as IntegrationGameDataContent; // The Karabast payload
  const players = data.players || [];
  const gameResults: GameResultWrite[] = [];

  const userIds = [integrationData.userId1, integrationData.userId2];

  const mapCardMetricsKeysToCardIds = (metrics: CardMetrics) => {
    const out: typeof metrics = {};

    Object.entries(metrics).forEach(([uid, value]) => {
      const cardId = resolveKarabastCardId(uid);
      if (!cardId) return;

      out[cardId] = value ?? {};
    });

    return out;
  };

  for (let index = 0; index < players.length; index++) {
    const player = players[index];
    const userId = userIds[index];

    // Only create a game result if we have a valid user_id linked
    if (!userId) {
      continue;
    }

    const opponentIndex = index === 0 ? 1 : 0;
    const opponent = players[opponentIndex];
    const played = decks[index];
    const result: GameResultWrite = {
      ...(played?.reused && { skipTeamAutoAdd: true }),
      userId: userId,
      deckId: played?.deckId ?? null,
      deckVersionId: played?.deckVersionId ?? null,
      gameId: integrationData.gameId,
      matchId: resolvedMatchIds[index],
      gameNumber: data.sequenceNumber || null,
      format: data.format || null, //this is karabast format string

      leaderCardId: resolveKarabastCardId(player.data?.leader),
      baseCardKey: resolveKarabastCardId(player.data?.base, true),

      opponentLeaderCardId: resolveKarabastCardId(opponent?.data?.leader),
      opponentBaseCardKey: resolveKarabastCardId(opponent?.data?.base, true),

      isWinner: player.data?.isWinner || false,

      gameSource: 'karabast',

      cardMetrics: mapCardMetricsKeysToCardIds(player.cardMetrics || {}),
      roundMetrics: {},

      otherData: {
        karabastLobbyId: integrationData.lobbyId,
        roundNumber: data.roundNumber,
        startedAt: data.startedAt,
        finishedAt: data.finishedAt,
        deckInfo: played?.deckInfo ?? {},
      },

      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    gameResults.push(result);
  }

  return gameResults;
};
