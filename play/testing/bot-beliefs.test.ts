import { expect, test } from 'bun:test';
import { seeded } from '../bot/random.ts';
import { compress } from '../bot/beliefs/prior.ts';
import { Posterior } from '../bot/beliefs/posterior.ts';
import { Knowledge } from '../bot/beliefs/knowledge.ts';
import { determinizeForSeat, seatReader } from '../bot/determinize.ts';
import { command, decide, observeDecision, projector, type Agent } from '../bot/eval/policy.ts';
import { assertInvariance, invariantPosition } from '../bot/eval/invariance.ts';
import { puzzleDeck } from '../bot/eval/chains.ts';
import { expand } from '../bot/eval/decks.ts';
import { searchPolicy } from '../bot/agent.ts';
import { simStep, randomInput, forcedInput } from '../bot/sim.ts';
import { advance } from '../engine/advance.ts';
import type { GameState } from '../engine/model.ts';
import { fact, reference } from '../engine/state.ts';
import { triggerAvailable } from '../engine/triggers.ts';
import { auditHidden } from '../bot/eval/audit.ts';
import { breakdown } from '../bot/evaluate.ts';
import { profile } from '../bot/profile.ts';
import {
  ids,
  board,
  step,
  attack,
  choose,
  position,
  resources,
  scenario,
  play,
  effects,
  target,
} from './early-set-completion-helpers.ts';
import { syntheticPrior, training, train } from './bot-positions.ts';

test('train-only empirical prior updates likelihoods, applies backoff and tolerates new cards', () => {
  expect(() => compress({ ...train, split: 'custom' })).toThrow('training');
  const b = new Posterior(syntheticPrior, ids.leader, ids.base);
  expect(b.level).toBe('exact');
  const before = b.expectedCopies().get('open-fire')!;
  b.see(ids.trooper);
  expect(b.expectedCopies().get('open-fire')!).toBeGreaterThan(before);
  const known = b.expectedCopies();
  b.see(ids.trooper);
  expect(b.expectedCopies()).toBe(known);
  b.see('hailfire-tank', 7);
  expect(b.draw(55, ['hailfire-tank'], seeded(71))).toHaveLength(55);
  expect(b.names().length).toBeLessThanOrEqual(10);
  expect(new Posterior(syntheticPrior, ids.leader, 'echo-base').level).toBe('leader');
  expect(new Posterior(syntheticPrior, 'luke-skywalker--faithful-friend', ids.base).level).toBe(
    'generic',
  );
});

test('open lists subtract public copies and reshuffle all remaining slots exactly', () => {
  const deck = training[0]!,
    b = new Posterior(syntheticPrior, deck.leader, deck.base, deck);
  const all = expand(deck).sort();
  const x = b.draw(all.length - 1, [ids.marine], seeded(7));
  const y = b.draw(all.length - 1, [ids.marine], seeded(8));
  expect(x).not.toEqual(y);
  expect([...x, ids.marine].sort()).toEqual(all);
  expect([...y, ids.marine].sort()).toEqual(all);
  expect(() => b.draw(10, [], seeded(1))).toThrow('mismatch');
});

for (const variant of ['puct', 'beam'] as const)
  test(variant + ' keeps both policy and world invariant under hidden mutations', () => {
    expect(
      assertInvariance(searchPolicy(variant, { ms: 100, work: 35 }, syntheticPrior)),
    ).toBeTrue();
  });
test('unregistered policy callbacks cannot acquire an authoritative position', () => {
  const s = invariantPosition(false),
    view = projector(s.gameId, 'alice', 12).project(s);
  let reached = false;
  const agent: Agent = {
    sample: state => {
      reached = true;
      return state;
    },
    decide: t => {
      t.sample!(seeded(1));
      throw new Error('unreachable');
    },
  };
  expect(() => decide(agent, s, 'alice', view, 37)).toThrow('Untrusted');
  expect(reached).toBeFalse();
});

function positionWithSecrets() {
  const p = position('knowledge');
  p.players[0].deck = [
    ids.trooper,
    ids.fighter,
    ids.marine,
    ids.consular,
    ids.racer,
    'open-fire',
  ].map(card => ({ card }));
  p.players[0].ground = [{ card: ids.marine }];
  p.players[1].hand = [{ card: 'hailfire-tank' }, { card: 'mercenary-company' }];
  p.players[1].resources = [{ card: 'sneak-attack', exhausted: true }, { card: ids.fighter }];
  p.players[1].credits = ['firstCredit'];
  return p;
}
function observe(p: ReturnType<typeof position>, open = false) {
  const [a, b] = p.players;
  const book = new Knowledge(
    { seat: a.id, own: puzzleDeck(a), ...(open ? { openList: puzzleDeck(b) } : {}) },
    syntheticPrior,
  );
  const j = projector(p.gameId, a.id, 13);
  function sample(s: GameState, seed = 5) {
    const view = j.project(s);
    book.observe(view);
    return determinizeForSeat(s, a.id, { view, knowledge: book }, seeded(seed));
  }
  return { sample, book, j };
}
const idsOf = (s: GameState, zone: string[]) => zone.map(id => s.cards[id]!.cardId);
test('sampling clones public Credits, hand and discard, removes journals and never consults opposing slot faces', () => {
  const p = positionWithSecrets(),
    s = scenario(p).state;
  const before = JSON.stringify(s);
  const a = observe(p).sample(s);
  const b = observe(p).sample(s, 6);
  expect(JSON.stringify(s)).toBe(before);
  expect(a.facts).toEqual([]);
  expect(a.players.bob!.tokens.map(id => a.cards[id]!.cardId)).toEqual(['credit']);
  expect(a.players.bob!.resources.map(id => a.cards[id]!.exhausted)).toEqual([true, false]);
  expect(idsOf(a, a.players.alice!.deck).sort()).toEqual(idsOf(s, s.players.alice!.deck).sort());
  expect(idsOf(a, a.players.alice!.deck)).not.toEqual(idsOf(b, b.players.alice!.deck));
  expect(Object.keys(a.cards).some(id => s.cards[id])).toBeFalse();
  expect(JSON.stringify(a)).not.toContain('hailfire-tank');
  expect(JSON.stringify(a)).not.toContain('mercenary-company');
  const exact = observe(p, true).sample(s);
  const theirs = exact.players.bob!;
  expect(idsOf(exact, [...theirs.hand, ...theirs.deck, ...theirs.resources]).sort()).toEqual(
    expand(puzzleDeck(p.players[1])).sort(),
  );
});

test('pending non-bot group references and nested private resource plans cannot disclose hidden slots', () => {
  const p = positionWithSecrets(),
    before = scenario(p).state;
  const sample = (alt: boolean) => {
    const g = structuredClone(before),
      id = g.players.bob!.hand[0]!,
      card = g.cards[id]!;
    if (alt) {
      card.cardId = 'rogue-operative';
      card.abilityUses = { secret: 1 };
      card.incarnation = 91;
      card.visibility = 7;
    }
    g.execution.frames.push({
      kind: 'effect',
      source: structuredClone(g.cards[g.players.bob!.leader]!),
      playerId: 'bob',
      effect: { kind: 'damage-base', amount: 1 },
      groups: { group: [reference(card)] },
    });
    g.execution.frames.push({
      kind: 'resource',
      playerId: 'bob',
      setup: false,
      ...(alt ? { queuedResources: [{ instanceId: id, incarnation: card.incarnation }] } : {}),
    });
    const { sample, j } = observe(p);
    expect(j.project(g)).toEqual(j.project(before));
    return sample(g);
  };
  expect(sample(false)).toEqual(sample(true));
});

