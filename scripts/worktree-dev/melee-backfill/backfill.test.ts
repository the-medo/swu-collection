import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from './cli.ts';
import { inventory, worktreeTarget } from './inventory.ts';
import { control, requeue, save, snapshot, status, withStore } from './store.ts';
import { collect, type Runtime } from './worker.ts';
import { collectStandings, retryStandings, standingsStatus } from './standings.ts';
import { exportEvidence } from './export.ts';
import { lookup, retryAt, type Task } from './lookup.ts';

const dirList: string[] = [];
afterEach(() => {
  for (const dir of dirList.splice(0)) rmSync(dir, { recursive: true });
});
function temp() {
  const d = mkdtempSync(join(tmpdir(), 'swubase-melee-test-'));
  dirList.push(d);
  return d;
}
const generation = 'a'.repeat(64);
const guid = (i: number) => 'aaaa0000-bbbb-4444-8888-' + String(i).padStart(12, '0');
const key = (n: number) => ({
  event: String(n),
  deck: guid(n),
  date: '2025-01-' + String(n).padStart(2, '0'),
});
const account = guid(777);
const html = (text: string) => new Response(text, { headers: { 'Content-Type': 'text/html' } });
const image = (id = account) => 'https://cdn.melee.gg/userphotos/userprofiles/' + id + '.jpg?v=1';
const page = (n: number, id = account) =>
  html(
    '<input id="tournament-id-field" value="' +
      n +
      '"><a href="/Profile/Index/Example"><img class="decklist-profile-image" src="' +
      image(id) +
      '"></a>',
  );
const profile = (id = account) =>
  html(
    '<input id="User_UserName" value="Example"><div class="profile-details"><div><span>Player</span><div style="max-width: 75%">private bio</div></div></div><div class="profile-button-column"><img src="' +
      image(id) +
      '"></div>',
  );
const http = (status: number, retry?: string) =>
  new Response('', { status, headers: retry ? { 'Retry-After': retry } : {} });
const epoch = Date.UTC(2026, 1, 1);
function fake(...answers: (() => Response)[]) {
  let time = epoch;
  const calls: { url: string; init: RequestInit; time: number }[] = [];
  const runtime: Runtime = {
    now: () => time,
    random: () => 0.5,
    stopping: () => false,
    wait: async ms => {
      time += ms;
    },
    request: async (url, init) => {
      calls.push({ url, init, time });
      time += 200;
      const next = answers.shift();
      if (!next) throw Error('Unexpected request');
      return next();
    },
  };
  return { runtime, calls };
}
const full = { mode: 'run' } as const;
const resume = { mode: 'resume' } as const;

test('counts and filters preserve global ambiguity and exclude non-keys', () => {
  const row = { ...key(1), events: 1, hasDeck: true, matchesOnly: false };
  const rows = [
    row,
    { ...row, deck: null },
    { ...row, deck: 'invalid' },
    { ...row, events: 2, deck: guid(5) },
    { ...row, event: null, deck: guid(6) },
    { ...row, deck: guid(2) },
    { ...row, ...key(2) },
    { ...row, ...key(3) },
    { ...row, hasDeck: false, matchesOnly: true, deck: null },
  ];
  expect(inventory(rows, {}).counts).toEqual({
    entries: 8,
    eligible: 2,
    invalidEvent: 1,
    ambiguousEvent: 1,
    duplicateList: 2,
    missingList: 2,
    matchesOnly: 1,
  });
  expect(inventory(rows, { event: '1' }).keys).toEqual([key(1)]);
  expect(inventory(rows, { from: key(2).date, to: key(3).date }).keys).toEqual([key(3)]);
  expect(inventory(rows, { limit: 1 }).keys).toEqual([key(1)]);
});

test('inventory ignores environment URLs and requires worktree ownership and verified dump metadata', () => {
  const path = '/tmp/local';
  const h = createHash('sha256').update(path).digest('hex').slice(0, 16);
  const id = 'local-' + h.slice(0, 8);
  const file = [
    'SWUBASE_WORKTREE_PATH=' + path,
    'SWUBASE_WORKTREE_ID=' + id,
    'SWUBASE_WORKTREE_PATH_HASH=' + h,
    'SWUBASE_DB_NAME=swubase_local_' + h.slice(0, 8),
    'SWUBASE_DB_CONTAINER=swubase-db-' + id,
    'SWUBASE_DUMP_SHA256=' + generation,
    'SWUBASE_DUMP_SOURCE=/cache/' + generation + '.dmp',
  ].join('\n');
  expect(worktreeTarget(path, file).generation).toBe(generation);
  expect(() => worktreeTarget('/tmp/other', file)).toThrow();
  expect(() => worktreeTarget(path, file.replace('swubase-db-', 'production-'))).toThrow();
  expect(() => worktreeTarget(path, file.replace(generation + '.dmp', 'latest.dmp'))).toThrow();
});

