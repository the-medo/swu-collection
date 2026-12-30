import { expect, test } from 'bun:test';
import { cardTraits } from '../engine/attributes.ts';
import { grantedDiscardPlay } from '../engine/play-permissions.ts';
import {
  abilities,
  attack,
  board,
  choose,
  defeat,
  ids,
  play,
  position,
  resources,
  resume,
  scenario,
  stats,
  step,
  target,
} from './early-set-completion-helpers.ts';

test('a damaged unit played by Maz returns to the bottom at regroup without being defeated', () => {
  const p = board('maz-kanata--where-s-my-boyfriend-');
  p.players[0].deck = [{ card: 'artful-pickpocket', ref: 'pick' }, ...resources(8)];
  p.players[1].ground = [{ card: 'c-3po--protocol-droid', ref: 'foe' }];
  const { state, refs } = scenario(p),
    picked = refs.pick!;
  let s = attack(state, refs.card!);
  s = step(s, 'search', [picked]);
  s = step(s, 'play');
  s = step(s, 'pass');
  s = attack(s, picked, refs.foe!);
  expect(s.cards[picked]).toMatchObject({ damage: 1, zone: 'ground' });
  s = step(s, 'pass');
  resume(s, choose(s, 'pass'));
  s = step(s, 'pass');
  while (s.phase === 'regroup')
    s = step(s, s.execution.decision!.kind === 'resource' ? 'resource' : 'delayed');
  expect(s.cards[picked]).toMatchObject({ damage: 0, zone: 'deck' });
  expect(s.players.alice!.deck.at(-1)).toBe(picked);
  expect(
    s.facts.some(f => f.type === 'defeated' && f.cards.some(c => c.instanceId === picked)),
  ).toBeFalse();
});

for (const saber of ['jedi-lightsaber', 'fallen-lightsaber']) {
  test(
    saber + ' grants the attack effect only to a Force unit when Advantage is also attached',
    () => {
      for (const force of [false, true]) {
        const p = position();
        p.players[0].ground = [{ card: force ? 'yoda--old-master' : ids.marine, ref: 'unit' }];
        p.players[1].ground = [
          { card: ids.consular, ref: 'defender' },
          { card: ids.marine, ref: 'nearby' },
        ];
        p.attachments = [
          { card: saber, unit: 'unit' },
          { card: 'advantage', unit: 'unit' },
        ];
        const { state, refs } = scenario(p),
          id = refs.unit!;
        const s = step(state, 'pass');
        expect(cardTraits(s, s.cards[id]!).includes('Force')).toBe(force);
        expect(stats(s, id).power).toBe((force ? 2 : 3) + 4);
        expect(abilities(s, id).triggers?.some(t => t.timing === 'attack') ?? false).toBe(force);
        if (force)
          resume(
            state,
            choose(
              state,
              i => i.kind === 'attack' && i.attacker === id && i.defender === refs.defender,
            ),
          );
        const combat = attack(state, id, refs.defender!);
        expect(combat.cards[id]!.damage).toBe(force && saber === 'jedi-lightsaber' ? 1 : 3);
        expect(combat.cards[refs.nearby!]!.damage).toBe(
          force && saber === 'fallen-lightsaber' ? 1 : 0,
        );
      }
    },
  );
}

test('rescuing a second copy of L3-37 offers both legal uniqueness choices immediately', () => {
  const card = 'l3-37--droid-revolutionary',
    p = board(card, true);
  p.players[1].ground = [{ card: ids.consular, ref: 'guard' }];
  p.captured = [{ card, owner: 'alice', guard: 'guard', ref: 'first' }];
  const { state, refs } = scenario(p);
  const offered = play(state, refs.card!);
  resume(
    offered,
    choose(offered, i => i.kind === 'target' && i.card === refs.first),
  );
  const pending = target(offered, refs.first!);
  expect(pending.execution.decision).toMatchObject({ kind: 'unique', playerId: 'alice' });
  for (const [keep, other] of [
    [refs.card!, refs.first!],
    [refs.first!, refs.card!],
  ] as const) {
    const after = step(pending, i => i.kind === 'keep-unique' && i.card === keep);
    expect(after.cards[keep]!.zone).toBe('ground');
    expect(after.cards[other]!.zone).toBe('discard');
    expect(after.captured).toHaveLength(0);
    expect(after.facts.filter(f => f.type === 'rescued')).toHaveLength(1);
  }
});

test('Salvage pays for its own required play even when Cobb Vanth granted a separate free action', () => {
  const p = board('cobb-vanth--the-marshal');
  p.players[0].hand = [{ card: 'salvage', ref: 'event' }];
  p.players[0].deck = [{ card: ids.fighter, ref: 'ship' }, ...resources(12)];
  const { state, refs } = scenario(p),
    ship = refs.ship!;
  const searched = defeat(state, refs.card!);
  const granted = step(searched, 'search', [ship]);
  expect(grantedDiscardPlay(granted, granted.cards[ship]!, 'alice')?.free).toBeTrue();
  const free = play(granted, ship);
  expect(free.cards[ship]!.resourcesPaid).toBe(0);
  const forced = play(granted, refs.event!);
  expect(forced.execution.decision!.options.map(o => o.intent)).toEqual([
    { kind: 'play', card: ship },
  ]);
  resume(forced, choose(forced, 'play'));
  const paid = step(forced, 'play');
  const fact = paid.facts.find(f => f.type === 'played' && f.cards[0]?.instanceId === ship);
  expect(fact?.amount).toBe(3);
  expect(paid.cards[ship]!.zone).toBe('discard');
  expect(grantedDiscardPlay(paid, paid.cards[ship]!, 'alice')).toBeUndefined();
});

test('a different discount can replay a returned enemy-controlled AT-Hauler without inheriting the free action', () => {
  const p = position();
  p.players[0].resources = resources(14);
  p.players[0].space = [{ card: 'stolen-at-hauler', controller: 'bob', ref: 'ship' }];
  p.players[0].hand = [{ card: 'nightbrother--maul-s-gauntlet', ref: 'night' }];
  const { state, refs } = scenario(p),
    ship = refs.ship!;
  const grant = defeat(state, ship);
  const free = play(grant, ship);
  expect(free.cards[ship]).toMatchObject({
    zone: 'space',
    controller: 'alice',
    resourcesPaid: 0,
    exhausted: true,
  });
  const offered = play(grant, refs.night!);
  resume(
    offered,
    choose(offered, i => i.kind === 'play' && i.card === ship),
  );
  const nested = play(offered, ship);
  expect(nested.cards[ship]).toMatchObject({
    zone: 'space',
    controller: 'alice',
    resourcesPaid: 2,
    exhausted: false,
  });
  expect(nested.delayedEffects.some(e => e.target?.instanceId === ship)).toBeTrue();
});
