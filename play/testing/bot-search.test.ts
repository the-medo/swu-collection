import { test, expect } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { LocalGame } from '../host/session.ts';
import { greedy } from '../bot/eval/anchors.ts';
import { decide, projector, type Policy } from '../bot/eval/policy.ts';
import { puzzle, puzzleDeck, scoreChains, solve } from '../bot/eval/chains.ts';
import { combinations, options, input, type Context } from '../bot/moves.ts';
import { breakdown, evaluate } from '../bot/evaluate.ts';
import { profile, resourceOrder, mulligan } from '../bot/profile.ts';
import { searchPolicy, setupBudget } from '../bot/agent.ts';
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
  const reply = puctDecision(doomed, puzzleDeck(p.players[0]));
  expect(reply.policy.length).toBeGreaterThan(1);
  for (const root of reply.policy) {
    expect(root.visits).toBeGreaterThan(0);
    expect(root.p).toBe(Number(root.move.option === reply.move.option));
  }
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
      const { move, policy } = decide(agent, s, 'alice', view, seed);
      const option = view.decision!.options[move.option]!;
      expect(option.kind).toBe('attack');
      expect(option.cards[1]).toBe(
        view.cards.find(c => c.owner === 'bob' && c.zone === 'ground')!.id,
      );
      if (variant === 'puct') {
        const face = policy.find(({ move }) => {
          const i = s.execution.decision!.options[move.option]!.intent;
          return i.kind === 'attack' && i.defender === s.players.bob!.base;
        })!;
        const trade = policy.find(root => root.move.option === move.option)!;
        expect(face.visits).toBeGreaterThan(trade.visits!);
        expect(face.p).toBe(0);
        expect(trade.p).toBeGreaterThan(0);
      }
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

function puctDecision(
  s: Parameters<typeof advance>[0],
  own: ReturnType<typeof puzzleDeck>,
  ms = 100,
) {
  const seat = s.execution.decision!.playerId;
  const agent = searchPolicy('puct', { ms, work: Math.floor(ms * 0.55) }, syntheticPrior).create({
    seat,
    own,
  });
  const view = projector(s.gameId, seat, 4).project(s);
  agent.observe!(view);
  const answer = decide(agent, s, seat, view, 499);
  const intent = s.execution.decision!.options[answer.move.option]!.intent;
  return { ...answer, intent, after: advance(s, input(s, answer.move)).state };
}

// Check the actual first action predicted *inside* the search too. A good
// reply at the subsequent prompt cannot repair a bad root evaluation.
function projectedPlay(s: Parameters<typeof advance>[0], own: ReturnType<typeof puzzleDeck>) {
  const ctx = { ...context(), profile: profile(own) };
  const search = new Search([simulationCopy(s)], ctx, { ms: 100, work: 1 }, 499, 0);
  const play = options(s, ctx).find(c => c.intent.kind === 'play')!;
  return search.run([play], 'puct')[0]!.worlds[0]!.s;
}

test('deal the required space damage before Ambush, from hand and at the trigger prompt', () => {
  const p = position('ambush-order');
  const [a, b] = p.players;
  a.leader = {
    card: 'grand-admiral-thrawn--patient-and-insightful',
    exhausted: true,
    abilityUses: { deploy: 1 },
  };
  a.hand = [{ card: 'snub-fighter-squadron', ref: 'ship' }];
  a.resources = resources(4);
  b.leader.exhausted = true;
  b.space = [{ card: 'pirated-starfighter', ref: 'foe' }];
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a);
  const played = puctDecision(state, own);
  expect(played.intent).toMatchObject({ kind: 'play', card: refs.ship! });
  const prompt = played.after;
  const batch = prompt.execution.frames[0]!;
  if (batch.kind !== 'trigger-batch') throw new Error('Expected simultaneous triggers');
  const trigger = (abilityId: string) => ({
    kind: 'trigger' as const,
    triggerId: batch.triggers.find(t => t.abilityId === abilityId)!.id,
  });
  // An immediate Ambush leaves only our own damaged ship as a legal target.
  const ambushed = step(
    prompt,
    i => i.kind === 'trigger' && i.triggerId === trigger('ambush').triggerId,
  );
  const forced = target(ambushed, refs.foe!);
  expect(forced.execution.decision!.options.map(o => o.intent)).toEqual([
    { kind: 'target', card: refs.ship! },
  ]);
  expect(target(forced, refs.ship!).space).toEqual([]);

  const order = puctDecision(prompt, own);
  expect(order.intent).toEqual(trigger('when-played'));
  const ping = puctDecision(order.after, own);
  expect(ping.intent).toEqual({ kind: 'target', card: refs.foe! });
  expect(ping.after.cards[refs.foe!]!.damage).toBe(1);
  const attack = puctDecision(ping.after, own);
  expect(attack.intent).toEqual({ kind: 'target', card: refs.foe! });
  for (const result of [attack.after, projectedPlay(state, own)]) {
    expect(result.execution.decision?.kind).toBe('action');
    expect(result.space).toEqual([refs.ship!]);
    expect(result.cards[refs.ship!]!.damage).toBe(2);
    expect(result.players.bob!.discard).toContain(refs.foe!);
  }
});