test('CLI defaults to counts and rejects unsafe or misspelled options', () => {
  expect(parse([])).toMatchObject({ command: 'inventory', save: false });
  expect(parse(['pilot'])).toMatchObject({ start: { size: 100, checks: 5 } });
  for (const args of [
    ['other'],
    ['pilot', '--limit', '0'],
    ['pilot', '--size', '101'],
    ['run', '--event', '2'],
    ['resume', '--limit', '1', '--limit', '2'],
    ['inventory', '--event', '0'],
    ['inventory', '--from', '2025-02-29'],
    ['inventory', '--from', '2025-05-01', '--to', '2025-01-01'],
    ['pilot', '--include', 'http://example.org'],
  ])
    expect(() => parse(args)).toThrow();
});

test('sample covers the timeline, includes a requested list, and counts profile checks against the cap', async () => {
  const dir = temp();
  const { runtime, calls } = fake(
    () => page(1),
    () => profile(),
    () => page(5),
    () => page(8),
  );
  await withStore(dir, 'create', async db => {
    snapshot(
      db,
      generation,
      Array.from({ length: 9 }, (_, i) => key(i + 1)),
    );
    const state = await collect(
      db,
      { mode: 'pilot', size: 3, checks: 1, include: guid(1) },
      1,
      runtime,
    );
    expect(state.reason).toBe('request-limit');
    expect(status(db)).toMatchObject({ remaining: 3, requests: 1, mode: 'pilot' });
    expect(() => exportEvidence(db, dir)).toThrow();
    expect(() => snapshot(db, generation, [key(1)])).toThrow();
  });
  await withStore(dir, 'write', async db => {
    await expect(collect(db, full, 1, runtime)).rejects.toThrow('Resume');
    await collect(db, resume, 3, runtime);
    expect(calls.map(c => c.time - epoch)).toEqual([0, 1325, 2650, 3975]);
    expect(calls.map(c => c.url)).toEqual([
      'https://melee.gg/Decklist/View/' + guid(1),
      'https://melee.gg/Profile/Index/Example',
      'https://melee.gg/Decklist/View/' + guid(5),
      'https://melee.gg/Decklist/View/' + guid(8),
    ]);
    for (const { init } of calls) {
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' });
      expect(new Headers(init.headers).has('cookie')).toBe(false);
    }
    const report = status(db);
    expect(report).toMatchObject({
      reason: 'complete',
      requests: 4,
      total: 3,
      remaining: 0,
      verified: 1,
      accounts: 1,
      meanLatencyMs: 200,
    });
    expect(JSON.stringify(report)).not.toContain('Example');
    const result = exportEvidence(db, dir);
    const jsonl = readFileSync(join(dir, result.directory, 'evidence.jsonl'), 'utf8');
    expect(createHash('sha256').update(jsonl).digest('hex')).toBe(result.sha256);
    expect(result.records).toBe(3);
    expect(JSON.parse(jsonl.split('\n')[0]!)).toEqual({
      meleeTournamentId: '1',
      decklistGuid: guid(1),
      meleeUserId: account,
      source: 'decklist',
      username: 'Example',
      sourceGeneration: generation,
      parserVersion: 1,
      observedAt: new Date(epoch + 200).toISOString(),
    });
    expect(statSync(join(dir, result.directory, 'manifest.json')).mode & 0o077).toBe(0);
    expect(readFileSync(join(dir, 'queue.sqlite')).includes('private bio')).toBe(false);
    snapshot(db, 'b'.repeat(64), [key(1), key(2)]);
    expect(status(db).remaining).toBe(1);
    const remaining = fake(() => page(2));
    await collect(db, full, 1, remaining.runtime);
    expect(remaining.calls[0]?.url.endsWith(guid(2))).toBe(true);
    expect(remaining.calls[0]?.time).toBe(epoch + 5300);
  });
});

