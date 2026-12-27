import { test, expect } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { greedy } from '../bot/eval/anchors.ts';
import { decide, projector, type Policy } from '../bot/eval/policy.ts';
import { puzzle, puzzleDeck, scoreChains, solve } from '../bot/eval/chains.ts';
import { combinations, options, input, type Context } from '../bot/moves.ts';
import { breakdown, evaluate } from '../bot/evaluate.ts';
import { profile, resourceOrder, mulligan } from '../bot/profile.ts';
import { searchPolicy } from '../bot/agent.ts';
import { tactical } from '../bot/tactical.ts';
import { Search } from '../bot/search.ts';
import { simulationCopy } from '../bot/sim.ts';
import {
  ids,
  attack,
  target,
  step,
  defeat,
  resources,
  scenario,
  position,
  play,
  effects,
  choose,
} from './early-set-completion-helpers.ts';
import { syntheticPrior, tinyDeck } from './bot-positions.ts';

const deck = tinyDeck(
  ids.leader,
  ids.base,
  ids.marine,
  'open-fire',
  'at-st',
  'rogue-operative',
  'cinta-kaz--the-struggle-comes-first',
  'resupply',
);
function context(): Context {
  return { seat: 'alice', profile: profile(deck), names: syntheticPrior.cards, avoid: new Set() };
}
function pick(p: ReturnType<typeof position>, policy: Policy) {
  const s = scenario(p).state;
  const agent = policy.create({ seat: 'alice', own: puzzleDeck(p.players[0]) });
  const view = projector(s.gameId, 'alice', 4).project(s);
  agent.observe?.(view);
  const answer = decide(agent, s, 'alice', view, 499);
  return view.decision!.options[answer.move.option]!;
}

test('generalized regression: never burn a conditional deployment for tempo below threshold', () => {
  const p = position();
  p.players[0].resources = resources(2);
  p.players[0].leader.exhausted = true;
  const s = scenario(p).state;
  expect(
    s.execution.decision!.options.some(
      o => o.intent.kind === 'use-ability' && o.intent.abilityId === 'deploy',
    ),
  ).toBeTrue();
  expect(options(s, context()).some(o => o.intent.kind === 'use-ability')).toBeFalse();
  for (const policy of [
    greedy,
    searchPolicy('beam', { ms: 100, work: 32 }, syntheticPrior),
    searchPolicy('puct', { ms: 100, work: 32 }, syntheticPrior),
  ]) {
    expect(['pass', 'take-initiative']).toContain(pick(p, policy).kind);
  }
  p.players[0].resources = resources(6);
  expect(
    options(scenario(p).state, context()).some(o => o.intent.kind === 'use-ability'),
  ).toBeTrue();
});

test('deck profile counts costs and mechanics, keeps an opener and resources Plot', () => {
  const p = profile(deck);
  expect(p.curve.reduce((a, b) => a + b, 0)).toBe(18);
  expect(p.ground).toBeCloseTo(4 / 6);
  expect(p.removal).toBeGreaterThan(0);
  expect(p.ramp).toBeGreaterThan(0);
  expect(p.target).toBeGreaterThanOrEqual(5);
  expect(p.target).toBeLessThanOrEqual(10);
  expect(mulligan(p, ['at-st', 'at-st', 'open-fire'])).toBeTrue();
  const hand = [ids.marine, 'open-fire', 'cinta-kaz--the-struggle-comes-first', 'at-st'];
  expect(mulligan(p, hand)).toBeFalse();
  const early = resourceOrder(p, hand, 2, new Set());
  expect(early.slice(0, 2)).not.toContain(0);
  expect(early.slice(0, 2)).toContain(2);
  expect(
    resourceOrder(p, ['rogue-operative', 'rogue-operative', ids.marine], 3, new Set()).at(0),
  ).toBe(1);
});