test('choose Experience over Shield for a lethal power-based second instruction', () => {
  const p = position('token-then-damage');
  const [a, b] = p.players;
  a.resources = resources(5);
  a.leader.exhausted = b.leader.exhausted = true;
  a.hand = [{ card: 'latts-razzi--deadly-whipmaster', ref: 'latts' }];
  b.ground = [
    { card: 'cell-block-guard', ref: 'guard' },
    { card: ids.trooper, exhausted: true },
  ];
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a),
    prompt = play(state, refs.latts!);
  const shield = step(prompt, i => i.kind === 'choose-token' && i.token === 'shield');
  expect(target(shield, refs.guard!).cards[refs.guard!]!.damage).toBe(2);
  const token = puctDecision(prompt, own);
  expect(token.intent).toEqual({ kind: 'choose-token', token: 'experience' });
  const damage = puctDecision(token.after, own);
  expect(damage.intent).toEqual({ kind: 'target', card: refs.guard! });
  expect(damage.after.players.bob!.discard).toContain(refs.guard!);
  expect(projectedPlay(state, own).players.bob!.discard).toContain(refs.guard!);
});

test('Rose saves Canto Bight for a real discount, and spends it to accelerate a unit', () => {
  const p = position('base-reserve');
  const [a, b] = p.players;
  a.base.card = 'canto-bight';
  a.leader = { card: 'rose-tico--saving-what-we-love', exhausted: true };
  b.leader.exhausted = true;
  a.resources = resources(4);
  a.hand = [{ card: ids.consular, ref: 'unit' }];
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a);
  const normal = play(state, refs.unit!);
  const epic = play(step(state, 'use-ability'), refs.unit!);
  expect(epic.ground).toEqual(normal.ground);
  expect(epic.players.alice!.resources.map(id => epic.cards[id]!.exhausted)).toEqual(
    normal.players.alice!.resources.map(id => normal.cards[id]!.exhausted),
  );
  expect(epic.cards[epic.players.alice!.base]!.abilityUses['discounted-play']).toBe(1);
  expect(evaluate(normal, 'alice', profile(own))).toBeGreaterThan(
    evaluate(epic, 'alice', profile(own)),
  );
  expect(puctDecision(state, own).intent.kind).toBe('play');
  a.resources = resources(2);
  a.hand = [{ card: ids.marine, ref: 'early' }];
  const early = scenario(p);
  expect(early.state.execution.decision!.options.some(o => o.intent.kind === 'play')).toBeFalse();
  const discount = puctDecision(early.state, puzzleDeck(a));
  expect(discount.intent).toMatchObject({ kind: 'use-ability', abilityId: 'discounted-play' });
  expect(play(discount.after, early.refs.early!).ground).toContain(early.refs.early!);
});

test('public guarded captives and collectible Bounties affect the right controller', () => {
  const p = position('captor');
  const [a, b] = p.players;
  a.ground = [{ card: ids.marine, ref: 'guard' }];
  b.ground = [{ card: ids.marine, ref: 'other' }];
  const plan = profile(puzzleDeck(a));
  const score = () => breakdown(scenario(p).state, 'alice', plan).total;
  const neutral = score();
  p.captured = [{ card: ids.consular, owner: 'bob', guard: 'guard' }];
  expect(score()).toBeGreaterThan(neutral);
  p.captured = [{ card: ids.consular, owner: 'alice', guard: 'other' }];
  expect(score()).toBeLessThan(neutral);
  p.captured = [];
  p.attachments = [{ card: 'wanted', unit: 'guard', owner: 'bob' }];
  expect(score()).toBeLessThan(neutral);
  p.attachments = [{ card: 'wanted', unit: 'other', owner: 'alice' }];
  expect(score()).toBeGreaterThan(neutral);
});

