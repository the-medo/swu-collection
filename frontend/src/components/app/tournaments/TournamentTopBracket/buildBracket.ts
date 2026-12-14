import {
  bracketWinner,
  orderedBracketRounds,
} from '../../../../../../shared/lib/tournamentBracket.ts';
import type { TournamentMatch } from '../../../../../../server/db/schema/tournament_match.ts';
import type { TournamentDeckResponse } from '@/api/tournaments/useGetTournamentDecks.ts';
import type { MatchData } from '../lib/tournamentLib.ts';
import { BracketInfo } from '../../../../../../types/enums.ts';

export const bracketInfoToNumber: Record<BracketInfo, number> = {
  [BracketInfo.NONE]: 8,
  [BracketInfo.TOP4]: 4,
  [BracketInfo.TOP8]: 8,
  [BracketInfo.TOP16]: 16,
};

export function buildBracket(
  matches: TournamentMatch[],
  decks: TournamentDeckResponse[],
  top: BracketInfo,
  limited = false,
): MatchData[][] | null {
  if (!matches.length || top === BracketInfo.NONE) return null;
  const players = new Map(decks.map(deck => [deck.tournamentDeck.meleePlayerUsername, deck]));
  return orderedBracketRounds(matches, bracketInfoToNumber[top], limited).map(ordered =>
    ordered.map(match => ({
      round: match.round,
      match,
      player1: players.get(match.p1Username) ?? null,
      player2: (match.p2Username && players.get(match.p2Username)) || null,
      winnerUsername: bracketWinner(match, limited),
      p1Username: match.p1Username,
      p2Username: match.p2Username,
      gameWins: match.gameWin,
      gameLosses: match.gameLose,
      gameDraws: match.gameDraw,
    })),
  );
}