test('allocation, budget, disclosure and canonical identical payments are bounded and legal', () => {
  const cards = Array.from({ length: 14 }, (_, i) => 'item' + i),
    order = cards.map((_, i) => i);
  const table = Object.fromEntries(cards.map(c => [c, 4]));
  const alloc = combinations(
    { cards, min: 8, max: 8, allocation: { limits: table, quantum: 2 } },
    order,
    8,
  );
  expect(alloc.length).toBeGreaterThan(1);
  expect(alloc.length).toBeLessThanOrEqual(8);
  for (const row of alloc) {
    expect(row).toHaveLength(8);
    expect(new Set(row).size).toBe(2);
  }
  expect(combinations({ cards, min: 4, max: 4 }, order, 4, 8, true)).toEqual([[0, 1, 2, 3]]);
  const budget = combinations(
    { cards, min: 1, max: 4, budget: { max: 9, costs: table } },
    order,
    4,
  );
  expect(budget.every(row => row.length > 0 && row.length <= 2)).toBeTrue();
  const disclose = combinations(
    {
      cards,
      min: 0,
      max: 14,
      disclose: {
        required: ['X', 'X', 'X'],
        icons: Object.fromEntries(cards.map(c => [c, ['X']])),
      },
    },
    order,
    3,
  );
  expect(disclose.every(row => row.length === 3 && new Set(row).size === 3)).toBeTrue();
});

test('naming prunes to at most twelve legal titles and includes a posterior favorite', () => {
  const p = position();
  p.players[0].hand = [{ card: 'ryder-azadi--restored-governor', ref: 'r' }];
  p.players[0].resources = resources(6);
  const g = scenario(p),
    s = play(g.state, g.refs.r!);
  const ctx = context(),
    moves = options(s, ctx);
  expect(moves.length).toBeGreaterThan(1);
  expect(moves.length).toBeLessThanOrEqual(12);
  expect(moves[0]!.move.namedCardId).toBe(ctx.names[0]);
  for (const c of moves) expect(() => advance(s, input(s, c.move))).not.toThrow();
});

test('the evaluator accounts for public shields, readiness, cards and initiative without valuing hidden faces', () => {
  const p = puzzle('Shield'),
    s = scenario(p).state,
    profile = context().profile;
  const baseline = breakdown(s, 'alice', profile);
  p.attachments = [];
  const noShield = scenario(p).state;
  expect(evaluate(noShield, 'alice', profile)).toBeGreaterThan(evaluate(s, 'alice', profile));
  p.players[0].ground![0]!.exhausted = true;
  expect(breakdown(scenario(p).state, 'alice', profile).own.ready).toBeLessThan(baseline.own.ready);
  p.initiative.holder = 'bob';
  p.players[1].hand = [{ card: ids.marine }];
  const other = breakdown(scenario(p).state, 'alice', profile);
  expect(other.other.cards).toBeGreaterThan(baseline.other.cards);
  expect(other.other.lead).toBeGreaterThan(baseline.other.lead);
  p.players[1].hand = [{ card: 'at-st' }];
  expect(breakdown(scenario(p).state, 'alice', profile)).toEqual(other);
});

test('visible precheck finds direct damage, lethal Raid, and proven defenses before rollout', () => {
  const p = position();
  p.players[1].base.damage = 29;
  const s = scenario(p).state,
    ctx = context();
  expect(tactical(s, options(s, ctx), ctx).win?.intent.kind).toBe('use-ability');
  p.players[0].leader.exhausted = true;
  p.players[0].ground = [{ card: 'volunteer-soldier' }];
  p.players[1].base.damage = 27;
  p.players[1].ground = [{ card: ids.trooper }];
  p.players[0].base.damage = 29;
  const race = scenario(p).state;
  const win = tactical(race, options(race, ctx), ctx);
  expect(win.win?.intent).toMatchObject({ kind: 'attack', defender: race.players.bob!.base });
  p.players[1].base.damage = 26;
  const doomed = scenario(p).state,
    all = options(doomed, ctx);
  // A ready enemy leader still has a direct ping after the trade.
  expect(tactical(doomed, all, ctx).unsafe.size).toBe(all.length);
  p.players[1].leader.exhausted = true;
  const defense = scenario(p).state,
    moves = options(defense, ctx);
  const result = tactical(defense, moves, ctx);
  expect(moves.filter(c => !result.unsafe.has(c)).map(c => c.intent)).toEqual([
    { kind: 'attack', attacker: defense.ground[0]!, defender: defense.ground[1]! },
  ]);
});