test('let the rival heal a full base before the friendly defeat observer deals damage', () => {
  const p = position('player-order');
  const [a, b] = p.players;
  a.ground = [{ card: 'hk-47--exclamation--die--meatbag-' }];
  a.space = [{ card: 'cartel-heavy-fighter', ref: 'ship' }];
  b.space = [{ card: 'onyx-squadron-brute', ref: 'brute' }];
  a.leader.exhausted = b.leader.exhausted = true;
  const { state, refs } = scenario(p);
  const batch = attack(state, refs.ship!, refs.brute!);
  expect(batch.execution.decision?.kind).toBe('trigger-player');
  const resolve = (who: string) =>
    target(
      step(batch, i => i.kind === 'trigger-player' && i.playerId === who),
      state.players.bob!.base,
    );
  expect(resolve('alice').cards[state.players.bob!.base]!.damage).toBe(0);
  expect(resolve('bob').cards[state.players.bob!.base]!.damage).toBe(1);
  const ctx = { ...context(), profile: profile(puzzleDeck(a)) };
  const trade = options(state, ctx).find(
    c => c.intent.kind === 'attack' && c.intent.defender === refs.brute,
  )!;
  const search = new Search([simulationCopy(state)], ctx, { ms: 100, work: 1 }, 499, 0);
  const end = search.run([trade], 'puct')[0]!.worlds[0]!.s;
  expect(end.cards[state.players.bob!.base]!.damage).toBe(1);
});

test('curve, duplicate and alternative play value use only our own hidden zones', () => {
  const p = position('hand-value');
  const [a, b] = p.players;
  const hand = (cards: string[]) => cards.map(card => ({ card }));
  a.resources = resources(2);
  b.resources = resources(2);
  b.hand = hand(['at-st', 'at-st']);
  const plan = context().profile;
  const inspect = () => breakdown(scenario(p).state, 'alice', plan);
  a.hand = hand(['at-st', 'at-st', 'reinforcement-walker', 'reinforcement-walker']);
  const bricks = inspect();
  a.hand = hand([ids.marine, ids.marine, ids.marine, ids.marine]);
  const redundant = inspect();
  a.hand = hand([ids.marine, 'open-fire', 'academy-training', 'resupply']);
  const curve = inspect();
  expect(curve.own.cards).toBeGreaterThan(bricks.own.cards + 1);
  expect(curve.own.cards).toBeGreaterThan(redundant.own.cards);
  const alternatives = ['reckless-gunslinger', 'cinta-kaz--the-struggle-comes-first'];
  b.resources = hand(alternatives);
  b.hand = hand([ids.marine, 'open-fire']);
  expect(inspect()).toEqual(curve);
  for (const id of alternatives) {
    a.resources = hand([ids.marine, id]);
    expect(inspect().total).toBeGreaterThan(curve.total);
  }
  a.leader.abilityUses = { deploy: 1 };
  const spent = inspect();
  a.resources = resources(2);
  expect(inspect()).toEqual(spent);
});

function openingHand(hand: string[], rest: string[]) {
  const p = position('opening');
  p.players[0].deck = [...hand, ...rest].map(card => ({ card }));
  const own = puzzleDeck(p.players[0]);
  const game = new LocalGame(
    {
      gameId: p.gameId,
      initiativeChooser: 'alice',
      players: [
        { id: 'alice', ...own },
        { id: 'bob', ...puzzleDeck(p.players[1]) },
      ],
    },
    upper => upper - 1,
  );
  const state = game.submit(
    choose(game.state, i => i.kind === 'initiative' && i.playerId === 'alice'),
  );
  expect(state.players.alice!.hand.map(id => state.cards[id]!.cardId)).toEqual(hand);
  return { state, own };
}

test('mulligan compares the same six to what this deck can actually redraw', () => {
  const hand = [ids.marine, 'open-fire', 'at-st', 'at-st', 'at-st', 'at-st'];
  const decideOpening = (rest: string[]) => {
    const { state, own } = openingHand(hand, rest);
    const answer = puctDecision(state, own);
    expect(answer.intent.kind).toBe('mulligan');
    expect(answer.nodes).toBeGreaterThan(6);
    expect(answer.nodes).toBeLessThanOrEqual(55);
    return answer.intent;
  };
  const expensive = Array<string>(24).fill('reinforcement-walker');
  const cheap = Array<string>(8)
    .fill('phase-i-clone-trooper')
    .concat(
      Array<string>(8).fill('stalwart-fleet-trooper'),
      Array<string>(8).fill('noti-mobile-pod'),
    );
  expect(decideOpening(expensive)).toMatchObject({ take: false });
  expect(decideOpening(cheap)).toMatchObject({ take: true });
});