test('Retry-After is queue-wide, repeated 429s pause, and reopening preserves cooldown', async () => {
  const dir = temp();
  const { runtime, calls } = fake(
    () => http(429, '90'),
    () => http(429),
    () => page(1),
  );
  expect(retryAt(new Date(epoch + 90000).toUTCString(), epoch)).toBe(epoch + 90000);
  expect(retryAt('10', epoch)).toBe(epoch + 10000);
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    const c = await collect(db, full, 10, runtime);
    expect(c.reason).toBe('repeated-throttling');
    expect(c.nextAt).toBe(epoch + 210900);
    expect(calls.length).toBe(2);
  });
  await withStore(dir, 'write', async db => {
    await collect(db, resume, 1, runtime);
    expect(calls.map(r => r.time - epoch)).toEqual([0, 90200, 210900]);
    expect(status(db).remaining).toBe(1);
  });
});

test('timeouts, 408 and 5xx back off, stop after three retries and never stall available work', async () => {
  const { runtime, calls } = fake(
    () => http(503, '20'),
    () => http(410),
    () => http(408),
    () => {
      throw Error('timeout');
    },
    () => http(500),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    await collect(db, full, 10, runtime);
    expect(calls.map(r => r.time - epoch)).toEqual([0, 20200, 21525, 42225, 82925]);
    expect(status(db).counts).toEqual([
      { state: 'failed', reason: 'http-500', n: 1 },
      { state: 'unavailable', reason: 'http-410', n: 1 },
    ]);
  });
});

test('blocks, redirects, layout changes and contradictory event evidence stop the queue immediately', async () => {
  for (const [response, reason] of [
    [() => http(401), 'http-401'],
    [() => http(403), 'http-403'],
    [() => http(302), 'http-302'],
    [() => html('<html>changed layout</html>'), 'missing-event-marker'],
    [() => html('<title>Just a moment...</title>'), 'challenge'],
    [() => page(2), 'event-mismatch'],
  ] as const) {
    const { runtime, calls } = fake(response);
    await withStore(temp(), 'create', async db => {
      snapshot(db, generation, [key(1), key(2)]);
      const s = await collect(db, full, 10, runtime);
      expect(s.reason).toBe(reason);
      expect(calls.length).toBe(1);
      expect(status(db).accounts).toBe(0);
    });
  }
});

test('missing authors, non-HTML and oversized bodies are bounded and pause after three surprises', async () => {
  const { runtime, calls } = fake(
    () => html('<input id="tournament-id-field" value="1">'),
    () => Response.json({}),
    () => html('x'.repeat(2_000_001)),
    () => page(4),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2), key(3), key(4)]);
    const c = await collect(db, full, 4, runtime);
    expect(c.reason).toBe('unexpected-responses');
    expect(calls.length).toBe(3);
    expect(status(db).remaining).toBe(1);
  });
});

test('a different account on profile cross-check cannot enter the export', async () => {
  const { runtime } = fake(
    () => page(1),
    () => profile(guid(1)),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    const c = await collect(db, { mode: 'pilot', size: 1, checks: 1 }, 2, runtime);
    expect(c.reason).toBe('profile-mismatch');
    expect(status(db).accounts).toBe(0);
  });
});

test('same account twice in one event quarantines both lists, leaving only unrelated evidence', async () => {
  const dir = temp();
  const { runtime } = fake(
    () => page(1),
    () => page(1),
    () => page(3),
  );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1), { ...key(2), event: '1' }, key(3)]);
    const state = await collect(db, full, 10, runtime);
    expect(state.reason).toBe('duplicate-account');
    expect(status(db).accounts).toBe(0);
    await collect(db, resume, 1, runtime);
    expect(exportEvidence(db, dir).records).toBe(1);
    expect(status(db).counts).toContainEqual({
      state: 'conflict',
      reason: 'duplicate-account',
      n: 2,
    });
  });
});

test('bad task keys never reach fetch and 404 is terminal', async () => {
  const task: Task = {
    ...key(1),
    state: 'pending',
    guid: null,
    username: null,
    sample: 0,
    retries: 0,
    due: 0,
  };
  const { runtime, calls } = fake(() => http(404));
  await expect(lookup({ ...task, deck: '../bad' }, runtime.request, runtime.now)).rejects.toThrow();
  expect(calls).toHaveLength(0);
  expect(await lookup(task, runtime.request, runtime.now)).toMatchObject({ kind: 'unavailable' });
});

