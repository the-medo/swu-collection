import { expect, test } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { hitPoints } from '../engine/abilities.ts';
import { bundledCatalog } from '../cards/catalog.ts';
import { searchPolicy } from '../bot/agent.ts';
import { auditHidden } from '../bot/eval/audit.ts';
import { puzzleDeck } from '../bot/eval/chains.ts';
import {
  certain,
  decide,
  observeDecision,
  policyView,
  projector,
  type Move,
  type Policy,
} from '../bot/eval/policy.ts';
import { options, input } from '../bot/moves.ts';
import { profile } from '../bot/profile.ts';
import { tactical } from '../bot/tactical.ts';
import { FailedPlays, paymentKey } from '../bot/retries.ts';
import { guardBaseline } from '../bot/training/baseline.ts';
import { seeded } from '../bot/random.ts';
import { ids, position, resources, scenario, choose } from './early-set-completion-helpers.ts';
import { syntheticPrior } from './bot-positions.ts';

const dooku = 'count-dooku--face-of-the-confederacy';
const vader = 'darth-vader--victor-squadron-leader';
// Minimal reproductions with the original acting leader, base, payment and
// policy seed. Give the opponent lethal so taking initiative or passing loses.
const cases = [
  [2835677752, dooku, 'thermal-oscillator', 'swarming-vulture-droid', 0],
  [1952485611, 'admiral-ackbar--it-s-a-trap-', 'data-vault', 'bamboozle', 0],
  [
    3196685171,
    'general-grievous--general-of-the-droid-armies',
    'nadiri-dockyards',
    'infiltrating-demolisher',
    2,
  ],
  [3460392006, vader, 'naval-intelligence-hq', 'squadron-of-vultures', 4],
  [3240828328, vader, 'shield-generator-complex', 'malevolence--grievous-s-secret-weapon', 6],
] as const;

for (const [seed, leader, base, card, n] of cases)
  test(`arena ${seed}: ${card} cannot loop through an unchanged payment`, () => {
    const p = position('cancel-' + seed);
    const [a, b] = p.players;
    a.leader = { card: leader, exhausted: leader !== dooku };
    a.base = { card: base, damage: hitPoints(bundledCatalog.find(base)!) - 1 };
    a.hand = [
      { card },
      ...(card === 'bamboozle' ? [{ card: 'waylay' }, { card: 'favorable-delegate' }] : []),
    ];
    a.resources = resources(n);
    a.ground = [ids.trooper, ids.marine, ids.trooper].map(card => ({ card, exhausted: true }));
    b.ground = [{ card: 'at-st' }];
    b.hand = [{ card: ids.trooper }, { card: ids.fighter }];
    let s = scenario(p).state;
    if (leader === dooku) s = advance(s, choose(s, 'use-ability')).state;
    const seat = 'alice',
      own = puzzleDeck(a),
      proj = projector(s.gameId, seat, seed);
    let offered: Move[] = [];
    const raw = seed === 3240828328;
    const agent = searchPolicy(
      'puct',
      { ms: 300, work: 16 },
      syntheticPrior,
      false,
      {
        alpha: 1,
        raw,
        network: {
          eval: rows => rows.map(r => ({ value: 0, prior: Array<number>(r.a).fill(1 / r.a) })),
        },
      },
      moves => {
        offered = moves;
      },
    ).create({ seat, own });
    let checks = 0;
    function ask(kind: string) {
      const view = proj.project(s);
      observeDecision(agent, s, view);
      offered = [];
      const answer = decide(agent, s, seat, view, seed);
      if (auditHidden(agent.sample!, s, seat, proj, view)) checks++;
      const d = view.decision!;
      const menu = offered.filter(m => d.options[m.option]!.kind === kind);
      expect(menu.length).toBeGreaterThan(0);
      return {
        menu,
        answer,
        d,
        commit(move = menu[0]!) {
          const next = advance(s, input(s, move)).state;
          agent.acted!(policyView(view), move);
          s = next;
        },
      };
    }
    const decl = () => {
      const q = ask('play');
      expect(q.answer.reason).not.toBe('prevent visible loss');
      q.commit();
    };
    // Exercise the actual committed move even if the policy prefers another.
    // Temperature sampling can override the teacher in the trajectory writer.
    decl();
    if (card === 'bamboozle') ask('choose-mode').commit();
    const decline = card === 'bamboozle' ? 'decline-effect' : 'accept-effect';
    const failed = ask(decline);
    const bad = failed.menu.find(m => card === 'bamboozle' || m.picks.length === 0)!;
    const ctx = { seat, profile: profile(own), names: [], avoid: new Set<string>() };
    const all = options(s, ctx);
    const rejected = all.find(c => JSON.stringify(c.move) === JSON.stringify(bad))!;
    const proof = tactical(s, all, ctx, 64);
    expect(proof.cancelled.has(rejected)).toBeTrue();
    expect(proof.win).not.toBe(rejected);
    failed.commit(bad);
    expect(s.facts.at(-1)?.type).toBe('play-cancelled');
    decl();
    if (card === 'bamboozle') {
      const mode = ask('choose-mode');
      expect(mode.d.options[mode.menu[0]!.option]!.mode).toBe('discard-instead');
      mode.commit();
    }
    const retry = ask('accept-effect');
    expect(
      offered.every(m => retry.d.options[m.option]!.kind === 'accept-effect' && m.picks.length > 0),
    ).toBeTrue();
    expect(
      retry.answer.policy.every(
        x => x.move.picks.length > 0 && retry.d.options[x.move.option]!.kind === 'accept-effect',
      ),
    ).toBeTrue();
    retry.commit();
    expect(
      s.facts.some(f => f.type === 'played' && f.cards.some(c => c.cardId === card)),
    ).toBeTrue();
    expect(s.facts.filter(f => f.type === 'play-cancelled')).toHaveLength(1);
    expect(checks).toBeGreaterThanOrEqual(4);
  });

