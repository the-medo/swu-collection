import { test, expect } from 'bun:test';
import { cluster } from '../bot/eval/cluster.ts';
import { deduplicate, listOf, type List, type Entry } from '../bot/eval/decks.ts';
import { partition, recipe } from '../bot/eval/split.ts';
import { readSplit, readCustom, roster, type Manifest } from '../bot/eval/manifest.ts';
import { localDatabase } from '../bot/eval/export.ts';
import { sha } from '../bot/eval/storage.ts';
import { greedy, random } from '../bot/eval/anchors.ts';
import { assertInvariance } from '../bot/eval/invariance.ts';
import { complete } from '../bot/eval/choices.ts';
import { ArenaFailure, pair, playGame, type GameResult } from '../bot/eval/arena.ts';
import { certain, type Policy } from '../bot/eval/policy.ts';
import { ladder, summary, wilson, ratingGames } from '../bot/eval/ratings.ts';
import { assess, qualification } from '../bot/eval/controls.ts';
import { config } from '../bot/eval/cli.ts';
import { schedule } from '../bot/eval/worker.ts';
import { ids } from './helpers.ts';

function list(id: string, start: number, n: number, leader = 'a'): List {
  return {
    id,
    leader,
    base: 'base',
    weight: 1,
    deck: Array.from({ length: n }, (_, i) => ({ cardId: 'card-' + (start + i), quantity: 1 })),
  };
}
const example = listOf({
  base: ids.base,
  leader: ids.leader,
  deck: [
    { cardId: ids.marine, quantity: 25 },
    { cardId: ids.trooper, quantity: 25 },
  ],
});
const one = { ...example, cluster: example.id };
test('list hashing normalizes order while retaining occurrence weights and checking roles', () => {
  const reversed = listOf({ ...example, deck: example.deck.slice().reverse() });
  expect(deduplicate([example, reversed])).toEqual([{ ...example, weight: 2 }]);
  expect(() => listOf({ ...example, deck: [example.deck[0]!, example.deck[0]!] })).toThrow(
    'quantity',
  );
  expect(() => listOf({ ...example, deck: [{ cardId: ids.base, quantity: 50 }] })).toThrow(
    'mainboard',
  );
  expect(() => listOf({ ...example, deck: [] })).toThrow('size');
  expect(() => listOf({ ...example, leader: ids.marine })).toThrow('leader');
});

test('inclusive 17/20 Jaccard, transitive bridges, quantities and separate leaders', () => {
  const a = list('a', 0, 17),
    b = list('b', 0, 20),
    c = list('c', 3, 17);
  expect(cluster([c, b, a, list('d', 0, 20, 'other')]).map(g => g.lists.map(l => l.id))).toEqual([
    ['a', 'b', 'c'],
    ['d'],
  ]);
  expect(cluster([a, c])).toHaveLength(2);
  expect(cluster([list('a', 0, 16), b])).toHaveLength(2);
  const x = list('x', 0, 10),
    y = list('y', 0, 9);
  for (const z of [x, y]) for (const row of z.deck) row.quantity = 2;
  y.deck.push({ cardId: 'other', quantity: 1 });
  y.deck[0]!.quantity = 3;
  // 18/22 by copy and 9/11 by identity. Increase the shared copies
  // to make the multiset qualify (27/31) without changing the set ratio.
  expect(cluster([x, y])).toHaveLength(2);
  for (const z of [x, y]) for (const row of z.deck.slice(0, 9)) row.quantity++;
  expect(cluster([x, y])).toHaveLength(1);
});