test('private inspection is usable by the entitled chooser and survives resampling', () => {
  const p = positionWithSecrets();
  const s = effects(scenario(p).state, [
    {
      kind: 'inspect-zone',
      zone: 'hand',
      player: 'enemy',
      chooser: 'self',
      filter: {},
      min: 0,
      max: 1,
      bind: 'seen',
      effects: [],
    },
  ]);
  const { sample } = observe(p);
  const a = sample(s),
    b = sample(s, 212);
  for (const world of [a, b]) {
    expect(idsOf(world, world.players.bob!.hand)).toEqual(['hailfire-tank', 'mercenary-company']);
    const choice = world.execution.decision!.selection!.cards;
    expect(() =>
      simStep(
        world,
        choose(world, 'accept-effect', choice.slice(0, 1)) as Parameters<typeof simStep>[1],
      ),
    ).not.toThrow();
  }
});

test('inspected top and bottom positions persist until a shuffle, respecting order choices', () => {
  const p = positionWithSecrets();
  const s = effects(scenario(p).state, [{ kind: 'look-deck', count: 3, mode: 'bottom-any' }]);
  const { sample, book, j } = observe(p);
  const a = sample(s);
  expect(idsOf(a, a.players.alice!.deck.slice(0, 3))).toEqual([
    ids.trooper,
    ids.fighter,
    ids.marine,
  ]);
  function act(state: GameState, option: number, picks: number[]) {
    const view = j.project(state),
      m = { option, picks };
    const next = advance(state, j.command(state, command(view, m))).state;
    book.acted(view, m);
    return next;
  }
  const selecting = act(s, 0, [0]);
  sample(selecting);
  const arranged = act(selecting, 1, []);
  for (const k of [154, 237]) {
    const world = sample(arranged, k),
      deck = idsOf(world, world.players.alice!.deck);
    expect(deck.slice(0, 2)).toEqual([ids.marine, ids.fighter]);
    expect(deck.at(-1)).toBe(ids.trooper);
  }
  const view = j.project(arranged);
  view.events.push({ id: 'shuffle', type: 'shuffled', actor: 'alice', amount: null, cards: [] });
  book.observe(view);
  expect(book.for('alice').top).toEqual([]);
  expect(book.for('alice').bottom).toEqual([]);
});
test('an Exploit cancellation restores a redacted rollback, never an old journal or private hand', () => {
  const p = positionWithSecrets();
  p.players[0].leader = { card: 'count-dooku--face-of-the-confederacy' };
  p.players[0].resources = resources(4);
  p.players[0].ground = [{ card: ids.marine }, { card: ids.marine }];
  p.players[0].hand = [{ card: 'hailfire-tank', ref: 'tank' }];
  const { state, refs } = scenario(p);
  const pay = play(state, refs.tank!);
  const a = observe(p).sample(pay);
  const rollback = JSON.parse(a.playPayment!.rollback) as GameState;
  expect(rollback.facts).toEqual([]);
  expect(a.playPayment!.rollback).not.toContain('mercenary-company');
  const cancelled = simStep(
    a,
    choose(a, 'accept-effect', a.ground.slice(0, 1)) as Parameters<typeof simStep>[1],
  );
  expect(cancelled.playPayment).toBeNull();
  expect(cancelled.players.bob!.hand).toEqual(rollback.players.bob!.hand);
  expect(cancelled.facts).toEqual([]);
});

test('a reader bound to the opposing seat cannot use the actor’s observation', () => {
  const p = positionWithSecrets(),
    s = scenario(p).state;
  const book = new Knowledge({ seat: 'bob', own: puzzleDeck(p.players[1]) }, syntheticPrior);
  const a: Agent = {
    sample: seatReader(book),
    decide: turn => {
      turn.sample!(seeded(1));
      throw new Error('unreachable');
    },
  };
  const v = projector(p.gameId, 'alice', 13).project(s);
  expect(() => decide(a, s, 'alice', v, 1)).toThrow('Wrong world reader seat');
});

test('public history cannot identify the slot of a card later shuffled into a hidden deck', () => {
  const p = positionWithSecrets(),
    s = scenario(p).state;
  const id = s.players.alice!.deck[0]!,
    before = s.cards[id]!;
  s.phaseHistory.left.push({
    ...structuredClone(before),
    zone: 'ground',
    traits: [],
    leaderUnit: false,
  });
  s.roundHistory.triggerUses.push(JSON.stringify([id, before.incarnation, 'once-this-round']));
  before.visibility++;
  const changed = structuredClone(s);
  changed.players.alice!.deck.reverse();
  const a = observe(p),
    b = observe(p);
  expect(a.j.project(s)).toEqual(b.j.project(changed));
  const x = a.sample(s),
    y = b.sample(changed);
  expect(x.phaseHistory.left[0]!.cardId).toBe(ids.trooper);
  expect(x).toEqual(y);
});

test('a discard after inspection consumes only the discarded cards, even when no ordering prompt remains', () => {
  const p = positionWithSecrets();
  const { sample, book, j } = observe(p);
  const s = effects(scenario(p).state, [{ kind: 'look-deck', count: 2, mode: 'discard-one' }]);
  sample(s);
  const v = j.project(s),
    m = { option: 0, picks: [1] };
  const next = advance(s, j.command(s, command(v, m))).state;
  book.acted(v, m);
  const world = sample(next);
  expect(book.for('alice').top).toEqual([ids.trooper]);
  expect(world.cards[world.players.alice!.deck[0]!]!.cardId).toBe(ids.trooper);
});

test('searched cards sent to the bottom at random cannot remain pinned on top', () => {
  const p = positionWithSecrets();
  const { sample, book, j } = observe(p);
  const s = effects(scenario(p).state, [{ kind: 'search-deck', count: 3, filter: 'unit', max: 1 }]);
  sample(s);
  const v = j.project(s),
    m = { option: 0, picks: [] };
  let next = advance(s, j.command(s, command(v, m))).state;
  book.acted(v, m);
  if (next.execution.random) next = advance(next, randomInput(next, seeded(579))).state;
  sample(next);
  expect(book.for('alice').top).toEqual([]);
  const options = new Set<string>();
  for (let i = 0; i < 32; i++) {
    const world = sample(next, i);
    options.add(world.cards[world.players.alice!.deck[0]!]!.cardId);
  }
  expect(options).toEqual(new Set([ids.consular, ids.racer, 'open-fire']));
});