for (const variant of ['beam', 'puct'] as const) {
  test(
    variant + ' solves the chained plays including Shield, Plot and initiative through regroup',
    () => {
      const solved = scoreChains(searchPolicy(variant, { ms: 100, work: 55 }, syntheticPrior));
      expect(solved).toEqual({
        'Ambush and Overwhelm': true,
        'Saboteur and Raid': true,
        Shield: true,
        Removal: true,
        Plot: true,
        Initiative: true,
      });
    },
  );
  test(
    variant + ' compares common worlds across a regroup boundary and counts action plies',
    () => {
      const s = scenario(puzzle('Initiative')).state;
      s.lastPassPlayer = 'bob';
      s.consecutivePasses = 1;
      const ctx = context();
      const search = new Search(
        [simulationCopy(s), simulationCopy(s)],
        ctx,
        { ms: 100, work: 55 },
        73,
        0,
      );
      const roots = search.run(options(s, ctx), variant);
      expect(roots.every(r => r.worlds.length === 2)).toBeTrue();
      expect(roots.every(r => r.worlds[0]!.s.round === 2)).toBeTrue();
      expect(roots.every(r => r.worlds[0]!.ply === 1)).toBeTrue();
      expect(search.depth).toBeGreaterThanOrEqual(2);
    },
  );
}

test('a nested Exploit spends enough units to avoid cycling through a canceled declaration', () => {
  const p = position();
  p.players[0].leader.card = 'count-dooku--face-of-the-confederacy';
  p.players[0].resources = resources(2);
  p.players[0].ground = [{ card: ids.marine }, { card: ids.marine }, { card: ids.trooper }];
  p.players[0].hand = [{ card: 'hailfire-tank', ref: 'tank' }];
  const { state, refs } = scenario(p),
    ctx = context();
  const ability = options(state, ctx).find(
    c => c.intent.kind === 'use-ability' && c.intent.abilityId === 'leader-action',
  )!;
  const offered = advance(state, input(state, ability.move)).state;
  const payment = play(offered, refs.tank!);
  expect(options(payment, ctx)[0]!.move.picks).toHaveLength(3);
  const search = new Search([simulationCopy(state)], ctx, { ms: 80, work: 32 }, 17, 0);
  const [root] = search.run([ability], 'puct');
  expect(root!.worlds[0]!.s.execution.decision?.kind).toBe('action');
  expect(search.nodes).toBeLessThan(80);
});

test('generalized regression: claiming forfeits current attacks and unspent resources, a free swing precedes claiming', () => {
  const p = position();
  const [a, b] = p.players;
  a.ground = [{ card: 'at-st' }];
  a.leader.exhausted = b.leader.exhausted = true;
  a.resources = resources(2);
  const s = scenario(p).state,
    ctx = context();
  const initiative = options(s, ctx).find(c => c.intent.kind === 'take-initiative')!;
  const next = advance(s, input(s, initiative.move)).state;
  expect(breakdown(s, 'alice', ctx.profile).own.now).toBe(6);
  const after = breakdown(next, 'alice', ctx.profile).own;
  expect(after.now).toBe(0);
  expect(after.ready).toBe(0);
  expect(after.next).toBe(6);
  for (const variant of ['beam', 'puct'] as const) {
    const option = pick(p, searchPolicy(variant, { ms: 100, work: 55 }, syntheticPrior));
    expect(option.kind).toBe('attack');
  }
});

