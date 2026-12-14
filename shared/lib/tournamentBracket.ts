// The website and extension use the same advancement order, including player-two wins.
type Match = {
  round: number;
  isBye: boolean;
  p1Username: string;
  p2Username: string | null;
  gameWin: number;
  gameLose: number;
  result: number;
};

export const roundName = (index: number, roundCount: number) =>
  ['Final', 'Semifinals', 'Quarterfinals', 'Round of 16'][roundCount - index - 1] ??
  `Round ${index + 1}`;

// Preserve constructed forfeits. Limited imports use a zero score for double forfeits.
export const bracketWinner = (match: Match, limited = false) =>
  match.result === 3
    ? match.p1Username
    : match.result === 0 && (!limited || match.gameWin + match.gameLose > 0)
      ? match.p2Username
      : null;

export function orderedBracketRounds<T extends Match>(
  matches: readonly T[],
  size: number,
  limited = false,
): T[][] {
  const rounds = [...new Set(matches.map(match => match.round))].sort((a, b) => b - a);
  const processed: T[][] = [];
  // Work backwards from the final. Each winner feeds the corresponding next-round slot.
  for (let index = 0; index < Math.log2(size); index++) {
    const candidates = matches.filter(match => match.round === rounds[index] && !match.isBye);
    const ordered: T[] = [];
    for (const next of processed[index - 1] ?? []) {
      for (const username of [next.p1Username, next.p2Username]) {
        if (!username) continue;
        const previous = candidates.find(match => bracketWinner(match, limited) === username);
        if (previous && !ordered.includes(previous)) ordered.push(previous);
      }
    }
    ordered.push(...candidates.filter(match => !ordered.includes(match)));
    processed.push(ordered);
  }
  return processed.reverse();
}