test('secret deck order and rival hands cannot change mulligan or setup search', () => {
  const { state, own } = openingHand(
    [ids.marine, 'open-fire', 'at-st', 'at-st', 'resupply', 'academy-training'],
    ['stalwart-fleet-trooper', 'noti-mobile-pod', 'phase-i-clone-trooper', 'rebel-pathfinder'],
  );
  const setup = step(step(state, 'mulligan'), 'mulligan');
  for (const prompt of [state, setup]) {
    const alternate = structuredClone(prompt);
    alternate.players.alice!.deck.reverse();
    for (const id of alternate.players.bob!.hand) alternate.cards[id]!.cardId = 'open-fire';
    const first = puctDecision(prompt, own);
    const other = puctDecision(alternate, own);
    expect(other.move).toEqual(first.move);
    expect(other.policy).toEqual(first.policy);
    expect(other.nodes).toEqual(first.nodes);
  }
});

test('the setup boost caps timed search and stops multiplying large work quotas', () => {
  expect(setupBudget({ ms: 100, work: 55 })).toEqual({ ms: 250, work: 138 });
  expect(setupBudget({ ms: 400, work: 220 })).toEqual({ ms: 1000, work: 550 });
  expect(setupBudget({ ms: 1200, work: 660 })).toEqual({ ms: 1500, work: 825 });
  expect(setupBudget({ ms: 2000, work: 1100, timed: true })).toEqual({
    ms: 1500,
    work: 1100,
    timed: true,
  });
});

test('setup searches distinct resource pairs on common draws and keeps a two-then-three curve', () => {
  const drops = [ids.marine, 'stalwart-fleet-trooper'];
  const sinks = ['cinta-kaz--the-struggle-comes-first', 'at-st', 'at-st'];
  const { state, own } = openingHand(
    [...drops, 'academy-training', ...sinks],
    Array<string>(12).fill('reinforcement-walker'),
  );
  const setup = step(step(state, 'mulligan'), 'mulligan');
  const answer = puctDecision(setup, own);
  expect(answer.search?.worlds).toBeGreaterThanOrEqual(2);
  expect(answer.search?.depth).toBeGreaterThanOrEqual(3);
  expect(answer.nodes).toBeGreaterThanOrEqual(135);
  expect(answer.policy.length).toBeGreaterThanOrEqual(6);
  expect(answer.policy.length).toBeLessThanOrEqual(8);
  const pairs = new Set<string>();
  for (const { move } of answer.policy) {
    const after = advance(setup, input(setup, move)).state;
    const saved = after.players.alice!.resources.map(id => after.cards[id]!.cardId).sort();
    expect(saved).toHaveLength(2);
    pairs.add(saved.join('/'));
  }
  expect(pairs.size).toBe(answer.policy.length);
  const selected = answer.after.players.alice!.resources.map(id => answer.after.cards[id]!.cardId);
  expect(selected.every(id => sinks.includes(id))).toBeTrue();
  const next = step(answer.after, 'resource', answer.after.players.bob!.hand.slice(0, 2));
  expect(next.players.alice!.hand.map(id => next.cards[id]!.cardId)).toContain(drops[1]!);
  expect(
    next.execution.decision!.options.some(
      ({ intent: i }) => i.kind === 'play' && next.cards[i.card]!.cardId === drops[0],
    ),
  ).toBeTrue();
});

test('regroup can decline, and searches past a tempting resource to retain the sole lethal defense', () => {
  const p = position('regroup-removal');
  const [a, b] = p.players;
  a.base.damage = 27;
  a.leader.abilityUses = { deploy: 1 };
  a.resources = resources(4);
  a.hand = [{ card: 'open-fire', ref: 'answer' }];
  a.deck = [{ card: 'noti-mobile-pod' }, { card: 'phase-i-clone-trooper' }, ...resources(8)];
  b.ground = [{ card: ids.marine, ref: 'threat', exhausted: true }];
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a);
  const regroup = step(step(state, 'take-initiative'), 'pass');
  expect(regroup.execution.decision?.kind).toBe('resource');
  const answer = puctDecision(regroup, own);
  expect(answer.search?.depth).toBeGreaterThanOrEqual(3);
  expect(answer.policy.map(p => p.move.picks).sort()).toEqual([[], [0], [1], [2]]);
  expect(answer.after.players.alice!.hand).toContain(refs.answer!);
  const lost = step(step(regroup, 'resource', [refs.answer!]), 'resource');
  expect(attack(step(lost, 'pass'), refs.threat!, lost.players.alice!.base).result?.winner).toBe(
    'bob',
  );
  const kept = step(answer.after, 'resource');
  const reply = puctDecision(kept, own);
  expect(reply.intent).toMatchObject({ kind: 'play', card: refs.answer! });
  expect(target(reply.after, refs.threat!).players.bob!.discard).toContain(refs.threat!);
});