test('a trade prevents lethal even when every short sample happens to mill the favorable aspect', () => {
  const p = position('uncertain');
  const [a, b] = p.players;
  a.base.damage = 29;
  b.base.damage = 27;
  a.leader.exhausted = b.leader.exhausted = true;
  a.ground = [{ card: 'bt-1--blastomech' }];
  b.ground = [{ card: 'outer-rim-constable' }];
  a.deck = [
    ids.marine,
    ids.trooper,
    ids.marine,
    ids.trooper,
    ids.marine,
    'open-fire',
    'open-fire',
    'open-fire',
  ].map(card => ({ card }));
  const s = scenario(p).state,
    view = projector(s.gameId, 'alice', 4).project(s);
  for (const variant of ['puct', 'beam'] as const) {
    const agent = searchPolicy(variant, { ms: 300, work: 165 }, syntheticPrior).create({
      seat: 'alice',
      own: puzzleDeck(a),
    });
    agent.observe!(view);
    for (const seed of [499, 3]) {
      const { move } = decide(agent, s, 'alice', view, seed);
      const option = view.decision!.options[move.option]!;
      expect(option.kind).toBe('attack');
      expect(option.cards[1]).toBe(
        view.cards.find(c => c.owner === 'bob' && c.zone === 'ground')!.id,
      );
    }
    const finish = structuredClone(p);
    finish.players[1].base.damage = 28;
    const immediate = pick(finish, searchPolicy(variant, { ms: 300, work: 165 }, syntheticPrior));
    expect(immediate.kind).toBe('attack');
    expect(immediate.cards[1]).toBe(
      view.cards.find(c => c.owner === 'bob' && c.face?.kind === 'base')!.id,
    );
  }
});

test('timed search can reproduce the full policy at the recorded deadline check', () => {
  const p = position('timed');
  p.players[0].ground = [{ card: ids.marine }];
  p.players[1].ground = [{ card: ids.trooper }];
  const s = scenario(p).state;
  for (const variant of ['beam', 'puct'] as const) {
    const run = (replay?: readonly (number | null)[]) => {
      const agent = searchPolicy(variant, { ms: 25, timed: true, replay }, syntheticPrior).create({
        seat: 'alice',
        own: puzzleDeck(p.players[0]),
      });
      const v = projector(p.gameId, 'alice', 998).project(s);
      agent.observe!(v);
      return decide(agent, s, 'alice', v, 2);
    };
    const x = run(),
      y = run([x.search!.cutoff!]);
    expect(y.move).toEqual(x.move);
    expect(y.policy).toEqual(x.policy);
    expect(y.nodes).toEqual(x.nodes);
    expect(y.reason).toEqual(x.reason);
    expect(() => run([])).toThrow('Missing replay boundary');
  }
});

test('revealing a favorable top card without drawing it cannot prove lethal', () => {
  const p = position('unknown-bonus');
  const [a, b] = p.players;
  a.leader.card = 'han-solo--never-tell-me-the-odds';
  a.ground = [{ card: ids.trooper }];
  a.deck = [{ card: 'open-fire' }, { card: ids.marine }];
  b.base.damage = 26;
  b.leader.exhausted = true;
  const s = scenario(p).state,
    ctx = context(),
    choices = options(s, ctx);
  const reveal = choices.find(
    c => c.intent.kind === 'use-ability' && c.intent.abilityId === 'different-odds',
  )!;
  expect(reveal).toBeDefined();
  const proof = tactical(s, choices, ctx);
  expect(proof.uncertain.has(reveal)).toBeTrue();
  expect(proof.win).toBeUndefined();
  // A different unseen face cannot change this into a public proof.
  a.deck.reverse();
  const t = scenario(p).state;
  expect(tactical(t, options(t, ctx), ctx).win).toBeUndefined();
});

test('announcing an already known card to pay with a Credit does not invalidate a lethal line', () => {
  const p = position('known-payment');
  p.players[0].credits = ['credit'];
  p.players[0].resources = resources(3);
  p.players[0].leader.exhausted = true;
  p.players[0].ground = [{ card: ids.marine }];
  p.players[0].hand = [{ card: 'surprise-strike' }];
  p.players[1].base.damage = 25;
  const s = scenario(p).state,
    ctx = context(),
    choices = options(s, ctx);
  const choice = choices.find(c => c.intent.kind === 'play')!;
  expect(choice).toBeDefined();
  const proof = tactical(s, choices, ctx, 64);
  expect(proof.uncertain.has(choice)).toBeFalse();
  expect(proof.win).toBe(choice);
});

