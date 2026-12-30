import { expect, test } from 'bun:test';
import { cardTraits } from '../engine/attributes.ts';
import { canAttach } from '../engine/attachments.ts';
import { playCost } from '../engine/state.ts';
import {
  abilities,
  attack,
  blank,
  board,
  choose,
  damage,
  defeat,
  effects,
  ids,
  play,
  resume,
  scenario,
  stats,
  step,
  target,
  targets,
  tokens,
} from './early-set-completion-helpers.ts';
const sabers = 'ahsoka-s-lightsabers--don-t-hurt-them';
const dark = 'the-darksaber--only-the-strongest-shall-rule';
const blasters = 'rex-s-dc-17s--this-ship-is-going-down';
const sith = 'sith-traditions';

// V8 §3.6. Test the direct attachment rule separately from text gained by
// the holder, including a holder whose abilities have been lost.
test.each([sabers, dark, blasters, sith])('%s cannot attach to a Vehicle', id => {
  const p = board(id);
  p.players[0].ground = [{ card: ids.marine, ref: 'unit' }];
  p.players[1].space = [{ card: ids.fighter, ref: 'vehicle' }];
  const { state: s, refs: r } = scenario(p);
  expect(canAttach(s, s.cards[r.card!]!, s.cards[r.vehicle!]!)).toBe(false);
  expect(canAttach(s, s.cards[r.card!]!, s.cards[r.unit!]!)).toBe(true);
});
test('Champion has static stats and Underestimated accepts cost four, never five', () => {
  const p = board('underestimated');
  p.players[0].ground = [
    { card: ids.consular, ref: 'fits' },
    { card: 'general-grievous--crush-them-', ref: 'large' },
  ];
  p.players[0].hand!.push({ card: 'champion', ref: 'stat' });
  const { state: s, refs: r } = scenario(p);
  expect(canAttach(s, s.cards[r.card!]!, s.cards[r.fits!]!)).toBe(true);
  expect(canAttach(s, s.cards[r.card!]!, s.cards[r.large!]!)).toBe(false);
  const upgraded = step(s, i => i.kind === 'play' && i.card === r.stat && i.target === r.fits);
  expect(stats(upgraded, r.fits!)).toMatchObject({ power: 7, hp: 11 });
});
test('The Darksaber counts distinct active keyword names, including its own grant', () => {
  for (const card of ['gar-saxon--sundari-pillager', 'bo-katan-kryze--the-lawless']) {
    const p = board(dark);
    p.players[0].ground = [{ card: ids.consular, ref: 'host', exhausted: true }, { card }];
    const { state, refs: r } = scenario(p);
    const s = step(state, i => i.kind === 'play' && i.card === r.card && i.target === r.host);
    expect(abilities(s, r.host!).keywords).toContain('Sentinel');
    expect(s.cards[r.host!]!.exhausted).toBe(card.startsWith('bo-'));
  }
});
test('Fiery Alliance can hurt another friendly unit and let it attack, or decline both', () => {
  const p = board('fiery-alliance');
  p.players[0].ground = [
    { card: ids.marine, ref: 'host' },
    { card: ids.consular, ref: 'ally' },
  ];
  const { state, refs: r } = scenario(p);
  const s = step(state, i => i.kind === 'play' && i.target === r.host);
  expect(targets(s)).toEqual([r.ally!]);
  expect(step(s, 'decline-effect').cards[r.ally!]!.damage).toBe(0);
  const hit = attack(target(s, r.ally!), r.ally!);
  expect(hit.cards[r.ally!]!.damage).toBe(1);
  expect(damage(hit)).toBe(3);
});
test('Abandoned the Order removes Jedi independently of host abilities and optionally returns a non-leader', () => {
  const p = board('abandoned-the-order');
  p.players[0].ground = [{ card: 'luke-skywalker--jedi-knight', ref: 'host' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'foe' }];
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const before = abilities(state, r.host!).restore!;
  const s = step(state, i => i.kind === 'play' && i.target === r.host);
  expect(targets(s)).not.toContain(state.players.bob!.leader);
  const done = target(s, r.foe!);
  expect(done.players.bob!.hand).toEqual([r.foe!]);
  expect(cardTraits(done, done.cards[r.host!]!)).not.toContain('Jedi');
  expect(abilities(done, r.host!).restore).toBe(before + 1);
  blank(done, r.host!);
  expect(abilities(done, r.host!).restore).toBe(0);
  expect(cardTraits(done, done.cards[r.host!]!)).not.toContain('Jedi');
});
test('Sith Traditions gives the holder Experience before combat and another recipient Experience on defeat', () => {
  const p = board(ids.marine);
  p.players[0].ground!.push({ card: ids.marine, ref: 'other' });
  p.attachments = [{ card: sith, unit: 'card' }];
  const { state, refs: r } = scenario(p);
  const s = attack(state, r.card!);
  expect(damage(s)).toBe(5);
  expect(tokens(s, r.card!)).toBe(1);
  const death = defeat(s, r.card!);
  expect(targets(death)).toEqual([r.other!]);
  expect(tokens(target(death, r.other!), r.other!)).toBe(1);
});
test('Rex’s blasters respond only to actual enemy readiness once per round', () => {
  const p = board(ids.marine);
  p.players[0].ground![0]!.exhausted = true;
  p.players[1].ground = [{ card: ids.consular, ref: 'foe', exhausted: true }];
  p.attachments = [{ card: blasters, unit: 'card' }];
  const { state, refs: r } = scenario(p);
  const first = effects(state, [{ kind: 'ready-units', filter: { controller: 'enemy' } }]);
  expect(first.cards[r.card!]!.exhausted).toBe(false);
  const second = effects(first, [
    { kind: 'exhaust-units', filter: {} },
    { kind: 'ready-units', filter: { controller: 'enemy' } },
  ]);
  expect(second.cards[r.card!]!.exhausted).toBe(true);
  const ignored = structuredClone(state);
  blank(ignored, r.card!);
  expect(
    effects(ignored, [{ kind: 'ready-units', filter: { controller: 'enemy' } }]).cards[r.card!]!
      .exhausted,
  ).toBe(true);
});
test('Ahsoka’s Lightsabers grant the next-event discount only after shielding an enemy', () => {
  const p = board(ids.marine);
  p.players[0].hand = [
    { card: 'open-fire', ref: 'event' },
    { card: 'open-fire', ref: 'second' },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'foe' }];
  p.attachments = [{ card: sabers, unit: 'card' }];
  const { state, refs: r } = scenario(p);
  const initial = playCost(state, state.cards[r.event!]!);
  for (const s of [attack(state, r.card!), defeat(state, r.card!)]) {
    expect(targets(s)).toEqual([r.foe!]);
    expect(step(s, 'decline-effect').playModifiers).toHaveLength(0);
    resume(
      s,
      choose(s, i => i.kind === 'target' && i.card === r.foe),
    );
    const accepted = target(s, r.foe!);
    expect(tokens(accepted, r.foe!, 'shield')).toBe(1);
    expect(playCost(accepted, accepted.cards[r.event!]!)).toBe(initial - 2);
    const turn = accepted.activePlayer === 'alice' ? accepted : step(accepted, 'pass');
    const used = target(play(turn, r.event!), r.foe!);
    expect(playCost(used, used.cards[r.second!]!)).toBe(initial);
  }
});