test('interruption drains the active request and only resumes unfinished work', async () => {
  const dir = temp();
  const { runtime, calls } = fake(
    () => page(1),
    () => page(2),
  );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    const result = await collect(db, full, 10, { ...runtime, stopping: () => calls.length === 1 });
    expect(result.reason).toBe('interrupted');
  });
  await withStore(dir, 'read', db => expect(control(db).reason).toBe('interrupted'));
  await withStore(dir, 'write', async db => {
    await collect(db, resume, 10, runtime);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url.endsWith(guid(2))).toBe(true);
    expect(status(db).remaining).toBe(0);
  });
});

test('a second process cannot write while status is readable, and a crash keeps the pacing reservation', async () => {
  const dir = temp();
  const child = (js: string) =>
    Bun.spawnSync(
      [
        process.execPath,
        '--no-env-file',
        '-e',
        'import {withStore} from "./store.ts"; import {collect} from "./worker.ts"; const dir=' +
          JSON.stringify(dir) +
          ';' +
          js,
      ],
      { cwd: import.meta.dir },
    );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1)]);
    const blocked = child('await withStore(dir,"write",()=>{})');
    expect(blocked.exitCode).not.toBe(0);
    expect(blocked.stderr.toString()).toContain('Another backfill writer');
    await withStore(dir, 'read', reader => expect(status(reader).total).toBe(1));
  });
  const killed = child(
    'await withStore(dir,"write",db=>collect(db,{mode:"run"},1,{now:()=>' +
      epoch +
      ',stopping:()=>false,request:()=>process.exit(41)}))',
  );
  expect(killed.exitCode).toBe(41);
  await withStore(dir, 'write', async db => {
    expect(control(db).nextAt).toBe(epoch + 21250);
    const { runtime, calls } = fake(() => page(1));
    await collect(db, resume, 1, runtime);
    expect(calls[0]?.time).toBe(epoch + 21250);
    expect(status(db).requests).toBe(2);
  });
});

test('a sustained outage backs off across unrelated keys and pauses without draining the queue', async () => {
  const keys = Array.from({ length: 8 }, (_, i) => key(i + 1));
  const { runtime, calls } = fake(...keys.map(() => () => http(503)));
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, keys);
    const c = await collect(db, full, 20, runtime);
    expect(c.reason).toBe('repeated-transient-errors');
    expect(calls.map(r => r.time - epoch)).toEqual([0, 5700, 16400, 37100, 77800]);
    expect(status(db).remaining).toBe(keys.length);
  });
});

test('redirects pause once and an explicit retry can recover skipped lists after a parser upgrade', async () => {
  expect(() => parse(['requeue', '--state', 'conflict'])).toThrow();
  expect(() => parse(['requeue'])).toThrow();
  expect(parse(['requeue', '--state', 'unresolved'])).toEqual({
    command: 'requeue',
    state: 'unresolved',
  });
  const { runtime, calls } = fake(
    () => http(302),
    () => page(2),
    () => page(1),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    expect((await collect(db, full, 10, runtime)).reason).toBe('http-302');
    expect((await collect(db, resume, 10, runtime)).reason).toBe('complete');
    expect(calls[1]?.url.endsWith(guid(2))).toBe(true);
    const previous = control(db);
    save(db, { ...previous, parserVersion: 0 });
    expect(status(db).parserVersion).toBe(0);
    expect(requeue(db, 'unresolved')).toBe(1);
    expect(control(db).nextAt).toBe(previous.nextAt);
    await collect(db, resume, 10, runtime);
    expect(status(db)).toMatchObject({ confirmed: 2, parserVersion: 1, requests: 3 });
    expect(calls[2]?.url.endsWith(guid(1))).toBe(true);
  });
});

test('retrying a malformed or missing profile preserves list evidence and only repeats verification', async () => {
  for (const [bad, reason, state] of [
    [() => html('<html>no profile</html>'), 'profile-unrecognized', 'unresolved'],
    [() => http(404), 'profile-http-404', 'unavailable'],
  ] as const) {
    const { runtime, calls } = fake(
      () => page(1),
      bad,
      () => profile(),
    );
    await withStore(temp(), 'create', async db => {
      snapshot(db, generation, [key(1)]);
      await collect(db, { mode: 'pilot', size: 1, checks: 1 }, 10, runtime);
      expect(status(db).counts).toContainEqual({ state, reason, n: 1 });
      expect(requeue(db, state)).toBe(1);
      expect(calls.length).toBe(2);
      await collect(db, resume, 1, runtime);
      expect(calls[2]?.url).toBe(calls[1]?.url);
      expect(status(db)).toMatchObject({ confirmed: 1, verified: 1, requests: 3 });
      expect(db.query('SELECT observed,attempts FROM items').get()).toEqual({
        observed: epoch + 200,
        attempts: 3,
      });
    });
  }
});

