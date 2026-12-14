import { afterAll, afterEach, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { user } from '../../db/schema/auth-schema.ts';
import { tournament } from '../../db/schema/tournament.ts';
import {
  player,
  playerWatch,
  tournamentStanding,
  tournamentWeekend,
  tournamentWeekendMatch,
  tournamentWeekendTournament,
} from '../../db/schema/tournament_weekend.ts';
import { clearLiveTournamentHomeCache } from './liveTournamentHomeCache.ts';
import { liveTournamentProgressCheck } from './liveTournamentProgressCheck.ts';
import { getTournamentWeekendDetail } from './tournamentWeekendDetail.ts';
import { getLiveTournamentBracket, getLiveTournamentHome } from './tournamentWeekendLiveHome.ts';

const enabled = process.env.SWUBASE_LIVE_STANDINGS_DB_TEST === '1';
const databaseTest = test.skipIf(!enabled);
if (enabled) {
  const target = new URL(process.env.DATABASE_URL!);
  if (target.hostname !== '127.0.0.1' || !target.pathname.startsWith('/swubase_')) {
    throw new Error('Tests require the isolated worktree database');
  }
}

const originalFetch = globalThis.fetch;
const weekendIds: string[] = [];
const tournamentIds: string[] = [];
const userIds: string[] = [];
const playerNames: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
});

afterAll(async () => {
  for (const weekendId of weekendIds) {
    clearLiveTournamentHomeCache(weekendId);
  }
  if (weekendIds.length) {
    await db.delete(tournamentWeekend).where(inArray(tournamentWeekend.id, weekendIds));
  }
  if (tournamentIds.length) {
    await db.delete(tournament).where(inArray(tournament.id, tournamentIds));
  }
  if (playerNames.length) {
    await db.delete(player).where(inArray(player.displayName, playerNames));
  }
  if (userIds.length) {
    await db.delete(user).where(inArray(user.id, userIds));
  }
});

function buildViewHtml(
  rounds: Array<{ id: number; name: string; started: boolean; completed: boolean }>,
) {
  const standingsButtons = rounds
    .map(
      round =>
        `<button class="round-selector" data-id="${round.id}" data-name="${round.name}" data-is-completed="${round.completed}"></button>`,
    )
    .join('');
  const pairingsButtons = rounds
    .map(
      round =>
        `<button class="round-selector" data-id="${round.id}" data-name="${round.name}" data-is-started="${round.started}"></button>`,
    )
    .join('');

  return (
    `<div id="standings-round-selector-container">${standingsButtons}</div>` +
    `<div id="pairings-round-selector-container">${pairingsButtons}</div>`
  );
}

function standingRow(id: number, displayName: string, rank: number, matchRecord: string) {
  return {
    Rank: rank,
    Points: Number(matchRecord.split('-')[0]) * 3,
    MatchRecord: matchRecord,
    GameRecord: '12-2-0',
    Team: { Players: [{ ID: id, DisplayName: displayName }] },
  };
}

function matchRow(
  guid: string,
  p1: { id: number; name: string; wins?: number },
  p2: { id: number; name: string; wins?: number },
  confirmedAt?: string,
) {
  return {
    Guid: guid,
    HasResult: Boolean(confirmedAt),
    ResultString: confirmedAt ? 'Confirmed' : 'Not reported',
    ResultConfirmed: confirmedAt ?? null,
    Competitors: [
      {
        Team: { Players: [{ ID: p1.id, DisplayName: p1.name }] },
        GameWinsAndGameByes: p1.wins ?? 0,
      },
      {
        Team: { Players: [{ ID: p2.id, DisplayName: p2.name }] },
        GameWinsAndGameByes: p2.wins ?? 0,
      },
    ],
  };
}