test('synthetic partitions are deterministic, disjoint and keep complete clusters, leaders and cards together', () => {
  const groups = cluster(
    Array.from({ length: 400 }, (_, i) => list(String(i), i * 3, 3, 'l' + Math.floor(i / 2))),
  );
  const spec = { ...recipe, leaders: 4, validationCards: 4, qualificationCards: 5 };
  const { result, heldCards } = partition(groups, spec);
  expect(partition(groups, spec).result).toEqual(result);
  expect(result.get('train')).toHaveLength(300);
  expect(result.get('val-seen-leaders')).toHaveLength(40);
  expect(new Set([...result.values()].flat().map(x => x.cluster)).size).toBe(400);
  const known = new Set(result.get('train')!.map(e => e.leader));
  expect(result.get('val-seen-leaders')!.every(e => known.has(e.leader))).toBe(true);
  for (const [name, entries] of result)
    for (const [owner, cards] of heldCards) {
      if (name !== owner)
        expect(entries.some(e => e.deck.some(c => cards.includes(c.cardId)))).toBe(false);
    }
  expect(known.size).toBe(196);
});
test('sealed names and aliases fail before opening a file', () => {
  for (const name of ['test-unseen-decks', 'test-unseen-leaders', 'test-unseen-cards']) {
    expect(() => readSplit(name)).toThrow('Sealed split');
    expect(() => readCustom(name + '.json')).toThrow('Invalid custom');
  }
  expect(() => readCustom('.swubase/swubot/decks/alias.json')).toThrow('Invalid custom');
  expect(() => readSplit('../train')).toThrow('Unknown split');
  expect(() => config(['--workers', '9'])).toThrow();
  expect(() => config(['--manifest', 'x', '--split', 'train'])).toThrow();
  expect(() => config(['--pairs', '1.1'])).toThrow();
});

test('export connection is pinned exclusively to the generated database and path', () => {
  const path = '/checkout',
    hash = sha(path),
    id = 'checkout-' + hash.slice(0, 8),
    db = 'swubase_' + id.replaceAll('-', '_');
  const env = {
    SWUBASE_DB_NAME: db,
    SWUBASE_DB_PORT: '5443',
    SWUBASE_WORKTREE_ID: id,
    SWUBASE_WORKTREE_PATH: path,
    SWUBASE_WORKTREE_PATH_HASH: hash.slice(0, 16),
  };
  const url = 'postgresql://postgres:example@127.0.0.1:5443/' + db;
  expect(localDatabase(env, url, path).database).toBe(db);
  for (const wrong of [
    url + '?host=external',
    url.replace('5443', '5432'),
    url.replace('127.0.0.1', 'elsewhere'),
    url + '1',
  ])
    expect(() => localDatabase(env, wrong, path)).toThrow();
  expect(() => localDatabase(env, url, '/other')).toThrow();
});

test('balanced rosters and disjoint batch offsets reproduce pair assignments', () => {
  const entries: Entry[] = cluster(
    Array.from({ length: 24 }, (_, i) => list(String(i), i * 3, 3, 'l' + (i % 4))),
  ).flatMap(g => g.lists);
  const m: Manifest = { entries, split: 'custom', hash: 'test', cards: [] };
  const all = roster(m, 1234);
  expect(new Set(all.slice(0, 4).map(e => e.leader)).size).toBe(4);
  expect(new Set(all.map(e => e.id)).size).toBe(24);
  const x = { id: 'greedy', budget: 1 },
    y = { id: 'random', budget: 1 };
  const batch = (offset: number, pairs: number) =>
    schedule('match', m, x, y, { offset, pairs, seed: 1234, openList: false });
  expect(batch(0, 9)).toEqual([...batch(0, 4), ...batch(4, 5)]);
  expect(roster({ ...m, cards: ['card-1'] }, 1234)).toHaveLength(1);
});

test('atomic completions handle budgets, duplicate disclosure icons and allocation quantum', () => {
  const s = { cards: ['a', 'b', 'c'], min: 2, max: 2 };
  expect(complete({ ...s, budget: { max: 4, costs: { a: 4, b: 2, c: 1 } } }, [0, 1, 2], 2)).toEqual(
    [1, 2],
  );
  expect(
    complete(
      { ...s, disclose: { required: ['X', 'X', 'Y'], icons: { a: ['X'], b: ['Y', 'X'] } } },
      [0, 1, 2],
      2,
    ),
  ).toEqual([0, 1]);
  expect(
    complete(
      { ...s, min: 4, max: 4, allocation: { limits: { a: 3, b: 3, c: 1 }, quantum: 2 } },
      [0, 1, 2],
      4,
    ),
  ).toEqual([0, 0, 1, 1]);
});