test('replaced lists do not conflict until both lists are active together', async () => {
  const { runtime } = fake(
    () => page(1),
    () => page(1),
  );
  const other = { ...key(2), event: '1' };
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    await collect(db, full, 1, runtime);
    snapshot(db, generation, [other]);
    await collect(db, full, 1, runtime);
    expect(status(db)).toMatchObject({ confirmed: 1, reason: 'complete' });
    snapshot(db, generation, [key(1), other]);
    expect(status(db).counts).toEqual([{ state: 'conflict', reason: 'duplicate-account', n: 2 }]);
  });
});

test('passive challenge scripts and a sign-in modal can accompany valid public evidence', async () => {
  const extra =
    '<input type="password"><script src="/cdn-cgi/challenge-platform/script.js"></script>';
  const listText = await page(1).text();
  const profileText = await profile().text();
  const { runtime } = fake(
    () => html(listText + extra),
    () => html(profileText + extra),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    await collect(db, { mode: 'pilot', size: 1, checks: 1 }, 2, runtime);
    expect(status(db)).toMatchObject({ confirmed: 1, verified: 1 });
  });
});

test('intermittent 429s escalate across success and pause before retrying the second key', async () => {
  const { runtime, calls } = fake(
    () => http(429),
    () => page(1),
    () => http(429),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    await collect(db, full, 2, runtime);
    expect(status(db)).toMatchObject({ rateLimitResponses: 1, throttles: 1, cleanResponses: 1 });
    const c = await collect(db, resume, 2, runtime);
    expect(c.reason).toBe('repeated-throttling');
    expect(c.rateLimitResponses).toBe(2);
    expect(c.nextAt - calls[2]!.time).toBeGreaterThanOrEqual(120000);
    expect(calls.length).toBe(3);
  });
});

test('passive login markup never turns absent identity evidence into an access block', async () => {
  const extra =
    '<input type="password"><script src="/cdn-cgi/challenge-platform/script.js"></script>';
  const { runtime, calls } = fake(
    () => html('<input id="tournament-id-field" value="1">' + extra),
    () => page(2),
    () => html('<input id="User_UserName" value="Example">' + extra),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    const c = await collect(db, { mode: 'pilot', size: 2, checks: 2 }, 10, runtime);
    expect(c.reason).toBe('profile-unrecognized');
    expect(calls.length).toBe(3);
    expect(status(db).counts).toEqual([
      { state: 'unresolved', reason: 'missing-author', n: 1 },
      { state: 'unresolved', reason: 'profile-unrecognized', n: 1 },
    ]);
  });
});

test('access denials stop globally and a reviewed resume leaves the blocked list alone', async () => {
  const { runtime, calls } = fake(
    () => http(403, '120'),
    () => page(2),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    expect((await collect(db, full, 10, runtime)).reason).toBe('http-403');
    expect(calls.length).toBe(1);
    expect((await collect(db, resume, 10, runtime)).reason).toBe('complete');
    expect(calls[1]?.time).toBe(epoch + 120200);
    expect(calls[1]?.url.endsWith(guid(2))).toBe(true);
    expect(status(db).counts).toContainEqual({ state: 'unresolved', reason: 'http-403', n: 1 });
  });
});

test('reviewing a sustained outage starts a bounded batch and preserves per-list retry limits', async () => {
  const { runtime, calls } = fake(...Array.from({ length: 12 }, () => () => http(503)));
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2), key(3)]);
    const first = await collect(db, full, 20, runtime);
    expect(first.reason).toBe('repeated-transient-errors');
    expect(calls.length).toBe(5);
    expect((await collect(db, resume, 20, runtime)).reason).toBe('repeated-transient-errors');
    expect(calls[5]?.time).toBeGreaterThanOrEqual(first.nextAt);
    expect(calls.length).toBe(10);
    expect((await collect(db, resume, 20, runtime)).reason).toBe('complete');
    expect(calls.length).toBe(12);
    expect(status(db).counts).toEqual([{ state: 'failed', reason: 'http-503', n: 3 }]);
    expect(requeue(db, 'failed')).toBe(3);
  });
});

