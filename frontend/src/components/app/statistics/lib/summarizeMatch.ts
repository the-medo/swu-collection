import { summarizeGames } from '../../../../../../shared/lib/summarizeMatch.ts';
import type { GameResult } from '../../../../../../server/db/schema/game_result.ts';
import type { MatchResult } from './MatchResult.ts';
import { getStatisticsTimestampMs } from './date.ts';

/** Explicit match metadata wins over heuristics, including a single game in a
 * running BO3, draws extending a match, and a forfeit while ahead on games. */
export function summarizeMatch(
  games: GameResult[],
): Pick<
  MatchResult,
  'type' | 'result' | 'finalWins' | 'finalLosses' | 'status' | 'completionReason'
> {
  return summarizeGames(
    games.map(game => ({
      isWinner: game.isWinner,
      crossfire:
        game.gameSource === 'crossfire' && game.otherData?.crossfire
          ? {
              updated: getStatisticsTimestampMs(game.updatedAt),
              match: game.otherData.crossfire.match,
            }
          : undefined,
      companion: game.gameSource === 'karabast' ? game.otherData?.karabastReplay : undefined,
    })),
  );
}