test('regroup holds a playable hand when another resource buys no new play', () => {
  const p = position('late-regroup');
  const [a, b] = p.players;
  a.resources = resources(8);
  a.leader.abilityUses = { deploy: 1 };
  a.hand = ['phase-i-clone-trooper', 'open-fire', 'academy-training'].map(card => ({ card }));
  a.deck = [{ card: 'noti-mobile-pod' }, { card: 'stalwart-fleet-trooper' }, ...resources(8)];
  b.ground = [{ card: ids.marine, exhausted: true }];
  const regroup = step(step(scenario(p).state, 'take-initiative'), 'pass');
  const answer = puctDecision(regroup, puzzleDeck(a));
  expect(answer.policy).toHaveLength(6);
  expect(answer.move.picks).toEqual([]);
  expect(answer.after.players.alice!.hand).toEqual(regroup.players.alice!.hand);
});

test('attack bonuses, token buffs and upgrades receive impact credit in the resource order', () => {
  const buffs = ['surprise-strike', 'the-force-is-with-me', 'snapshot-reflexes'];
  const plan = profile(
    tinyDeck('luke-skywalker--faithful-friend', 'chopper-base', ...buffs, 'spark-of-rebellion'),
  );
  for (const id of buffs) {
    expect(plan.cards.get(id)!.buff).toBeTrue();
    expect(resourceOrder(plan, [id, 'spark-of-rebellion'], 3, new Set())).toEqual([1, 0]);
  }
});

test('regroup keeps a winning attack trick even when it tops the resource order', () => {
  const p = position('regroup-attack-bonus');
  const [a, b] = p.players;
  a.base.card = 'chopper-base';
  a.resources = resources(5);
  a.leader.abilityUses = { deploy: 1 };
  a.ground = [{ card: ids.marine, exhausted: true }];
  a.hand = [{ card: 'surprise-strike', ref: 'strike' }];
  a.deck = [{ card: 'the-force-is-with-me' }, { card: ids.marine }, ...resources(8)];
  b.deck = [{ card: ids.trooper }, { card: ids.fighter }, ...resources(8)];
  b.base.damage = 24;
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a);
  const regroup = step(step(state, 'take-initiative'), 'pass');
  const ctx = {
    ...context(),
    profile: profile(own),
    regroup: true,
    rootRevision: regroup.revision,
  };
  const choices = options(regroup, ctx);
  const prior = choices[0]!;
  expect(regroup.execution.decision!.selection!.cards[prior.move.picks[0]!]).toBe(refs.strike!);
  const other = simulationCopy(regroup);
  other.players.bob!.hand.reverse();
  const tree = new Search([simulationCopy(regroup), other], ctx, { ms: 100, work: 55 }, 499, 0);
  const compared = tree.run(choices, 'puct');
  for (const root of compared) {
    const saved = root.choice !== prior;
    expect(!!root.finish).toBe(saved);
    if (saved)
      for (const w of root.worlds)
        expect(
          [...w.children.values()].some(child => child.s.result?.winner === 'alice'),
        ).toBeTrue();
  }
  const answer = puctDecision(regroup, own);
  expect(answer.after.players.alice!.hand).toContain(refs.strike!);
  const next = step(answer.after, 'resource');
  const strike = puctDecision(next, own);
  expect(strike.intent).toMatchObject({ kind: 'play', card: refs.strike! });
  const finish = step(
    strike.after,
    i => i.kind === 'attack' && i.defender === next.players.bob!.base,
  );
  expect(finish.result?.winner).toBe('alice');
});