test('an operator can review another batch of odd pages, but small request caps preserve the stop', async () => {
  const { runtime, calls } = fake(...Array.from({ length: 6 }, () => () => Response.json({})));
  await withStore(temp(), 'create', async db => {
    snapshot(
      db,
      generation,
      Array.from({ length: 6 }, (_, i) => key(i + 1)),
    );
    expect((await collect(db, full, 2, runtime)).reason).toBe('request-limit');
    expect((await collect(db, resume, 6, runtime)).reason).toBe('unexpected-responses');
    expect(calls.length).toBe(3);
    expect((await collect(db, resume, 6, runtime)).reason).toBe('unexpected-responses');
    expect(calls.length).toBe(6);
  });
});

test('ten clean responses clear escalation without hiding a pilot rate limit', async () => {
  const keys = Array.from({ length: 10 }, (_, i) => key(i + 1));
  const { runtime } = fake(() => http(429), ...keys.map((_, i) => () => page(i + 1)));
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, keys);
    const c = await collect(db, { mode: 'pilot', size: 10, checks: 0 }, 20, runtime);
    expect(c).toMatchObject({
      reason: 'complete',
      rateLimitResponses: 1,
      throttles: 0,
      requests: 11,
    });
  });
});

const eventView = (n: number) =>
  html(
    '<input id="tournament-id" value="' +
      n +
      '"><div id="standings-round-selector-container"><button class="round-selector" data-id="' +
      (100 + n) +
      '"></button></div>',
  );
const rank = (n: number, k = n, username = 'Example') => ({
  TournamentId: n,
  RoundId: 100 + n,
  Team: { Players: [{ ID: 1000 + k, Username: username }] },
  Decklists: [{ PlayerId: 1000 + k, DecklistId: guid(k) }],
});
const ranks = (data: unknown[], total = data.length) =>
  Response.json({ recordsTotal: total, recordsFiltered: total, data });
const entrantDetails = (k: number) =>
  Response.json({ username: 'Example', decklists: [{ id: guid(k) }], profileImageSource: image() });
test('standings paginate, require exact keys, group fresh handles across events and resume without repeating evidence', async () => {
  const dir = temp();
  const { runtime, calls } = fake(
    () => eventView(1),
    () => ranks([rank(1, 10)], 2),
    () => ranks([rank(1)], 2),
    () => eventView(3),
    () => ranks([rank(3, 3, 'example')]),
    () => entrantDetails(1),
    () => profile(),
    () => eventView(2),
    () => ranks([rank(2)]),
  );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1), key(2), key(3)]);
    await expect(collectStandings(db, false, 1, runtime)).rejects.toThrow('check');
    expect((await collectStandings(db, true, 2, runtime)).reason).toBe('request-limit');
    expect(standingsStatus(db)).toMatchObject({ linked: 0, handles: 0 });
  });
  await withStore(dir, 'write', async db => {
    expect((await collectStandings(db, true, 20, runtime)).reason).toBe('check-passed');
    expect(standingsStatus(db)).toMatchObject({
      linked: 2,
      handles: 1,
      profilesChecked: 1,
      accounts: 1,
      eventsLeft: 1,
    });
    expect((await collectStandings(db, false, 20, runtime)).reason).toBe('complete');
    expect(standingsStatus(db)).toMatchObject({
      linked: 3,
      handles: 1,
      accounts: 1,
      resolved: 3,
      held: 0,
    });
    const report = exportEvidence(db, dir);
    expect(report).toMatchObject({ records: 3, formatVersion: 2 });
    const records = readFileSync(join(dir, report.directory, 'evidence.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    expect(records[0]).toMatchObject({
      source: 'player-details',
      requiresReview: false,
      verifiedDecklistGuid: guid(1),
    });
    expect(records[1]).toMatchObject({
      source: 'standings-username',
      requiresReview: true,
      verifiedDecklistGuid: guid(1),
    });
    expect(calls.map(c => c.time - epoch)).toEqual(Array.from({ length: 9 }, (_, i) => i * 1325));
    expect((calls[2]?.init.body as URLSearchParams).get('start')).toBe('1');
    expect(calls.filter(c => c.url.includes('GetPlayerDetails'))).toHaveLength(1);
    for (const c of calls) {
      expect(c.init.redirect).toBe('manual');
      expect(c.init.credentials).toBe('omit');
      expect(new Headers(c.init.headers).has('cookie')).toBe(false);
    }
    expect(() => snapshot(db, generation, [key(2)])).toThrow();
    await expect(collect(db, resume, 1, runtime)).rejects.toThrow();
  });
});

