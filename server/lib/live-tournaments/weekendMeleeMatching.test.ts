import { afterEach, expect, test } from 'bun:test';
import { matchWeekendListings } from './weekendMeleeMatching.ts';
import {
  getTournamentWeekendWindow,
  isSaturdayDateString,
} from './tournamentWeekendMaintenance.ts';
import { getWeekendListings } from './weekendListings.ts';
import { zWeekendMeleeAssignments } from '../../../types/TournamentMeleeIds.ts';

const id = crypto.randomUUID();
const tournament = {
  id,
  name: 'PQ - Montréal, CA',
  type: 'pq',
  location: 'CA',
  date: new Date('2026-12-12'),
  format: 1,
  updatedAt: new Date(),
  additionalInfo: {
    venueName: 'Cards & Co.',
    city: 'Montréal',
    country: 'Canada',
  },
};
const listing = {
  meleeId: '121',
  name: 'Planetary Qualifier Montreal',
  level: 'Planetary Qualifier',
  date: '2026-12-12',
  city: 'Montreal',
  venue: 'Cards & Co',
  country: 'Canada',
};

test('weekend dates stay on Saturday and Sunday across month boundaries', () => {
  expect(isSaturdayDateString('2026-02-28')).toBe(true);
  expect(isSaturdayDateString('2026-03-01')).toBe(false);
  expect(isSaturdayDateString('2026-02-29')).toBe(false);
  expect(getTournamentWeekendWindow('2026-02-28')).toEqual({
    startDate: '2026-02-28',
    endDate: '2026-03-01',
  });
});

test('unique matches compare dates, venue, city, title and format independently', () => {
  const match = (override: Partial<typeof listing>) =>
    matchWeekendListings([tournament], [{ ...listing, ...override }])[0];
  expect(match({})).toMatchObject({
    status: 'suggested',
    suggestedId: '121',
    name: tournament.name,
  });
  expect(
    matchWeekendListings([{ ...tournament, name: 'PQ - Toronto, CA' }], [listing])[0].status,
  ).toBe('review');
  for (const override of [
    { date: '2026-12-13' },
    { name: 'Planetary Qualifier Toronto' },
    { level: 'Planetary Qualifier Eternal' },
    { venue: 'Games' },
  ]) {
    expect(match(override).status).toBe('review');
  }
  expect(match({ country: 'USA' }).status).toBe('missing');
  expect(match({ venue: 'Other', city: 'Unknown' }).status).toBe('missing');
});

test('ambiguous matches in either direction are never selected automatically', () => {
  expect(
    matchWeekendListings([tournament], [listing, { ...listing, meleeId: '122' }])[0],
  ).toMatchObject({ status: 'review', suggestedId: null });
  const rows = matchWeekendListings(
    [tournament, { ...tournament, id: crypto.randomUUID() }],
    [listing],
  );
  expect(rows.map(row => row.status)).toEqual(['review', 'review']);
});

test('location country codes match listed country names when the country field is absent', () => {
  const local = {
    ...tournament,
    additionalInfo: { city: 'Montréal', venueName: 'Cards & Co.' },
  };
  expect(matchWeekendListings([local], [listing])[0].status).toBe('suggested');
});

test('name comparisons appear ahead of tournaments that have no matching result', () => {
  const missing = { ...tournament, id: crypto.randomUUID(), additionalInfo: {} };
  const rows = matchWeekendListings([missing, tournament], [listing]);
  expect(rows.map(row => row.status)).toEqual(['suggested', 'missing']);
});

test('rejects duplicate tournaments, duplicate IDs and invalid IDs before writing', () => {
  const assignment = {
    tournamentId: id,
    updatedAt: tournament.updatedAt.toISOString(),
    meleeId: '121',
  };
  const valid = (assignments: unknown[]) =>
    zWeekendMeleeAssignments.safeParse({ date: listing.date, assignments }).success;
  expect(valid([assignment])).toBe(true);
  expect(valid([assignment, { ...assignment, tournamentId: crypto.randomUUID() }])).toBe(false);
  expect(valid([assignment, { ...assignment, meleeId: '122' }])).toBe(false);
  for (const meleeId of ['', '0', '0121', '12x', '-1', 'https://melee.gg/Tournament/View/121']) {
    expect(valid([{ ...assignment, meleeId }])).toBe(false);
  }
});

