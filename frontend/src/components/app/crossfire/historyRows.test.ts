import { expect, test } from 'bun:test';
import { historyRows, gameNote, gameOutcome } from './historyRows.ts';
import type { CrossfireHistoryGame } from '../../../../../shared/types/crossfire.ts';

const fixture = (id: string, n: number): CrossfireHistoryGame => ({
  gameId: id + n,
  lobbyId: id + n,
  status: 'finalized',
  bestOf: 3,
  leaders: null,
  mySeat: 'p1',
  opponent: 'Rival',
  startedAt: '2026-02-01T10:00:00Z',
  endedAt: '2026-02-01T11:00:00Z',
  round: 2,
  result: { winner: n === 2 ? 'p2' : 'p1', reason: 'base-defeat' },
  match: {
    id,
    gameNumber: n,
    bestOf: 3,
    status: 'complete',
    outcome: 'win',
    reason: 'score',
    wins: 2,
    losses: 1,
  },
});
test('completed matches share a score and keep each replay in game order', () => {
  const rows = historyRows([fixture('a', 3), fixture('b', 1), fixture('a', 2), fixture('a', 1)]);
  expect(rows.map(row => row.game.gameId)).toEqual(['a3', 'b1']);
  expect(rows[0]!.replays.map(gameOutcome)).toEqual(['Won', 'Lost', 'Won']);
  expect(gameNote(rows[0]!.game, true)).toBeNull();
});
test('forfeit takes precedence over a temporary lead and unfinished games are not grouped', () => {
  const first = fixture('a', 1);
  const latest = fixture('a', 2);
  first.exit = { status: 'forfeit', seat: 'p1' };
  expect(gameNote(first, false)).toBe('You forfeited');
  latest.exit = first.exit;
  const [series] = historyRows([latest, first]);
  expect(series!.replays.map(gameOutcome)).toEqual(['Won', 'Lost']);
  expect(gameNote(series!.game, true)).toBe('You forfeited');
  first.exit = { status: 'pending', seat: 'p1' };
  expect(gameNote(first, false)).toBe('Game 1 · Won · Leaving…');
  latest.match!.status = 'in-progress';
  first.match!.status = 'in-progress';
  expect(historyRows([latest, first])).toHaveLength(2);
});

test('a series split by a page cursor shows which row needs earlier games', () => {
  const page = [fixture('a', 3), fixture('b', 1)];
  expect(historyRows(page).map(row => row.missingEarlierGames)).toEqual([true, false]);
  const [whole] = historyRows([...page, fixture('a', 2), fixture('a', 1)]);
  expect(whole!.missingEarlierGames).toBe(false);
  expect(whole!.replays.map(gameOutcome)).toEqual(['Won', 'Lost', 'Won']);
});