test('a known Plot declaration can win during deployment and excludes an unseen deck reveal', () => {
  const p = puzzle('Plot');
  p.players[1].base.damage = 27;
  p.players[0].ground![0]!.exhausted = true;
  const s = scenario(p).state,
    ctx = context();
  const offer = advance(
    s,
    choose(s, i => i.kind === 'use-ability' && i.abilityId === 'deploy'),
  ).state;
  const choices = options(offer, ctx);
  const win = tactical(offer, choices, ctx, 64);
  expect(win.win?.move.picks).toHaveLength(1);
});

test('Exploiting a known unit can finish a base via the defeated trigger', () => {
  const p = position('known-exploit');
  p.players[0].resources = resources(8);
  p.players[0].hand = [{ card: 'multi-troop-transport' }];
  p.players[0].ground = [{ card: 'k-2so--cassian-s-counterpart', exhausted: true }];
  p.players[0].leader = { ...p.players[0].leader, exhausted: true, abilityUses: { deploy: 1 } };
  p.players[1].base.damage = 27;
  const s = scenario(p).state,
    ctx = context();
  expect(tactical(s, options(s, ctx), ctx, 64).win?.intent.kind).toBe('play');
});

test('self-naming chooses a remembered top card or a frequent title, never the first sampled face', () => {
  const p = position('self-name');
  p.players[0].deck = [ids.trooper, ids.marine, ids.marine, ids.fighter].map(card => ({ card }));
  const ctx = context();
  const build = () =>
    effects(scenario(p).state, [
      {
        kind: 'name-card',
        bind: 'named',
        effects: [
          {
            kind: 'inspect-zone',
            zone: 'deck',
            player: 'self',
            chooser: 'owner',
            filter: { named: 'named' },
            min: 0,
            max: 1,
            bind: 'card',
            effects: [],
            top: 1,
          },
        ],
      },
    ]);
  const s = build();
  const expected = options(s, ctx).map(x => x.move.namedCardId);
  expect(expected[0]).toBe(ids.marine);
  p.players[0].deck.reverse();
  expect(options(build(), ctx).map(x => x.move.namedCardId)).toEqual(expected);
  expect(
    options(s, { ...ctx, rootRevision: s.revision, knownTop: ids.trooper })[0]!.move.namedCardId,
  ).toBe(ids.trooper);
});

test('three small unopposed attacks win after a claim, and conceding the same volley is unsafe', () => {
  const p = position('space-swarm');
  const [a, b] = p.players;
  a.space = Array.from({ length: 3 }, () => ({ card: ids.fighter }));
  a.leader.exhausted = b.leader.exhausted = true;
  b.base.damage = 24;
  p.initiative = { holder: 'bob', claimed: true };
  const s = scenario(p).state,
    ctx = context(),
    choices = options(s, ctx);
  expect(tactical(s, choices, ctx).win?.intent).toMatchObject({
    kind: 'attack',
    defender: s.players.bob!.base,
  });
  p.initiative = { holder: 'alice', claimed: false };
  a.base.damage = 24;
  b.base.damage = 0;
  b.space = a.space;
  a.space = [];
  const def = scenario(p).state,
    candidates = options(def, ctx);
  const proof = tactical(def, candidates, ctx);
  expect([...proof.unsafe].map(c => c.intent.kind)).toContain('take-initiative');
  expect([...proof.unsafe].map(c => c.intent.kind)).not.toContain('pass');
  b.space.pop();
  const short = scenario(p).state;
  expect(tactical(short, options(short, ctx), ctx).unsafe.size).toBe(0);
});

test('a Plot replacement from a mixed deck cannot rely on its sampled face to prove lethal', () => {
  const p = puzzle('Plot');
  p.players[1].base.damage = 27;
  p.players[0].ground![0]!.exhausted = true;
  p.players[0].deck = [{ card: ids.fighter }, { card: ids.marine }];
  const s = scenario(p).state,
    ctx = context();
  const offer = advance(
    s,
    choose(s, i => i.kind === 'use-ability' && i.abilityId === 'deploy'),
  ).state;
  expect(tactical(offer, options(offer, ctx), ctx, 64).win).toBeUndefined();
});

