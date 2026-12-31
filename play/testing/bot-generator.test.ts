import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { hostname, tmpdir } from 'node:os';
import { bundledCatalog } from '../cards/catalog.ts';
import { compress } from '../bot/beliefs/prior.ts';
import { listOf } from '../bot/eval/decks.ts';
import type { Manifest } from '../bot/eval/manifest.ts';
import { capacity, sha } from '../bot/eval/storage.ts';
import { durable, writeJSON } from '../bot/training/artifacts.ts';
import {
  checkResume,
  committed,
  lock,
  partitionChunks,
  sameSchedule,
} from '../bot/training/generate.ts';
import { scheduleFrom, type Pairing } from '../bot/training/mix.ts';
import { ids } from './helpers.ts';
import { train } from './bot-positions.ts';

test('admit only published chunks with matching indices, plan and bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swubot-test-'));
  try {
    const part = 'train',
      sub = join(dir, part);
    mkdirSync(sub);
    const job: Pairing = {
      index: 0,
      seed: 1,
      a: train.entries[0]!,
      b: train.entries[1]!,
      sources: ['tournament', 'tournament'],
    };
    const c = { part: 'train' as const, start: 0, jobs: [job, { ...job, index: 1 }] };
    const file = 'chunk-0000000.swg',
      path = join(sub, file),
      marker = join(sub, 'chunk-0000000.json');
    const record = {
      file,
      part: c.part,
      plan: 'fixture',
      rows: 1,
      counts: { action: 1 },
      audited: 1,
      worker: 0,
      seconds: 1,
      start: 0,
      games: 1,
      bytes: 4,
      sha256: sha('data'),
    };
    const check = () => committed(dir, c, 'fixture');
    durable(path, 'data');
    expect(check()).toHaveLength(0);
    writeJSON(marker, record);
    expect(check()).toEqual([record]);
    expect(() => committed(dir, c, 'different')).toThrow('Invalid shard');
    durable(path, 'xxxx');
    expect(check).toThrow('Corrupt shard');
    unlinkSync(path);
    expect(check()).toHaveLength(0);
    durable(path, 'data');
    writeJSON(marker, { ...record, games: 3 });
    expect(check).toThrow('Invalid shard');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reject active writers, stale sources and expired resumes without clearing STOP', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swubot-test-'));
  try {
    writeJSON(join(dir, 'actor.lock'), { host: hostname(), pid: 2_147_483_647 });
    const release = lock(dir);
    expect(() => lock(dir)).toThrow('Another actor');
    const stop = join(dir, 'STOP');
    durable(stop, 'interrupted');
    const info = { actorHash: 'fixture' };
    const previous = { plan: 'p', info, deadline: 50000 };
    checkResume(previous, 'p', info, 19999);
    expect(() => checkResume(previous, 'p', info, 20000)).toThrow('expired');
    expect(() => checkResume(previous, 'p', { actorHash: 'different' }, 0)).toThrow('different');
    expect(existsSync(stop)).toBeTrue();
    release();
    expect(existsSync(join(dir, 'actor.lock'))).toBeFalse();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a seeded schedule is train-only with exact source quotas and no held-out titles', () => {
  const cards = bundledCatalog.data.cards;
  const leaders = cards.filter(c => c.kind === 'leader').slice(0, 24);
  const pool = cards.filter(c => c.kind === 'unit' && !c.token).map(c => c.cardId);
  const entry = (i: number, offset: number) => {
    const deck = pool.slice(offset, offset + 20).map(cardId => ({ cardId, quantity: 3 }));
    return { ...listOf({ leader: leaders[i]!.cardId, base: ids.base, deck }), cluster: String(i) };
  };
  const training: Manifest = {
    split: 'train',
    hash: 'fake',
    cards: [],
    entries: leaders.slice(0, 20).map((_, i) => entry(i, i * 5)),
  };
  const seen: Manifest = {
    split: 'val-seen-leaders',
    hash: 'seen',
    cards: [],
    entries: [entry(20, 120), entry(21, 130)],
  };
  const held = pool.slice(160, 210);
  const unseen: Manifest = {
    split: 'val-unseen-cards',
    hash: 'unused',
    cards: held,
    entries: [entry(22, 160), entry(23, 180)],
  };
  const prior = compress(training);
  const make = () => scheduleFrom(71, 20, 1, training, seen, unseen, prior);
  const run = make();
  expect(run.audit.scheduleHash).toBe(make().audit.scheduleHash);
  expect(run.audit.counts).toEqual({
    tournament: 20,
    mutated: 10,
    synergy: 6,
    random: 4,
    validation: 0,
  });
  expect(run.audit.largestLeaderShare).toBeLessThanOrEqual(0.05);
  for (const game of run.jobs.train)
    for (const entry of [game.a, game.b]) {
      expect(entry.deck.some(c => held.includes(c.cardId))).toBeFalse();
      expect(entry.deck.every(c => c.quantity <= 3)).toBeTrue();
      expect(entry.deck.reduce((n, c) => n + c.quantity, 0)).toBeGreaterThanOrEqual(50);
    }
  expect(run.jobs['val-unseen-cards'][0]!.a.deck.some(c => held.includes(c.cardId))).toBeTrue();
  held[0] = pool[0]!;
  expect(make).toThrow('Incompatible training pool');
  held[0] = pool[160]!;
  seen.entries[0]!.cluster = '0';
  expect(make).toThrow('share a cluster');
});