test('both anchors are invariant and paired seeds route identical policies to opposite seats', () => {
  expect(assertInvariance(greedy)).toBeTrue();
  expect(assertInvariance(random)).toBeTrue();
  const result = pair(one, one, greedy, greedy, { seed: 912 });
  expect(result.map(r => r.game.seat)).toEqual(['A', 'B']);
  expect(summary(result.map(r => r.game)).score).toBe(0.5);
  expect(result[0]!.game.commands).toBe(result[1]!.game.commands);
});
test('failed inference, malformed distributions and missing moves cannot become fallback actions', () => {
  for (const decide of [
    () => {
      throw new Error('inference failed');
    },
    () => certain({ option: -1, picks: [] }),
    () => ({ move: { option: 0, picks: [] }, policy: [] }),
  ]) {
    const broken: Policy = { name: 'broken', create: () => ({ decide }) };
    expect(() => playGame(one, one, broken, broken, 'A', { seed: 42 })).toThrow(ArenaFailure);
  }
  expect(playGame(one, one, random, greedy, 'A', { seed: 42, maxCommands: 0 }).game.end).toBe(
    'cutoff',
  );
});

const game = (score: number | null, seed = 1, end = 'base-defeat'): GameResult => ({
  seed,
  seat: 'A',
  decks: ['x', 'y'],
  score,
  commands: 1,
  rounds: 2,
  latency: [5],
  nodes: 1,
  end,
});
test('Wilson intervals, half-point draws, separate failures and Bradley-Terry edges', () => {
  expect(wilson(5, 10)![0]).toBeCloseTo(0.2366, 4);
  expect(wilson(0, 0)).toBeNull();
  const totals = summary([
    game(1),
    game(0.5),
    game(0),
    ...['cutoff', 'illegal', 'timeout', 'error'].map(k => game(null, 2, k)),
  ]);
  expect(totals).toMatchObject({
    games: 7,
    finished: 3,
    score: 0.5,
    cutoffs: 1,
    illegal: 1,
    timeouts: 1,
    errors: 1,
  });
  const against = ratingGames([game(1, 1), game(0.5, 2), game(1, 3)], 'robot', 'Greedy-Script');
  const rating = ladder([
    ...against,
    ...against,
    ...ratingGames([game(1)], 'Greedy-Script', 'Random'),
  ]);
  expect(rating.map(r => r.name)).toEqual(['robot', 'Greedy-Script', 'Random']);
  expect(rating[0]!.elo).toBeCloseTo(190.8, 1);
  expect(rating[0]!.games).toBe(3);
  expect(() => ladder([...against, { ...against[0]!, score: 0 }])).toThrow('Divergent');
});

test('promotion cannot bypass the strict 90% threshold, tactics, completion or seat balance', () => {
  const tactics = {
    both: 128,
    total: 128,
    leaders: 100,
    units: 100,
    wins: 128,
    stops: 128,
    failures: [],
    meanMs: 1,
    p95Ms: 1,
  };
  const self = [game(1), game(0)],
    ten = Array.from({ length: 10 }, () => game(1));
  expect(assess(ten, self, ten, tactics, false).status).toBe('eligible');
  expect(assess(ten, self, [...ten.slice(1), game(0)], tactics, false).status).toBe('failed');
  expect(assess(ten, self, ten, { ...tactics, both: 127 }, false).status).toBe('failed');
  expect(assess(ten, ten, ten, tactics, false).status).toBe('failed');
  expect(assess([game(null, 1, 'illegal')], self, ten, tactics, false).status).toBe('failed');
  expect(assess(ten, self, self, tactics, true).status).toBe('calibration');
});

test('changing host seeds cannot change the policy RNG or disclose a host game ID', () => {
  const seen = new Map<string, number[]>();
  const observer: Policy = {
    name: 'observe',
    create: ({ seat }) => ({
      decide(turn) {
        expect(turn.view.gameId).toBe('offline-arena');
        const seeds = seen.get(seat) ?? [];
        seeds.push(turn.seed);
        seen.set(seat, seeds);
        return certain({ option: 0, picks: [] });
      },
    }),
  };
  // Host initiative assignment may change. The same seat receives the
  // same first stream value under either host seed.
  for (const seed of [3133731, 3133732, 3133733, 3133734])
    playGame(one, one, observer, observer, 'A', { seed, maxCommands: 1 });
  expect([...seen.values()].flat()).toHaveLength(4);
  for (const seeds of seen.values()) expect(new Set(seeds).size).toBe(1);
});