test('independent nested and granted discard plays stay legal for both move adapters', () => {
  const p = position('overlapping-discard');
  p.players[0].resources = resources(14);
  p.players[0].space = [{ card: 'stolen-at-hauler', controller: 'bob', ref: 'ship' }];
  p.players[0].hand = [{ card: 'nightbrother--maul-s-gauntlet', ref: 'night' }];
  p.players[0].discard = [{ card: ids.marine, ref: 'marine' }];
  const { state, refs } = scenario(p),
    ctx = context();
  const free = defeat(state, refs.ship!);
  expect(free.grantedPlays[0]?.target.instanceId).toBe(refs.ship!);
  const own = options(free, ctx).find(c => c.intent.kind === 'play' && c.intent.card === refs.ship);
  expect(own).toBeDefined();
  expect(() => advance(free, input(free, own!.move))).not.toThrow();
  const discount = play(free, refs.night!);
  const legal = options(discount, ctx);
  expect(legal.some(c => c.intent.kind === 'decline-effect')).toBeTrue();
  expect(legal.flatMap(c => (c.intent.kind === 'play' ? [c.intent.card] : [])).sort()).toEqual(
    [refs.marine!, refs.ship!].sort(),
  );
  for (const c of legal) expect(() => advance(discount, input(discount, c.move))).not.toThrow();
  const agent = greedy.create({ seat: 'alice', own: puzzleDeck(p.players[0]) });
  const view = projector(discount.gameId, 'alice', 4).project(discount);
  agent.observe?.(view);
  const { move } = decide(agent, discount, 'alice', view, 499);
  expect(legal.some(c => c.move.option === move.option)).toBeTrue();
  expect(() => advance(discount, input(discount, move))).not.toThrow();
});

test('a long chain of target choices finishes in one action with bounded branching', () => {
  const p = position('many-targets');
  p.players[1].ground = [{ card: ids.consular }, { card: ids.marine }];
  const state = effects(
    scenario(p).state,
    Array.from({ length: 12 }, () => ({
      kind: 'select-target' as const,
      units: { controller: 'enemy' as const },
      bases: 'enemy' as const,
      optional: false,
      bind: 'hit',
      effects: [{ kind: 'damage-target' as const, target: 'hit', amount: 1 }],
    })),
  );
  const ctx = context(),
    choices = options(state, ctx);
  expect(choices).toHaveLength(3);
  const face = choices.find(
    c => c.intent.kind === 'target' && c.intent.card === state.players.bob!.base,
  )!;
  for (const variant of ['beam', 'puct'] as const) {
    const search = new Search([simulationCopy(state)], ctx, { ms: 100, work: 1 }, 71, 0);
    const [root] = search.run([face], variant);
    const child = root!.worlds[0]!;
    expect(child.ply).toBe(1);
    expect(child.s.execution.decision?.kind).toBe('action');
    expect(child.s.cards[child.s.players.bob!.base]!.damage).toBe(12);
    expect(search.nodes).toBeLessThanOrEqual(1 + 6 * 3 + 5);
  }
});

test('initiative beats a free swing when the opposing first attack can enlist a second attacker', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.base.damage = 19;
  b.base.damage = 24;
  a.space = [{ card: ids.fighter, ref: 'free' }];
  a.ground = [{ card: 'at-st', exhausted: true, ref: 'finish' }];
  b.ground = [{ card: 'at-st', exhausted: true, ref: 'wing' }];
  b.leader = {
    card: 'saw-gerrera--bring-down-the-empire',
    abilityUses: { deploy: 1 },
    deployedAs: 'unit',
    exhausted: true,
    ref: 'lead',
  };
  const { state, refs } = scenario(p);
  function regroup(s: typeof state) {
    while (s.phase === 'regroup') s = step(s, 'resource');
    return s;
  }
  const give = regroup(step(step(state, 'pass'), 'take-initiative'));
  const first = attack(give, refs.lead!, give.players.alice!.base);
  const follow = target(first, refs.wing!);
  const lost = step(follow, i => i.kind === 'attack' && i.defender === follow.players.alice!.base);
  expect(lost.result?.winner).toBe('bob');
  const take = regroup(step(step(state, 'take-initiative'), 'pass'));
  expect(attack(take, refs.finish!).result?.winner).toBe('alice');
  for (const variant of ['beam', 'puct'] as const) {
    for (const ms of [100, 300]) {
      const policy = searchPolicy(variant, { ms, work: Math.floor(ms * 0.55) }, syntheticPrior);
      expect(pick(p, policy).kind).toBe('take-initiative');
    }
  }
});