test('only the exhausted declaration is excluded, even before a cap or tactical shortcut', () => {
  const p = position();
  const [a, b] = p.players;
  a.hand = [{ card: 'wanted' }];
  a.resources = resources(8);
  b.ground = [ids.trooper, ids.marine].map(card => ({ card }));
  const { state: s } = scenario(p),
    seat = 'alice';
  const v = policyView(projector(s.gameId, seat, 19).project(s));
  v.scheduled.push({
    id: 'public-effect',
    kind: 'victory-at-regroup',
    round: 1,
    target: null,
    source: { cardId: 'wanted', name: 'Wanted', currentCardId: null },
  });
  const ctx = {
    seat,
    profile: profile(puzzleDeck(a)),
    names: [],
    avoid: new Set<string>(),
    rootRevision: s.revision,
  };
  const all = options(s, ctx);
  const [first, other] = all.filter(c => c.intent.kind === 'play');
  if (!first || !other) throw new Error('Expected two different upgrade targets');
  expect(first.intent).not.toEqual(other.intent);
  const rollback = structuredClone(v);
  rollback.decision!.id = 'new-decision';
  rollback.scheduled[0]!.id = 'scheduled0';
  rollback.events.push({
    id: 'rollback',
    type: 'play-cancelled',
    actor: seat,
    cards: [],
    amount: null,
  });
  for (const change of [
    'damage',
    'exhaustion',
    'hand',
    'resource',
    'phase',
    'round',
    'initiative',
    'scheduled',
  ]) {
    const history = new FailedPlays(seat);
    history.acted(v, first.move);
    history.observe(rollback);
    ctx.avoid = history.avoid;
    const legal = options(s, ctx);
    expect(legal).not.toContainEqual(first);
    expect(legal).toContainEqual(other);
    expect(options(s, ctx, 1)).toEqual(legal.slice(0, 1));
    expect(tactical(s, all, ctx).cancelled.has(first)).toBeTrue();
    const progress = structuredClone(rollback);
    if (change === 'damage') progress.cards[0]!.damage++;
    if (change === 'exhaustion') progress.cards.find(c => c.zone === 'ground')!.exhausted = true;
    if (change === 'hand') progress.cards.find(c => c.zone === 'hand')!.id = 'other-card';
    if (change === 'resource') progress.cards.find(c => c.zone === 'resources')!.exhausted = true;
    if (change === 'phase') progress.phase = 'regroup';
    if (change === 'round') progress.round++;
    if (change === 'initiative') progress.initiative.claimed = true;
    if (change === 'scheduled') progress.scheduled[0]!.round++;
    history.observe(progress);
    history.observe(rollback);
    expect(history.avoid.size).toBe(0);
    expect(options(s, { ...ctx, avoid: history.avoid })).toContainEqual(first);
  }
  expect(paymentKey('accept-effect', { option: 0, picks: [1, 2] })).toBe(
    paymentKey('accept-effect', { option: 0, picks: [2, 1] }),
  );
  expect(paymentKey('accept-effect', { option: 0, picks: [1, 2] })).not.toBe(
    paymentKey('accept-effect', { option: 0, picks: [1, 3] }),
  );
});