test('a crowded attack grid leaves room for claims, leader actions and distinct hand plays', () => {
  const p = position('crowded-actions');
  const [a, b] = p.players;
  a.resources = [{ card: 'reckless-gunslinger', ref: 'smuggle' }, ...resources(4)];
  a.ground = Array.from({ length: 5 }, () => ({ card: ids.consular }));
  b.ground = Array.from({ length: 5 }, () => ({ card: ids.marine }));
  a.hand = [ids.marine, ids.marine, 'open-fire', 'academy-training'].map(card => ({ card }));
  const { state, refs } = scenario(p);
  const offered = state.execution.decision!.options;
  expect(offered.filter(o => o.intent.kind === 'attack').length).toBeGreaterThan(14);
  for (const ms of [100, 400]) {
    const answer = puctDecision(state, puzzleDeck(a), ms);
    const roots = answer.policy.map(({ move }) => offered[move.option]!.intent);
    expect(roots).toHaveLength(ms === 100 ? 10 : 14);
    expect(roots.some(i => i.kind === 'pass')).toBeTrue();
    expect(roots.some(i => i.kind === 'take-initiative')).toBeTrue();
    expect(roots.some(i => i.kind === 'attack')).toBeTrue();
    for (const { intent } of offered)
      if (intent.kind === 'use-ability' && intent.card === state.players.alice!.leader)
        expect(roots).toContainEqual(intent);
    const plays = roots.flatMap(i => (i.kind === 'play' ? [i.card] : []));
    expect(plays).toContain(refs.smuggle!);
    for (const { card } of a.hand)
      expect(
        plays.some(id => state.cards[id]!.zone === 'hand' && state.cards[id]!.cardId === card),
      ).toBeTrue();
  }
});

test('one leader ability with many sacrifice costs cannot crowd out every other choice', () => {
  const p = position('many-sacrifices');
  const [a] = p.players;
  a.leader.card = 'director-krennic--amidst-my-achievement';
  a.resources = resources(7);
  a.ground = Array.from({ length: 16 }, () => ({ card: ids.marine, exhausted: true }));
  const { state } = scenario(p);
  const offered = state.execution.decision!.options;
  const answer = puctDecision(state, puzzleDeck(a));
  const kinds = answer.policy.map(({ move }) => {
    const i = offered[move.option]!.intent;
    return i.kind === 'use-ability' ? i.abilityId : i.kind;
  });
  for (const kind of ['deploy', 'create-credit', 'take-initiative', 'pass'])
    expect(kinds).toContain(kind);
});

test('a later action still sees initiative among many sacrifice costs', () => {
  const p = position('crowded-replies');
  const [a, b] = p.players;
  a.hand = [{ card: ids.marine }];
  a.resources = resources(2);
  b.leader.card = 'director-krennic--amidst-my-achievement';
  b.resources = resources(7);
  b.ground = Array.from({ length: 16 }, () => ({ card: ids.marine, exhausted: true }));
  const { state } = scenario(p);
  const ctx = context();
  const unit = options(state, ctx).find(c => c.intent.kind === 'play')!;
  const tree = new Search([simulationCopy(state)], ctx, { ms: 100, work: 8 }, 499, 0);
  const reply = tree.run([unit], 'puct')[0]!.worlds[0]!;
  expect(reply.s.execution.decision?.playerId).toBe('bob');
  expect(reply.next?.map(c => c.intent.kind)).toContain('take-initiative');
  expect(reply.next?.map(c => c.intent.kind)).toContain('pass');
});

test('multiple upgrade targets leave room for both claims and the leader', () => {
  const p = position('crowded-upgrades');
  const [a] = p.players;
  a.resources = resources(5);
  a.ground = Array.from({ length: 6 }, () => ({ card: ids.marine, exhausted: true }));
  a.hand = [{ card: 'academy-training' }, { card: 'snapshot-reflexes' }];
  const { state } = scenario(p);
  const offered = state.execution.decision!.options;
  expect(offered.filter(o => o.intent.kind === 'play').length).toBeGreaterThan(10);
  const answer = puctDecision(state, puzzleDeck(a));
  const roots = answer.policy.map(({ move }) => offered[move.option]!.intent);
  for (const { intent } of offered) {
    if (intent.kind === 'play') {
      expect(roots.some(i => i.kind === 'play' && i.card === intent.card)).toBeTrue();
    } else {
      expect(roots).toContainEqual(intent);
    }
  }
});

test('Overwhelming Barrage can split five damage into two exact kills', () => {
  const p = position('barrage-split');
  const [a, b] = p.players;
  a.resources = resources(7);
  a.ground = [{ card: ids.marine, ref: 'friendly' }];
  a.hand = [{ card: 'overwhelming-barrage', ref: 'barrage' }];
  b.ground = [
    { card: ids.marine, ref: 'three' },
    { card: 'phase-i-clone-trooper', ref: 'two' },
  ];
  const { state, refs } = scenario(p);
  const allocation = target(play(state, refs.barrage!), refs.friendly!);
  expect(allocation.execution.frames[0]!.kind).toBe('allocate-damage');
  const answer = puctDecision(allocation, puzzleDeck(a));
  expect(answer.policy.some(({ move }) => new Set(move.picks).size === 1)).toBeTrue();
  expect(answer.after.ground).toEqual([refs.friendly!]);
  expect(answer.after.players.bob!.discard.sort()).toEqual([refs.three!, refs.two!].sort());
  expect(projectedPlay(state, puzzleDeck(a)).ground).toEqual([refs.friendly!]);
});

