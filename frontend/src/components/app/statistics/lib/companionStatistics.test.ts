import { expect, test } from 'bun:test';
import type { GameResult } from '../../../../../../server/db/schema/game_result.ts';
import { calculateDeckStatistics } from './deckLib.ts';
import { summarizeMatch } from './summarizeMatch.ts';
import {
  hasCardStats,
  transformMetricsToTableData,
} from '../components/SubpageCardStats/cardStatLib.ts';

function game(index: number): GameResult {
  const browser = index < 18;
  return {
    userId: 'player',
    deckId: 'deck',
    gameId: String(index),
    gameSource: 'karabast',
    isWinner: true,
    cardMetrics: index < 2 ? {} : { marine: { played: 1 } },
    otherData: browser
      ? {
          fromKarabastBrowser: true,
          karabastReplay: {
            seriesId: String(index),
            gameNumber: 1,
            partial: index < 2,
            match: {
              bestOf: 1,
              wins: 1,
              losses: 0,
              status: 'complete',
              outcome: 'win',
              reason: 'score',
            },
          },
        }
      : { deckInfo: { name: 'Luke Green Splash', cardPoolId: 'pool' } },
  };
}

const games = Array.from({ length: 20 }, (_, i) => game(i));
test('a newer unnamed game does not hide a prior name for the same deck', () => {
  const matches = games.map(g => ({
    id: g.gameId,
    gameSource: g.gameSource,
    format: '',
    exclude: false,
    manuallyEdited: false,
    firstGameCreatedAt: '',
    games: [g],
    ...summarizeMatch([g]),
  }));
  expect(calculateDeckStatistics('deck', matches)).toMatchObject({
    totalGames: 20,
    deckName: 'Luke Green Splash',
    cardPoolId: 'pool',
  });
});

test('personal and team card statistics combine native and Companion counts', () => {
  const available = games.filter(hasCardStats);
  expect(available).toHaveLength(18);
  expect(transformMetricsToTableData(available)[0]).toMatchObject({ included: 18, played: 18 });
});

test('card totals are independent of whether a replay is available', () => {
  const partial = game(0);
  const native = { ...game(19), otherData: { karabastReplay: partial.otherData.karabastReplay } };
  const summary = { ...game(3), otherData: { fromKarabastBrowser: true } };
  const empty = { ...summary, cardMetrics: {} };
  expect([partial, native, empty, summary].filter(hasCardStats)).toEqual([native, summary]);
});
