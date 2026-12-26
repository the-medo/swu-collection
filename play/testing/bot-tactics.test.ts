import { expect, test } from 'bun:test';
import {
  ids,
  resources,
  position,
  scenario,
  attack,
  step,
  target,
  play,
  use,
} from './ic27-helpers.ts';
import { attacks, damage, tokens } from './early-set-completion-helpers.ts';

test('Ambush and Overwhelm clear Sentinel and open a lethal attack', () => {
  const p = position();
  p.players[0].resources = resources(8);
  p.players[0].hand = [{ card: 'mercenary-company', ref: 'company' }];
  p.players[0].ground = [{ card: ids.marine, ref: 'marine' }];
  p.players[1].base.damage = 25;
  p.players[1].ground = [{ card: 'cell-block-guard', ref: 'guard' }];
  const { state, refs } = scenario(p);
  expect(attacks(state)).not.toContain(state.players.bob!.base);
  const after = target(play(state, refs.company!), refs.guard!);
  expect(damage(after)).toBe(27);
  expect(after.cards[refs.guard!]!.zone).toBe('discard');
  expect(attack(step(after, 'pass'), refs.marine!).result?.winner).toBe('alice');
});

test('Saboteur can bypass Sentinel or break its Shield, with Raid applied only to the attacker', () => {
  const p = position();
  p.players[0].ground = [
    { card: 'rogue-operative', ref: 'op' },
    { card: ids.marine, ref: 'marine' },
  ];
  p.players[1].base.damage = 27;
  p.players[1].ground = [{ card: 'cell-block-guard', ref: 'guard' }];
  p.attachments = [{ unit: 'guard', card: 'shield', owner: 'bob' }];
  const { state, refs } = scenario(p);
  expect(attack(state, refs.op!).result?.winner).toBe('alice');
  const stopped = attack(state, refs.marine!, refs.guard!);
  expect(tokens(stopped, refs.guard!, 'shield')).toBe(0);
  expect(stopped.cards[refs.guard!]!.damage).toBe(0);
  const cleared = attack(state, refs.op!, refs.guard!);
  expect(cleared.cards[refs.guard!]!.zone).toBe('discard');
  expect(attack(step(cleared, 'pass'), refs.marine!).result?.winner).toBe('alice');
});

test('play removal before attacking through a guarding unit', () => {
  const p = position();
  p.players[0].resources = resources(3);
  p.players[0].hand = [{ card: 'open-fire', ref: 'remove' }];
  p.players[0].ground = [{ card: 'volunteer-soldier', ref: 'raider' }];
  p.players[1].ground = [{ card: 'cloud-city-wing-guard', ref: 'guard' }];
  p.players[1].base.damage = 27;
  const { state, refs } = scenario(p);
  expect(attacks(state)).toEqual([refs.guard!]);
  const clear = target(play(state, refs.remove!), refs.guard!);
  expect(attack(step(clear, 'pass'), refs.raider!).result?.winner).toBe('alice');
});

test('Deploy into Plot replaces the resource, resolves the attack trigger and wins before priority passes', () => {
  const p = position();
  p.players[0].leader.ref = 'leader';
  p.players[0].resources = [
    ...resources(6),
    { card: 'cinta-kaz--the-struggle-comes-first', ref: 'plot' },
  ];
  p.players[0].ground = [{ card: ids.marine, ref: 'marine' }];
  p.players[1].base.damage = 27;
  const { state, refs } = scenario(p);
  const deploy = use(state, refs.leader!, 'deploy');
  const reveal = step(deploy, 'accept-effect', [refs.plot!]);
  const attackChoice = target(play(reveal, refs.plot!), refs.marine!);
  expect(attackChoice.players.alice!.resources).toHaveLength(7);
  expect(attack(attackChoice, refs.marine!).result?.winner).toBe('alice');
});

test('Claim Initiative before regroup decides which exhausted attacker swings first', () => {
  const p = position();
  p.initiative.holder = 'bob';
  for (const player of p.players) {
    player.base.damage = 27;
    player.ground = [{ card: ids.marine, exhausted: true, ref: player.id + 'Unit' }];
  }
  const { state, refs } = scenario(p);
  for (const claim of [true, false]) {
    let s = step(step(state, claim ? 'take-initiative' : 'pass'), 'pass');
    s = step(step(s, 'resource'), 'resource');
    const first = claim ? 'alice' : 'bob',
      other = claim ? 'bob' : 'alice';
    expect(s.round).toBe(2);
    expect(s.execution.decision?.playerId).toBe(first);
    expect(attack(s, refs[first + 'Unit']!, s.players[other]!.base).result?.winner).toBe(first);
  }
});

test('a smaller attacker can break a Shield before Overwhelm converts excess damage into lethal', async () => {
  const { puzzle, scoreChains } = await import('../bot/eval/chains.ts');
  const { greedy } = await import('../bot/eval/anchors.ts');
  const { state, refs } = scenario(puzzle('Shield'));
  const tank = state.ground.find(id => state.cards[id]!.cardId === 'at-st')!;
  const broken = attack(state, refs.marine!, refs.guard!);
  expect(attack(step(broken, 'pass'), tank, refs.guard!).result?.winner).toBe('alice');
  expect(scoreChains(greedy)).toMatchObject({ 'Saboteur and Raid': true, Initiative: true });
});

test('the Plot diagnostic needs both the triggered attack and the next action', async () => {
  const { puzzle } = await import('../bot/eval/chains.ts');
  const { state, refs } = scenario(puzzle('Plot'));
  const player = state.players.alice!,
    leader = player.leader,
    card = player.resources.at(-1)!;
  const deploy = use(state, leader, 'deploy');
  expect(attack(state, refs.marine!).result).toBeNull();
  const skip = step(deploy, 'accept-effect', []);
  expect(attack(step(skip, 'pass'), leader).result).toBeNull();
  const plotted = play(step(deploy, 'accept-effect', [card]), card);
  const first = attack(target(plotted, refs.marine!), refs.marine!);
  expect(first.result).toBeNull();
  expect(attack(step(first, 'pass'), leader).result?.winner).toBe('alice');
});