test('Barrage puts spare damage on a surviving enemy instead of a friendly unit', () => {
  const p = position('barrage-remainder');
  const [a, b] = p.players;
  a.resources = resources(7);
  a.ground = [
    { card: ids.marine, ref: 'source' },
    { card: ids.consular, ref: 'ally' },
  ];
  a.hand = [{ card: 'overwhelming-barrage', ref: 'barrage' }];
  b.space = Array.from({ length: 2 }, () => ({ card: 'green-squadron-a-wing', damage: 1 }));
  b.ground = [{ card: ids.consular, ref: 'survivor' }];
  const { state, refs } = scenario(p);
  const allocation = target(play(state, refs.barrage!), refs.source!);
  const { after } = puctDecision(allocation, puzzleDeck(a));
  expect(after.space).toEqual([]);
  expect(after.cards[refs.ally!]!.damage).toBe(0);
  expect(after.cards[refs.survivor!]!.damage).toBe(1);
});

test('deploying a Pilot can split optional damage into two exact kills', () => {
  const p = position('pilot-multikill');
  const [a, b] = p.players;
  a.leader.card = 'boba-fett--any-methods-necessary';
  a.resources = resources(6);
  a.space = [{ card: ids.fighter, ref: 'host' }];
  b.ground = [
    { card: ids.marine, damage: 2, ref: 'wounded' },
    { card: ids.marine, ref: 'second' },
  ];
  const { state, refs } = scenario(p);
  const pending = target(step(state, 'use-ability'), refs.host!);
  expect(pending.execution.decision?.selection).toMatchObject({ min: 0, max: 4 });
  const { policy, after } = puctDecision(pending, puzzleDeck(a));
  expect(policy.some(({ move }) => move.picks.length === 0)).toBeTrue();
  for (const { move } of policy) advance(pending, input(pending, move));
  expect(after.players.bob!.discard.sort()).toEqual([refs.wounded!, refs.second!].sort());
  expect(after.cards[refs.host!]!.damage).toBe(0);
});

test('assigned indirect damage bypasses shields and respects each target limit', () => {
  const p = position('indirect-split');
  const [a, b] = p.players;
  a.space = [{ card: 'tactical-heavy-bomber', ref: 'bomber' }];
  b.ground = [
    { card: 'phase-i-clone-trooper', ref: 'two' },
    { card: 'wampa', ref: 'four', damage: 1 },
    { card: ids.marine, ref: 'three' },
  ];
  p.attachments = [
    { card: 'targeting-computer', unit: 'bomber' },
    { card: 'experience', unit: 'bomber' },
    { card: 'shield', unit: 'two', owner: 'bob' },
  ];
  const { state, refs } = scenario(p);
  const allocation = attack(state, refs.bomber!);
  expect(allocation.execution.frames[0]!.kind).toBe('allocate-indirect');
  expect(allocation.execution.decision!.playerId).toBe('alice');
  const own = puzzleDeck(a);
  own.deck.push({ cardId: 'targeting-computer', quantity: 1 });
  const answer = puctDecision(allocation, own);
  for (const { move } of answer.policy) advance(allocation, input(allocation, move));
  expect(answer.after.ground).toEqual([refs.four!]);
  expect(answer.after.cards[refs.four!]!.damage).toBe(1);
});

test('the recipient can spread indirect damage to preserve both units at one base HP', () => {
  const p = position('indirect-defense');
  const [a] = p.players;
  a.base.damage = 29;
  a.ground = [{ card: ids.marine }, { card: ids.marine }];
  const { state } = scenario(p);
  const allocation = effects(
    state,
    [{ kind: 'indirect-damage', recipient: 'enemy', amount: 4 }],
    state.players.bob!.leader,
  );
  expect(allocation.execution.decision!.playerId).toBe('alice');
  const answer = puctDecision(allocation, puzzleDeck(a));
  expect(answer.after.result).toBeNull();
  expect(answer.after.ground.map(id => answer.after.cards[id]!.damage)).toEqual([2, 2]);
  a.base.damage = 22;
  const next = scenario(p).state;
  const five = effects(
    next,
    [{ kind: 'indirect-damage', recipient: 'enemy', amount: 5 }],
    next.players.bob!.leader,
  );
  const splits = puctDecision(five, puzzleDeck(a)).policy;
  expect(
    splits.some(({ move }) => {
      const result = advance(five, input(five, move)).state;
      return result.ground.length === 2 && result.cards[result.players.alice!.base]!.damage === 23;
    }),
  ).toBeTrue();
});