const originalFetch = globalThis.fetch;
const originalUrl = process.env.TOURNAMENT_RESULTS_URL;
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.TOURNAMENT_RESULTS_URL;
  else process.env.TOURNAMENT_RESULTS_URL = originalUrl;
});
const table = (lignes: unknown[]) =>
  '<script>self.__next_f.push(' +
  JSON.stringify([1, '14:' + JSON.stringify([{ lignes }]) + '\n']) +
  ')</script>';
const row = (slug: string, date = listing.date) => ({
  nom: listing.name,
  date,
  href: `/event/${slug}/`,
  niveau: { nom: listing.level },
  pays: { nom: listing.country },
});
const detail = (id: string) =>
  `<dl><dt>Location</dt><dd>Cards &amp; Co · Montreal, Canada · <a href="https://melee.gg/Tournament/View/${id}">Melee</a></dd></dl>`;

test('only the configured page and distinct Saturday and Sunday details are read', async () => {
  const page = 'https://calendar.example/public/results/?lang=en';
  process.env.TOURNAMENT_RESULTS_URL = page;
  const calls: string[] = [];
  globalThis.fetch = (async (url: URL, options: RequestInit) => {
    calls.push(url.href);
    expect(options.redirect).toBe('error');
    if (url.href === page)
      return new Response(
        table([
          row('friday', '2026-12-11'),
          row('montreal'),
          row('montreal'),
          { ...row('ottawa', '2026-12-13'), nom: 'Qualifier Ottawa' },
          row('monday', '2026-12-14'),
        ]),
      );
    return new Response(detail(url.pathname === '/event/montreal/' ? '121' : '122'));
  }) as unknown as typeof fetch;
  const [preview, concurrent] = await Promise.all([
    getWeekendListings(listing.date),
    getWeekendListings(listing.date),
  ]);
  expect(calls).toEqual([
    page,
    'https://calendar.example/event/montreal/',
    'https://calendar.example/event/ottawa/',
  ]);
  expect(preview).toEqual(concurrent);
  expect(preview).toMatchObject({
    warning: null,
    checked: 2,
    listings: [listing, { name: 'Qualifier Ottawa', date: '2026-12-13', meleeId: '122' }],
  });
});

test('missing or unsafe configuration never sends a request', async () => {
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return new Response('');
  }) as unknown as typeof fetch;
  for (const url of [
    '',
    'http://calendar.example/results/',
    'https://calendar.example',
    'https://user@calendar.example/results/',
    'bad',
  ]) {
    process.env.TOURNAMENT_RESULTS_URL = url;
    expect((await getWeekendListings(listing.date))?.warning).toContain('TOURNAMENT_RESULTS_URL');
  }
  expect(requests).toBe(0);
});

test('reload finds new results, does not follow external links or accept non-Melee URLs', async () => {
  const page = 'https://reload.example/results/';
  process.env.TOURNAMENT_RESULTS_URL = page;
  let attempt = 0;
  const calls: string[] = [];
  globalThis.fetch = (async (url: URL) => {
    if (url.href === page) {
      attempt++;
      if (attempt === 1) return new Response('not a table');
      if (attempt === 2) return new Response(table([row('old', '2026-12-06')]));
      if (attempt === 3)
        return new Response(table([row('live'), { ...row('bad'), href: '//other.example/' }]));
      return new Response(table([row('live'), row('new')]));
    }
    calls.push(url.pathname);
    if (attempt === 3) return new Response(detail('121').replace('melee.gg', 'other.example'));
    return new Response(detail(url.pathname.endsWith('live/') ? '121' : '122'));
  }) as unknown as typeof fetch;
  expect((await getWeekendListings(listing.date))?.warning).toContain('Could not load');
  expect((await getWeekendListings(listing.date))?.warning).toContain('No results');
  const partial = await getWeekendListings(listing.date);
  expect(partial?.listings).toEqual([]);
  expect(partial?.warning).toContain('without a Melee link');
  const reload = await getWeekendListings(listing.date);
  expect(reload?.listings).toHaveLength(2);
  expect(reload?.warning).toBeNull();
  expect(calls).toEqual(['/event/live/', '/event/live/', '/event/new/']);
});

