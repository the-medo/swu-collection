import { expect, test } from 'bun:test';
import { playCost } from '../engine/state.ts';
import {
  abilities,
  attack,
  board,
  choose,
  damage,
  ids,
  play,
  resources,
  resume,
  scenario,
  stats,
  step,
  target,
  targets,
  tokens,
  use,
} from './early-set-completion-helpers.ts';
import type { GameState } from '../engine/model.ts';
import { Projector } from '../projection/projector.ts';

const maul = 'maul--one-last-lesson',
  chewy = 'chewbacca--cool-backpack';
const select = (s: GameState, ...cards: string[]) => step(s, 'accept-effect', cards);
function fixture(event: string) {
  const p = board(event);
  p.players[0].ground = [{ card: ids.consular, ref: 'ally' }];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  p.players[1].space = [{ card: ids.fighter, ref: 'vehicle' }];
  return p;
}
function begin(event: string) {
  const { state, refs: r } = scenario(fixture(event));
  return { s: play(state, r.card!), r };
}
// V8 §§6.3 and 7.7. Each optional attack ends before the next selection.
// Protection from incoming combat never prevents damage dealt by the attacker.
test('Brothers can stop after zero or one and permits two different unique attackers', () => {
  const p = fixture('brothers');
  p.players[0].ground!.push({ card: maul, ref: 'maul' }, { card: chewy, ref: 'chewy' });
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(targets(s).sort()).toEqual([r.maul!, r.chewy!].sort());
  expect(step(s, 'decline-effect').execution.decision!.kind).toBe('action');
  const second = attack(target(s, r.maul!), r.maul!, r.enemy!);
  expect(second.cards[r.enemy!]!.damage).toBe(5);
  expect(second.cards[r.maul!]!.damage).toBe(0);
  expect(targets(second)).toEqual([r.chewy!]);
  expect(damage(step(second, 'decline-effect'))).toBe(0);
  resume(
    second,
    choose(second, i => i.kind === 'target' && i.card === r.chewy),
  );
  const done = attack(target(second, r.chewy!), r.chewy!);
  expect(damage(done)).toBe(4);
  expect(done.lastingEffects).toHaveLength(0);
});
test('Evade Arrest admits only non-unique units, with zero and multiple targets', () => {
  const p = fixture('evade-arrest');
  p.players[0].ground!.push({ card: maul, ref: 'unique' });
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.execution.decision!.selection!.cards).not.toContain(r.unique!);
  expect(select(s).cards[r.ally!]!.exhausted).toBe(false);
  const done = select(s, r.ally!, r.vehicle!);
  expect(done.cards[r.ally!]!.exhausted).toBe(true);
  expect(done.cards[r.vehicle!]!.exhausted).toBe(true);
  expect(done.cards[r.enemy!]!.exhausted).toBe(false);
});
test('Galactic Escalation resources each existing deck top exhausted, without fatigue', () => {
  const p = fixture('galactic-escalation');
  p.players[1].deck = [];
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.cards[state.players.alice!.deck[0]!]!).toMatchObject({
    zone: 'resources',
    exhausted: true,
  });
  expect(damage(s)).toBe(0);
  const both = begin('galactic-escalation').s;
  expect(both.players.bob!.resources).toHaveLength(1);
  expect(both.cards[both.players.bob!.resources[0]!]!.exhausted).toBe(true);
});
test('Kouhun Assassination leaves the discard to the opponent, then the non-Vehicle choice to the event player', () => {
  const p = fixture('kouhun-assassination');
  p.players[1].hand = [
    { card: ids.marine, ref: 'discard' },
    { card: ids.fighter, ref: 'kept' },
  ];
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.execution.decision!.playerId).toBe('bob');
  const viewer = new Projector(s.gameId, { role: 'player', playerId: 'alice' });
  // Even while making the opponent's choice, the private options have no public face.
  expect(viewer.project(s).decision).toBeNull();
  const changed = structuredClone(s);
  changed.cards[r.kept!]!.cardId = ids.trooper;
  expect(viewer.project(changed)).toEqual(viewer.project(s));
  expect(select(s).execution.decision!.kind).toBe('action');
  resume(s, choose(s, 'accept-effect', [r.discard!]));
  const selected = select(s, r.discard!);
  expect(selected.execution.decision!.playerId).toBe('alice');
  expect(targets(selected)).not.toContain(r.vehicle!);
  expect(target(selected, r.enemy!).cards[r.enemy!]!.zone).toBe('discard');
});
test('Mislead chooses independent Shield and power recipients', () => {
  const { s, r } = begin('mislead');
  const done = target(target(s, r.ally!), r.enemy!);
  expect(tokens(done, r.ally!, 'shield')).toBe(1);
  expect(stats(done, r.enemy!).power).toBe(0);
});
test('Arms Deal draws for both players and handles simultaneous empty decks', () => {
  const { s } = begin('arms-deal');
  for (const player of s.seats) expect(s.players[player]!.hand).toHaveLength(2);
  const p = fixture('arms-deal');
  for (const player of p.players) {
    player.deck = [];
    player.base.damage = 26;
  }
  const g = scenario(p);
  expect(play(g.state, g.refs.card!).result?.winner).toBeNull();
});
test('Black Sun counts surviving damaged enemies after damage, while the Pykes count friendly Experience only', () => {
  const p = fixture('backed-by-black-sun');
  p.players[1].ground!.push({ card: ids.marine, ref: 'wounded', damage: 1 });
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(targets(s)).not.toContain(r.ally!);
  const hit = target(target(s, r.enemy!), r.ally!);
  expect(hit.cards[r.ally!]!.damage).toBe(2);
  const killed = target(target(s, r.vehicle!), r.ally!);
  expect(killed.cards[r.ally!]!.damage).toBe(1);
  const q = fixture('backed-by-the-pykes');
  q.attachments = [
    { card: 'experience', unit: 'ally' },
    { card: 'shield', unit: 'ally' },
    { card: 'experience', unit: 'enemy' },
  ];
  const g = scenario(q);
  const after = target(play(g.state, g.refs.card!), g.refs.ally!);
  expect(target(after, g.refs.enemy!).cards[g.refs.enemy!]!.damage).toBe(2);
  expect(step(after, 'decline-effect').cards[g.refs.enemy!]!.damage).toBe(0);
});
test('Chaotic Diversion restricts only a successfully readied enemy and always shields a friendly unit', () => {
  for (const exhausted of [true, false]) {
    const p = fixture('chaotic-diversion');
    p.players[1].ground![0]!.exhausted = exhausted;
    const { state, refs: r } = scenario(p);
    const done = target(target(play(state, r.card!), r.enemy!), r.ally!);
    expect(done.cards[r.enemy!]!.exhausted).toBe(false);
    expect(tokens(done, r.ally!, 'shield')).toBe(1);
    expect(
      done.execution.decision!.options.some(
        ({ intent: i }) => i.kind === 'attack' && i.attacker === r.enemy,
      ),
    ).toBe(!exhausted);
  }
});
test('Encircle reduces the price for each friendly unit and captures only in the chosen arena', () => {
  const p = fixture('encircle');
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const without = scenario(board('encircle'));
  expect(playCost(state, state.cards[r.card!]!)).toBe(
    playCost(without.state, without.state.cards[without.refs.card!]!) - 1,
  );
  const selected = target(play(state, r.card!), r.ally!);
  expect(targets(selected)).toEqual([r.enemy!]);
  const done = target(selected, r.enemy!);
  expect(done.cards[r.enemy!]!.capturedBy?.instanceId).toBe(r.ally!);
});
test('Fearless Attack counts enemy units in both arenas, and Fervor can choose two different units', () => {
  const { s, r } = begin('fearless-attack');
  const hit = attack(target(s, r.ally!), r.ally!);
  expect(damage(hit)).toBe(5);
  const p = fixture('fervor');
  p.players[0].ground![0]!.exhausted = true;
  const g = scenario(p);
  const next = target(target(play(g.state, g.refs.card!), g.refs.ally!), g.refs.enemy!);
  expect(next.cards[g.refs.ally!]!.exhausted).toBe(false);
  expect(next.cards[g.refs.enemy!]!.damage).toBe(3);
});
test('Mechanize and Reckless Landing bind the exact nested play, with different costs, zones and follow-ups', () => {
  const p = board('mechanize');
  p.players[0].discard = [
    { card: ids.consular, ref: 'unit' },
    { card: ids.fighter, ref: 'ship' },
  ];
  const g = scenario(p);
  const s = play(g.state, g.refs.card!);
  expect(() => play(s, g.refs.ship!)).toThrow();
  const done = play(s, g.refs.unit!);
  expect(tokens(done, g.refs.unit!)).toBe(1);
  expect(done.cards[g.refs.unit!]!.resourcesPaid).toBe(
    playCost(g.state, g.state.cards[g.refs.unit!]!),
  );
  const q = board('reckless-landing');
  q.players[0].hand!.push({ card: ids.consular, ref: 'one' }, { card: ids.consular, ref: 'two' });
  const h = scenario(q);
  const landed = play(play(h.state, h.refs.card!), h.refs.one!);
  expect(landed.cards[h.refs.one!]!.resourcesPaid).toBe(
    playCost(h.state, h.state.cards[h.refs.one!]!) - 4,
  );
  expect(landed.cards[h.refs.one!]!.damage).toBe(4);
  expect(landed.cards[h.refs.two!]!.damage).toBe(0);
});
test('Remove the Chip readies the surviving Clone only and Vanquish spares space and friendlies', () => {
  const p = fixture('remove-the-chip');
  p.players[0].ground!.push({ card: '501st-veteran', exhausted: true, ref: 'clone' });
  p.players[1].ground![0]!.exhausted = true;
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(target(s, r.clone!).cards[r.clone!]!).toMatchObject({ exhausted: false, damage: 2 });
  expect(target(s, r.enemy!).cards[r.enemy!]!).toMatchObject({ exhausted: true, damage: 2 });
  const v = begin('vanquish-the-legion');
  expect(stats(v.s, v.r.ally!).hp).toBe(7);
  expect(stats(v.s, v.r.enemy!).hp).toBe(5);
  expect(stats(v.s, v.r.vehicle!).hp).toBe(1);
});
test('Reveal Intentions reveals both hands, then each player discards from the other hand before the draw', () => {
  const p = board('reveal-intentions');
  p.players[0].hand!.push({ card: ids.marine, ref: 'one' }, { card: ids.marine, ref: 'two' });
  p.players[1].hand = [{ card: ids.fighter, ref: 'other' }];
  const { state, refs: r } = scenario(p);
  const first = play(state, r.card!);
  expect(first.execution.decision!.playerId).toBe('alice');
  expect(first.execution.decision!.selection!.cards).toEqual([r.other!]);
  const second = select(first, r.other!);
  expect(second.execution.decision!.playerId).toBe('bob');
  expect(second.players.bob!.hand).toHaveLength(0);
  resume(second, choose(second, 'accept-effect', [r.two!]));
  const done = select(second, r.two!);
  expect(done.players.alice!.hand).toContain(r.one!);
  expect(done.players.alice!.hand).toHaveLength(2);
  expect(done.players.bob!.hand).toHaveLength(1);
  expect(done.players.alice!.discard).toContain(r.two!);
  expect(done.facts.filter(f => f.type === 'discarded').map(f => f.actor)).toEqual([
    'alice',
    'bob',
  ]);
});
test('Secret Marriage can Plot and draws only once when an enemy gains a Shield', () => {
  const p = fixture('secret-marriage');
  p.players[1].ground!.push({ card: ids.marine, ref: 'two' });
  p.players[0].resources!.push(p.players[0].hand!.pop()!);
  const { state, refs: r } = scenario(p);
  const offered = use(state, state.players.alice!.leader, 'deploy');
  const s = play(select(offered, r.card!), r.card!);
  expect(s.execution.decision!.selection!.cards).not.toContain(r.vehicle!);
  expect(select(s, r.ally!).players.alice!.hand).toHaveLength(0);
  const done = select(s, r.enemy!, r.two!);
  expect(done.players.alice!.hand).toHaveLength(1);
  for (const id of [r.enemy!, r.two!]) expect(tokens(done, id, 'shield')).toBe(1);
  expect(done.cards[state.players.alice!.deck[0]!]!.zone).toBe('resources');
});
test.each(['take-charge', 'secret-marriage'])(
  '%s groups token recipients before Jerjerrod replaces creation',
  id => {
    const p = fixture(id);
    p.players[0].ground!.push({
      card: 'moff-jerjerrod--we-shall-redouble-our-efforts',
      ref: 'moff',
    });
    const { state, refs: r } = scenario(p);
    const choice = select(play(state, r.card!), r.ally!, r.enemy!);
    expect(choice.execution.decision!.kind).toBe('replacement');
    const done = target(choice, r.moff!);
    for (const unit of [r.ally!, r.enemy!])
      expect(tokens(done, unit, id === 'take-charge' ? 'experience' : 'shield')).toBe(2);
    expect(done.players.alice!.hand).toHaveLength(id === 'take-charge' ? 0 : 1);
  },
);
test.each(['take-action', 'take-cover', 'take-charge', 'take-aim'])(
  '%s reduces its cost for a friendly deployed leader only',
  id => {
    const p = fixture(id);
    p.players[1].leader.deployedAs = 'unit';
    const a = scenario(p);
    p.players[0].leader.deployedAs = 'unit';
    const b = scenario(p);
    expect(
      playCost(a.state, a.state.cards[a.refs.card!]!) -
        playCost(b.state, b.state.cards[b.refs.card!]!),
    ).toBe(1);
  },
);
test('Take Action, Charge, Cover and Aim apply their independent instructions', () => {
  const a = begin('take-action');
  expect(target(a.s, a.r.enemy!).cards[a.r.enemy!]!.damage).toBe(3);
  const b = begin('take-charge');
  const all = select(b.s, b.r.ally!, b.r.enemy!, b.r.vehicle!);
  for (const id of [b.r.ally!, b.r.enemy!, b.r.vehicle!]) expect(tokens(all, id)).toBe(1);
  const p = fixture('take-cover');
  p.players[0].ground![0]!.damage = 4;
  const { state, refs: r } = scenario(p);
  const heal = target(play(state, r.card!), r.ally!);
  expect(heal.execution.decision!.selection!.max).toBe(3);
  const done = select(heal, r.ally!, r.ally!);
  expect(done.cards[r.ally!]!.damage).toBe(2);
  expect(tokens(done, r.ally!, 'shield')).toBe(1);
  const q = fixture('take-aim');
  q.players[1].ground![0]!.card = 'arena-reek--lumbering-beast';
  const g = scenario(q);
  const hit = attack(target(play(g.state, g.refs.card!), g.refs.ally!), g.refs.ally!);
  expect(damage(hit)).toBe(5);
  expect(abilities(hit, g.refs.ally!).keywords).not.toContain('Saboteur');
});
test('Urgent Mission takes the damage before drawing', () => {
  const { s } = begin('urgent-mission');
  expect(damage(s, 'alice')).toBe(2);
  expect(s.players.alice!.hand).toHaveLength(2);
  const p = fixture('urgent-mission');
  p.players[0].base.damage = 28;
  const g = scenario(p);
  const dead = play(g.state, g.refs.card!);
  expect(dead.result?.winner).toBe('bob');
  expect(dead.players.alice!.hand).toHaveLength(0);
});
