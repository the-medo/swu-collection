import { afterEach, expect, test } from 'bun:test';
import {
  canDeriveUndefeatedPlayers,
  completedRoundsForStandings,
  isTopCutRoundName,
} from './liveStandings.ts';
import { fetchLiveTournamentProgressFromMelee } from './melee.ts';
import type { TournamentViewRound } from '../imports/tournamentImportLib.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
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
    GameRecord: '10-2-0',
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

function parseStandingRoundId(init?: RequestInit) {
  const body = typeof init?.body === 'string' ? init.body : '';
  return Number(new URLSearchParams(body).get('roundId'));
}

test('completedRoundsForStandings stops at the latest completed Swiss round and caps fallback attempts', () => {
  const swissRounds: TournamentViewRound[] = [
    { id: 101, number: 1, name: 'Round 1', started: true, completed: true },
    { id: 102, number: 2, name: 'Round 2', started: true, completed: true },
    { id: 103, number: 3, name: 'Round 3', started: true, completed: false },
    { id: 104, number: 4, name: 'Round 4', started: false, completed: false },
  ];
  expect(completedRoundsForStandings(swissRounds).map(round => round.number)).toEqual([2]);

  const topCutRounds: TournamentViewRound[] = [
    { id: 101, number: 1, name: 'Round 1', started: true, completed: true },
    { id: 102, number: 2, name: 'Round 2', started: true, completed: true },
    { id: 103, number: 3, name: 'Round 3', started: true, completed: true },
    { id: 104, number: 4, name: 'Quarterfinals', started: true, completed: true },
    { id: 105, number: 5, name: 'Semifinals', started: true, completed: true },
    { id: 106, number: 6, name: 'Finals', started: true, completed: false },
  ];
  expect(completedRoundsForStandings(topCutRounds).map(round => round.number)).toEqual([5, 4, 3]);

  const customNamedRounds: TournamentViewRound[] = Array.from({ length: 8 }, (_, index) => ({
    id: 200 + index,
    number: index + 1,
    name: `Stage ${index + 1}`,
    started: true,
    completed: true,
  }));
  expect(completedRoundsForStandings(customNamedRounds).map(round => round.number)).toEqual([
    8, 7, 6, 5, 4,
  ]);

  expect(
    completedRoundsForStandings([
      { id: 101, number: 1, name: 'Round 1', started: true, completed: false },
    ]),
  ).toEqual([]);
});

test('canDeriveUndefeatedPlayers allows current Swiss rounds 4+ and hides top cut or stale fallbacks', () => {
  expect(isTopCutRoundName('Quarterfinals')).toBe(true);
  expect(isTopCutRoundName('Semifinals')).toBe(true);
  expect(isTopCutRoundName('Finals')).toBe(true);
  expect(isTopCutRoundName('Octofinals')).toBe(true);
  expect(isTopCutRoundName('Top 8')).toBe(true);
  expect(isTopCutRoundName('Round 6')).toBe(false);

  expect(
    canDeriveUndefeatedPlayers({
      standingsRoundNumber: 4,
      currentRoundNumber: 5,
      currentRoundName: 'Round 5',
    }),
  ).toBe(true);
  expect(
    canDeriveUndefeatedPlayers({
      standingsRoundNumber: 3,
      currentRoundNumber: 4,
      currentRoundName: 'Round 4',
    }),
  ).toBe(false);
  expect(
    canDeriveUndefeatedPlayers({
      standingsRoundNumber: 6,
      currentRoundNumber: 7,
      currentRoundName: 'Quarterfinals',
    }),
  ).toBe(false);
  expect(
    canDeriveUndefeatedPlayers({
      standingsRoundNumber: 6,
      currentRoundNumber: 8,
      currentRoundName: 'Semifinals',
    }),
  ).toBe(false);
  expect(
    canDeriveUndefeatedPlayers({
      standingsRoundNumber: 4,
      currentRoundNumber: 6,
      currentRoundName: 'Round 6',
    }),
  ).toBe(false);
});

