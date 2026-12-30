import { expect, test } from 'bun:test';
import { decodeState, encodeState } from '../engine/checkpoint.ts';
import { modifyUnit } from '../engine/lasting.ts';
import {
  attack,
  choose,
  ids,
  play,
  position,
  resume,
  scenario,
  stats,
  step,
  target,
} from './early-set-completion-helpers.ts';

for (const boundary of ['action', 'regroup', 'round'] as const) {
  test(
    'a defeat while ending ' + boundary + ' resolves its new phase effect before advancing',
    () => {
      const phase = boundary === 'round' ? 'regroup' : boundary;
      const p = position();
      p.players[0].force = true;
      p.players[0].ground = [{ card: 'karis--we-don-t-like-strangers', ref: 'karis' }];
      p.players[1].ground = [
        { card: ids.consular, ref: 'large' },
        { card: ids.trooper, ref: 'small' },
      ];
      const { state, refs } = scenario(p);
      let s = phase === 'action' ? state : step(step(state, 'pass'), 'pass');
      const karis = s.cards[refs.karis!]!;
      modifyUnit(s, karis, karis, {
        kind: 'modify',
        power: 2,
        hp: 2,
        duration: boundary === 'round' ? 'round' : 'phase',
      });
      karis.damage = 4;
      const end = phase === 'action' ? 'pass' : 'resource';
      s = step(step(s, end), end);
      expect(s.phase).toBe(phase);
      expect(s.cards[refs.karis!]!.zone).toBe('discard');
      const pay = step(s, 'accept-effect');
      const after = target(pay, refs.large!);
      expect(after.phase).toBe(phase === 'action' ? 'regroup' : 'action');
      expect(after.lastingEffects.some(e => e.expires.kind === 'phase')).toBeFalse();
      expect(stats(after, refs.large!).hp).toBe(7);
      resume(
        pay,
        choose(pay, i => i.kind === 'target' && i.card === refs.large),
      );
      // The effect must still apply before it expires.
      expect(target(pay, refs.small!).cards[refs.small!]!.zone).toBe('discard');
    },
  );
}

test('a late attack from a collected bounty cannot leave phase triggers in a regroup checkpoint', () => {
  const p = position();
  p.players[0].space = [{ card: 'qui-gon-jinn-s-aethersprite--guided-by-the-force', ref: 'ship' }];
  p.players[1].ground = [{ card: 'fleet-lieutenant', ref: 'unit' }];
  p.attachments = [{ card: 'unrefusable-offer', unit: 'unit', owner: 'alice' }];
  const { state, refs } = scenario(p);
  const lieutenant = state.cards[refs.unit!]!;
  modifyUnit(state, lieutenant, lieutenant, { kind: 'modify', power: 1, hp: 1, duration: 'phase' });
  lieutenant.damage = 3;
  const collect = step(step(step(state, 'pass'), 'pass'), 'accept-effect');
  const pending = target(play(collect, refs.unit!), refs.ship!);
  const regroup = attack(pending, refs.ship!);
  expect(regroup.phase).toBe('regroup');
  expect(
    regroup.facts.some(f => f.type === 'delayed-scheduled' && f.cards[0]?.instanceId === refs.ship),
  ).toBeTrue();
  expect(decodeState(encodeState(regroup))).toEqual(regroup);
  expect(regroup.phaseTriggers).toEqual([]);
  resume(pending, choose(pending, 'attack'));
});

test('a late Kazuda attack cannot carry a second round modifier into the next round', () => {
  const p = position();
  p.players[0].leader = {
    card: 'kazuda-xiono--best-pilot-in-the-galaxy',
    ref: 'kaz',
    deployedAs: 'unit',
    abilityUses: { deploy: 1 },
  };
  p.players[0].ground = [{ card: 'supreme-leader-snoke--shadow-ruler', ref: 'snoke' }];
  p.players[1].ground = [{ card: 'fleet-lieutenant', ref: 'unit' }];
  p.attachments = [{ card: 'unrefusable-offer', unit: 'unit', owner: 'alice' }];
  const { state, refs } = scenario(p);
  const silence = step(attack(state, refs.kaz!), 'accept-effect', [refs.snoke!]);
  silence.cards[refs.unit!]!.damage = 1;
  const regroup = step(step(silence, 'pass'), 'pass');
  expect(regroup.lastingEffects.map(e => e.expires.kind)).toEqual(['round']);
  expect(regroup.cards[refs.unit!]!.zone).toBe('ground');
  const offer = step(step(regroup, 'resource'), 'resource');
  expect(offer.cards[refs.unit!]!.zone).toBe('discard');
  const replayed = play(step(offer, 'accept-effect'), refs.unit!);
  const again = attack(target(replayed, refs.kaz!), refs.kaz!);
  expect(again.phase).toBe('regroup');
  const next = step(again, 'accept-effect', [refs.snoke!]);
  expect(next.round).toBe(state.round + 1);
  expect(next.lastingEffects).toEqual([]);
  expect(decodeState(encodeState(next))).toEqual(next);
  resume(again, choose(again, 'accept-effect', [refs.snoke!]));
});