test('use a temporary boost before regroup to set up the winning reply to a two-unit race', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.base.damage = 26;
  a.space = [{ card: 'diplomatic-envoy', ref: 'ship' }];
  a.ground = [{ card: ids.marine, ref: 'finish', exhausted: true }];
  a.hand = [{ card: 'unity-of-purpose', ref: 'boost' }];
  a.resources = resources(8);
  b.base.damage = 24;
  b.ground = ['first', 'second'].map(ref => ({ card: ids.marine, ref, exhausted: true }));
  const { state, refs } = scenario(p);
  const window = step(play(state, refs.boost!), 'take-initiative');
  expect(breakdown(window, 'alice', context().profile).own.now).toBe(4);
  function reply(s: typeof state) {
    s = step(s, 'pass');
    while (s.phase === 'regroup') s = step(s, 'resource');
    expect(breakdown(s, 'alice', context().profile).own.now).toBe(5);
    return attack(s, refs.first!, s.players.alice!.base);
  }
  const missed = attack(reply(window), refs.finish!);
  expect(attack(missed, refs.second!, missed.players.alice!.base).result?.winner).toBe('bob');
  const pressed = reply(attack(window, refs.ship!));
  expect(attack(pressed, refs.finish!).result?.winner).toBe('alice');
  for (const variant of ['beam', 'puct'] as const) {
    const policy = searchPolicy(variant, { ms: 300, work: 165 }, syntheticPrior);
    const agent = policy.create({ seat: 'alice', own: puzzleDeck(a) });
    const view = projector(window.gameId, 'alice', 4).project(window);
    agent.observe?.(view);
    const answer = decide(agent, window, 'alice', view, 499);
    expect(view.decision!.options[answer.move.option]!.kind).toBe('attack');
  }
});

test('against lethal, prefer directed removal when a rival can sacrifice a decoy', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.ground = [];
  a.resources = resources(7);
  a.hand = [
    { card: 'power-of-the-dark-side', ref: 'offer' },
    { card: 'open-fire', ref: 'answer' },
  ];
  b.base.damage = 0;
  b.ground = [
    { card: ids.marine, ref: 'threat' },
    { card: ids.trooper, exhausted: true, ref: 'decoy' },
  ];
  const { state, refs } = scenario(p);
  const offered = play(state, refs.offer!);
  expect(offered.execution.decision?.playerId).toBe('bob');
  const reply = target(offered, refs.decoy!);
  expect(attack(reply, refs.threat!, reply.players.alice!.base).result?.winner).toBe('bob');
  const directed = play(state, refs.answer!);
  expect(directed.execution.decision?.playerId).toBe('alice');
  expect(target(directed, refs.threat!).cards[refs.threat!]!.zone).toBe('discard');
  for (const variant of ['beam', 'puct'] as const) {
    const policy = searchPolicy(variant, { ms: 300, work: 165 }, syntheticPrior);
    const choice = pick(p, policy);
    expect(choice.kind).toBe('play');
    const view = projector(state.gameId, 'alice', 4).project(state);
    expect(view.cards.find(c => c.id === choice.cards[0])?.face?.cardId).toBe('open-fire');
  }
});