test('standings stop on contradictions and exclude partial or ambiguous evidence', async () => {
  for (const [response, reason] of [
    [() => ranks([rank(2)]), 'standing-mismatch'],
    [
      () => ranks([{ ...rank(1), Decklists: [{ PlayerId: 99, DecklistId: guid(1) }] }]),
      'entrant-mismatch',
    ],
    [() => ranks([rank(1), rank(1)]), 'ambiguous-standings'],
    [() => http(403), 'http-403'],
    [() => http(302), 'http-302'],
  ] as const) {
    const { runtime, calls } = fake(() => eventView(1), response);
    await withStore(temp(), 'create', async db => {
      snapshot(db, generation, [key(1)]);
      expect((await collectStandings(db, true, 10, runtime)).reason).toBe(reason);
      expect(standingsStatus(db).resolved).toBe(0);
      expect(calls.length).toBe(2);
    });
  }
});
test('mismatched detail anchors cannot verify a username or pass the live check', async () => {
  const { runtime } = fake(
    () => eventView(1),
    () => ranks([rank(1)]),
    () => entrantDetails(2),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('details-list-mismatch');
    expect(standingsStatus(db)).toMatchObject({ held: 1, resolved: 0, pilotPassed: false });
  });
});
test('standings observe both ends of pacing jitter and server delays across restarts', async () => {
  const { runtime, calls } = fake(
    () => http(429, '90'),
    () => eventView(1),
    () => ranks([rank(1)]),
    () => entrantDetails(1),
    () => profile(),
  );
  const random = [0.5, 0, 0.999999, 0.5, 0.5];
  runtime.random = () => random.shift()!;
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    await collectStandings(db, true, 1, runtime);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('check-passed');
    expect(calls.map(c => c.time - epoch)).toEqual([0, 90200, 91400, 92850, 94175]);
  });
});

test('a later duplicate account quarantines both handles and the export omits both groups', async () => {
  const dir = temp();
  const { runtime } = fake(
    () => eventView(1),
    () => ranks([rank(1)]),
    () => eventView(3),
    () => ranks([rank(3, 3, 'example')]),
    () => entrantDetails(1),
    () => profile(),
    () => eventView(2),
    () => ranks([rank(2, 2, 'Other')]),
    () =>
      Response.json({
        username: 'Other',
        decklists: [{ id: guid(2) }],
        profileImageSource: image(),
      }),
  );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [key(1), key(2), key(3)]);
    expect((await collectStandings(db, true, 20, runtime)).pilotPassed).toBe(true);
    expect((await collectStandings(db, false, 20, runtime)).reason).toBe('duplicate-account');
    expect(standingsStatus(db)).toMatchObject({ accounts: 0, held: 2, resolved: 0, handles: 2 });
    expect((await collectStandings(db, false, 20, runtime)).reason).toBe('complete');
    expect(() => exportEvidence(db, dir)).toThrow('No confirmed evidence');
  });
});
test('a signal while waiting stops the standings worker before another request', async () => {
  const { runtime, calls } = fake(
    () => eventView(1),
    () => ranks([rank(1)]),
  );
  let stopped = false;
  runtime.stopping = () => stopped;
  runtime.wait = async () => {
    stopped = true;
  };
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('interrupted');
    expect(calls.length).toBe(1);
    expect(standingsStatus(db).eventsLeft).toBe(1);
  });
});

test('a brief outage pauses, then a reviewed retry rebuilds the event with cooldown intact', async () => {
  const { runtime, calls } = fake(
    () => eventView(1),
    () => ranks([rank(1)], 2),
    ...Array.from({ length: 4 }, () => () => http(503)),
    () => http(503),
    () => eventView(1),
    () => ranks([rank(1)]),
    () => entrantDetails(1),
    () => profile(),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1)]);
    const failed = await collectStandings(db, true, 20, runtime);
    expect(failed.reason).toBe('http-503');
    expect(standingsStatus(db)).toMatchObject({ held: 1, linked: 0, missing: 1 });
    expect(retryStandings(db, 'http-503')).toBe(1);
    expect(control(db).nextAt).toBe(failed.nextAt);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('check-passed');
    expect(calls[6]?.url).toBe(calls[0]?.url);
    expect(calls[6]?.time).toBeGreaterThanOrEqual(failed.nextAt);
  });
});