test('tournament draws skip long capped leader tails without exceeding the 5% cap', () => {
  const cards = bundledCatalog.data.cards;
  const leaders = cards.filter(c => c.kind === 'leader').slice(0, 26);
  const pool = cards.filter(c => c.kind === 'unit' && !c.token).map(c => c.cardId);
  const entry = (leaderIndex: number, offset: number, cluster: string) => {
    const deck = pool.slice(offset, offset + 20).map(cardId => ({ cardId, quantity: 3 }));
    return { ...listOf({ leader: leaders[leaderIndex]!.cardId, base: ids.base, deck }), cluster };
  };
  // Put 50 copies of one dominant leader alongside 21 smaller leaders so the
  // round-robin roster ends in a tail of >32 consecutive capped entries.
  const entries = [
    ...Array.from({ length: 50 }, (_, k) => entry(0, (k % 15) * 3, 'dom-' + k)),
    ...Array.from({ length: 21 }, (_, i) => entry(i + 1, i * 4, 'rare-' + i)),
  ];
  const training: Manifest = { split: 'train', hash: 'skewed', cards: [], entries };
  const seen: Manifest = {
    split: 'val-seen-leaders',
    hash: 'seen',
    cards: [],
    entries: [entry(22, 120, 'v1'), entry(23, 130, 'v2')],
  };
  const held = pool.slice(160, 210);
  const unseen: Manifest = {
    split: 'val-unseen-cards',
    hash: 'unseen',
    cards: held,
    entries: [entry(24, 160, 'u1'), entry(25, 180, 'u2')],
  };
  const run = scheduleFrom(73, 100, 1, training, seen, unseen, compress(training));
  expect(run.audit.counts.tournament).toBe(100);
  expect(run.audit.largestLeaderShare).toBeLessThanOrEqual(0.05);
  expect(run.audit.leaders).toBe(22);
});

test('partition a failed training slot without dropping later jobs or touching validation', () => {
  const jobs: Pairing[] = Array.from({ length: 6 }, (_, index) => ({
    index: index + 4,
    seed: 1,
    a: train.entries[0]!,
    b: train.entries[1]!,
    sources: ['mutated', 'random'],
  }));
  const parts = partitionChunks(
    [
      { part: 'train', jobs, start: 4 },
      { part: 'val-seen-leaders', jobs, start: 4 },
    ],
    [4, 7, 9],
  );
  expect(parts.map(c => [c.start, c.jobs.length])).toEqual([
    [5, 2],
    [8, 1],
    [4, 6],
  ]);
});

