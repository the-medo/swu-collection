import type { CrossfireHistoryGame } from '../../../../../shared/types/crossfire.ts';

/** Games arrive newest first. Keep each replay, but show a completed series only once. */
export function historyRows(games: CrossfireHistoryGame[]) {
  const rows = new Map<string, { game: CrossfireHistoryGame; replays: CrossfireHistoryGame[] }>();
  for (const game of games) {
    const key =
      game.match?.status === 'complete' && game.match.bestOf === 3
        ? `match:${game.match.id}`
        : `game:${game.lobbyId}`;
    const row = rows.get(key);
    if (row) row.replays.push(game);
    else rows.set(key, { game, replays: [game] });
  }
  return [...rows.values()].map(({ game, replays }) => ({
    game,
    // The cursor pages games, so earlier games of a completed series may still be on the next page.
    missingEarlierGames:
      game.match?.status === 'complete' &&
      game.match.bestOf === 3 &&
      game.match.gameNumber > replays.length,
    replays: replays.sort((a, b) => (a.match?.gameNumber ?? 1) - (b.match?.gameNumber ?? 1)),
  }));
}
export function gameOutcome(game: CrossfireHistoryGame) {
  if (!game.result) return null;
  return game.result.winner === null ? 'Draw' : game.result.winner === game.mySeat ? 'Won' : 'Lost';
}

export function gameNote(game: CrossfireHistoryGame, grouped: boolean) {
  if (game.status === 'abandoned') return 'Abandoned — incompatible version';
  if (game.exit?.status === 'pending')
    return game.match && game.result
      ? `Game ${game.match.gameNumber} · ${gameOutcome(game)} · Leaving…`
      : 'Leaving…';
  if (game.exit?.status === 'forfeit')
    return game.exit.seat === game.mySeat ? 'You forfeited' : 'Opponent forfeited';
  if (game.status === 'running') return 'In progress';
  if (grouped) return null;
  if (game.bestOf === 3 && game.match && game.result)
    return `Game ${game.match.gameNumber} · ${gameOutcome(game)}`;
  return game.round ? `Round ${game.round}` : null;
}