test('HTML sign-in responses halt event and standings requests, with reviewed deferral and recovery', async () => {
  for (const page of [false, true]) {
    const challenge = () => html('<title>Sign In</title>');
    const { runtime, calls } = fake(
      ...(page ? [() => eventView(1)] : []),
      challenge,
      () => eventView(2),
      () => ranks([rank(2)]),
    );
    await withStore(temp(), 'create', async db => {
      snapshot(db, generation, [key(1), key(2)]);
      expect((await collectStandings(db, true, 10, runtime)).reason).toBe('challenge');
      expect(calls.length).toBe(page ? 2 : 1);
      await collectStandings(db, true, 1, runtime);
      expect(calls.at(-1)?.url.endsWith('/View/2')).toBe(true);
      expect(retryStandings(db, 'challenge')).toBe(1);
    });
  }
});

test('low sample coverage and a missing page cannot pass the check, and conflicts stay quarantined', async () => {
  const { runtime } = fake(
    () => eventView(1),
    () => ranks([rank(1)]),
    () => eventView(1),
    () => ranks([rank(1), rank(1, 2, 'Other')]),
    () => entrantDetails(1),
    () => profile(guid(4)),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), { ...key(2), event: '1' }]);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('partial-standings');
    expect(standingsStatus(db)).toMatchObject({
      pilotPassed: false,
      sampleExpected: 2,
      sampleLinked: 0,
      missing: 2,
    });
    expect(retryStandings(db, 'partial-standings')).toBe(1);
    expect((await collectStandings(db, true, 10, runtime)).reason).toBe('profile-mismatch');
    expect(retryStandings(db, 'profile-mismatch')).toBe(0);
  });
});
test('an incomplete non-pilot tournament is counted explicitly in the status and manifest', async () => {
  const dir = temp();
  const { runtime } = fake(
    () => eventView(1),
    () => ranks([rank(1)]),
    () => eventView(3),
    () => ranks([rank(3)]),
    () => entrantDetails(1),
    () => profile(),
    () => eventView(2),
    () => ranks([rank(2)]),
  );
  await withStore(dir, 'create', async db => {
    snapshot(db, generation, [
      key(1),
      key(2),
      key(3),
      { ...key(4), event: '2', date: key(2).date },
    ]);
    await collectStandings(db, true, 20, runtime);
    await collectStandings(db, false, 20, runtime);
    expect(standingsStatus(db)).toMatchObject({
      missing: 1,
      partialEvents: 1,
      expected: 4,
      sampleExpected: 2,
      sampleLinked: 2,
    });
    expect(exportEvidence(db, dir)).toMatchObject({ missing: 1, partialEvents: 1, records: 3 });
  });
});

test('reviewing an outage permits a new retry budget on the next job without requeuing', async () => {
  const { runtime } = fake(...Array.from({ length: 5 }, () => () => http(503)), () => eventView(2));
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    expect((await collectStandings(db, true, 20, runtime)).reason).toBe('http-503');
    expect((await collectStandings(db, true, 2, runtime)).reason).toBe('request-limit');
    expect(control(db).unexpected).toBe(0);
  });
});
test('recovered sample events top up profile checks, including a legitimate challenge-like page title', async () => {
  const text = await eventView(1).text();
  const second = guid(990);
  const publicProfile = await profile(second).text();
  const { runtime } = fake(
    () => http(404),
    () => eventView(2),
    () => ranks([rank(2)]),
    () => entrantDetails(2),
    () => profile(),
    () => html('<title>Just a moment in history</title>' + text),
    () => ranks([rank(1, 1, 'Other')]),
    () =>
      Response.json({
        username: 'Other',
        decklists: [{ id: guid(1) }],
        profileImageSource: image(second),
      }),
    () => html(publicProfile.replaceAll('Example', 'Other')),
  );
  await withStore(temp(), 'create', async db => {
    snapshot(db, generation, [key(1), key(2)]);
    expect((await collectStandings(db, true, 20, runtime)).reason).toBe('check-failed');
    expect(standingsStatus(db).profilesChecked).toBe(1);
    expect(retryStandings(db, 'http-404')).toBe(1);
    expect((await collectStandings(db, true, 20, runtime)).reason).toBe('check-passed');
    expect(standingsStatus(db)).toMatchObject({ profilesChecked: 2, accounts: 2, missing: 0 });
  });
});