test('the legacy adapter constrains only retries and restores host picks for a nonempty failed payment', () => {
  const p = position();
  const [a] = p.players;
  a.leader = { card: vader, exhausted: true };
  a.base.card = 'shield-generator-complex';
  a.hand = [{ card: 'malevolence--grievous-s-secret-weapon' }];
  a.resources = resources(6);
  a.ground = [ids.trooper, ids.marine, ids.trooper].map(card => ({ card, exhausted: true }));
  let { state: s } = scenario(p);
  const seat = 'alice',
    own = puzzleDeck(a),
    seed = 3240828328;
  const proj = projector(s.gameId, seat, seed);
  const old: Policy = {
    name: 'legacy',
    create(setup) {
      const reader = searchPolicy('puct', { ms: 1 }, syntheticPrior).create(setup);
      return {
        ...reader,
        decide(turn) {
          const rng = seeded(turn.seed);
          const world = turn.sample!(rng);
          expect(turn.sample!(rng).execution.decision).toEqual(world.execution.decision);
          const all = options(world, { seat, profile: profile(own), names: [], avoid: new Set() });
          // Try the same short payment every time, then the next shortest.
          const play = all.find(c => c.intent.kind === 'play');
          return certain(
            (play ?? all.sort((x, y) => x.move.picks.length - y.move.picks.length)[0]!).move,
          );
        },
      };
    },
  };
  const agent = guardBaseline(old, options, profile).create({ seat, own });
  function act() {
    const view = proj.project(s);
    observeDecision(agent, s, view);
    const answer = decide(agent, s, seat, view, seed);
    const next = advance(s, input(s, answer.move)).state;
    agent.acted!(policyView(view), answer.move);
    s = next;
    return answer;
  }
  act();
  expect(act().move.picks).toHaveLength(0);
  expect(s.facts.at(-1)?.type).toBe('play-cancelled');
  act();
  expect(act().move.picks).toHaveLength(1);
  expect(s.facts.at(-1)?.type).toBe('play-cancelled');
  act();
  expect(act().move.picks).toHaveLength(2);
  expect(s.facts.filter(f => f.type === 'play-cancelled')).toHaveLength(2);
  expect(s.facts.some(f => f.type === 'played')).toBeTrue();
});

for (const mode of ['current', 'legacy'] as const)
  test(`${mode} bot escapes an unpayable Exploit inside deployed Osha without looping`, () => {
    const p = position('osha-conveyex-' + mode);
    const [a, b] = p.players;
    a.leader = { card: 'osha--haunted-by-her-past', deployedAs: 'unit', exhausted: true };
    a.ground = [{ card: ids.marine, exhausted: true, ref: 'guard' }];
    a.resources = [{ card: 'tactical-droid-commander', exhausted: true }];
    a.credits = ['credit'];
    b.ground = [{ card: 'at-st' }];
    p.captured = [{ card: 'conveyex-security-captain', owner: 'bob', guard: 'guard' }];
    let { state: s } = scenario(p);
    const seat = 'alice',
      own = puzzleDeck(a),
      seed = 4138308936;
    const proj = projector(s.gameId, seat, seed);
    const policy: Policy =
      mode === 'current'
        ? searchPolicy('puct', { ms: 100, work: 16 }, syntheticPrior)
        : guardBaseline(
            {
              name: 'legacy-osha',
              create(setup) {
                const reader = searchPolicy('puct', { ms: 1 }, syntheticPrior).create(setup);
                return {
                  ...reader,
                  decide(turn) {
                    const world = turn.sample!(seeded(turn.seed));
                    const all = options(world, {
                      seat,
                      profile: profile(own),
                      names: [],
                      avoid: new Set(),
                    });
                    const chosen =
                      all.find(c => c.intent.kind === 'use-ability') ??
                      all.find(c => c.intent.kind === 'play') ??
                      all[0]!;
                    return certain(chosen.move);
                  },
                };
              },
            },
            options,
            profile,
          );
    const agent = policy.create({ seat, own });
    let steps = 0;
    while (!s.result && s.execution.decision?.playerId === seat && steps < 30) {
      const view = proj.project(s);
      observeDecision(agent, s, view);
      const answer = decide(agent, s, seat, view, seed + steps);
      const next = advance(s, input(s, answer.move)).state;
      agent.acted!(policyView(view), answer.move);
      s = next;
      steps++;
    }
    // Alice must hand the turn to Bob rather than repeating Osha forever.
    expect(steps).toBeLessThan(30);
    expect(s.execution.decision?.playerId).toBe('bob');
  });