test('the closed-list ablation uses only aspect-compatible cards and no deck frequency or evidence', () => {
  const model = new Posterior(syntheticPrior, ids.leader, ids.base, undefined, true);
  expect(model.level).toBe('uniform');
  const mass = model.expectedCopies();
  expect(new Set(mass.values()).size).toBe(1);
  expect([...mass.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(50);
  expect(mass.has('sneak-attack')).toBeFalse();
  const before = model.draw(40, [], seeded(314));
  model.see('open-fire', 3);
  expect(model.draw(40, [], seeded(314))).toEqual(before);
  expect(before.every(id => mass.has(id))).toBeTrue();
  expect(() => new Posterior(syntheticPrior, ids.leader, ids.base, training[0], true)).toThrow(
    'closed list',
  );
});

test('hand returns follow the owner across either player’s effect, including multiple cards', () => {
  const p = positionWithSecrets();
  p.players[0].ground = [{ card: ids.marine, ref: 'mine' }];
  p.players[1].ground = [
    { card: ids.trooper, ref: 'theirs' },
    { card: ids.consular, ref: 'other' },
  ];
  const { state, refs } = scenario(p);
  const bounce = (s: GameState, source: string, id: string) =>
    target(
      effects(
        s,
        [
          {
            kind: 'select-unit',
            filter: { nonLeader: true },
            optional: false,
            bind: 'chosen',
            effects: [{ kind: 'on-unit', target: 'chosen', operation: { kind: 'return-to-hand' } }],
          },
        ],
        source,
      ),
      id,
    );
  const { book, j } = observe(p);
  book.observe(j.project(state));
  const before = book.beliefs.expectedCopies();
  const first = bounce(state, state.players.bob!.leader, refs.mine!);
  book.observe(j.project(first));
  expect(book.for('bob').hand).toEqual([]);
  expect(book.beliefs.expectedCopies()).toBe(before);
  const second = bounce(first, state.players.alice!.leader, refs.theirs!);
  const third = bounce(second, state.players.alice!.leader, refs.other!);
  const v = j.project(third);
  const events = v.events.filter(e => e.type === 'returned-to-hand' && e.actor === 'alice');
  expect(events).toHaveLength(2);
  // A grouped effect lists the source once followed by every returned card.
  events[0]!.cards.push(events[1]!.cards[1]!);
  v.events = v.events.filter(e => e !== events[1]);
  book.observe(v);
  expect(book.for('bob').hand).toEqual([ids.trooper, ids.consular]);
});

test('a discard by the opponent gives no evidence that the opponent owns the discarded card', () => {
  const p = positionWithSecrets();
  p.players[0].hand = [{ card: 'open-fire' }];
  const { book, j } = observe(p),
    s = scenario(p).state;
  book.observe(j.project(s));
  const before = book.beliefs.expectedCopies();
  const v = j.project(s),
    c = v.cards.find(c => c.zone === 'hand')!;
  c.zone = 'discard';
  v.events.push({
    id: 'discard',
    type: 'discarded',
    actor: 'bob',
    amount: 1,
    cards: [
      { cardId: ids.leader, currentCardId: null, name: 'Sabine' },
      { cardId: 'open-fire', currentCardId: c.id, name: 'Open Fire' },
    ],
  });
  book.observe(v);
  expect(book.beliefs.expectedCopies()).toBe(before);
});

test('even a forced zero-card inspection adds the entire inspected hand to memory', () => {
  const p = positionWithSecrets();
  const { book, j } = observe(p);
  const s = effects(scenario(p).state, [
    {
      kind: 'inspect-zone',
      zone: 'hand',
      player: 'enemy',
      chooser: 'self',
      filter: {},
      min: 0,
      max: 0,
      bind: 'look',
      effects: [],
    },
  ]);
  const v = j.project(s),
    forced = forcedInput(s)!;
  expect(forced).toBeDefined();
  const agent: Agent = {
    observe: view => book.observe(view),
    sample: seatReader(book),
    decide: () => {
      throw new Error('forced');
    },
  };
  observeDecision(agent, s, v);
  const next = advance(s, forced).state;
  const view = j.project(next);
  book.observe(view);
  expect(book.for('bob').hand).toEqual(['hailfire-tank', 'mercenary-company']);
  const world = determinizeForSeat(next, 'alice', { knowledge: book, view }, seeded(71));
  expect(idsOf(world, world.players.bob!.hand)).toEqual(book.for('bob').hand);
});

test('a later hidden bottom placement shifts a previously known card up the deck', () => {
  const p = positionWithSecrets(),
    s = scenario(p).state,
    { book, j } = observe(p);
  const view = j.project(s);
  book.observe(view);
  book.for('alice').bottom.push(ids.fighter);
  view.events.push({ id: 'unknown', type: 'put-on-deck', actor: 'alice', amount: 2, cards: [] });
  book.observe(view);
  const world = determinizeForSeat(s, 'alice', { knowledge: book, view }, seeded(38));
  expect(idsOf(world, world.players.alice!.deck).at(-3)).toBe(ids.fighter);
});

test('pending Plot declarations keep both public faces without disclosing their original resource positions', () => {
  const plot = 'cinta-kaz--the-struggle-comes-first',
    jar = 'jar-jar-binks--mesa-propose-';
  function run(index: number) {
    const p = positionWithSecrets();
    p.activePlayer = 'bob';
    p.players[1].resources = Array.from({ length: 8 }, (_, i) =>
      i === index
        ? { card: plot, ref: 'plot' }
        : i === 4
          ? { card: jar, ref: 'jar' }
          : { card: ids.marine },
    );
    const { state, refs } = scenario(p);
    const offer = advance(
      state,
      choose(state, i => i.kind === 'use-ability' && i.abilityId === 'deploy'),
    ).state;
    const batch = advance(offer, choose(offer, 'accept-effect', [refs.plot!, refs.jar!])).state;
    const { sample, j } = observe(p);
    const world = sample(batch);
    const f = world.execution.frames[0]!;
    if (f.kind !== 'trigger-batch') throw new Error('Expected pending Plot declarations');
    expect(f.triggers.map(t => t.source.cardId)).toEqual([plot, jar]);
    for (const t of f.triggers) {
      expect(triggerAvailable(world, t)).toBeTrue();
      expect(world.cards[t.source.instanceId]!.cardId).toBe(t.source.cardId);
      expect(world.players.bob!.resources).toContain(t.source.instanceId);
    }
    return { view: j.project(batch), world };
  }
  expect(run(0)).toEqual(run(7));
});

test('swapping the hidden hand slot referenced by a pending group cannot affect features or policy', () => {
  const p = positionWithSecrets(),
    own = puzzleDeck(p.players[0]);
  const run = (i: number) => {
    const g = scenario(p).state,
      foe = g.players.bob!,
      id = foe.hand[i]!;
    const src = structuredClone(g.cards[foe.leader]!);
    g.execution.frames.push({
      kind: 'effect',
      source: src,
      playerId: 'bob',
      effect: { kind: 'damage-base', amount: 1 },
      groups: { group: [reference(g.cards[id]!)] },
      bindings: { chosen: reference(g.cards[id]!) },
    });
    const agent = searchPolicy('puct', { ms: 100, work: 32 }, syntheticPrior).create({
      seat: 'alice',
      own,
    });
    const j = projector(g.gameId, 'alice', 84),
      view = j.project(g);
    observeDecision(agent, g, view);
    expect(auditHidden(agent.sample!, g, 'alice', j, view)).toBeTrue();
    const world = agent.sample!(g, view, seeded(71)),
      features = breakdown(world, 'alice', profile(own));
    const { move, policy } = decide(agent, g, 'alice', view, 318);
    return { view, world, features, move, policy };
  };
  expect(run(0)).toEqual(run(1));
});

test('earlier disclosure cannot identify a private discard chosen during a simultaneous effect', () => {
  const p = positionWithSecrets();
  p.activePlayer = 'bob';
  p.players[0].hand = [{ card: ids.trooper }, { card: ids.fighter }, { card: ids.consular }];
  const b = p.players[1];
  b.credits = [];
  b.resources = resources(8);
  b.hand!.push({ card: ids.marine }, { card: 'smoke-and-cinders', ref: 'event' });
  const playOnce = (i: number) => {
    const { state: s, refs } = scenario(p);
    const hand = s.players.bob!.hand;
    fact(s, 'revealed', 'bob', [s.cards[hand[0]!]!]);
    const ask = play(s, refs.event!);
    const pending = advance(ask, choose(ask, 'accept-effect', [hand[i]!])).state;
    expect(pending.execution.decision?.playerId).toBe('alice');
    const { sample, j } = observe(p, true);
    const view = j.project(pending);
    const world = sample(pending, 49);
    const actor = searchPolicy('puct', { ms: 90, work: 16 }, syntheticPrior).create({
      seat: 'alice',
      own: puzzleDeck(p.players[0]),
    });
    observeDecision(actor, pending, view);
    expect(auditHidden(actor.sample!, pending, 'alice', j, view)).toBeTrue();
    const { move, policy } = decide(actor, pending, 'alice', view, 1618);
    return { view, world, move, policy };
  };
  expect(playOnce(0)).toEqual(playOnce(1));
});

test('hidden references are mapped by a permutation even for an overlapping legal selection', () => {
  const p = positionWithSecrets(),
    { sample } = observe(p, true),
    s = scenario(p).state;
  const foe = s.players.bob!,
    src = structuredClone(s.cards[foe.leader]!);
  s.execution.frames.push({
    kind: 'effect',
    source: src,
    playerId: 'bob',
    effect: { kind: 'damage-base', amount: 1 },
    groups: { chosen: [reference(s.cards[foe.hand[0]!]!)] },
  });
  s.execution.decision!.selection = { min: 0, max: 1, cards: foe.hand.slice() };
  for (let i = 1; i <= 16; i++) {
    const world = sample(s, i);
    expect(world.execution.decision!.selection!.cards.slice().sort()).toEqual(
      world.players.bob!.hand.slice().sort(),
    );
  }
});

const visible = (
  type: string,
  actor: string,
  ids: string[],
  amount: number | null = null,
  mode?: string,
) => ({
  id: type,
  type,
  actor,
  amount,
  mode,
  cards: ids.map(cardId => ({ cardId, name: cardId, currentCardId: null })),
});

test('public deck reveals follow the chosen owner and bottoming a group invalidates its old positions', () => {
  for (const [actor, owner] of [
    ['alice', 'bob'],
    ['bob', 'alice'],
  ] as const) {
    const p = positionWithSecrets(),
      { book, j } = observe(p);
    p.players[1].deck = structuredClone(p.players[0].deck);
    const view = j.project(scenario(p).state);
    book.observe(view);
    const first: string[] = [ids.trooper, ids.fighter];
    const recorded: string[] = [];
    const see = book.beliefs.see.bind(book.beliefs);
    book.beliefs.see = (id, n) => {
      recorded.push(id);
      see(id, n);
    };
    view.events.push(
      visible('mode-chosen', actor, ['hired-slicer'], null, 'enemy'),
      visible('revealed', actor, first, 2),
    );
    book.observe(view);
    expect(book.for(owner).top).toEqual(first);
    expect(book.for(actor).top).toEqual([]);
    expect(recorded.filter(x => first.includes(x))).toEqual(owner === 'bob' ? first : []);
    view.events.push(visible('put-on-deck', owner, [], 2));
    book.observe(view);
    expect(book.for(owner).top).toEqual([]);
    expect(book.for(owner).bottom).toHaveLength(2);
  }
});

test('deck movements consume known positions in event order even with no change in count', () => {
  const p = positionWithSecrets(),
    { book, j } = observe(p);
  const view = j.project(scenario(p).state);
  book.observe(view);
  const mem = book.for('alice');
  mem.top = [ids.trooper, ids.fighter];
  view.events.push(
    visible('put-on-deck', 'bob', ['luke-skywalker--overplaying-his-hand', ids.racer]),
    visible('drawn', 'alice', [], 1),
    visible('drawn', 'alice', [ids.trooper], 1),
  );
  // The returned unit was visible earlier, and is now a hidden card.
  view.events.at(-3)!.cards[1]!.currentCardId = view.cards.find(c => c.zone === 'ground')!.id;
  book.observe(view);
  expect(mem.top).toEqual([ids.fighter]);
  expect(mem.bottom).toEqual([ids.racer]);
  view.events.push(visible('put-on-deck', 'alice', ['new-tactics', ids.marine]));
  book.observe(view);
  expect(mem.top).toEqual([]);
  expect(mem.bottom).toEqual([]);
});

test('a public hand reveal preserves duplicates and updates copy counts', () => {
  const p = positionWithSecrets(),
    { book, j } = observe(p);
  const view = j.project(scenario(p).state);
  book.observe(view);
  let copies = 0;
  const see = book.beliefs.see.bind(book.beliefs);
  book.beliefs.see = (id, n) => {
    if (id === ids.trooper) copies = Math.max(copies, n ?? 1);
    see(id, n);
  };
  view.events.push(
    visible('triggered', 'alice', ['inspector-s-shuttle']),
    visible('revealed', 'bob', [ids.trooper, ids.trooper], 2),
  );
  book.observe(view);
  expect(book.for('bob').hand).toEqual([ids.trooper, ids.trooper]);
  expect(copies).toBe(2);
});

test('a multi-zone search identifies the owner and keeps the full inspected hand until a hidden change', () => {
  const p = positionWithSecrets();
  p.players[0].space = [{ card: 'annihilator--tagge-s-flagship', ref: 'flag' }];
  p.players[1].deck = [{ card: ids.trooper }, { card: ids.fighter }];
  const { state, refs } = scenario(p),
    { sample, book } = observe(p);
  sample(state);
  book.for('alice').top = [ids.trooper];
  const s = effects(
    state,
    [{ kind: 'search-zones', player: 'enemy', zones: ['deck', 'hand'], filter: {}, to: 'discard' }],
    refs.flag!,
  );
  expect(s.execution.frames[0]?.kind).toBe('zone-search');
  sample(s);
  expect(book.for('alice').top).toEqual([ids.trooper]);
  expect(book.for('bob').hand).toEqual(['hailfire-tank', 'mercenary-company']);
  const next = advance(s, choose(s, 'accept-effect', [])).state;
  const shuffled = next.execution.random
    ? advance(next, randomInput(next, seeded(281))).state
    : next;
  sample(shuffled);
  expect(book.for('bob').top).toEqual([]);
  expect(book.for('bob').hand).toEqual(['hailfire-tank', 'mercenary-company']);
});

test('incremental reveals bind the public cards at the top even with a competing played trigger', () => {
  for (const observer of [false, true]) {
    const p = board('don-t-get-cocky', true);
    if (observer) p.players[0].ground = [{ card: 'bossk--deadly-stalker' }];
    p.players[1].ground = [{ card: ids.consular, ref: 'victim' }];
    p.players[0].deck = [ids.marine, ids.fighter, ids.trooper, ids.consular].map(card => ({
      card,
    }));
    const { state, refs } = scenario(p),
      { sample, book, j } = observe(p);
    const first = target(play(state, refs.card!), refs.victim!);
    if (observer)
      expect(
        j
          .project(first)
          .events.some(
            e => e.type === 'triggered' && e.cards[0]?.cardId === 'bossk--deadly-stalker',
          ),
      ).toBeTrue();
    sample(first);
    expect(book.for('alice').top).toEqual([ids.marine]);
    const second = step(first, i => i.kind === 'choose-mode' && i.mode === 'continue');
    for (let i = 8; i < 12; i++) {
      const world = sample(second, i),
        deck = world.players.alice!.deck;
      const frame = world.execution.frames[0]!;
      if (frame.kind !== 'effect') throw new Error('Expected reveal effect');
      expect(book.for('alice').top).toEqual([ids.marine, ids.fighter]);
      expect(frame.groups!.revealed!.map(c => c.instanceId)).toEqual(deck.slice(0, 2));
      expect(idsOf(world, deck.slice(0, 2))).toEqual([ids.marine, ids.fighter]);
      const after = simStep(
        world,
        choose(world, i => i.kind === 'choose-mode' && i.mode === 'stop') as Parameters<
          typeof simStep
        >[1],
      );
      expect(
        after.cards[after.ground.find(id => after.cards[id]!.controller === 'bob')!]!.damage,
      ).toBe(3);
    }
  }
});

test('declining to pay draws exactly the publicly revealed top card for the attacking player', () => {
  const p = position();
  p.activePlayer = 'bob';
  p.players[1].ground = [{ card: 'cikatro-vizago--business-is-what-matters', ref: 'player' }];
  p.players[1].deck = [ids.fighter, ids.trooper, ids.consular].map(card => ({ card }));
  p.players[0].resources = resources(1);
  const { state, refs } = scenario(p),
    { sample } = observe(p, true);
  const pay = attack(state, refs.player!, state.players.alice!.base);
  expect(pay.execution.decision?.playerId).toBe('alice');
  for (const seed of [5, 11, 205]) {
    const world = sample(pay, seed);
    const after = simStep(world, choose(world, 'decline-effect') as Parameters<typeof simStep>[1]);
    expect(idsOf(after, after.players.bob!.hand)).toEqual([ids.fighter]);
  }
});

test('a rival can discard the fourth revealed card and privately reorder the rest, or keep all four', () => {
  for (const discard of [false, true]) {
    const p = position();
    p.activePlayer = 'bob';
    const b = p.players[1];
    b.resources = resources(6);
    b.hand = [{ card: 'for-a-cause-i-believe-in', ref: 'event' }];
    b.deck = [
      ids.marine,
      ids.fighter,
      'heroic-resolve',
      'for-a-cause-i-believe-in',
      ids.consular,
    ].map((card, i) => ({ card, ref: 'd' + i }));
    const { state, refs } = scenario(p),
      { book, j } = observe(p, true);
    book.observe(j.project(state));
    const first = play(state, refs.event!);
    book.observe(j.project(first));
    let pending = step(first, 'accept-effect', discard ? [refs.d3!] : []);
    book.observe(j.project(pending));
    for (const id of discard ? [refs.d2!, refs.d1!] : [refs.d3!, refs.d2!, refs.d1!]) {
      pending = target(pending, id);
      book.observe(j.project(pending));
    }
    expect(book.for('bob').top).toEqual([]);
    if (discard) expect(pending.players.bob!.discard).toContain(refs.d3!);
  }
});

test('an unannounced private selection can be a previously observed hand card or an unknown one', () => {
  const p = positionWithSecrets(),
    { sample, book } = observe(p, true),
    s = scenario(p).state;
  const foe = s.players.bob!,
    src = structuredClone(s.cards[foe.leader]!);
  s.execution.frames.push({
    kind: 'effect',
    source: src,
    playerId: 'bob',
    effect: { kind: 'damage-base', amount: 1 },
    groups: { chosen: [reference(s.cards[foe.hand[1]!]!)] },
  });
  const outcomes = new Set<string>();
  book.for('bob').hand = ['hailfire-tank'];
  for (let i = 1; i <= 30; i++) {
    const world = sample(s, i);
    const f = world.execution.frames[1]!;
    if (f.kind !== 'effect') throw new Error('Expected pending selection');
    outcomes.add(f.groups!.chosen![0]!.cardId === 'hailfire-tank' ? 'seen' : 'unknown');
  }
  expect(outcomes.size).toBe(2);
});

test('the in-game audit varies a simultaneous hand discard during suspended damage even for identical copies', () => {
  const p = position();
  p.players[1].hand = resources(2);
  const s = scenario(p).state,
    { book, j } = observe(p, true);
  const foe = s.players.bob!,
    src = structuredClone(s.cards[foe.leader]!);
  s.execution.frames.push({
    kind: 'damage',
    actor: 'bob',
    assignments: [
      {
        target: reference(s.cards[s.players.alice!.base]!),
        source: src,
        amount: 1,
        preventedBy: null,
      },
    ],
    simultaneous: {
      playerId: 'bob',
      source: src,
      hand: [reference(s.cards[foe.hand[1]!]!)],
      upgrades: [],
    },
  });
  const view = j.project(s);
  book.observe(view);
  expect(auditHidden(seatReader(book), s, 'alice', j, view)).toBeTrue();
});

test('voluntarily sharing a hand does not expose a simultaneous discard selection before resolution', () => {
  const p = positionWithSecrets(),
    { book, sample, j } = observe(p, true);
  function pending(i: number) {
    const s = scenario(p).state,
      foe = s.players.bob!;
    s.disclosure.handsToPlayers = true;
    const source = structuredClone(s.cards[foe.leader]!);
    s.execution.frames.push({
      kind: 'effect',
      source,
      playerId: 'bob',
      effect: { kind: 'damage-base', amount: 1 },
      groups: { chosen: [reference(s.cards[foe.hand[i]!]!)] },
    });
    const view = j.project(s);
    expect(view.cards.filter(c => c.zone === 'hand' && c.owner === 'bob')).toHaveLength(2);
    const world = sample(s, 729);
    expect(idsOf(world, world.players.bob!.hand)).toEqual(['hailfire-tank', 'mercenary-company']);
    expect(auditHidden(seatReader(book), s, 'alice', j, view)).toBeTrue();
    return { view, world };
  }
  expect(pending(0)).toEqual(pending(1));
});

test('a public draw trigger survives the ordering prompt without disclosing its hand slot', () => {
  const rey = 'rey--with-palpatine-s-power';
  const p = board('crosshair--i-ve-changed');
  p.players[1].hand = [{ card: ids.trooper }];
  p.players[1].deck = [{ card: rey }, ...resources(5)];
  const { state, refs } = scenario(p);
  const prompt = effects(
    state,
    [{ kind: 'on-unit', target: 'source', operation: { kind: 'damage', amount: 1 } }],
    refs.card!,
  );
  expect(prompt.execution.decision?.kind).toBe('trigger-player');
  const present = (reverse: boolean) => {
    const g = structuredClone(prompt);
    if (reverse) g.players.bob!.hand.reverse();
    const { book, j, sample } = observe(p);
    const view = j.project(g);
    expect(view.events.some(e => e.type === 'triggered' && e.cards[0]?.cardId === rey)).toBeTrue();
    const world = sample(g, 205);
    const f = world.execution.frames[0]!;
    if (f.kind !== 'trigger-batch') throw new Error('Expected trigger batch');
    const trigger = f.triggers.find(t => t.playerId === 'bob')!;
    expect(trigger.source.cardId).toBe(rey);
    expect(triggerAvailable(world, trigger)).toBeTrue();
    expect(world.cards[trigger.source.instanceId]!.cardId).toBe(rey);
    expect(world.players.bob!.hand).toContain(trigger.source.instanceId);
    expect(book.for('bob').hand).toEqual([rey]);
    return { view, world };
  };
  expect(present(false)).toEqual(present(true));
});

test('a private draw trigger is not evidence for the other seat', () => {
  const rey = 'rey--with-palpatine-s-power';
  const p = position();
  p.players[1].deck = [{ card: rey }, ...resources(4)];
  const { state } = scenario(p),
    { book, j } = observe(p);
  const draw = effects(state, [{ kind: 'draw-cards', player: 'enemy', amount: 1 }]);
  const view = j.project(draw);
  expect(view.events.some(e => e.cards.some(c => c.cardId === rey))).toBeFalse();
  book.observe(view);
  expect(book.for('bob').hand).toEqual([]);
});

test('a rival’s private top-to-bottom choice invalidates only the affected deck', () => {
  for (const mode of ['look-self', 'look-enemy', 'r2'] as const) {
    const p = position('private-order');
    p.activePlayer = 'bob';
    const b = p.players[1];
    if (mode === 'r2') {
      b.hand = [{ card: 'r2-d2--ignoring-protocol', ref: 'r2' }];
      b.resources = resources(6);
    } else {
      b.ground = [{ card: ids.marine, ref: 'unit' }];
      p.attachments = [{ card: 'watchful', unit: 'unit', owner: 'bob' }];
    }
    const { state, refs } = scenario(p),
      { book, j } = observe(p);
    book.observe(j.project(state));
    for (const seat of ['alice', 'bob']) {
      book.for(seat).top.push(ids.marine);
      book.for(seat).bottom.push(ids.marine);
    }
    let ask =
      mode === 'r2' ? play(state, refs.r2!) : attack(state, refs.unit!, state.players.alice!.base);
    book.observe(j.project(ask));
    if (mode !== 'r2') {
      ask = step(ask, i => i.kind === 'choose-mode' && i.mode === mode);
      book.observe(j.project(ask));
    }
    expect(ask.execution.frames[0]?.kind).toBe('arrange-deck');
    const owner = mode === 'look-enemy' ? 'alice' : 'bob';
    const after = step(ask, 'accept-effect', [ask.execution.decision!.selection!.cards[0]!]);
    book.observe(j.project(after));
    expect(book.for(owner).top).toEqual([]);
    expect(book.for(owner).bottom).toEqual([]);
    expect(book.for(owner === 'alice' ? 'bob' : 'alice').top).toEqual([ids.marine]);
    expect(book.for(owner === 'alice' ? 'bob' : 'alice').bottom).toEqual([ids.marine]);
  }
});

test('a publicly discarded second card leaves the first of two known cards on top', () => {
  const p = positionWithSecrets();
  p.activePlayer = 'bob';
  p.players[1].leader = { card: 'sab---queen-s-shadow' };
  p.players[1].ground = [{ card: ids.marine, ref: 'unit' }];
  const { state, refs } = scenario(p),
    { book, j } = observe(p);
  book.observe(j.project(state));
  book.for('alice').top = [ids.trooper, ids.fighter];
  const offer = attack(state, refs.unit!, state.players.alice!.base);
  book.observe(j.project(offer));
  const pending = step(offer, 'accept-effect');
  book.observe(j.project(pending));
  const after = step(pending, 'accept-effect', [pending.execution.decision!.selection!.cards[1]!]);
  book.observe(j.project(after));
  expect(book.for('alice').top).toEqual([ids.trooper]);
  expect(after.cards[after.players.alice!.deck[0]!]!.cardId).toBe(ids.trooper);
});

const drawnRey = 'rey--with-palpatine-s-power';
function privateDraw(drawRey: boolean) {
  const p = position('private-draw');
  p.activePlayer = 'bob';
  const [a, b] = p.players;
  a.resources = resources(5);
  a.ground = [{ card: ids.marine }];
  a.hand = [{ card: ids.trooper }, { card: ids.racer }, { card: ids.consular }];
  b.resources = resources(4);
  b.hand = [{ card: 'cripple-authority', ref: 'event' }];
  b.deck = [
    { card: drawRey ? drawnRey : ids.trooper },
    { card: drawRey ? ids.trooper : drawnRey },
    ...resources(5),
  ];
  const { state, refs } = scenario(p);
  const pending = play(state, refs.event!);
  expect(pending.execution.decision?.playerId).toBe('alice');
  expect(pending.execution.pendingTriggers.length).toBe(drawRey ? 1 : 0);
  return { p, pending, ...observe(p) };
}
for (const stage of ['pending', 'declined', 'followed by a modifier'] as const) {
  test('a private draw cannot change the other seat’s world or policy when ' + stage, () => {
    function observeDraw(draw: boolean) {
      const { p, pending, j, sample } = privateDraw(draw);
      let s = pending;
      j.project(s);
      if (stage !== 'pending') {
        s = step(pending, 'accept-effect', [pending.players.alice!.hand[0]!]);
        if (draw) {
          j.project(s);
          s = step(s, i => i.kind === 'choose-mode' && i.mode === 'keep-hidden');
        }
        if (stage === 'followed by a modifier') {
          s = effects(
            s,
            [
              {
                kind: 'on-unit',
                target: 'source',
                operation: { kind: 'modify', power: 1, hp: 1, duration: 'phase' },
              },
            ],
            s.ground[0]!,
          );
          expect(s.lastingEffects.length).toBe(1);
        }
      }
      const view = j.project(s);
      expect(view.events.some(e => e.cards.some(c => c.cardId === drawnRey))).toBeFalse();
      const world = sample(s, 71);
      const agent = searchPolicy('puct', { ms: 100, work: 32 }, syntheticPrior).create({
        seat: 'alice',
        own: puzzleDeck(p.players[0]),
      });
      const policy = agent.decide;
      let observed;
      agent.decide = turn => {
        observed = turn.view;
        return policy(turn);
      };
      observeDecision(agent, s, view);
      const { move, policy: distribution } = decide(agent, s, 'alice', view, 817);
      expect(() => j.command(s, command(view, move))).not.toThrow();
      return { world, move, distribution, observed };
    }
    const a = observeDraw(true),
      b = observeDraw(false);
    expect(a.world.execution.pendingTriggers).toEqual(b.world.execution.pendingTriggers);
    expect(a.world.nextId).toBe(b.world.nextId);
    expect(a.world).toEqual(b.world);
    expect(a.observed).toEqual(b.observed);
    expect(a.move).toEqual(b.move);
    expect(a.distribution).toEqual(b.distribution);
  });
}
test('a lone draw stays hidden until its owner chooses the public reveal', () => {
  const { pending, book, sample } = privateDraw(true);
  sample(pending);
  expect(book.for('bob').hand).toEqual([]);
  const chooseReveal = step(pending, 'accept-effect', [pending.players.alice!.hand[0]!]);
  const ask = step(chooseReveal, i => i.kind === 'choose-mode' && i.mode === 'reveal-rey');
  const world = sample(ask);
  expect(book.for('bob').hand).toEqual([drawnRey]);
  const f = world.execution.frames[0]!;
  if (f.kind !== 'effect') throw new Error('Expected pending damage target');
  expect(f.source.cardId).toBe(drawnRey);
  expect(world.cards[f.source.instanceId]!.cardId).toBe(drawnRey);
  const toBase = target(ask, ask.ground[0]!);
  const after = target(toBase, ask.players.alice!.base);
  const later = sample(after);
  expect(book.for('bob').hand).toEqual([drawnRey]);
  expect(idsOf(later, later.players.bob!.hand)).toContain(drawnRey);
});

test('deployed Sabé discarding a duplicate from hand consumes only the replacement draw', () => {
  const p = positionWithSecrets();
  p.activePlayer = 'bob';
  p.players[0].hand = [{ card: ids.trooper, ref: 'duplicate' }, { card: ids.marine }];
  p.players[1].leader = {
    card: 'sab---queen-s-shadow',
    deployedAs: 'unit',
    abilityUses: { deploy: 1 },
    ref: 'sabe',
  };
  const { state, refs } = scenario(p),
    { book, j } = observe(p);
  book.observe(j.project(state));
  book.for('alice').top = [ids.trooper, ids.fighter, ids.marine];
  const offer = attack(state, refs.sabe!, state.players.alice!.base);
  book.observe(j.project(offer));
  const after = step(offer, 'accept-effect', [refs.duplicate!]);
  book.observe(j.project(after));
  expect(book.for('alice').top).toEqual([ids.fighter, ids.marine]);
  expect(after.cards[after.players.alice!.deck[0]!]!.cardId).toBe(ids.fighter);
});

test('private hand triggers are absent from queued and optional continuations and pass the live audit', () => {
  const { pending, book, sample, j } = privateDraw(true);
  const base = sample(pending, 25);
  expect(auditHidden(seatReader(book), pending, 'alice', j, j.project(pending))).toBeTrue();
  for (const kind of ['queue-triggers', 'trigger-batch', 'optional-trigger'] as const) {
    const s = structuredClone(pending);
    const trigger = s.execution.pendingTriggers.pop()!;
    const after =
      kind === 'optional-trigger'
        ? { kind, trigger }
        : kind === 'trigger-batch'
          ? { kind, playerId: 'bob', triggers: [trigger] }
          : { kind, triggers: [trigger] };
    s.execution.frames.splice(1, 0, after);
    expect(sample(s, 25)).toEqual(base);
  }
  expect(pending.execution.pendingTriggers).toHaveLength(1);
});

for (const source of ['hunter', 'following-the-path'] as const) {
  test('a reveal from ' + source + ' does not name a hand slot', () => {
    const p = position(source),
      b = p.players[1];
    p.activePlayer = 'bob';
    b.resources = resources(6);
    b.hand = [{ card: ids.trooper }];
    if (source === 'hunter') {
      b.leader = { card: 'hunter--outcast-sergeant', ref: 'hunter' };
      b.resources.unshift({ card: drawnRey, ref: 'target' });
    } else {
      b.hand.push({ card: source, ref: 'event' });
      b.deck = [{ card: drawnRey, ref: 'target' }, ...resources(8)];
    }
    const { state, refs } = scenario(p),
      { book, j, sample } = observe(p, true);
    book.observe(j.project(state));
    const pending =
      source === 'hunter'
        ? step(state, i => i.kind === 'use-ability' && i.abilityId === 'leader-action')
        : play(state, refs.event!);
    book.observe(j.project(pending));
    const after = step(pending, source === 'hunter' ? 'accept-effect' : 'search', [refs.target!]);
    const s = sample(after);
    expect(book.for('bob').hand).toEqual([]);
    expect(book.for('bob').top).toEqual(source === 'hunter' ? [] : [drawnRey]);
    if (source !== 'hunter') expect(s.cards[s.players.bob!.deck[0]!]!.cardId).toBe(drawnRey);
  });
}

test('a trigger-player prompt alone can establish a competing drawn trigger', () => {
  const p = position('drawing-together');
  p.activePlayer = 'bob';
  const [a, b] = p.players;
  b.resources = resources(6);
  b.hand = [{ card: 'arms-deal', ref: 'event' }];
  for (const player of [a, b]) player.deck = [{ card: drawnRey }, ...resources(8)];
  const { state, refs } = scenario(p);
  const pending = play(state, refs.event!);
  const j = projector(p.gameId, 'bob', 13),
    view = j.project(pending);
  expect(view.decision?.kind).toBe('trigger-player');
  expect(view.events.filter(e => e.type === 'triggered').map(e => e.actor)).toEqual(['bob']);
  const book = new Knowledge({ seat: 'bob', own: puzzleDeck(b) }, syntheticPrior);
  book.observe(view);
  const w = determinizeForSeat(pending, 'bob', { view, knowledge: book }, seeded(71));
  const f = w.execution.frames[0]!;
  if (f.kind !== 'trigger-batch') throw new Error('Expected trigger batch');
  expect(f.triggers.map(t => t.playerId).sort()).toEqual(['alice', 'bob']);
  for (const t of f.triggers) {
    expect(triggerAvailable(w, t)).toBeTrue();
    expect(w.cards[t.source.instanceId]!.cardId).toBe(drawnRey);
  }
  for (const player of w.seats) {
    const intent = choose(w, i => i.kind === 'trigger-player' && i.playerId === player);
    if (intent.type !== 'decision') throw new Error('Expected ordering choice');
    const next = simStep(w, intent);
    expect(next.execution.decision?.playerId).toBe(player);
  }
  expect(auditHidden(seatReader(book), pending, 'bob', j, view)).toBeTrue();
  const choice = view.decision!.options.findIndex(
    o => o.kind === 'trigger-player' && o.playerId === 'bob',
  );
  book.acted(view, { option: choice, picks: [] });
  const first = step(pending, i => i.kind === 'trigger-player' && i.playerId === 'bob');
  const prompt = j.project(first);
  book.observe(prompt);
  const resumed = determinizeForSeat(first, 'bob', { view: prompt, knowledge: book }, seeded(71));
  const later = resumed.execution.frames.find(f => f.kind === 'trigger-batch');
  expect(later?.triggers.map(t => [t.playerId, t.source.cardId])).toEqual([['alice', drawnRey]]);
  const keep = choose(resumed, i => i.kind === 'choose-mode' && i.mode === 'keep-hidden');
  if (keep.type !== 'decision') throw new Error('Expected private mode');
  expect(simStep(resumed, keep).execution.decision?.playerId).toBe('alice');
});

test('a private order choice leaves no trace in the trigger batch shown to the other seat', () => {
  function run(order: 'none' | 'alice' | 'bob') {
    const draw = order !== 'none';
    const p = position('trigger-history');
    p.activePlayer = 'bob';
    const [a, b] = p.players;
    a.resources = resources(5);
    a.ground = [{ card: ids.marine }];
    a.leader = { card: 'padm--amidala--what-do-you-have-to-hide-' };
    a.hand = [{ card: 'that-s-a-rock', ref: 'rock' }, { card: ids.consular }];
    b.hand = [{ card: 'cripple-authority', ref: 'event' }];
    b.resources = resources(4);
    b.deck = [
      { card: draw ? drawnRey : ids.trooper },
      { card: draw ? ids.trooper : drawnRey },
      ...resources(5),
    ];
    const { state, refs } = scenario(p),
      { j, book, sample } = observe(p);
    let s = play(state, refs.event!);
    book.observe(j.project(s));
    s = advance(s, choose(s, 'accept-effect', [refs.rock!])).state;
    if (order !== 'none') {
      book.observe(j.project(s));
      s = advance(
        s,
        choose(s, i => i.kind === 'trigger-player' && i.playerId === order),
      ).state;
      if (order === 'bob') {
        book.observe(j.project(s));
        s = advance(
          s,
          choose(s, i => i.kind === 'choose-mode' && i.mode === 'keep-hidden'),
        ).state;
      }
    }
    expect(s.execution.decision?.kind).toBe('trigger');
    const world = sample(s, 71);
    const v = j.project(s);
    expect(auditHidden(seatReader(book), s, 'alice', j, v)).toBeTrue();
    const agent = searchPolicy('beam', { ms: 100, work: 32 }, syntheticPrior).create({
      seat: 'alice',
      own: puzzleDeck(a),
    });
    let seen;
    const act = agent.decide;
    agent.decide = turn => {
      seen = turn.view;
      return act(turn);
    };
    observeDecision(agent, s, v);
    const { move, policy } = decide(agent, s, 'alice', v, 21);
    return { world, move, policy, seen };
  }
  const plain = run('none');
  for (const order of ['bob', 'alice'] as const) {
    const hidden = run(order);
    expect(hidden.world.execution.frames).toEqual(plain.world.execution.frames);
    expect(hidden).toEqual(plain);
  }
});

for (const waiting of ['pass', 'take-initiative', 'already-claimed'] as const) {
  test('a zero-result top search cannot capture a later Credit play after ' + waiting, () => {
    const p = position('empty-search'),
      b = p.players[1];
    p.activePlayer = 'bob';
    if (waiting === 'already-claimed') p.initiative = { holder: 'alice', claimed: true };
    b.hand = [
      { card: 'following-the-path', ref: 'event' },
      { card: 'yoda--old-master', ref: 'unit' },
    ];
    b.resources = resources(8);
    b.credits = ['coin'];
    const { state, refs } = scenario(p),
      { book, j } = observe(p);
    function watch(g: GameState) {
      book.observe(j.project(g));
      return g;
    }
    const declare = watch(play(watch(state), refs.event!));
    const search = watch(step(declare, 'accept-effect'));
    const empty = watch(step(search, 'search', []));
    const next = waiting === 'already-claimed' ? empty : watch(step(empty, waiting));
    const pay = watch(play(next, refs.unit!));
    const after = watch(step(pay, 'accept-effect', [refs.coin!]));
    expect(after.cards[refs.unit!]!.zone).toBe('ground');
    expect(book.for('bob').top).toEqual([]);
    const fresh = observe(p);
    fresh.book.observe(fresh.j.project(after));
    expect(fresh.book.for('bob').top).toEqual([]);
  });
}

test('a concurrent Support draw does not turn a deployed leader resource reveal into a hand disclosure', () => {
  const p = position('hunter-support'),
    b = p.players[1];
  p.activePlayer = 'bob';
  b.resources = [{ card: drawnRey, ref: 'resource' }, ...resources(8)];
  b.hand = [{ card: 'doctor-pershing--dedicated-to-research', ref: 'doctor' }];
  b.leader = {
    card: 'hunter--outcast-sergeant',
    deployedAs: 'unit',
    abilityUses: { deploy: 1 },
    ref: 'hunter',
  };
  const { state, refs } = scenario(p),
    { book, j } = observe(p);
  function watch(g: GameState) {
    book.observe(j.project(g));
    return g;
  }
  const support = watch(play(watch(state), refs.doctor!));
  const pending = watch(
    advance(
      support,
      choose(
        support,
        i =>
          i.kind === 'attack' &&
          i.attacker === refs.hunter &&
          i.defender === support.players.alice!.base,
      ),
    ).state,
  );
  const f = pending.execution.frames[0]!;
  if (f.kind !== 'trigger-batch') throw new Error('Expected two on-attack triggers');
  const draw = f.triggers.find(t => t.abilityId.endsWith('-on-attack'))!;
  const offer = watch(step(pending, i => i.kind === 'trigger' && i.triggerId === draw.id));
  expect(offer.players.bob!.hand.length).toBe(1);
  const inspect = watch(step(offer, 'accept-effect'));
  const after = watch(step(inspect, 'accept-effect', [refs.resource!]));
  expect(after.cards[refs.resource!]!.zone).toBe('resources');
  expect(book.for('bob').hand).toEqual([]);
});

for (const unit of ['clone', 'fives--i-have-proof-']) {
  test('a second entry reveal after an empty search does not pin ' + unit, () => {
    const p = position('empty-search-replacement');
    p.activePlayer = 'bob';
    p.initiative = { holder: 'alice', claimed: true };
    const b = p.players[1];
    b.hand = [
      { card: 'following-the-path', ref: 'event' },
      { card: unit, ref: 'unit' },
    ];
    b.resources = resources(14);
    b.ground = [{ card: ids.marine }];
    b.credits = ['coin'];
    const { state, refs } = scenario(p),
      { book, j } = observe(p);
    function watch(g: GameState) {
      book.observe(j.project(g));
      return g;
    }
    const declared = watch(play(watch(state), refs.event!));
    const search = watch(step(declared, 'accept-effect'));
    const empty = watch(step(search, 'search', []));
    const pay = watch(play(empty, refs.unit!));
    const enter = watch(step(pay, 'accept-effect', [refs.coin!]));
    expect(enter.execution.decision?.kind).toBe('replacement');
    const after = watch(step(enter, 'decline-effect'));
    expect(book.for('bob').top).toEqual([]);
    const fresh = observe(p);
    fresh.book.observe(fresh.j.project(after));
    expect(fresh.book.for('bob').top).toEqual([]);
  });
}

test('a Support draw after a zero-result attack search can still reveal the drawn card', () => {
  const p = position('support-after-search');
  p.activePlayer = 'bob';
  const b = p.players[1];
  b.resources = resources(8);
  b.deck = [...resources(5), { card: drawnRey }, ...resources(4)];
  b.hand = [{ card: 'doctor-pershing--dedicated-to-research', ref: 'doctor' }];
  b.space = [{ card: 'banshee--scream-machine', ref: 'unit' }];
  const { state, refs } = scenario(p),
    { book, j } = observe(p);
  function watch(g: GameState) {
    book.observe(j.project(g));
    return g;
  }
  const support = watch(play(watch(state), refs.doctor!));
  const pending = watch(
    advance(
      support,
      choose(
        support,
        i =>
          i.kind === 'attack' &&
          i.attacker === refs.unit &&
          i.defender === support.players.alice!.base,
      ),
    ).state,
  );
  const f = pending.execution.frames[0]!;
  if (f.kind !== 'trigger-batch') throw new Error('Expected two on-attack triggers');
  const search = f.triggers.find(t => t.abilityId === 'attack')!;
  const first = watch(step(pending, i => i.kind === 'trigger' && i.triggerId === search.id));
  const inspected = watch(step(first, 'accept-effect'));
  const chooseReveal = watch(step(inspected, 'search', []));
  watch(step(chooseReveal, i => i.kind === 'choose-mode' && i.mode === 'reveal-rey'));
  expect(book.for('bob').top).toEqual([]);
  expect(book.for('bob').hand).toEqual([drawnRey]);
});

for (const exploit of ['hailfire-tank', 'count-dooku--fallen-jedi'])
  test(exploit + ' and an unrelated rescued copy are not search results', () => {
    const p = position('empty-search-rescue');
    p.activePlayer = 'bob';
    p.initiative = { holder: 'alice', claimed: true };
    const b = p.players[1];
    b.hand = [
      { card: 'following-the-path', ref: 'event' },
      { card: exploit, ref: 'unit' },
    ];
    b.resources = resources(14);
    b.ground = [{ card: ids.marine, ref: 'guard' }, { card: ids.marine }];
    p.captured = [{ card: 'clone', owner: 'alice', guard: 'guard', ref: 'copy' }];
    const { state, refs } = scenario(p),
      { book, j } = observe(p);
    function watch(s: GameState) {
      book.observe(j.project(s));
      return s;
    }
    const inspected = watch(play(watch(state), refs.event!));
    const empty = watch(step(inspected, 'search', []));
    const payment = watch(play(empty, refs.unit!));
    const rescue = watch(step(payment, 'accept-effect', [refs.guard!]));
    expect(rescue.execution.decision?.kind).toBe('replacement');
    const during = book.for('bob').top.slice();
    const freshRescue = observe(p);
    freshRescue.book.observe(freshRescue.j.project(rescue));
    expect(freshRescue.book.for('bob').top).toEqual([]);
    const played = watch(step(rescue, 'decline-effect'));
    expect(played.cards[refs.unit!]!.zone).toBe('ground');
    expect(book.for('bob').top).toEqual([]);
    expect(during).toEqual([]);
    const fresh = observe(p);
    fresh.book.observe(fresh.j.project(played));
    expect(fresh.book.for('bob').top).toEqual([]);
  });

test('a deck card revealed by Credit payment stays pinned across determinization and hidden audit', () => {
  const p = position('credit-deck-play');
  const a = p.players[0];
  a.leader = { card: 'lando-calrissian--full-sabacc' };
  a.base = { card: 'city-in-the-clouds' };
  a.ground = [{ card: 'ezra-bridger--resourceful-troublemaker', ref: 'ezra' }];
  a.resources = resources(4);
  a.credits = ['coin'];
  a.deck = [
    { card: 'vigilant-scouts', ref: 'top' },
    { card: 'home-one--alliance-flagship' },
    { card: 'home-one--alliance-flagship' },
    { card: 'at-st' },
    { card: 'at-st' },
  ];
  const { state, refs } = scenario(p),
    { book, j, sample } = observe(p);
  function watch(s: GameState) {
    book.observe(j.project(s));
    return s;
  }
  const hit = watch(
    advance(
      watch(state),
      choose(
        state,
        i =>
          i.kind === 'attack' && i.attacker === refs.ezra && i.defender === state.players.bob!.base,
      ),
    ).state,
  );
  const looked = watch(step(hit, 'accept-effect', [refs.top!]));
  const mode = watch(step(looked, i => i.kind === 'choose-mode' && i.mode === 'play'));
  const pay = watch(step(mode, i => i.kind === 'play' && i.card === refs.top));
  expect(pay.execution.frames[0]?.kind).toBe('credit-payment');
  const view = j.project(pay);
  expect(auditHidden(seatReader(book), pay, 'alice', j, view)).toBeTrue();
  for (let seed = 1; seed <= 12; seed++) {
    const world = sample(pay, seed);
    const frame = world.execution.frames[0]!;
    expect(frame.kind).toBe('credit-payment');
    if (frame.kind === 'credit-payment' && frame.intent.kind === 'play')
      expect(world.cards[frame.intent.card]!.cardId).toBe('vigilant-scouts');
    const after = advance(world, choose(world, 'accept-effect', [])).state;
    expect(after.ground.some(id => after.cards[id]!.cardId === 'vigilant-scouts')).toBeTrue();
  }
  const agent = searchPolicy('puct', { ms: 100, work: 32 }, syntheticPrior).create({
    seat: 'alice',
    own: puzzleDeck(a),
  });
  observeDecision(agent, pay, view);
  expect(() => decide(agent, pay, 'alice', view, 7)).not.toThrow();
});

test('an opponent Credit payment from resources keeps the revealed face without leaking its slot', () => {
  function sampleSlot(slot: number) {
    const p = position('credit-smuggle-slot-' + slot);
    p.activePlayer = 'bob';
    const b = p.players[1];
    b.resources = resources(5).map((card, i) =>
      i === slot ? { card: 'privateer-crew', ref: 'smuggled' } : card,
    );
    b.credits = ['coin'];
    const { state, refs } = scenario(p),
      { book, j, sample } = observe(p);
    book.observe(j.project(state));
    const pay = advance(
      state,
      choose(state, i => i.kind === 'play' && i.card === refs.smuggled && !!i.smuggle),
    ).state;
    expect(pay.execution.frames[0]?.kind).toBe('credit-payment');
    book.observe(j.project(pay));
    const world = sample(pay, 31);
    const frame = world.execution.frames[0]!;
    expect(frame.kind).toBe('credit-payment');
    if (frame.kind === 'credit-payment' && frame.intent.kind === 'play')
      expect(world.cards[frame.intent.card]!.cardId).toBe('privateer-crew');
    return world;
  }
  const at0 = sampleSlot(0),
    at3 = sampleSlot(3);
  expect(at0.execution.frames).toEqual(at3.execution.frames);
  expect(at0.players.bob!.resources.map(id => at0.cards[id]!.cardId)).toEqual(
    at3.players.bob!.resources.map(id => at3.cards[id]!.cardId),
  );
});