test('a zero-power Raid token still demands a trade one HP beyond lethal', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.base.damage = 28;
  a.ground = [{ card: ids.marine, ref: 'marine' }];
  b.ground = [{ card: 'spy', ref: 'raider' }];
  for (const lethal of [true, false]) {
    b.base.damage = lethal ? 27 : 26;
    const { state, refs } = scenario(p);
    const rush = attack(state, refs.marine!);
    expect(
      (lethal ? rush : attack(rush, refs.raider!, state.players.alice!.base)).result?.winner,
    ).toBe(lethal ? 'alice' : 'bob');
    const view = projector(state.gameId, 'alice', 4).project(state);
    for (const variant of ['beam', 'puct'] as const) {
      const policy = searchPolicy(variant, { ms: 100, work: 55 }, syntheticPrior);
      const choice = pick(p, policy);
      expect(choice.kind).toBe('attack');
      const target = view.cards.find(c => c.id === choice.cards[1])!;
      expect(target.face?.cardId).toBe(lethal ? ids.base : 'spy');
    }
  }
});

test('attack in space before the last ground swing when the first attack grants temporary power', () => {
  const p = puzzle('Initiative');
  p.initiative.claimed = true;
  const [a, b] = p.players;
  a.space = [{ card: 'millennium-falcon--dodging-patrols', ref: 'ship' }];
  a.ground = [{ card: ids.marine, ref: 'troop' }];
  b.ground = [];
  b.space = [{ card: ids.fighter, ref: 'fighter' }];
  b.base.damage = 23;
  const { state, refs } = scenario(p);
  const fly = (s: typeof state) =>
    target(target(attack(s, refs.ship!), refs.fighter!), refs.troop!);
  expect(fly(attack(state, refs.troop!)).result).toBeNull();
  expect(attack(fly(state), refs.troop!).result?.winner).toBe('alice');
  for (const variant of ['beam', 'puct'] as const) {
    const policy = searchPolicy(variant, { ms: 400, work: 220 }, syntheticPrior);
    expect(solve(p, policy, false)).toBeTrue();
  }
});

test('displayed power is not proof of a kill when the defender may disclose', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.ground = [{ card: 'at-st', ref: 'attacker' }];
  b.ground = [];
  b.base.damage = 24;
  b.hand = [{ card: 'director-krennic--on-the-verge-of-greatness', ref: 'answer' }];
  p.attachments = [{ card: 'condemn', unit: 'attacker', owner: 'bob' }];
  const { state, refs } = scenario(p);
  const choice = attack(state, refs.attacker!);
  expect(step(choice, 'decline-effect').result?.winner).toBe('alice');
  expect(step(choice, 'accept-effect', [refs.answer!]).result).toBeNull();
  const ctx = context();
  expect(tactical(state, options(state, ctx), ctx).win).toBeUndefined();
  b.hand = [{ card: ids.marine }];
  const alternate = scenario(p).state;
  expect(tactical(alternate, options(alternate, ctx), ctx).win).toBeUndefined();
});

test('only skip search for a two-swing finish when there is no intervening private play', () => {
  const p = puzzle('Initiative');
  const [a, b] = p.players;
  a.base.damage = 0;
  a.ground = [{ card: ids.marine }, { card: ids.marine }];
  b.ground = [];
  b.base.damage = 24;
  const ctx = context();
  const publicOnly = scenario(p).state;
  expect(tactical(publicOnly, options(publicOnly, ctx), ctx).win?.intent.kind).toBe('attack');
  for (const [cards, mana] of [
    [0, 3],
    [1, 0],
    [1, 3],
  ] as const) {
    b.resources = resources(mana);
    b.hand = cards ? [{ card: 'open-fire' }] : [];
    const s = scenario(p).state;
    expect(tactical(s, options(s, ctx), ctx).win).toBeUndefined();
    for (const variant of ['beam', 'puct'] as const) {
      const policy = searchPolicy(variant, { ms: 100, work: 55 }, syntheticPrior);
      const agent = policy.create({ seat: 'alice', own: puzzleDeck(a) });
      const view = projector(s.gameId, 'alice', 4).project(s);
      agent.observe?.(view);
      const answer = decide(agent, s, 'alice', view, 499);
      expect(answer.search?.depth).toBeGreaterThan(0);
      expect(answer.policy.length).toBeGreaterThan(1);
    }
  }
});
