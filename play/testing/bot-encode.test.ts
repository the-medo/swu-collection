import { expect, test } from 'bun:test';
import { move, reference } from '../engine/state.ts';
import { Projector } from '../projection/projector.ts';
import { determinizeForSeat } from '../bot/determinize.ts';
import { Knowledge } from '../bot/beliefs/knowledge.ts';
import { policyView } from '../bot/eval/policy.ts';
import { seeded } from '../bot/random.ts';
import layout from '../bot/nn/layout.json';
import { LocalGame } from '../host/session.ts';
import { Live, Relation, encode, type Position } from '../bot/nn/encode.ts';
import { pack, unpack } from '../bot/nn/wire.ts';
import { invariantPosition } from '../bot/eval/invariance.ts';
import { expand } from '../bot/eval/decks.ts';
import { options } from '../bot/moves.ts';
import { profile } from '../bot/profile.ts';
import {
  attack,
  choose,
  ids,
  position,
  resources,
  scenario,
  target,
} from './early-set-completion-helpers.ts';
import { syntheticPrior, training } from './bot-positions.ts';
import type { GameState } from '../engine/model.ts';

const deck = training[0]!,
  own = expand(deck),
  ctx = { seat: 'alice', profile: profile(deck), names: [], avoid: new Set<string>() };
function tensor(state: GameState) {
  const choices = options(state, ctx);
  const seat = state.execution.decision!.playerId;
  return {
    choices,
    p: encode(
      state,
      seat,
      choices.map(c => c.move),
      own,
    ),
  };
}
const feature = (p: Position, idx: number, type: Live) => p.entities[idx * p.width + type];
const indices = (p: Position, type: Live) =>
  Array.from({ length: p.n - 4 }, (_, i) => i + 4).filter(i => feature(p, i, type));
test('seat tensors are byte-identical across replaced hidden identities, faces and deck order', () => {
  const a = invariantPosition(false),
    b = invariantPosition(true),
    { choices, p } = tensor(a);
  const original = pack(p);
  const alt = encode(
    b,
    'alice',
    choices.map(c => c.move),
    [...own].reverse(),
  );
  expect(original.equals(pack(alt))).toBeTrue();
  expect(indices(p, Live.Hand).length).toBe(2);
  const hidden = indices(p, Live.Resources).filter(i => !feature(p, i, Live.Controller));
  expect(hidden.length).toBe(2);
  for (const i of hidden)
    expect(
      p.entities.subarray(i * p.width + layout.live, (i + 1) * p.width).every(x => x === 0),
    ).toBeTrue();
  b.players.bob!.hand.length = 1;
  expect(original.equals(pack(tensor(b).p))).toBeFalse();
  expect([...unpack(Buffer.concat([original, pack(alt)]))]).toEqual([p, alt]);
  expect(() => [...unpack(original.subarray(0, -1))]).toThrow();
});
test('attacks link exact combatants and keep directed capture and upgrade relations', () => {
  const init = position('relations');
  const [a, b] = init.players;
  a.ground = [{ card: ids.marine, ref: 'guard' }];
  b.ground = [{ card: ids.trooper, ref: 'enemy' }];
  init.captured = [{ card: ids.consular, owner: 'bob', guard: 'guard' }];
  init.attachments = [{ card: 'wanted', unit: 'guard', owner: 'bob' }];
  const { state, refs } = scenario(init);
  const { p, choices } = tensor(state);
  const attack = choices.findIndex(
    ({ intent: i }) =>
      i.kind === 'attack' && i.attacker === refs.guard && i.defender === refs.enemy,
  );
  expect(attack).toBeGreaterThanOrEqual(0);
  const src = p.links[attack * 2]!,
    dst = p.links[attack * 2 + 1]!;
  const edge = (x: number, y: number) => p.relations[x * p.n + y]!;
  expect(feature(p, src, Live.Controller)).toBe(1);
  expect(feature(p, dst, Live.Controller)).toBe(0);
  expect(edge(src, dst)).toBe(Relation.SameArena);
  const captive = indices(p, Live.Captive)[0]!,
    upgrade = indices(p, Live.Upgrade)[0]!;
  expect(edge(captive, src) & Relation.CapturedBy).toBeTruthy();
  expect(edge(src, captive) & Relation.CaptorOf).toBeTruthy();
  expect(edge(upgrade, src) & Relation.AttachedTo).toBeTruthy();
  expect(edge(src, upgrade) & Relation.HostOf).toBeTruthy();
  expect(edge(upgrade, captive) & Relation.SameController).toBeTruthy();
  expect(feature(p, src, Live.Bounties)).toBeGreaterThan(0);
});
test('the encoder sees Yoda prevention and spent Base Epic Actions', () => {
  const init = position('prevent-combat-tensor');
  const [a, b] = init.players;
  init.activePlayer = 'bob';
  init.initiative.holder = 'bob';
  a.base.card = 'canto-bight';
  a.resources = resources(3);
  a.ground = [{ card: 'helgait--dooku-was-a-visionary', ref: 'h' }];
  b.ground = [{ card: 'yoda--a-disturbing-puzzle', ref: 'y' }];
  const { state, refs } = scenario(init);
  const blocked = target(attack(state, refs.y!, state.players.alice!.base), refs.h!);
  const { p } = tensor(blocked);
  expect(feature(p, 4, Live.EpicAvailable)).toBe(1);
  const unit = indices(p, Live.OutgoingBlocked)[0]!;
  expect(feature(p, unit, Live.Power)).toBeGreaterThan(0);
  expect(feature(p, unit, Live.Attack)).toBe(0);
  blocked.cards[blocked.players.alice!.base]!.abilityUses['discounted-play'] = 1;
  const spent = tensor(blocked).p;
  expect(feature(spent, 4, Live.EpicUsed)).toBe(1);
  expect(feature(spent, 4, Live.EpicAvailable)).toBe(0);
});
test('every setup pair has two precise hand endpoints and an order-independent selection bag', () => {
  const game = new LocalGame(
    {
      gameId: 'setup-encoder',
      initiativeChooser: 'alice',
      players: [
        { id: 'alice', ...deck },
        { id: 'bob', ...training[1]! },
      ],
    },
    max => max - 1,
  );
  game.submit(choose(game.state, i => i.kind === 'initiative' && i.playerId === 'alice'));
  while (game.state.execution.decision!.kind === 'mulligan')
    game.submit(choose(game.state, i => i.kind === 'mulligan' && !i.take));
  const { p, choices } = tensor(game.state);
  expect(choices.length).toBeGreaterThan(1);
  for (const [i, c] of choices.entries()) {
    expect(c.move.picks.length).toBe(2);
    const src = p.links[2 * i]!,
      dst = p.links[2 * i + 1]!;
    expect(src).not.toBe(dst);
    for (const j of [src, dst]) {
      expect(feature(p, j, Live.Hand)).toBe(1);
      expect(p.picks[i * p.n + j]).toBe(0.5);
    }
  }
});