test('retry of incomplete lookup reuses completed details and refetches only failures', async () => {
  const page = 'https://retry.example/results/';
  process.env.TOURNAMENT_RESULTS_URL = page;
  const calls: string[] = [];
  globalThis.fetch = (async (url: URL) => {
    if (url.href === page) return new Response(table([row('a'), row('b')]));
    calls.push(url.pathname);
    if (calls.length === 2) return new Response('', { status: 503 });
    return new Response(detail(url.pathname.endsWith('a/') ? '123' : '124'));
  }) as unknown as typeof fetch;
  const initial = await getWeekendListings(listing.date);
  expect(initial?.warning).toBeTruthy();
  expect(initial?.listings).toHaveLength(1);
  const retry = await getWeekendListings(listing.date);
  expect(retry?.warning).toBeNull();
  expect(retry?.listings).toHaveLength(2);
  expect(calls).toEqual(['/event/a/', '/event/b/', '/event/b/']);
});

test('unreadable dates warn, while unrelated malformed events outside the weekend are ignored', async () => {
  process.env.TOURNAMENT_RESULTS_URL = 'https://dates.example/results/';
  const days = ['12/12/2026', '2026-12-14', '2026-12-11'];
  globalThis.fetch = (async () =>
    new Response(table([{ date: days.shift() }]))) as unknown as typeof fetch;
  expect((await getWeekendListings(listing.date))?.warning).toContain('could not be checked');
  expect((await getWeekendListings(listing.date))?.warning).toContain(
    'earliest listed date is 2026-12-14',
  );
  expect((await getWeekendListings(listing.date))?.warning).toContain(
    'latest listed date is 2026-12-11',
  );
});

test('oversized results are rejected with a specific warning', async () => {
  process.env.TOURNAMENT_RESULTS_URL = 'https://oversized.example/results/';
  globalThis.fetch = (async () =>
    new Response(new Uint8Array(4_000_001))) as unknown as typeof fetch;
  expect((await getWeekendListings(listing.date))?.warning).toContain('4 MB');
});

test('distinct events claiming the same Melee ID cannot become suggestions', async () => {
  const page = 'https://conflict.example/results/';
  process.env.TOURNAMENT_RESULTS_URL = page;
  globalThis.fetch = (async (url: URL) =>
    new Response(
      url.href === page ? table([row('a'), row('b')]) : detail('123'),
    )) as unknown as typeof fetch;
  const lookup = await getWeekendListings(listing.date);
  expect(lookup?.checked).toBe(2);
  expect(lookup?.warning).toContain('same Melee ID');
  expect(lookup?.listings).toEqual([]);
});

test('large weekends finish all details across short polls without repeating the scan', async () => {
  const page = 'https://large.example/results/';
  process.env.TOURNAMENT_RESULTS_URL = page;
  const rows = Array.from({ length: 75 }, (_, i) => row(String(i + 1)));
  const calls: string[] = [];
  let active = 0;
  let peak = 0;
  const gate = Promise.withResolvers<void>();
  globalThis.fetch = (async (url: URL) => {
    calls.push(url.pathname);
    if (url.href === page) return new Response(table(rows));
    peak = Math.max(peak, ++active);
    await gate.promise;
    active--;
    return new Response(detail(url.pathname.split('/')[2]));
  }) as unknown as typeof fetch;
  const pending = await getWeekendListings(listing.date, 10);
  expect(pending).toBeUndefined();
  gate.resolve();
  const complete = await getWeekendListings(listing.date);
  expect(peak).toBe(3);
  expect(complete?.warning).toBeNull();
  expect(complete?.checked).toBe(75);
  expect(complete?.listings).toHaveLength(75);
  expect(calls).toEqual(['/results/', ...rows.map(r => r.href)]);
});