test('claim initiative instead of spending Helgait on a swing that Yoda prevented', () => {
  const p = position('prevent-combat');
  const [a, b] = p.players;
  p.activePlayer = 'bob';
  p.initiative.holder = 'bob';
  a.leader.exhausted = b.leader.exhausted = true;
  a.ground = [{ card: 'helgait--dooku-was-a-visionary', ref: 'helgait' }];
  b.ground = [{ card: 'yoda--a-disturbing-puzzle', ref: 'yoda' }];
  const { state, refs } = scenario(p);
  const blocked = target(attack(state, refs.yoda!, state.players.alice!.base), refs.helgait!);
  expect(breakdown(blocked, 'alice', profile(puzzleDeck(a))).own).toMatchObject({
    now: 0,
    next: 6,
  });
  expect(puctDecision(blocked, puzzleDeck(a)).intent.kind).toBe('take-initiative');
});

test('Ambush compares combat order inside each target branch so The Stranger kills Luke', () => {
  const p = position('grit-order');
  const [a, b] = p.players;
  a.hand = [{ card: 'the-stranger--no-survivors', ref: 'stranger' }];
  a.resources = resources(11);
  b.ground = [{ card: ids.trooper }, { card: 'luke-skywalker--jedi-knight', ref: 'luke' }];
  const { state, refs } = scenario(p);
  const own = puzzleDeck(a);
  const predicted = projectedPlay(state, own);
  expect(predicted.players.bob!.discard).toContain(refs.luke!);
  const ambush = puctDecision(play(state, refs.stranger!), own);
  expect(ambush.intent).toEqual({ kind: 'target', card: refs.luke! });
  const order = puctDecision(ambush.after, own);
  expect(order.intent).toEqual({ kind: 'choose-mode', mode: 'defender-first' });
  expect(order.after.cards[refs.stranger!]!.damage).toBe(6);
  expect(order.after.players.bob!.discard).toContain(refs.luke!);
  b.ground = [{ card: 'luke-skywalker--profit-or-be-destroyed', ref: 'danger' }];
  const other = scenario(p);
  const lethal = target(play(other.state, other.refs.stranger!), other.refs.danger!);
  expect(options(lethal, context())[0]!.intent).toEqual({
    kind: 'choose-mode',
    mode: 'simultaneous',
  });
});

test('defend a lost position instead of healing an enemy unit, grouping identical Spy targets', () => {
  const p = position('lost-defense');
  const [a, b] = p.players;
  a.base.damage = 29;
  a.leader.exhausted = b.leader.exhausted = true;
  a.hand = [{ card: 'recovery' }];
  a.resources = resources(3);
  a.ground = [{ card: ids.marine, ref: 'marine' }];
  b.ground = [{ card: 'spy' }, { card: 'spy' }, { card: ids.consular, damage: 2 }];
  const { state, refs } = scenario(p);
  const answer = puctDecision(state, puzzleDeck(a));
  expect(answer.intent).toMatchObject({ kind: 'attack', attacker: refs.marine! });
  // Every root concedes an immediate lethal attack on both sampled worlds.
  expect(answer.policy.length).toBeGreaterThan(1);
  expect(answer.policy.filter(root => root.p > 0).map(root => root.move)).toEqual([answer.move]);
  expect(answer.policy.some(root => root.p === 0 && root.visits! > 0)).toBeTrue();
  expect(options(state, context()).filter(c => c.intent.kind === 'attack')).toHaveLength(3);
  // With no friendly units, Recovery can only heal a wounded enemy.
  a.ground = [];
  b.ground[0]!.damage = b.ground[1]!.damage = 1;
  const alone = scenario(p).state;
  for (const ms of [100, 300])
    expect(puctDecision(alone, puzzleDeck(a), ms).intent.kind).not.toBe('play');
  const menu = options(alone, context());
  const proof = tactical(alone, menu, context(), 7);
  for (const c of menu.filter(c => c.intent.kind === 'pass' || c.intent.kind === 'take-initiative'))
    expect(proof.unsafe.has(c)).toBeTrue();
  b.ground[1]!.exhausted = true;
  a.ground = [{ card: ids.marine }];
  expect(
    options(scenario(p).state, context()).filter(c => c.intent.kind === 'attack'),
  ).toHaveLength(4);
});
