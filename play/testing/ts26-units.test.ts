import { expect, test } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { decodeState, encodeState } from '../engine/checkpoint.ts';
import { playCost } from '../engine/state.ts';
import { Projector } from '../projection/projector.ts';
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

const fives = 'fives--i-have-proof-';
const droid = 'c-3p0--die--jedi-dogs-';
const storm = '501st-veteran';
const created = (s: GameState, id: string) => s.ground.filter(c => s.cards[c]!.cardId === id);
const readyResources = (s: GameState) =>
  s.players.alice!.resources.filter(id => !s.cards[id]!.exhausted).length;

// Two-player core practice, official TS26 face text. V8 §§7.5–7.7 separate
// entry replacement, explicit When Played triggers and generated keyword actions.
test('Fives borrows only explicit When Played text, keeping his own stats, identity and arena', () => {
  const p = board(fives, true);
  p.players[1].space = [
    { card: 'snub-fighter-squadron', ref: 'donor' },
    { card: ids.fighter, ref: 'other' },
  ];
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const pending = play(state, r.card!);
  expect(pending.execution.decision!.kind).toBe('replacement');
  const view = new Projector(pending.gameId, { role: 'player', playerId: 'alice' }).project(
    pending,
  );
  expect(view.decision?.presentation).toEqual({
    title: 'Choose a unit for its When Played abilities',
    text: 'Enter play with that unit’s When Played abilities, or decline. Keep your own stats and traits.',
  });
  expect(targets(pending)).toContain(pending.players.bob!.leader);
  expect(step(pending, 'decline-effect').execution.decision!.kind).toBe('action');
  resume(
    pending,
    choose(pending, i => i.kind === 'target' && i.card === r.donor),
  );
  const s = target(pending, r.donor!);
  expect(s.cards[r.card!]!).toMatchObject({ cardId: fives, zone: 'ground', exhausted: true });
  expect(stats(s, r.card!)).toMatchObject({ power: 6, hp: 6 });
  expect(abilities(s, r.card!).keywords).toEqual(['Sentinel']);
  expect(targets(s).sort()).toEqual([r.donor!, r.other!].sort());
  resume(
    s,
    choose(s, i => i.kind === 'target' && i.card === r.donor),
  );
  const done = target(s, r.donor!);
  expect(done.execution.decision!.kind).toBe('action');
  const noDonor = defeat(done, r.donor!);
  expect(abilities(noDonor, r.card!).triggers?.some(t => t.timing === 'played')).toBe(true);
  blank(noDonor, r.card!);
  expect(abilities(noDonor, r.card!).triggers?.length).toBe(0);
});
test('Fives cannot inherit text lost by the donor or gain Shielded from the same timing window', () => {
  const p = board(fives, true);
  p.players[1].ground = [{ card: 'imperial-armored-commando', ref: 'donor' }];
  const { state, refs: r } = scenario(p);
  const s = target(play(state, r.card!), r.donor!);
  expect(tokens(s, r.card!, 'shield')).toBe(0);
  expect(abilities(s, r.card!).keywords).toEqual(['Sentinel']);
  const empty = board(fives, true);
  const g = scenario(empty);
  expect(play(g.state, g.refs.card!).execution.decision!.kind).toBe('action');
});
test('C-3P0 changes control, then only the opponent may pay his real exhaustion cost', () => {
  const p = board(droid, true);
  p.players[0].ground = [{ card: ids.marine, ref: 'ally' }];
  const g = scenario(p);
  const entered = play(g.state, g.refs.card!);
  expect(entered.cards[g.refs.card!]!.controller).toBe('bob');
  const next = board(droid);
  next.players[0].ground![0]!.controller = 'bob';
  next.players[0].ground!.push({ card: ids.consular, ref: 'unit' });
  next.players[1].space = [{ card: ids.fighter }];
  next.attachments = [{ card: 'experience', unit: 'card' }];
  const { state, refs: r } = scenario(next);
  expect(() => use(step(state, 'pass'), r.card!)).toThrow();
  const chosen = use(state, r.card!);
  resume(
    chosen,
    choose(chosen, i => i.kind === 'target' && i.card === r.unit),
  );
  expect(targets(chosen)).toEqual([r.unit!]);
  expect(chosen.execution.decision!.playerId).toBe('alice');
  expect(chosen.cards[r.card!]!.exhausted).toBe(true);
  expect(target(chosen, r.unit!).cards[r.unit!]!.damage).toBe(3);
});
test('Sidious grants other Separatists power and replaces each non-token defeat with a Droid', () => {
  const p = board('darth-sidious--under-a-cloak-of-darkness');
  p.players[0].ground!.push({ card: 'battle-droid', ref: 'droid' });
  p.players[1].ground = [{ card: ids.marine, ref: 'unit' }];
  const { state, refs: r } = scenario(p);
  expect(stats(state, r.card!).power).toBe(4);
  expect(stats(state, r.droid!).power).toBe(2);
  expect(created(defeat(state, r.droid!), 'battle-droid')).toHaveLength(0);
  expect(created(defeat(state, r.unit!), 'battle-droid')).toHaveLength(2);
});
test('Yoda discounts with seven resources and creates temporary Sentinels on entry and defeat', () => {
  const p = board('yoda--begun--the-clone-war-has', true);
  p.players[0].resources = resources(6);
  const earlier = scenario(p);
  p.players[0].resources = resources(7);
  const { state, refs: r } = scenario(p);
  expect(playCost(state, state.cards[r.card!]!)).toBe(
    playCost(earlier.state, earlier.state.cards[earlier.refs.card!]!) - 2,
  );
  const s = defeat(play(state, r.card!), r.card!);
  expect(created(s, 'clone-trooper')).toHaveLength(2);
  for (const id of created(s, 'clone-trooper'))
    expect(abilities(s, id).keywords).toContain('Sentinel');
  const end = step(step(s, 'pass'), 'pass');
  for (const id of created(end, 'clone-trooper'))
    expect(abilities(end, id).keywords).not.toContain('Sentinel');
});
test('Katuunko grants temporary Restore to units on both sides, including himself', () => {
  const p = board('king-katuunko--great-king-of-toydaria', true);
  p.players[1].ground = [{ card: ids.marine, ref: 'foe' }];
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(abilities(s, r.foe!).restore).toBe(1);
  expect(abilities(s, r.card!).restore).toBe(1);
  expect(abilities(step(step(s, 'pass'), 'pass'), r.foe!).restore).toBe(0);
});
test('Jendirian Valley resources the selected top-eight card exhausted, without a draw or public reveal', () => {
  const p = board('jendirian-valley--refugee-freighter', true);
  p.players[0].deck![4] = { card: ids.fighter, ref: 'selected' };
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.execution.decision!.selection!.cards).toHaveLength(8);
  const other = new Projector(s.gameId, { role: 'player', playerId: 'bob' });
  expect(other.project(s).decision).toBeNull();
  const next = advance(s, choose(s, 'search', [r.selected!])).state;
  const random = next.execution.random!;
  const input = {
    type: 'random' as const,
    gameId: s.gameId,
    expectedRevision: next.revision,
    requestId: random.id,
    values: random.bounds.map(() => 0),
  };
  resume(next, input);
  const done = advance(next, input).state;
  expect(done.cards[r.selected!]!).toMatchObject({ zone: 'resources', exhausted: true });
  expect(done.players.alice!.deck[0]).toBe(state.players.alice!.deck[8]);
  expect(done.players.alice!.hand).toHaveLength(0);
  expect(JSON.stringify(other.project(done))).not.toContain(ids.fighter);
  expect(abilities(done, r.card!).restore).toBe(1);
});
test('Coleman heals only the damage dealt to the enemy base', () => {
  const p = board('coleman-trebor--jedi-rescuer', true);
  p.players[0].base.damage = 3;
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(damage(s)).toBe(1);
  expect(damage(s, 'alice')).toBe(2);
  const prevented = effects(state, [{ kind: 'prevent-next-base-damage', target: 'enemy-base' }]);
  const noHit = play(prevented, r.card!);
  expect(damage(noHit)).toBe(0);
  expect(damage(noHit, 'alice')).toBe(3);
});
test('501st Veteran and Grievous gain Sentinel while undamaged and recompute dynamic stats', () => {
  const p = board(storm);
  p.players[0].resources = resources(5);
  p.players[0].ground!.push({ card: 'general-grievous--crush-them-', ref: 'general' });
  const { state, refs: r } = scenario(p);
  expect(stats(state, r.general!)).toMatchObject({ power: 5, hp: 5 });
  for (const id of [r.card!, r.general!])
    expect(abilities(state, id).keywords).toContain('Sentinel');
  const s = effects(state, [{ kind: 'damage-units', filter: {}, amount: 1 }]);
  for (const id of [r.card!, r.general!])
    expect(abilities(s, id).keywords).not.toContain('Sentinel');
  expect(damage(attack(s, r.card!))).toBe(2);
});
test.each([
  ['rush-clovis--trapped-by-authority', ['Ambush'], 0, 2],
  ['gar-saxon--sundari-pillager', ['Hidden', 'Overwhelm'], 2, 2],
  ['arena-reek--lumbering-beast', ['Sentinel'], 0, 0],
  ['bo-katan-kryze--the-lawless', ['Hidden', 'Grit'], 0, 0],
  ['pre-vizsla--for-mandalore-', ['Hidden', 'Saboteur'], 0, 0],
] as const)('%s supplies its active keywords and values', (id, keywords, raid, restore) => {
  const g = scenario(board(id));
  const a = abilities(g.state, g.refs.card!);
  expect(a.keywords).toEqual(keywords);
  expect(a.raid).toBe(raid);
  expect(a.restore).toBe(restore);
});
test('The LAAT creates two distinct Clones and suffers four damage before regroup draw', () => {
  const { state, refs: r } = scenario(board('assault-lander-laat', true));
  const s = play(state, r.card!);
  expect(created(s, 'clone-trooper')).toHaveLength(2);
  const end = step(step(s, 'pass'), 'pass');
  expect(end.cards[r.card!]!.damage).toBe(4);
});
test('Sundari Gauntlet forces an attack and damages its own base when defending', () => {
  const p = board('sundari-gauntlet');
  p.players[1].space = [{ card: ids.fighter, ref: 'ship' }];
  p.activePlayer = 'bob';
  const { state, refs: r } = scenario(p);
  expect(() => attack(state, r.ship!, state.players.alice!.base)).toThrow();
  expect(damage(attack(state, r.ship!, r.card!), 'alice')).toBe(1);
});
test('Talzin inspects privately, discards one exact copy and grants a phase play without aspect penalties', () => {
  const p = board('mother-talzin--stealing-the-spirit');
  p.players[1].hand = [
    { card: ids.trooper, ref: 'one' },
    { card: ids.trooper, ref: 'two' },
    { card: 'open-fire', ref: 'event' },
  ];
  const { state, refs: r } = scenario(p);
  const s = defeat(state, r.card!);
  expect(s.execution.decision!.playerId).toBe('alice');
  expect(
    new Projector(s.gameId, { role: 'player', playerId: 'bob' }).project(s).decision,
  ).toBeNull();
  resume(s, choose(s, 'accept-effect', [r.two!]));
  const selected = step(s, 'accept-effect', [r.two!]);
  expect(selected.players.bob!.hand).toHaveLength(3);
  expect(selected.players.bob!.hand).toContain(r.one!);
  expect(selected.grantedPlays.map(g => g.target.instanceId)).toEqual([r.two!]);
  const done = play(selected, r.two!);
  expect(done.cards[r.two!]!).toMatchObject({
    owner: 'bob',
    controller: 'alice',
    resourcesPaid: 1,
  });
  expect(step(s, 'accept-effect', [r.event!]).grantedPlays).toHaveLength(0);
  expect(step(step(selected, 'pass'), 'pass').grantedPlays).toHaveLength(0);
});
test('Fortune and Glory guards a non-leader and lets the collector choose a new guard after rescue', () => {
  const p = board('fortune-and-glory--hondo-s-luxury-yacht', true);
  p.players[0].ground = [{ card: ids.consular, ref: 'ally' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const chooseCaptive = play(state, r.card!);
  expect(targets(chooseCaptive).sort()).toEqual([r.ally!, r.enemy!].sort());
  const captured = target(chooseCaptive, r.enemy!);
  expect(captured.cards[r.enemy!]!.capturedBy?.instanceId).toBe(r.card!);
  const bounty = defeat(captured, r.card!);
  expect(bounty.execution.decision!.playerId).toBe('bob');
  expect(bounty.cards[r.enemy!]!.zone).toBe('ground');
  const guard = target(step(bounty, 'accept-effect'), r.enemy!);
  expect(targets(guard)).toEqual([r.ally!]);
  expect(target(guard, r.ally!).cards[r.ally!]!.capturedBy?.instanceId).toBe(r.enemy!);
});
test('Almec compares power after the boost and only exhausts weaker enemies in that arena', () => {
  const p = board('prime-minister-almec--scheming-populist', true);
  p.players[0].ground = [{ card: ids.marine, ref: 'ally' }];
  p.players[1].ground = [
    { card: ids.marine, ref: 'weak' },
    { card: 'maul--one-last-lesson', ref: 'equal' },
  ];
  p.players[1].space = [{ card: ids.fighter, ref: 'ship' }];
  const { state, refs: r } = scenario(p);
  const s = target(play(state, r.card!), r.ally!);
  expect(stats(s, r.ally!).power).toBe(5);
  expect(s.cards[r.weak!]!.exhausted).toBe(true);
  expect(s.cards[r.equal!]!.exhausted).toBe(false);
  expect(s.cards[r.ship!]!.exhausted).toBe(false);
});
test('Ziton uses both arenas for his paired damage even when ambushing a ground target', () => {
  const p = board('ziton-moj--sowing-chaos', true);
  p.players[1].ground = [{ card: ids.consular, ref: 'foe' }];
  p.players[1].space = [{ card: ids.fighter, ref: 'ship' }];
  const { state, refs: r } = scenario(p);
  const s = target(target(play(state, r.card!), r.foe!), r.card!);
  expect(s.cards[r.card!]!.damage).toBe(0);
  expect(targets(s)).toContain(r.ship!);
  const done = target(s, r.ship!);
  expect(done.cards[r.ship!]!.zone).toBe('discard');
  expect(done.cards[r.foe!]!.damage).toBe(4);
});
test('Maul can decline or attack with another ready unit', () => {
  const p = board('maul--one-last-lesson', true);
  p.players[0].ground = [
    { card: ids.marine, ref: 'ready' },
    { card: ids.marine, ref: 'spent', exhausted: true },
  ];
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(targets(s)).toEqual([r.ready!]);
  expect(damage(step(s, 'decline-effect'))).toBe(0);
  expect(damage(attack(target(s, r.ready!), r.ready!))).toBe(3);
});
test('Tribunal counts prior plays, then weakens all other units on both sides', () => {
  const p = board('tribunal--grave-of-the-332nd', true);
  p.players[0].hand!.push({ card: ids.marine, ref: 'unit' });
  p.players[1].ground = [{ card: ids.marine, ref: 'foe' }];
  const { state, refs: r } = scenario(p);
  const first = playCost(state, state.cards[r.card!]!);
  const s = step(play(state, r.unit!), 'pass');
  expect(playCost(s, s.cards[r.card!]!)).toBe(first - 2);
  const done = play(s, r.card!);
  expect(stats(done, r.unit!).hp).toBe(1);
  expect(stats(done, r.foe!).hp).toBe(1);
  expect(stats(done, r.card!).hp).toBe(8);
});
test('Vaughn draws privately then returns a chosen hand card, even when search is declined', () => {
  const p = board('captain-vaughn--search-the-tunnels');
  p.players[0].hand = [{ card: ids.fighter, ref: 'old' }];
  const { state, refs: r } = scenario(p);
  const s = defeat(state, r.card!);
  expect(s.execution.decision!.selection!.cards).toHaveLength(3);
  for (const cards of [[], [s.players.alice!.deck[1]!]]) {
    const hand = step(s, 'search', cards);
    const done = step(hand, 'accept-effect', [r.old!]);
    expect(done.players.alice!.deck[0]).toBe(r.old!);
    for (const viewer of [{ role: 'spectator' }, { role: 'player', playerId: 'bob' }] as const)
      expect(JSON.stringify(new Projector(done.gameId, viewer).project(done))).not.toContain(
        ids.fighter,
      );
    expect(done.players.alice!.hand).toEqual(cards);
  }
});
test('Obi-Wan grants Restore to other friendly Republic units only', () => {
  const p = board('obi-wan-kenobi--steadfast-knight');
  p.players[0].ground!.push({ card: storm, ref: 'ally' });
  p.players[1].ground = [{ card: storm, ref: 'foe' }];
  const { state, refs: r } = scenario(p);
  expect(abilities(state, r.ally!).restore).toBe(1);
  expect(abilities(state, r.foe!).restore).toBe(0);
  expect(abilities(state, r.card!).restore).toBe(0);
});
test('Twilight checks five discarded cards at resolution and Relief Frigate excludes the chosen base', () => {
  for (const size of [4, 5]) {
    const p = board('twilight--escaping-malevolence', true);
    p.players[0].discard = resources(size);
    p.players[0].base.damage = 4;
    const { state, refs: r } = scenario(p);
    expect(damage(play(state, r.card!), 'alice')).toBe(size === 4 ? 4 : 1);
  }
  const p = board('relief-frigate', true);
  p.players[0].base.damage = 4;
  p.players[1].base.damage = 4;
  const { state, refs: r } = scenario(p);
  const s = target(play(state, r.card!), state.players.alice!.base);
  expect(damage(s, 'alice')).toBe(4);
  expect(damage(s)).toBe(1);
});
test('Lom Pyke and the wartime units keep the requested chooser distinct from the ability owner', () => {
  const p = board('lom-pyke--making-a-withdrawal', true);
  p.players[1].base.damage = 3;
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  expect(choice.execution.decision!.playerId).toBe('bob');
  expect(damage(step(choice, i => i.kind === 'choose-mode' && i.mode === 'decline'))).toBe(3);
  const accept = step(choice, i => i.kind === 'choose-mode' && i.mode === 'heal');
  expect(accept.execution.decision!.playerId).toBe('alice');
  expect(damage(accept)).toBe(0);
  expect(tokens(target(accept, r.card!), r.card!)).toBe(2);
  const a = board('wartime-mercenaries');
  a.players[1].ground = [{ card: ids.marine, ref: 'target' }];
  const g = scenario(a),
    give = defeat(g.state, g.refs.card!);
  expect(give.execution.decision!.playerId).toBe('bob');
  expect(tokens(target(give, g.refs.target!), g.refs.target!)).toBe(1);
  const b = board('wartime-pirate');
  b.players[1].ground = [{ card: ids.marine, ref: 'target' }];
  const h = scenario(b),
    hurt = attack(h.state, h.refs.card!);
  expect(hurt.execution.decision!.playerId).toBe('bob');
  expect(target(hurt, h.refs.target!).cards[h.refs.target!]!.damage).toBe(1);
  const c = board('wartime-refugee');
  c.players[1].base.damage = 4;
  const refugee = scenario(c);
  expect(damage(attack(refugee.state, refugee.refs.card!))).toBe(5);
  const d = board('wartime-profiteer');
  d.players[1].resources = [{ card: ids.marine, exhausted: true, ref: 'spent' }];
  const h2 = scenario(d);
  const ready = defeat(h2.state, h2.refs.card!);
  expect(ready.execution.decision!.playerId).toBe('bob');
  expect(step(ready, 'accept-effect', [h2.refs.spent!]).cards[h2.refs.spent!]!.exhausted).toBe(
    false,
  );
});
test('Council may create a Droid then grant that token two Experience on attack', () => {
  const { state, refs: r } = scenario(board('separatist-council--quarrelsome-holdouts', true));
  const s = step(play(state, r.card!), i => i.kind === 'choose-mode' && i.mode === 'create');
  const id = created(s, 'battle-droid')[0]!;
  expect(id).toBeDefined();
  const next = effects(s, [{ kind: 'ready-units', filter: {} }]);
  const pick = step(
    attack(step(next, 'pass'), r.card!),
    i => i.kind === 'choose-mode' && i.mode === 'experience',
  );
  expect(targets(pick)).toEqual([id]);
  expect(tokens(target(pick, id), id)).toBe(2);
});
test('The Spy heals a chosen subset of bases and has Raid 2', () => {
  const p = board('coruscanti-spy', true);
  p.players[0].base.damage = 3;
  p.players[1].base.damage = 4;
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  for (const [mode, ours, theirs] of [
    ['none', 3, 4],
    ['friendly', 1, 4],
    ['enemy', 3, 2],
    ['both', 1, 2],
  ] as const) {
    const next = step(s, i => i.kind === 'choose-mode' && i.mode === mode);
    expect(damage(next, 'alice')).toBe(ours);
    expect(damage(next)).toBe(theirs);
  }
  expect(abilities(s, r.card!).raid).toBe(2);
});
test.each([null, 'unit'] as const)(
  'Jedi General counts a Republic leader exactly once on face %s',
  deployedAs => {
    const p = board('jedi-general', true);
    p.players[0].leader = { card: 'anakin-skywalker--protect-her-at-all-costs', deployedAs };
    const { state, refs: r } = scenario(p);
    const s = play(state, r.card!);
    const units = created(s, 'clone-trooper');
    expect(units).toHaveLength(1);
    expect(tokens(s, units[0]!)).toBe(1);
  },
);
test('A Republic ship that is a leader unit counts for Jedi General, a pilot upgrade alone does not', () => {
  for (const vehicle of ['republic-arc-170', ids.fighter]) {
    const p = board('jedi-general', true);
    p.players[0].space = [{ card: vehicle, ref: 'ship' }];
    p.players[0].leader = {
      card: 'wedge-antilles--leader-of-red-squadron',
      deployedAs: 'upgrade',
      attachedTo: 'ship',
      abilityUses: { deploy: 1 },
    };
    const { state, refs: r } = scenario(p);
    expect(created(play(state, r.card!), 'clone-trooper')).toHaveLength(
      vehicle === ids.fighter ? 0 : 1,
    );
  }
});
test('The opponent creates Wartime Mercenaries’ Experience and owns the replacement choice', () => {
  const p = board('wartime-mercenaries');
  p.players[1].ground = [
    { card: 'moff-jerjerrod--we-shall-redouble-our-efforts', ref: 'moff' },
    { card: ids.marine, ref: 'ally' },
  ];
  const { state, refs: r } = scenario(p);
  const choice = target(defeat(state, r.card!), r.ally!);
  expect(choice.execution.decision).toMatchObject({ kind: 'replacement', playerId: 'bob' });
  expect(tokens(target(choice, r.moff!), r.ally!)).toBe(2);
});
test('R2-D2 can decline or hit a base and give its controller a card', () => {
  const { state, refs: r } = scenario(board('r2-d2--getting-his-chance', true));
  const s = play(state, r.card!);
  expect(damage(step(s, 'decline-effect'))).toBe(0);
  const done = target(step(s, 'accept-effect'), s.players.bob!.base);
  expect(damage(done)).toBe(2);
  expect(done.players.bob!.hand).toHaveLength(1);
  // v8 §8.9.2. A replacement still satisfies "if you do".
  const protectedBase = effects(state, [
    { kind: 'prevent-next-base-damage', target: 'enemy-base' },
  ]);
  const protectedPlay = play(protectedBase, r.card!);
  const prevented = target(step(protectedPlay, 'accept-effect'), s.players.bob!.base);
  expect(damage(prevented)).toBe(0);
  expect(prevented.players.bob!.hand).toHaveLength(1);
});
test('Ruping Rider checks the friendly base against the inclusive threshold', () => {
  for (const n of [14, 15]) {
    const p = board('ruping-rider', true);
    p.players[0].base.damage = n;
    const { state, refs: r } = scenario(p);
    expect(targets(play(state, r.card!))).toHaveLength(n === 15 ? 2 : 0);
  }
});
test('Moralo triggers only after combat base damage, while Barriss reacts at declaration', () => {
  const p = board('moralo-eval--infamous-murderer');
  p.activePlayer = 'bob';
  p.players[0].ground!.push({ card: 'barriss-offee--it-s-only-a-matter-of-time', ref: 'barriss' });
  p.players[1].ground = [{ card: ids.marine, ref: 'foe' }];
  const { state, refs: r } = scenario(p);
  const before = attack(state, r.foe!, state.players.alice!.base);
  expect(before.execution.decision!.playerId).toBe('alice');
  const after = step(before, 'accept-effect');
  expect(damage(after, 'alice')).toBe(4);
  expect(tokens(after, r.foe!)).toBe(1);
  expect(target(after, r.foe!).cards[r.foe!]!.damage).toBe(1);
  const noCombat = effects(state, [{ kind: 'damage-own-base', amount: 1 }]);
  expect(noCombat.execution.decision!.kind).toBe('action');
});
test('Jango gains Ambush only after his base was attacked this phase and applies his attack penalty', () => {
  const p = board('jango-fett--guarding-the-count', true);
  p.activePlayer = 'bob';
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  expect(play(step(state, 'pass'), r.card!).execution.decision!.kind).toBe('action');
  const s = play(attack(state, r.enemy!, state.players.alice!.base), r.card!);
  const chooseUnit = target(s, r.enemy!);
  expect(targets(chooseUnit)).toEqual([r.enemy!]);
  const done = target(chooseUnit, r.enemy!);
  expect(done.cards[r.card!]!.damage).toBe(0);
});
test('Droideka may spend two extra resources for both tokens', () => {
  const { state, refs: r } = scenario(board('deployed-droideka', true));
  const s = play(state, r.card!);
  const decline = step(s, 'decline-effect');
  const accept = step(s, 'accept-effect');
  expect(readyResources(decline) - readyResources(accept)).toBe(2);
  expect(tokens(accept, r.card!)).toBe(1);
  expect(tokens(accept, r.card!, 'shield')).toBe(1);
  expect(decodeState(encodeState(accept))).toEqual(accept);
});
