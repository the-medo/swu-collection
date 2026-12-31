import type { MatchResult } from '@/components/app/statistics/lib/MatchResult.ts';

export interface DeckStatistics {
  deckId: string;
  deckName: string | undefined;
  cardPoolId: string | undefined | null;
  leaderCardId: string;
  baseCardKey: string;
  matchWinrate: number;
  gameWinrate: number;
  matchWins: number;
  matchLosses: number;
  matchDraws: number;
  totalMatches: number;
  totalGames: number;
  gameWins: number;
  gameLosses: number;
  gameDraws: number;
  matches: MatchResult[];
}

export const calculateDeckStatistics = (deckId: string, matches: MatchResult[]): DeckStatistics => {
  const firstMatch = matches[0]; // To get leader and base
  let deckInfo = firstMatch?.games[0]?.otherData.deckInfo;

  let totalGames = 0;
  let wonGames = 0;
  let wonMatches = 0;
  let lostMatches = 0;
  let drawnMatches = 0;
  let lostGames = 0;
  let drawnGames = 0;
  let completedMatches = 0;

  matches.forEach(match => {
    if (match.result !== undefined) completedMatches++;
    if (match.result === 3) wonMatches++;
    if (match.result === 0) lostMatches++;
    if (match.result === 1) drawnMatches++;

    match.games.forEach(game => {
      // Older cached Companion games can lack the deck snapshot.
      if (
        !deckInfo?.name?.trim() &&
        game.deckId === deckId &&
        game.otherData.deckInfo?.name?.trim()
      )
        deckInfo = game.otherData.deckInfo;
      totalGames++;
      if (game.isWinner === true) wonGames++;
      if (game.isWinner === false) lostGames++;
      if (game.isWinner == null) drawnGames++;
    });
  });

  const matchWinrate = completedMatches > 0 ? (wonMatches / completedMatches) * 100 : 0;
  const gameWinrate = totalGames > 0 ? (wonGames / totalGames) * 100 : 0;

  return {
    deckId,
    deckName: deckInfo?.name?.trim(),
    cardPoolId: deckInfo?.cardPoolId,
    leaderCardId: firstMatch?.leaderCardId || '',
    baseCardKey: firstMatch?.baseCardKey || '',
    matchWinrate,
    gameWinrate,
    matchWins: wonMatches,
    matchLosses: lostMatches,
    matchDraws: drawnMatches,
    totalMatches: completedMatches,
    totalGames,
    gameWins: wonGames,
    gameLosses: lostGames,
    gameDraws: drawnGames,
    matches,
  };
};

export const matchesDeckQuickFilter = (
  deck: Pick<DeckStatistics, 'deckName' | 'leaderCardId' | 'baseCardKey'>,
  quickFilter?: string,
) => {
  const terms = quickFilter?.trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (!terms || terms.length === 0) return true;

  const searchableValues = [deck.deckName, deck.leaderCardId, deck.baseCardKey].map(
    value => value?.toLowerCase() ?? '',
  );

  return terms.every(term => searchableValues.some(value => value.includes(term)));
};