test('fetches standings from the latest completed round while a later round is running', async () => {
  const rounds = [
    { id: 101, name: 'Round 1', started: true, completed: true },
    { id: 102, name: 'Round 2', started: true, completed: true },
    { id: 103, name: 'Round 3', started: true, completed: true },
    { id: 104, name: 'Round 4', started: true, completed: true },
    { id: 105, name: 'Round 5', started: true, completed: true },
    { id: 106, name: 'Round 6', started: true, completed: true },
    { id: 107, name: 'Quarterfinals', started: true, completed: true },
    { id: 108, name: 'Semifinals', started: true, completed: false },
  ];
  const requestedStandingRoundIds: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/Tournament/View/')) {
      return new Response(buildViewHtml(rounds));
    }
    if (url.includes('/Standing/GetRoundStandings')) {
      const roundId = parseStandingRoundId(init);
      requestedStandingRoundIds.push(roundId);
      if (roundId === 107) {
        return Response.json({
          recordsTotal: 2,
          data: [standingRow(1, 'Hiere', 5, '5-2-0'), standingRow(2, 'CheBato', 11, '4-2-0')],
        });
      }
      return Response.json({ recordsTotal: 0, data: [] });
    }
    if (url.includes('/Match/GetRoundMatches/108')) {
      return Response.json({
        recordsTotal: 2,
        data: [
          matchRow('sf-1', { id: 10, name: 'Alice' }, { id: 11, name: 'Bob' }),
          matchRow('sf-2', { id: 12, name: 'Cara' }, { id: 13, name: 'Dan' }),
        ],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  const importedRoundMatchStates = new Map(
    [1, 2, 3, 4, 5, 6, 7].map(number => [number, { matchCount: 4, pendingResultCount: 0 }]),
  );
  const progress = await fetchLiveTournamentProgressFromMelee({
    meleeId: '99901',
    importedRoundMatchStates,
  });

  expect(requestedStandingRoundIds).toEqual([107]);
  expect(progress.roundNumber).toBe(8);
  expect(progress.roundName).toBe('Semifinals');
  expect(progress.standingsRoundNumber).toBe(7);
  expect(progress.standings.map(s => [s.displayName, s.rank, s.matchRecord])).toEqual([
    ['Hiere', 5, '5-2-0'],
    ['CheBato', 11, '4-2-0'],
  ]);
  expect(progress.matchesTotal).toBe(2);
  expect(progress.matchesRemaining).toBe(2);
  expect(progress.additionalData?.liveCurrentRoundId).toBe(108);
  expect(progress.additionalData?.liveStandingRoundId).toBe(107);
});

test('falls back to the previous completed round when a completed top-cut round returns empty standings', async () => {
  const rounds = [
    { id: 201, name: 'Round 1', started: true, completed: true },
    { id: 202, name: 'Round 2', started: true, completed: true },
    { id: 203, name: 'Round 3', started: true, completed: true },
    { id: 204, name: 'Round 4', started: true, completed: true },
    { id: 205, name: 'Round 5', started: true, completed: true },
    { id: 206, name: 'Round 6', started: true, completed: true },
    { id: 207, name: 'Quarterfinals', started: true, completed: true },
    { id: 208, name: 'Semifinals', started: true, completed: false },
  ];
  const requestedStandingRoundIds: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/Tournament/View/')) {
      return new Response(buildViewHtml(rounds));
    }
    if (url.includes('/Standing/GetRoundStandings')) {
      const roundId = parseStandingRoundId(init);
      requestedStandingRoundIds.push(roundId);
      if (roundId === 206) {
        return Response.json({
          recordsTotal: 2,
          data: [standingRow(1, 'Hiere', 6, '5-1-0'), standingRow(2, 'CheBato', 12, '4-2-0')],
        });
      }
      return Response.json({ recordsTotal: 0, data: [] });
    }
    if (url.includes('/Match/GetRoundMatches/208')) {
      return Response.json({ recordsTotal: 0, data: [] });
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  const importedRoundMatchStates = new Map(
    [1, 2, 3, 4, 5, 6, 7].map(number => [number, { matchCount: 4, pendingResultCount: 0 }]),
  );
  const progress = await fetchLiveTournamentProgressFromMelee({
    meleeId: '99902',
    importedRoundMatchStates,
  });

  expect(requestedStandingRoundIds).toEqual([207, 206]);
  expect(progress.roundNumber).toBe(8);
  expect(progress.standingsRoundNumber).toBe(6);
  expect(progress.additionalData?.liveStandingRoundId).toBe(206);
  expect(progress.standings).toHaveLength(2);
});

test('skips GetRoundStandings while Round 1 is still in progress', async () => {
  const rounds = [
    { id: 301, name: 'Round 1', started: true, completed: false },
    { id: 302, name: 'Round 2', started: false, completed: false },
  ];
  const requestedStandingRoundIds: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/Tournament/View/')) {
      return new Response(buildViewHtml(rounds));
    }
    if (url.includes('/Standing/GetRoundStandings')) {
      requestedStandingRoundIds.push(parseStandingRoundId(init));
      return Response.json({ recordsTotal: 0, data: [] });
    }
    if (url.includes('/Match/GetRoundMatches/301')) {
      return Response.json({
        recordsTotal: 1,
        data: [matchRow('r1-1', { id: 1, name: 'Alice' }, { id: 2, name: 'Bob' })],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  const progress = await fetchLiveTournamentProgressFromMelee({ meleeId: '99903' });

  expect(requestedStandingRoundIds).toEqual([]);
  expect(progress.roundNumber).toBe(1);
  expect(progress.standingsRoundNumber).toBeNull();
  expect(progress.standings).toEqual([]);
  expect(progress.additionalData?.liveStandingRoundId).toBeNull();
});

test('stops standings fallback after the latest completed Swiss round when every round is empty', async () => {
  const rounds = [
    { id: 401, name: 'Round 1', started: true, completed: true },
    { id: 402, name: 'Round 2', started: true, completed: true },
    { id: 403, name: 'Round 3', started: true, completed: true },
    { id: 404, name: 'Round 4', started: true, completed: true },
    { id: 405, name: 'Round 5', started: true, completed: true },
    { id: 406, name: 'Round 6', started: true, completed: true },
    { id: 407, name: 'Quarterfinals', started: true, completed: true },
    { id: 408, name: 'Semifinals', started: true, completed: false },
  ];
  const requestedStandingRoundIds: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/Tournament/View/')) {
      return new Response(buildViewHtml(rounds));
    }
    if (url.includes('/Standing/GetRoundStandings')) {
      requestedStandingRoundIds.push(parseStandingRoundId(init));
      return Response.json({ recordsTotal: 0, data: [] });
    }
    if (url.includes('/Match/GetRoundMatches/408')) {
      return Response.json({ recordsTotal: 0, data: [] });
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  const importedRoundMatchStates = new Map(
    [1, 2, 3, 4, 5, 6, 7].map(number => [number, { matchCount: 4, pendingResultCount: 0 }]),
  );
  const progress = await fetchLiveTournamentProgressFromMelee({
    meleeId: '99904',
    importedRoundMatchStates,
  });

  expect(requestedStandingRoundIds).toEqual([407, 406]);
  expect(progress.standingsRoundNumber).toBeNull();
  expect(progress.standings).toEqual([]);
  expect(progress.additionalData?.liveStandingRoundId).toBeNull();
});

test('keeps match and round updates when a fallback standings request fails', async () => {
  const rounds = [
    { id: 501, name: 'Round 1', started: true, completed: true },
    { id: 502, name: 'Round 2', started: true, completed: true },
    { id: 503, name: 'Round 3', started: true, completed: true },
    { id: 504, name: 'Round 4', started: true, completed: true },
    { id: 505, name: 'Round 5', started: true, completed: true },
    { id: 506, name: 'Round 6', started: true, completed: true },
    { id: 507, name: 'Quarterfinals', started: true, completed: true },
    { id: 508, name: 'Semifinals', started: true, completed: false },
  ];
  const requestedStandingRoundIds: number[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/Tournament/View/')) {
      return new Response(buildViewHtml(rounds));
    }
    if (url.includes('/Standing/GetRoundStandings')) {
      const roundId = parseStandingRoundId(init);
      requestedStandingRoundIds.push(roundId);
      if (roundId === 506) {
        return new Response('Upstream error', { status: 502, statusText: 'Bad Gateway' });
      }
      return Response.json({ recordsTotal: 0, data: [] });
    }
    if (url.includes('/Match/GetRoundMatches/508')) {
      return Response.json({
        recordsTotal: 1,
        data: [matchRow('sf-1', { id: 10, name: 'Alice' }, { id: 11, name: 'Bob' })],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;

  const importedRoundMatchStates = new Map(
    [1, 2, 3, 4, 5, 6, 7].map(number => [number, { matchCount: 4, pendingResultCount: 0 }]),
  );
  const progress = await fetchLiveTournamentProgressFromMelee({
    meleeId: '99905',
    importedRoundMatchStates,
  });

  expect(requestedStandingRoundIds).toEqual([507, 506]);
  expect(progress.roundNumber).toBe(8);
  expect(progress.roundName).toBe('Semifinals');
  expect(progress.standingsRoundNumber).toBeNull();
  expect(progress.standings).toEqual([]);
  expect(progress.matches).toHaveLength(1);
  expect(progress.matchesTotal).toBe(1);
  expect(progress.matchesRemaining).toBe(1);
});