test('passing a short control run or an open-list trial never qualifies a candidate', () => {
  const tactics = {
    both: 128,
    total: 128,
    leaders: 100,
    units: 100,
    wins: 128,
    stops: 128,
    failures: [],
    meanMs: 1,
    p95Ms: 1,
  };
  const two = [game(1), game(1, 2)],
    self = [game(1), game(0)];
  expect(
    qualification(assess(two, self, two, tactics, false), 'val-seen-leaders', false, true),
  ).toBe('controls-passed');
  const games = Array.from(
    { length: 500 },
    (_, i): GameResult => ({ ...game(1, i), decks: [String(i), 'y'] }),
  );
  const full = assess(games, self, games, tactics, false);
  expect(qualification(full, 'val-seen-leaders', true, true)).toBe('controls-passed');
  expect(qualification(full, 'val-seen-leaders', false, true)).toBe('eligible');
  expect(qualification(full, 'custom', false, true)).toBe('controls-passed');
});

test('aggregate 50% is insufficient if either mirrored game is routed incorrectly', () => {
  const tactics = {
    both: 128,
    total: 128,
    leaders: 100,
    units: 100,
    wins: 128,
    stops: 128,
    failures: [],
    meanMs: 1,
    p95Ms: 1,
  };
  const mixed = [game(1), game(1), game(0, 2), game(0, 2)];
  const result = assess([game(1)], mixed, [game(1)], tactics, false);
  expect(result.self.score).toBe(0.5);
  expect(result.status).toBe('failed');
  const variants = [
    { ...game(1), inputDigest: 'abc' },
    { ...game(0), inputDigest: 'def' },
  ];
  expect(assess([game(1)], variants, [game(1)], tactics, false).controls.selfPlay).toBeFalse();
});

test('separately timed replicates may have different scores while deterministic replays may not', () => {
  const a = ratingGames([game(1)], 'timed', 'Greedy-Script', 'run-a');
  const b = ratingGames([game(0)], 'timed', 'Greedy-Script', 'run-b');
  expect(ladder([...a, ...b, ...a]).map(r => [r.games, r.elo])).toEqual([
    [2, 0],
    [2, 0],
  ]);
});

test('name-card policy validation uses the complete active catalog including the latest releases', async () => {
  const { scenario, position, resources, play } = await import('./ic27-helpers.ts');
  const { command, projector } = await import('../bot/eval/policy.ts');
  const { advance } = await import('../engine/advance.ts');
  const { bundledCatalog } = await import('../cards/catalog.ts');
  const p = position();
  p.players[0].hand = [{ card: 'ryder-azadi--restored-governor', ref: 'r' }];
  p.players[0].resources = resources(8);
  const initial = scenario(p);
  const state = play(initial.state, initial.refs.r!);
  const j = projector(state.gameId, 'alice', 56),
    v = j.project(state);
  expect(v.decision!.effect).toBe('name-card');
  const name = (namedCardId: string) => command(v, { option: 0, picks: [], namedCardId });
  for (const card of bundledCatalog.data.cards) name(card.cardId);
  expect(() => name('not-a-card')).toThrow();
  for (const id of ['asajj-ventress--bald-and-beautiful', 'treacherous-pyke']) {
    const next = advance(state, j.command(state, name(id))).state;
    expect(next.namedEffects[0]!.name).toBe(bundledCatalog.title(id)!);
  }
});

test('pinned deck dataset versions match the active Crossfire engine catalog and rules', async () => {
  const { versions } = await import('../engine/model.ts');
  const { default: datasetIndex } = await import('../bot/eval/dataset.json');
  expect(datasetIndex.versions.cards).toBe(versions.cards);
  expect(datasetIndex.versions.rules).toBe(versions.rules);
});