test('scheduled public effects distinguish a temporary unit and respect incarnation', () => {
  const init = position('temporary');
  init.players[0].ground = [{ card: 'at-st', ref: 'unit' }];
  const { state, refs } = scenario(init);
  const source = state.cards[refs.unit!]!;
  const plain = tensor(state).p;
  state.delayedEffects.push({
    kind: 'regroup-operation',
    id: 'future',
    target: reference(source),
    operation: 'bottom',
    playerId: 'alice',
    source,
    dueRound: state.round,
  });
  const pending = tensor(state).p;
  expect(indices(pending, Live.ScheduledBottom)).toEqual(indices(pending, Live.Ground));
  state.delayedEffects[0]!.target!.incarnation++;
  expect(pack(tensor(state).p).equals(pack(plain))).toBeTrue();
  state.delayedEffects.push(
    {
      kind: 'resources-at-action',
      id: 'payment',
      target: null,
      amount: 2,
      source,
      playerId: 'alice',
      dueRound: state.round + 1,
    },
    {
      kind: 'victory-at-regroup',
      id: 'win',
      arena: 'space',
      target: null,
      source,
      playerId: 'bob',
      dueRound: state.round,
    },
  );
  const global = tensor(state).p.entities;
  expect(global[49]).toBeCloseTo(0.2);
  expect(global[55]).toBe(1);
});

test('different actions on the same unit survive a crowded legal offer', () => {
  const init = position('distinct-actions');
  const [a, b] = init.players;
  a.resources = resources(6);
  a.ground = [{ card: 'crosshair--following-orders', ref: 'crosshair' }, { card: ids.marine }];
  b.ground = [{ card: ids.trooper }, { card: ids.marine }];
  const { state, refs } = scenario(init);
  const { p, choices } = tensor(state);
  const rows = choices.flatMap(({ intent, move }, i) =>
    intent.kind === 'use-ability' && intent.card === refs.crosshair
      ? [
          {
            ordinal: move.option,
            action: p.actions.slice(i * layout.action, (i + 1) * layout.action),
          },
        ]
      : [],
  );
  expect(rows.length).toBe(2);
  expect(rows.every(r => r.ordinal >= 4)).toBeTrue();
  expect(rows[0]!.action).not.toEqual(rows[1]!.action);
});

test('ability slots and effects stay stable when a printed sibling becomes unaffordable', () => {
  const shoot = (mana: number) => {
    const init = position('ability-affordability');
    const [a, b] = init.players;
    a.resources = resources(mana);
    a.ground = [{ card: 'crosshair--following-orders' }];
    b.ground = [{ card: ids.trooper }];
    const { p, choices } = tensor(scenario(init).state);
    const i = choices.findIndex(
      ({ intent }) => intent.kind === 'use-ability' && intent.abilityId === 'shoot',
    );
    expect(i).toBeGreaterThanOrEqual(0);
    return p.actions.slice(i * layout.action, (i + 1) * layout.action);
  };
  expect(shoot(2)).toEqual(shoot(1));
});

