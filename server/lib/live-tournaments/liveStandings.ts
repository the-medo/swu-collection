import type { TournamentViewRound } from '../imports/tournamentImportLib.ts';

const MAX_STANDINGS_FALLBACK_ATTEMPTS = 5;

export const isSwissRoundName = (roundName: string | null | undefined) =>
  typeof roundName === 'string' && /^Round\s+\d+$/i.test(roundName.trim());

export const isTopCutRoundName = (roundName: string | null | undefined) => {
  if (!roundName) return false;

  const normalized = roundName
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '');

  return (
    /^(?:octo|quarter|semi)?finals?$/.test(normalized) || /^(?:top|roundof)\d+$/.test(normalized)
  );
};

/**
 * Returns completed rounds newest-first for standings lookup, stopping after the
 * latest completed Swiss round (and capped at MAX_STANDINGS_FALLBACK_ATTEMPTS) so
 * empty Melee responses never fan out across an entire tournament schedule.
 */
export const completedRoundsForStandings = (rounds: TournamentViewRound[]) => {
  const completed = rounds.filter(round => round.completed).sort((a, b) => b.number - a.number);
  const candidates: TournamentViewRound[] = [];

  for (const round of completed) {
    candidates.push(round);
    if (isSwissRoundName(round.name) || candidates.length >= MAX_STANDINGS_FALLBACK_ATTEMPTS) {
      break;
    }
  }

  return candidates;
};

export const canDeriveUndefeatedPlayers = (params: {
  standingsRoundNumber: number | null;
  currentRoundNumber: number | null;
  currentRoundName: string | null;
}) => {
  if (params.standingsRoundNumber === null || params.standingsRoundNumber < 4) {
    return false;
  }

  if (isTopCutRoundName(params.currentRoundName)) {
    return false;
  }

  // Standings may lag at most the single active round; older fallbacks can be stale.
  if (
    params.currentRoundNumber !== null &&
    params.standingsRoundNumber < params.currentRoundNumber - 1
  ) {
    return false;
  }

  return true;
};