test('quota scans tolerate a concurrent atomic publisher and reject actual overage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'swubot-test-'));
  try {
    const module = join(import.meta.dir, '../bot/training/artifacts.ts');
    const code =
      'import { durable } from ' +
      JSON.stringify(module) +
      '; for(let i=0;i<64;i++) durable(' +
      JSON.stringify(join(dir, 'chunk')) +
      ',String(i));';
    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', code], {
      stdout: 'ignore',
      stderr: 'inherit',
    });
    try {
      for (let i = 0; i < 12; i++) capacity(8192, dir);
    } finally {
      expect(await child.exited).toBe(0);
    }
    expect(() => capacity(40_000_000_000, dir)).toThrow('quota');
    expect(() => capacity(-1, dir)).toThrow('quota');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('quota scans ignore partial output, stop after three failures and reject a real overage immediately', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swubot-test-'));
  try {
    // Limit the stub to a child process. The test runner keeps its real PATH.
    const storage = join(import.meta.dir, '../bot/eval/storage.ts');
    const code = `
      import { capacity } from ${JSON.stringify(storage)};
      try {
        capacity(8192, process.cwd());
        console.log('accepted');
      } catch (error) {
        if (!String(error).includes('quota')) throw error;
        console.log('rejected');
      }
    `;
    writeFileSync(
      join(dir, 'du'),
      `#!/bin/sh
read -r n < scans
n=$((n + 1))
echo "$n" > scans
if [ "$MODE" = over ]; then echo "40000000 store"; exit 0; fi
echo "1 store"
[ "$MODE" = recover ] && [ "$n" -eq 3 ]
`,
      { mode: 0o700 },
    );
    const scans = join(dir, 'scans');
    function probe(mode: string) {
      writeFileSync(scans, '0\n');
      const run = Bun.spawnSync([process.execPath, '--no-env-file', '-e', code], {
        cwd: dir,
        env: { PATH: dir, MODE: mode },
      });
      expect(run.exitCode).toBe(0);
      return [run.stdout.toString().trim(), Number(readFileSync(scans, 'utf8'))];
    }
    expect(probe('recover')).toEqual(['accepted', 3]);
    expect(probe('fail')).toEqual(['rejected', 3]);
    expect(probe('over')).toEqual(['rejected', 1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('allow-source-fix accepts only actorHash and engine patch changes across committed shards', () => {
  const base = {
    version: 2,
    layout: { version: 'seat-v3' },
    teacher: 'expert-v1',
    league: { generation: 1, current: { name: 's3-gen0', pin: 'p0' } },
    opponents: 'opp-hash',
    seed: 1234,
    train: 20000,
    chunk: 58,
    text: null,
    audit: { scheduleHash: 'sched' },
    actorHash: 'before',
    versions: {
      state: 109,
      engine: '1.6.0',
      cards: '1.6.0@abc',
      rules: 'swu-8.0',
      format: 'core-practice',
    },
    plans: [['train', 0, 58]],
  };
  expect(
    sameSchedule(base, {
      ...base,
      actorHash: 'after',
      versions: { ...base.versions, engine: '1.6.1' },
    }),
  ).toBeTrue();
  for (const altered of [
    { ...base, versions: { ...base.versions, engine: '2.0.0' } },
    { ...base, versions: { ...base.versions, engine: '1.7.0' } },
    { ...base, versions: { ...base.versions, engine: '1.5.9' } },
    { ...base, versions: { ...base.versions, cards: '1.6.1@def' } },
    { ...base, versions: { ...base.versions, rules: 'swu-9.0' } },
    { ...base, seed: 9999 },
    { ...base, train: 10000 },
    { ...base, opponents: 'other' },
    { ...base, league: { generation: 2, current: { name: 's3-gen0', pin: 'p0' } } },
  ])
    expect(sameSchedule(base, altered)).toBeFalse();
  expect(
    sameSchedule(
      { ...base, versions: { ...base.versions, engine: '1.6.1' } },
      { ...base, versions: { ...base.versions, engine: '1.6.0' } },
    ),
  ).toBeFalse();

  const dir = mkdtempSync(join(tmpdir(), 'swubot-fix-'));
  try {
    const sub = join(dir, 'train');
    mkdirSync(sub);
    const job: Pairing = {
      index: 0,
      seed: 1,
      a: train.entries[0]!,
      b: train.entries[1]!,
      sources: ['tournament', 'tournament'],
    };
    const c = { part: 'train' as const, start: 0, jobs: [job, { ...job, index: 1 }] };
    const mk = (start: number, plan: string, payload: string) => {
      const file = 'chunk-' + String(start).padStart(7, '0') + '.swg';
      durable(join(sub, file), payload);
      writeJSON(join(sub, 'chunk-' + String(start).padStart(7, '0') + '.json'), {
        file,
        part: 'train',
        plan,
        rows: 1,
        counts: { action: 1 },
        audited: 1,
        worker: 0,
        seconds: 1,
        start,
        games: 1,
        bytes: payload.length,
        sha256: sha(payload),
      });
    };
    mk(0, 'plan-old', 'one!');
    mk(1, 'plan-new', 'two!');
    expect(() => committed(dir, c, 'plan-new')).toThrow('Invalid shard');
    expect(committed(dir, c, new Set(['plan-old', 'plan-new'])).map(r => r.plan)).toEqual([
      'plan-old',
      'plan-new',
    ]);
    expect(() => committed(dir, c, new Set(['plan-other', 'plan-new']))).toThrow('Invalid shard');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('league --plan-only accepts omitted --port, rejects bad ports, and real league runs require --port', () => {
  // An intentionally insufficient disk quota stops accepted options at preflight
  // without requiring git-ignored deck splits on disk.
  const league = JSON.stringify({
    generation: 1,
    current: { name: 'start', pin: 'a'.repeat(64) },
    past: [],
    anchor: '7a2c326eb4b760a497863c4e7b7c9730ba790513',
    alpha: 0.5,
  });
  const check = (...extra: string[]) => {
    const result = Bun.spawnSync([
      process.execPath,
      '--no-env-file',
      join(import.meta.dir, '../bot/training/generate.ts'),
      '--run',
      'league-plan-only',
      '--cloud',
      '--ast-only',
      '--train',
      '20',
      '--workers',
      '8',
      '--chunk',
      '50',
      '--minutes',
      '60',
      '--disk-gb',
      '1',
      '--league',
      league,
      ...extra,
    ]);
    expect(result.exitCode).not.toBe(0);
    return result.stderr.toString();
  };
  expect(check('--plan-only')).toContain('artifact quota');
  expect(check('--plan-only', '--port', '18080')).toContain('artifact quota');
  expect(check('--plan-only', '--port', 'not-a-port')).toContain('Invalid actor options');
  expect(check('--plan-only', '--port', '')).toContain('Invalid actor options');
  expect(check()).toContain('Invalid actor options');
});