test('queued delayed choices retain directed targets and count obligations after a source leaves', () => {
  const init = position('delayed-links');
  init.players[0].ground = [{ card: ids.marine, ref: 'source' }];
  init.players[1].ground = [{ card: ids.trooper, ref: 'target' }];
  const { state, refs } = scenario(init);
  const source = state.cards[refs.source!]!,
    ref = reference(state.cards[refs.target!]!);
  const shared = { id: 'future', target: ref, playerId: 'alice', source, dueRound: state.round };
  for (const [kind, bit] of [
    ['control-at-regroup', Live.ScheduledControl],
    ['control-on-departure', Live.ControlOnDeparture],
    ['rescue-at-regroup', Live.ScheduledRescue],
    ['return-at-regroup', Live.ScheduledReturn],
    ['defeat-at-regroup', Live.ScheduledDefeat],
  ] as const) {
    state.delayedEffects = [{ ...shared, kind }];
    const { p } = tensor(state);
    const src = indices(p, Live.PendingSource)[0]!,
      dst = indices(p, bit)[0]!;
    expect(p.relations[src * p.n + dst]! & Relation.DelayedTarget).toBeTruthy();
    expect(p.relations[dst * p.n + src]! & Relation.DelayedSource).toBeTruthy();
  }
  const delayed = {
    ...shared,
    kind: 'effects-at-regroup' as const,
    target: null,
    effects: [],
    source: { ...source, incarnation: source.incarnation + 1 },
  };
  state.delayedEffects = [delayed, { ...delayed, id: 'later', kind: 'effects-at-action' }];
  state.execution.frames.push({
    kind: 'delayed-batch',
    effects: [{ ...delayed, id: 'again' }],
    playerId: null,
  });
  const { p } = tensor(state);
  expect(indices(p, Live.PendingSource)).toEqual([]);
  expect(p.entities[56]).toBe(1);
  expect(p.entities[57]).toBe(2);
});

test('purged SKY cards determinize cleanly, leave remaining-deck pools and stay invariant to hidden swaps', () => {
  const init = position('purged-sky');
  const [a, b] = init.players;
  a.discard = [{ card: ids.marine, ref: 'ownPurged' }];
  a.deck = [{ card: ids.trooper }, { card: ids.marine }];
  b.discard = [{ card: ids.trooper, ref: 'foePurged' }];
  b.hand = [{ card: ids.marine, ref: 'foeSecret' }];
  b.deck = [{ card: ids.trooper }, { card: ids.marine }];
  const { state, refs } = scenario(init);
  move(state, state.cards[refs.ownPurged!]!, 'purged');
  move(state, state.cards[refs.foePurged!]!, 'purged');
  const listA = {
    leader: state.cards[state.players.alice!.leader]!.cardId,
    base: state.cards[state.players.alice!.base]!.cardId,
    deck: [
      { cardId: ids.marine, quantity: 2 },
      { cardId: ids.trooper, quantity: 1 },
    ],
  };
  const listB = {
    leader: state.cards[state.players.bob!.leader]!.cardId,
    base: state.cards[state.players.bob!.base]!.cardId,
    deck: [
      { cardId: ids.marine, quantity: 2 },
      { cardId: ids.trooper, quantity: 2 },
    ],
  };
  const view = new Projector(state.gameId, { role: 'player', playerId: 'alice' }).project(state);
  const knowledge = new Knowledge({ seat: 'alice', own: listA, openList: listB }, syntheticPrior);
  knowledge.observe(policyView(view));
  const world = determinizeForSeat(state, 'alice', { view, knowledge }, seeded(42));
  expect(world.players.alice!.purged).toHaveLength(1);
  expect(world.players.bob!.purged).toHaveLength(1);
  const ownList = expand(listA);
  const choices = options(state, ctx).map(c => c.move);
  const before = encode(state, 'alice', choices, ownList);
  expect(before.entities.every(Number.isFinite)).toBeTrue();
  // One of the two Battlefield Marines (cost 2) was purged, leaving only 1 Marine + 1 Trooper in deck.
  const alt = structuredClone(state);
  alt.cards[refs.foeSecret!]!.cardId = ids.trooper;
  expect(pack(before).equals(pack(encode(alt, 'alice', choices, ownList)))).toBeTrue();
  // Compare with a copy where Alice's purged card is absent from own.purged to verify remaining-deck subtraction.
  const unpurged = structuredClone(state);
  delete unpurged.players.alice!.purged;
  expect(pack(before).equals(pack(encode(unpurged, 'alice', choices, ownList)))).toBeFalse();
});