databaseTest(
  'live standings advance past earlier snapshots while a later round is running and keep home, bracket, and detail reads populated',
  async () => {
    const suffix = randomUUID().slice(0, 8);
    const userId = `standings-test-${suffix}`;
    const weekendId = randomUUID();
    const tournamentId = randomUUID();
    const cheBato = `CheBato-${suffix}`;
    const hiere = `Hiere-${suffix}`;
    const unbeaten = `Unbeaten-${suffix}`;
    const opponent = `Opponent-${suffix}`;
    const semi1 = `SemiA-${suffix}`;
    const semi2 = `SemiB-${suffix}`;

    userIds.push(userId);
    weekendIds.push(weekendId);
    tournamentIds.push(tournamentId);
    playerNames.push(cheBato, hiere, unbeaten, opponent, semi1, semi2);

    await db.insert(user).values({
      id: userId,
      name: 'Standings test',
      displayName: userId,
      currency: 'USD',
      email: `${userId}@example.invalid`,
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db
      .insert(player)
      .values(
        [cheBato, hiere, unbeaten, opponent, semi1, semi2].map(displayName => ({ displayName })),
      );
    await db.insert(playerWatch).values([
      { userId, playerDisplayName: cheBato },
      { userId, playerDisplayName: hiere },
    ]);
    await db.insert(tournament).values({
      id: tournamentId,
      userId,
      type: 'pq',
      location: 'IT',
      continent: 'Europe',
      name: 'PQ - Venezia fixture',
      attendance: 64,
      format: 1,
      days: 1,
      date: new Date('2026-12-13'),
      meleeId: '54321',
    });
    await db.insert(tournamentWeekend).values({
      id: weekendId,
      date: '2026-12-12',
      name: 'Standings fixture weekend',
    });
    await db.insert(tournamentWeekendTournament).values({
      tournamentWeekendId: weekendId,
      tournamentId,
      status: 'running',
      roundNumber: 3,
      roundName: 'Round 3',
      matchesTotal: 32,
      matchesRemaining: 0,
    });

    // Seed stale Round 3 snapshot and completed rounds 1-4 matches so the first poll tests Swiss
    // Round 5 running (with Round 4 standings), then advances into Semifinals.
    await db.insert(tournamentStanding).values([
      {
        tournamentId,
        playerDisplayName: cheBato,
        roundNumber: 3,
        rank: 2,
        points: 9,
        gameRecord: '6-1-0',
        matchRecord: '3-0-0',
      },
      {
        tournamentId,
        playerDisplayName: hiere,
        roundNumber: 3,
        rank: 17,
        points: 6,
        gameRecord: '5-3-0',
        matchRecord: '2-1-0',
      },
    ]);
    await db.insert(tournamentWeekendMatch).values(
      [1, 2, 3, 4].map(roundNumber => ({
        tournamentId,
        roundNumber,
        matchKey: `seed-r${roundNumber}`,
        playerDisplayName1: cheBato,
        playerDisplayName2: opponent,
        player1GameWin: 2,
        player2GameWin: 0,
        updatedAt: '2026-12-13T12:00:00Z',
      })),
    );

    const roundsRunningRound5 = [
      { id: 101, name: 'Round 1', started: true, completed: true },
      { id: 102, name: 'Round 2', started: true, completed: true },
      { id: 103, name: 'Round 3', started: true, completed: true },
      { id: 104, name: 'Round 4', started: true, completed: true },
      { id: 105, name: 'Round 5', started: true, completed: false },
    ];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/Tournament/View/')) {
        return new Response(buildViewHtml(roundsRunningRound5));
      }
      if (url.includes('/Standing/GetRoundStandings')) {
        const roundId = Number(new URLSearchParams(String(init?.body ?? '')).get('roundId'));
        if (roundId === 104) {
          return Response.json({
            recordsTotal: 3,
            data: [
              standingRow(1, unbeaten, 1, '4-0-0'),
              standingRow(2, hiere, 8, '3-1-0'),
              standingRow(3, cheBato, 10, '3-1-0'),
            ],
          });
        }
        return Response.json({ recordsTotal: 0, data: [] });
      }
      if (url.includes('/Match/GetRoundMatches/105')) {
        return Response.json({
          recordsTotal: 1,
          data: [matchRow('r5-1', { id: 3, name: cheBato }, { id: 4, name: opponent })],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    const round5Result = await liveTournamentProgressCheck({ weekendId, tournamentId });
    expect(round5Result).toMatchObject({
      type: 'checked',
      roundNumber: 5,
      roundName: 'Round 5',
      standingsCount: 3,
      matchesRemaining: 1,
    });
    expect(
      round5Result.type === 'checked' && round5Result.undefeatedPlayers.map(p => p.displayName),
    ).toEqual([unbeaten]);

    const homeDuringSwiss = (await getLiveTournamentHome(weekendId, userId))!;
    expect(
      homeDuringSwiss.tournaments[0]!.undefeatedPlayers.map(s => [
        s.playerDisplayName,
        s.roundNumber,
      ]),
    ).toEqual([[unbeaten, 4]]);
    expect(homeDuringSwiss.tournaments[0]!.championStanding).toBeNull();

    await db
      .update(tournamentWeekendMatch)
      .set({ player1GameWin: 2, player2GameWin: 0, updatedAt: '2026-12-13T14:00:00Z' })
      .where(
        and(
          eq(tournamentWeekendMatch.tournamentId, tournamentId),
          eq(tournamentWeekendMatch.matchKey, 'r5-1'),
        ),
      );

    const roundsRunningSemis = [
      { id: 101, name: 'Round 1', started: true, completed: true },
      { id: 102, name: 'Round 2', started: true, completed: true },
      { id: 103, name: 'Round 3', started: true, completed: true },
      { id: 104, name: 'Round 4', started: true, completed: true },
      { id: 105, name: 'Round 5', started: true, completed: true },
      { id: 106, name: 'Round 6', started: true, completed: true },
      { id: 107, name: 'Quarterfinals', started: true, completed: true },
      { id: 108, name: 'Semifinals', started: true, completed: false },
    ];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/Tournament/View/')) {
        return new Response(buildViewHtml(roundsRunningSemis));
      }
      if (url.includes('/Standing/GetRoundStandings')) {
        const roundId = Number(new URLSearchParams(String(init?.body ?? '')).get('roundId'));
        // Quarterfinals returns empty standings -> must fall back to Round 6.
        if (roundId === 106) {
          return Response.json({
            recordsTotal: 3,
            data: [
              standingRow(1, unbeaten, 1, '6-0-0'),
              standingRow(2, hiere, 6, '5-1-0'),
              standingRow(3, cheBato, 11, '4-2-0'),
            ],
          });
        }
        return Response.json({ recordsTotal: 0, data: [] });
      }
      if (url.includes('/Match/GetRoundMatches/106')) {
        return Response.json({
          recordsTotal: 1,
          data: [
            matchRow(
              'r6-chebato',
              { id: 3, name: cheBato, wins: 2 },
              { id: 4, name: opponent, wins: 1 },
              '2026-12-13T15:00:00Z',
            ),
          ],
        });
      }
      if (url.includes('/Match/GetRoundMatches/107')) {
        return Response.json({
          recordsTotal: 2,
          data: [
            matchRow(
              'qf-hiere',
              { id: 2, name: hiere, wins: 0 },
              { id: 6, name: semi2, wins: 2 },
              '2026-12-13T16:15:00Z',
            ),
            // Swiss undefeated player is knocked out in Quarterfinals.
            matchRow(
              'qf-unbeaten',
              { id: 1, name: unbeaten, wins: 1 },
              { id: 5, name: semi1, wins: 2 },
              '2026-12-13T16:20:00Z',
            ),
          ],
        });
      }
      if (url.includes('/Match/GetRoundMatches/108')) {
        return Response.json({
          recordsTotal: 2,
          data: [
            matchRow('sf-1', { id: 5, name: semi1 }, { id: 4, name: opponent }),
            matchRow('sf-2', { id: 6, name: semi2 }, { id: 4, name: opponent }),
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    const progressResult = await liveTournamentProgressCheck({ weekendId, tournamentId });
    expect(progressResult).toMatchObject({
      type: 'checked',
      roundNumber: 8,
      roundName: 'Semifinals',
      standingsCount: 3,
      matchesRemaining: 2,
    });
    // Undefeated list must stay empty in top cut so an eliminated Swiss 6-0-0 player is not shown.
    expect(progressResult.type === 'checked' && progressResult.undefeatedPlayers).toEqual([]);

    // Standings must be persisted under roundNumber = 6 (where they came from), not active round 8.
    const savedStandings = await db
      .select()
      .from(tournamentStanding)
      .where(eq(tournamentStanding.tournamentId, tournamentId));
    expect([...new Set(savedStandings.map(row => row.roundNumber))].sort((a, b) => a - b)).toEqual([
      3, 4, 6,
    ]);

    const home = (await getLiveTournamentHome(weekendId, userId))!;
    const tournamentEntry = home.tournaments[0]!;
    expect(tournamentEntry.weekendTournament.roundNumber).toBe(8);
    expect(tournamentEntry.undefeatedPlayers).toEqual([]);
    // Do not misattribute Round 6 rank #1 as champion while active round is 8.
    expect(tournamentEntry.championStanding).toBeNull();

    const watchedCheBato = home.watchedPlayers.find(p => p.displayName === cheBato)!
      .tournaments[0]!;
    const watchedHiere = home.watchedPlayers.find(p => p.displayName === hiere)!.tournaments[0]!;
    expect(watchedCheBato.standing).toMatchObject({
      roundNumber: 6,
      rank: 11,
      matchRecord: '4-2-0',
    });
    expect(watchedCheBato.latestMatch).toMatchObject({
      roundNumber: 6,
      outcome: 'win',
      playerGameWins: 2,
      opponentGameWins: 1,
    });
    expect(watchedHiere.standing).toMatchObject({
      roundNumber: 6,
      rank: 6,
      matchRecord: '5-1-0',
    });
    expect(watchedHiere.latestMatch).toMatchObject({
      roundNumber: 7,
      outcome: 'loss',
      playerGameWins: 0,
      opponentGameWins: 2,
    });

    const bracket = (await getLiveTournamentBracket(weekendId, tournamentId))!;
    expect(
      bracket.topStandings.map(row => [row.player.displayName, row.standing.roundNumber]),
    ).toEqual([
      [unbeaten, 6],
      [hiere, 6],
      [cheBato, 6],
    ]);

    const detail = (await getTournamentWeekendDetail(weekendId, userId))!;
    expect(
      detail.tournaments[0]!.standings.map(row => [
        row.player.displayName,
        row.standing.roundNumber,
      ]),
    ).toEqual([
      [unbeaten, 6],
      [hiere, 6],
      [cheBato, 6],
    ]);

    // When Finals completes with final standings, championStanding is populated from the final round.
    const roundsFinished = [
      ...roundsRunningSemis.slice(0, 7),
      { id: 108, name: 'Semifinals', started: true, completed: true },
      { id: 109, name: 'Finals', started: true, completed: true },
    ];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/Tournament/View/')) {
        return new Response(buildViewHtml(roundsFinished));
      }
      if (url.includes('/Standing/GetRoundStandings')) {
        const roundId = Number(new URLSearchParams(String(init?.body ?? '')).get('roundId'));
        if (roundId === 109) {
          return Response.json({
            recordsTotal: 2,
            data: [standingRow(5, semi1, 1, '8-1-0'), standingRow(6, semi2, 2, '7-2-0')],
          });
        }
        return Response.json({ recordsTotal: 0, data: [] });
      }
      if (url.includes('/Match/GetRoundMatches/108')) {
        return Response.json({
          recordsTotal: 1,
          data: [
            matchRow(
              'sf-1',
              { id: 5, name: semi1, wins: 2 },
              { id: 4, name: opponent, wins: 1 },
              '2026-12-13T17:15:00Z',
            ),
          ],
        });
      }
      if (url.includes('/Match/GetRoundMatches/109')) {
        return Response.json({
          recordsTotal: 1,
          data: [
            matchRow(
              'finals-1',
              { id: 5, name: semi1, wins: 2 },
              { id: 6, name: semi2, wins: 1 },
              '2026-12-13T18:15:00Z',
            ),
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    await liveTournamentProgressCheck({ weekendId, tournamentId });
    const homeAfterFinals = (await getLiveTournamentHome(weekendId, userId))!;
    expect(homeAfterFinals.tournaments[0]!.championStanding).toMatchObject({
      roundNumber: 9,
      rank: 1,
      playerDisplayName: semi1,
    });
  },
  20000,
);
