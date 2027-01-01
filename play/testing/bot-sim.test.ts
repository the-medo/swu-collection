import { expect, test } from 'bun:test';
import { advance, createGame } from '../engine/advance.ts';
import { attachedUpgrades, unitStats } from '../engine/attachments.ts';
import { abilityOrigins, effectiveAbilities } from '../engine/effective-abilities.ts';
import { boardAndDiscard, inPlayCards, currentQueries, withQueries } from '../engine/queries.ts';
import { fact, move } from '../engine/state.ts';
import { simulate, simulationCopy, simStep, randomInput, forcedInput } from '../bot/sim.ts';
import { parity } from '../bot/parity.ts';
import { seeded } from '../bot/random.ts';
import { choose, config, ids, position } from './helpers.ts';
import { scenario } from './scenario.ts';

test('board order survives building the first deployed leader before the second seat exists', () => {
  const p = position();
  p.players[0].leader.deployedAs = 'unit';
  p.players[0].force = true;
  p.players[1].credits = ['credit'];
  const { state } = scenario(p);
  expect(inPlayCards(state)).toEqual(
    Object.values(state.cards).filter(c => ['base', 'ground', 'space'].includes(c.zone)),
  );
});

test('base attachments and discard-active cards retain registry order through zone changes', () => {
  const p = position('base-order');
  p.players[0].base.ref = 'base';
  p.players[0].ground = [{ card: ids.marine, ref: 'marine' }];
  p.players[1].discard = [{ card: ids.fighter, ref: 'discarded' }];
  p.attachments = [{ card: 'alliance-shield-generator', unit: 'base', ref: 'shield' }];
  const { state, refs } = scenario(p);
  const check = () =>
    withQueries(state, () => {
      const all = Object.values(state.cards);
      const active = ['base', 'space', 'ground'];
      expect(inPlayCards(state)).toEqual(all.filter(c => active.includes(c.zone)));
      expect(boardAndDiscard(state)).toEqual(
        all.filter(c => active.includes(c.zone) || c.zone === 'discard'),
      );
      expect(attachedUpgrades(state, state.cards[refs.base!]!).map(c => c.instanceId)).toEqual([
        refs.shield!,
      ]);
    });
  check();
  // JSONB may return the registry in a different order than construction.
  state.cards = Object.fromEntries(Object.entries(state.cards).reverse());
  check();
  move(state, state.cards[refs.discarded!]!, 'space');
  move(state, state.cards[refs.marine!]!, 'discard');
  check();
});

test('branching leaves authoritative inputs intact, including grants, history and physical copies', () => {
  const p = position();
  p.players[0].ground = [{ card: ids.marine, ref: 'unit' }];
  p.attachments = [{ unit: 'unit', card: 'experience' }];
  const { state, refs } = scenario(p);
  const old = structuredClone(state);
  const input = choose(state, 'attack');
  if (input.type !== 'decision') throw new Error('Expected decision');
  const next = simStep(state, input);
  const live = advance(state, input).state;
  expect(next).toEqual({ ...live, facts: [] });
  expect(live.facts.length).toBeGreaterThan(0);
  next.cards[refs.unit!]!.abilityUses.test = 1;
  next.players.alice!.deck.reverse();
  expect(state).toEqual(old);
  expect(() => simStep(next, input)).toThrow();
  state.cards[refs.unit!]!.exhausted = true;
  expect(() => advance(state, input)).toThrow();
});

test('read scopes distinguish cycle guards, leave snapshots intact and expire on error or mutation', () => {
  const p = position();
  p.players[0].ground = [
    { card: 'oppo-rancisis--ancient-councilor', ref: 'oppo' },
    { card: 'tusken-tracker', ref: 'raid' },
  ];
  p.attachments = [{ card: 'experience', ref: 'token', unit: 'oppo' }];
  const { state, refs } = scenario(p);
  const card = state.cards[refs.oppo!]!;
  const origins = abilityOrigins(state, card);
  const before = unitStats(state, card);
  expect(() =>
    withQueries(state, () => {
      expect(effectiveAbilities(state, card).raid).toBe(2);
      const guard = new Set([
        'keyword-sharing:' + card.instanceId + ':' + card.incarnation + ':self',
      ]);
      expect(effectiveAbilities(state, card, guard).raid).toBe(0);
      expect(attachedUpgrades(state, card)).toHaveLength(1);
      expect(inPlayCards(state)).toEqual(
        Object.values(state.cards).filter(c => ['base', 'ground', 'space'].includes(c.zone)),
      );
      throw new Error('abort query');
    }),
  ).toThrow('abort query');
  expect(currentQueries(state)).toBeUndefined();
  move(state, state.cards[refs.token!]!, 'set-aside');
  move(state, state.cards[refs.raid!]!, 'discard');
  card.abilityUses.test = 1;
  expect(origins[0]!.card.abilityUses).toEqual({});
  withQueries(state, () => {
    expect(effectiveAbilities(state, card).raid).toBe(0);
    expect(unitStats(state, card).hp).toBe(before.hp - 1);
    expect(attachedUpgrades(state, card)).toHaveLength(0);
  });
});

test('simulation drains injected random requests but stops for nontrivial selections', () => {
  const start = createGame(config());
  const rng = seeded(246);
  let state = simulate(start, randomInput(start, rng), rng);
  while (state.execution.decision!.kind !== 'resource') {
    const d = state.execution.decision!;
    const input = choose(state, d.kind === 'initiative' ? 'initiative' : 'mulligan');
    if (input.type !== 'decision') throw new Error('Expected decision');
    state = simulate(state, input, rng);
  }
  expect(state.execution.decision!.options).toHaveLength(1);
  expect(forcedInput(state)).toBeUndefined();
  expect(state.execution.decision!.selection!.min).toBe(2);
});

test('an authoritative mid-payment branch drops the nested journal and cancels exactly', () => {
  const p = position('mid-exploit');
  p.players[0].leader = { card: 'count-dooku--face-of-the-confederacy' };
  p.players[0].ground = [{ card: 'battle-droid' }];
  p.players[0].resources = Array.from({ length: 6 }, () => ({ card: ids.marine }));
  p.players[0].hand = [{ card: 'hailfire-tank' }];
  const { state } = scenario(p);
  fact(state, 'revealed', 'alice', [state.cards[state.players.alice!.hand[0]!]!], 1, ['alice']);
  const pending = advance(state, choose(state, 'play')).state;
  const branch = simulationCopy(pending);
  expect(branch.facts).toEqual([]);
  expect(JSON.parse(branch.playPayment!.rollback).facts).toEqual([]);
  expect(JSON.parse(pending.playPayment!.rollback).facts).toEqual(state.facts);
  const cancel = choose(pending, 'accept-effect');
  if (cancel.type !== 'decision') throw new Error('Missing Exploit choice');
  const authority = advance(pending, cancel).state;
  expect(authority.playPayment).toBeNull();
  expect(simStep(branch, cancel)).toEqual({ ...authority, facts: [] });
});

test('local tournament games match the speculative runner at every player choice', () => {
  expect(parity(2).mismatches).toBe(0);
}, 30000);
