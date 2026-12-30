import { expect, test } from 'bun:test';
import { skyContinuations } from './sky-continuations.ts';
import { verifyHistory, type History } from '../history/records.ts';
import { stateDigest } from '../storage/integrity.ts';
import history from './fixtures/replay-compatibility/1.6.0.json';
import { advance } from '../engine/advance.ts';
import { decodeState, encodeState } from '../engine/checkpoint.ts';
import { keywordNames } from '../engine/effective-abilities.ts';
import { modifyUnit } from '../engine/lasting.ts';
import { move } from '../engine/state.ts';
import { Projector } from '../projection/projector.ts';
import { applyViewDelta, diffViews, gameViewSchema } from '../view/types.ts';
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
  position,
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
import { accept, mode, selection, sky } from './sky-helpers.ts';

const viewers = [
  { role: 'player', playerId: 'alice' },
  { role: 'player', playerId: 'bob' },
  { role: 'spectator' },
] as const;
const oshaGame = () => {
  const p = board(sky(257));
  p.players[0].discard = [{ card: ids.marine, ref: 'own' }];
  p.players[1].discard = [{ card: ids.marine, ref: 'other' }];
  p.players[1].hand = [{ card: sky(139), ref: 'secret' }];
  return scenario(p);
};

test('Purge from either public discard uses an exact visible copy and permanently removes it', () => {
  const { state, refs: r } = oshaGame();
  const choice = attack(state, r.card!);
  expect(selection(choice)).toEqual({ cards: [r.own!, r.other!], min: 0, max: 1 });
  expect(damage(choice)).toBe(4);
  resume(choice, choose(choice, 'accept-effect', [r.other!]));
  expect(tokens(accept(choice), r.card!)).toBe(0);
  for (const ids of [[r.secret!], [r.other!, r.own!], [r.other!, r.other!], [r.card!]])
    expect(() => accept(choice, ...ids)).toThrow();
  const after = accept(choice, r.other!);
  expect(after.players.alice!.discard).toEqual([r.own!]);
  expect(after.players.bob!.discard).toEqual([]);
  expect(after.players.bob!.purged).toEqual([r.other!]);
  expect(after.cards[r.other!]!.zone).toBe('purged');
  expect(tokens(after, r.card!)).toBe(1);
  expect(after.phaseHistory.ownCardsDiscarded).toEqual([]);
  expect(after.facts.filter(e => e.type === 'purged')).toHaveLength(1);
  expect(decodeState(encodeState(after))).toEqual(after);
  expect(() => move(after, after.cards[r.other!]!, 'hand')).toThrow('Invalid purge move');
  for (const viewer of viewers) {
    const projector = new Projector(state.gameId, viewer);
    const before = projector.project(choice);
    if (viewer.role === 'player' && viewer.playerId === 'alice') {
      const decision = before.decision!;
      const command = {
        gameId: before.gameId,
        epoch: before.epoch,
        expectedRevision: before.revision,
        decisionId: decision.id,
        optionId: decision.options[0]!.id,
      };
      const discard = before.cards.find(c => c.owner === 'bob' && c.zone === 'discard')!;
      expect(
        advance(choice, projector.command(choice, { ...command, selections: [discard.id] })).state,
      ).toEqual(after);
      expect(() => projector.command(choice, { ...command, selections: [r.secret!] })).toThrow();
    } else expect(before.decision).toBeNull();
    const view = gameViewSchema.parse(projector.project(after));
    expect(applyViewDelta(before, diffViews(before, view)!)).toEqual(view);
    const purged = view.cards.filter(c => c.zone === 'purged');
    expect(purged).toHaveLength(1);
    expect(purged[0]).toMatchObject({ owner: 'bob', face: { cardId: ids.marine } });
    expect(view.events.find(e => e.type === 'purged')!.cards.at(-1)!.currentCardId).toBe(
      purged[0]!.id,
    );
    expect(before.cards.some(c => c.id === purged[0]!.id)).toBe(false);
    if (viewer.role === 'spectator' || viewer.playerId === 'alice')
      expect(JSON.stringify(view)).not.toContain(sky(139));
  }
});

test('A checkpoint cannot hide a purged card, transfer it to another player or restore it to discard', () => {
  const { state, refs: r } = oshaGame();
  const after = accept(attack(state, r.card!), r.own!);
  for (const mutate of [
    (s: typeof after) => (s.facts.find(e => e.type === 'purged')!.audience = ['alice']),
    (s: typeof after) => (s.facts.find(e => e.type === 'purged')!.cards[0]!.instanceId = r.secret!),
    (s: typeof after) => s.players.alice!.discard.push(r.own!),
    (s: typeof after) => {
      delete s.players.alice!.purged;
      s.players.bob!.purged = [r.own!];
    },
    (s: typeof after) => {
      delete s.players.alice!.purged;
      s.players.alice!.discard.push(r.own!);
      s.cards[r.own!]!.zone = 'discard';
    },
    (s: typeof after) => s.cards[r.own!]!.incarnation++,
  ]) {
    const broken = structuredClone(after);
    mutate(broken);
    expect(() => decodeState(encodeState(broken))).toThrow();
  }
});

test('Osha can purge after defending or suffering lethal combat damage, with no Experience for a defeated copy', () => {
  for (const defending of [false, true]) {
    const p = board(sky(257));
    p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
    if (defending) p.activePlayer = 'bob';
    const { state, refs: r } = scenario(p);
    const choice = defending ? attack(state, r.enemy!, r.card!) : attack(state, r.card!, r.enemy!);
    expect(choice.execution.decision!.playerId).toBe('alice');
    expect(selection(choice).cards).toEqual([r.card!, r.enemy!]);
    const after = accept(choice, r.card!);
    expect(after.players.alice!.purged).toEqual([r.card!]);
    expect(tokens(after, r.card!)).toBe(0);
  }
  const p = board(sky(257));
  p.activePlayer = 'bob';
  p.players[1].ground = [{ card: 'guardian-of-the-whills', ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const choice = attack(state, r.enemy!, r.card!);
  expect(tokens(accept(choice, r.enemy!), r.card!)).toBe(1);
});

test('Osha finishes defending once if the attacker defeats itself before combat damage', () => {
  for (const two of [false, true]) {
    const p = board('fifth-brother--fear-hunter');
    p.players[0].ground![0]!.damage = 3;
    p.players[1].ground = [
      { card: ids.consular, ref: 'first' },
      { card: sky(257), ref: 'osha' },
    ];
    const { state, refs: r } = scenario(p);
    const unit = state.cards[r.card!]!;
    if (two)
      modifyUnit(state, unit, unit, {
        kind: 'modify',
        power: 0,
        hp: 0,
        duration: 'phase',
        abilities: { attackTwoUnits: true },
      });
    const declared = two
      ? target(attack(state, r.card!, r.first!), r.osha!)
      : attack(state, r.card!, r.osha!);
    const purge = target(mode(declared, 'resolve'), r.osha!);
    expect(purge.cards[r.card!]!.zone).toBe('discard');
    expect(purge.cards[r.osha!]!.damage).toBe(1);
    expect(purge.attacks).toHaveLength(0);
    expect(selection(purge).cards).toEqual([r.card!]);
    expect(purge.execution.decision!.playerId).toBe('bob');
    const after = accept(purge, r.card!);
    expect(tokens(after, r.osha!)).toBe(1);
    expect(
      after.facts.filter(f => f.type === 'triggered' && f.cards[0]?.instanceId === r.osha),
    ).toHaveLength(1);
    expect(after.execution.decision!.kind).toBe('action');
  }
});

test('Inherit checks live discard traits, the controller, and the explicit word another', () => {
  const p = board(sky(44));
  p.players[0].discard = [
    { card: sky(44), ref: 'second' },
    { card: sky(195), ref: 'official' },
  ];
  p.players[1].discard = [{ card: ids.marine, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const trigger = defeat(state, r.card!);
  expect(selection(trigger).cards).toEqual([r.second!]);
  expect(() => accept(trigger, r.card!)).toThrow();
  expect(() => accept(trigger, r.enemy!)).toThrow();
  expect(accept(trigger).cards[r.card!]!.zone).toBe('discard');
  const returned = accept(trigger, r.second!);
  expect(returned.players.alice!.hand).toEqual([r.card!]);
  expect(returned.players.alice!.purged).toEqual([r.second!]);
  resume(trigger, choose(trigger, 'accept-effect', [r.second!]));
});

test('A Jedi source without another is itself eligible if defeated before the ability resolves', () => {
  const p = board(sky(67), true);
  p.players[0].ground = [{ card: sky(67), ref: 'old' }];
  const { state, refs: r } = scenario(p);
  const conflict = play(state, r.card!);
  expect(conflict.execution.decision!.kind).toBe('unique');
  const trigger = step(conflict, i => i.kind === 'keep-unique' && i.card === r.old);
  expect(selection(trigger).cards).toEqual([r.card!]);
  expect(accept(trigger, r.card!).players.alice!.purged).toEqual([r.card!]);
  const q = board(sky(215), true);
  q.players[0].ground = [{ card: sky(215), ref: 'old' }];
  const h = scenario(q);
  const none = step(
    play(h.state, h.refs.card!),
    i => i.kind === 'keep-unique' && i.card === h.refs.old,
  );
  expect(none.execution.decision!.kind).toBe('action');
  expect(none.players.alice!.discard).toEqual([h.refs.card!]);
});

test('Rey uses the inherited When Played ability as its source without gaining keywords or replaying the card', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey' };
  p.players[0].resources = resources(7);
  p.players[0].discard = [
    { card: 'jedi-knight', ref: 'knight' },
    { card: 'sol--compassionate-guardian', ref: 'sol' },
    { card: sky(58), ref: 'force' },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  p.players[1].discard = [{ card: sky(162), ref: 'theirs' }];
  const { state, refs: r } = scenario(p);
  const deployed = use(state, r.rey!, 'deploy');
  expect(selection(deployed).cards).toEqual([r.knight!, r.sol!]);
  const choice = accept(deployed, r.knight!);
  expect(targets(choice)).toEqual([r.enemy!]);
  expect(choice.roundHistory.plays).toEqual([]);
  const view = new Projector(choice.gameId, viewers[0]).project(choice);
  expect(view.decision!.source!.cardId).toBe(sky(14));
  expect(view.decision!.inheritedFrom).toMatchObject({
    cardId: 'jedi-knight',
    currentCardId: view.cards.find(card => card.zone === 'purged')!.id,
  });
  expect(new Projector(choice.gameId, viewers[1]).project(choice).decision).toBeNull();
  expect(target(choice, r.enemy!).cards[r.enemy!]!.damage).toBe(2);
  resume(choice, choose(choice, 'target'));
  const forged = structuredClone(choice);
  const frame = forged.execution.frames[0]!;
  if (frame.kind !== 'effect' || frame.origin?.profile !== 'inherited')
    throw new Error('Missing inherited source');
  frame.origin.card.zone = 'discard';
  expect(() => decodeState(encodeState(forged))).toThrow('Invalid inherited ability origin');
  frame.origin.card.zone = 'purged';
  frame.origin.card.controller = 'bob';
  expect(() => decodeState(encodeState(forged))).toThrow('Invalid inherited ability origin');
  frame.origin.card.controller = 'alice';
  frame.bindings!.inherited!.instanceId = r.sol!;
  expect(() => decodeState(encodeState(forged))).toThrow('Invalid effect binding');
  const sol = accept(deployed, r.sol!);
  expect(sol.execution.decision!.kind).toBe('action');
  expect(tokens(sol, r.rey!, 'shield')).toBe(0);
  expect(abilities(sol, r.rey!).keywords).not.toContain('Sentinel');
});

test('Rey inherits Sol on attack, applying his self-reference to Rey and ignoring Shielded', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey', deployedAs: 'unit' };
  p.players[0].discard = [
    { card: 'sol--compassionate-guardian', ref: 'sol' },
    { card: sky(165), ref: 'mace' },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const attackChoice = attack(state, r.rey!);
  const sol = accept(attackChoice, r.sol!);
  expect(abilities(sol, r.rey!).keywords).toContain('Sentinel');
  expect(tokens(sol, r.rey!, 'shield')).toBe(0);
  expect(damage(sol)).toBe(5);
  const againstBase = accept(attackChoice, r.mace!);
  expect(damage(againstBase)).toBe(5);
  const doubled = accept(attack(state, r.rey!, r.enemy!), r.mace!);
  expect(doubled.cards[r.enemy!]!.zone).toBe('discard');
  expect(damage(doubled)).toBe(0);
  expect(stats(doubled, r.rey!).power).toBe(5);
  resume(attackChoice, choose(attackChoice, 'accept-effect', [r.sol!]));
});

test('Rey’s own Aggression aspect satisfies Spectre One when using Kanan’s When Played ability', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey' };
  p.players[0].resources = resources(7);
  p.players[0].discard = [{ card: 'kanan-jarrus--spectre-one', ref: 'kanan' }];
  p.players[1].ground = [
    { card: sky(98), ref: 'four' },
    { card: sky(49), ref: 'five' },
  ];
  const { state, refs: r } = scenario(p);
  const choice = accept(use(state, r.rey!, 'deploy'), r.kanan!);
  expect(targets(choice)).toEqual([r.four!]);
  const done = target(choice, r.four!);
  expect(done.players.bob!.hand).toEqual([r.four!]);
  expect(done.players.alice!.purged).toEqual([r.kanan!]);
  expect(keywordNames(done, done.cards[r.rey!]!)).not.toContain('Restore');
});

test('Aethersprite repeats the inherited When Played ability after recovery without another purge', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey' };
  p.players[0].space = [{ card: 'qui-gon-jinn-s-aethersprite--guided-by-the-force', ref: 'ship' }];
  p.players[0].resources = resources(7);
  p.players[0].discard = [{ card: 'jedi-knight', ref: 'knight' }];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const prepared = step(attack(state, r.ship!), 'pass');
  const choice = accept(use(prepared, r.rey!, 'deploy'), r.knight!);
  expect(choice.usedPlayedAbilities).toHaveLength(1);
  const bad = structuredClone(choice);
  bad.usedPlayedAbilities[0]!.bindings!.inherited!.incarnation--;
  expect(() => decodeState(encodeState(bad))).toThrow('Invalid inherited trigger');
  const repeat = target(choice, r.enemy!);
  resume(repeat, choose(repeat, 'accept-effect'));
  const second = accept(repeat);
  const view = new Projector(second.gameId, viewers[0]).project(second);
  expect(view.decision!.inheritedFrom!.cardId).toBe('jedi-knight');
  const done = target(second, r.enemy!);
  expect(done.cards[r.enemy!]!.damage).toBe(4);
  expect(done.facts.filter(e => e.type === 'purged')).toHaveLength(1);
});

test('Nested Inherit pays from the remaining cards and preserves independent optional choices', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey' };
  p.players[0].resources = resources(7);
  p.players[0].discard = [
    { card: sky(67), ref: 'luke' },
    { card: sky(165), ref: 'mace' },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const nested = accept(use(state, r.rey!, 'deploy'), r.luke!);
  expect(selection(nested).cards).toEqual([r.mace!]);
  expect(accept(nested).players.alice!.purged).toEqual([r.luke!]);
  const choice = accept(nested, r.mace!);
  expect(targets(choice)).toEqual([r.enemy!]);
  expect(target(choice, r.enemy!).players.alice!.purged).toEqual([r.luke!, r.mace!]);
  resume(nested, choose(nested, 'accept-effect', [r.mace!]));
});

test('Bolster belongs to another friendly entrant only, pays a real defeat and then resolves the defeat trigger', () => {
  const p = board(sky(195), true);
  p.players[0].hand!.push({ card: ids.marine, ref: 'friend' });
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  p.players[1].hand = [{ card: ids.marine, ref: 'opposing' }];
  p.players[1].resources = resources(3);
  const { state, refs: r } = scenario(p);
  const alone = play(state, r.card!);
  expect(alone.execution.decision!.kind).toBe('action');
  expect(keywordNames(alone, alone.cards[r.card!]!)).toContain('Bolster');
  const rival = play(alone, r.opposing!);
  expect(rival.execution.decision!.kind).toBe('action');
  const choice = play(rival, r.friend!);
  expect(choice.execution.frames[0]).toMatchObject({
    kind: 'optional-trigger',
    trigger: { abilityId: 'bolster', subject: { instanceId: r.friend } },
  });
  const skipped = step(choice, 'decline-effect');
  expect(tokens(skipped, r.friend!)).toBe(0);
  expect(skipped.cards[r.card!]!.zone).toBe('ground');
  const next = accept(choice);
  expect(next.cards[r.card!]!.zone).toBe('discard');
  expect(tokens(next, r.friend!)).toBe(1);
  expect(targets(next)).toContain(r.enemy!);
  expect(target(next, r.enemy!).cards[r.enemy!]!.exhausted).toBe(true);
  resume(choice, choose(choice, 'accept-effect'));
});

test('Bolster 2 works for deploying a leader, creating a token and rescuing a captive', () => {
  const p = board(sky(212));
  p.players[0].leader = { card: sky(3), ref: 'kylo' };
  p.players[1].ground = [{ card: ids.consular, ref: 'guard' }];
  p.captured = [{ owner: 'alice', guard: 'guard', card: ids.marine, ref: 'captive' }];
  const { state, refs: r } = scenario(p);
  const deployment = accept(use(state, r.kylo!, 'deploy'));
  expect(tokens(deployment, r.kylo!)).toBe(2);
  const token = accept(
    effects(state, [{ kind: 'create-unit', cardId: 'clone-trooper', count: 1 }]),
  );
  const clone = token.ground.find(id => token.cards[id]!.cardId === 'clone-trooper')!;
  expect(tokens(token, clone)).toBe(2);
  const rescued = accept(defeat(state, r.guard!));
  expect(tokens(rescued, r.captive!)).toBe(2);
  const lost = structuredClone(state);
  blank(lost, r.card!);
  expect(keywordNames(lost, lost.cards[r.card!]!)).not.toContain('Bolster');
  expect(defeat(lost, r.guard!).execution.decision!.kind).toBe('action');
});

test('Bolster uses only the triggering incarnation of the entrant and cannot pay twice', () => {
  const p = board(sky(195));
  const { state, refs: r } = scenario(p);
  const next = effects(state, [{ kind: 'create-unit', cardId: 'clone-trooper', count: 2 }]);
  const after = accept(next);
  const clones = after.ground.filter(id => after.cards[id]!.cardId === 'clone-trooper');
  expect(clones).toHaveLength(2);
  expect(after.execution.decision!.kind).toBe('action');
  expect(after.cards[r.card!]!.zone).toBe('discard');
  expect(clones.map(id => tokens(after, id)).sort()).toEqual([0, 1]);
});

test('Kylo’s paid leader attack forces remaining HP while his deployed effect offers a choice to each friendly attacker', () => {
  const p = position();
  p.players[0].leader = { card: sky(3), ref: 'kylo' };
  p.players[0].resources = resources(6);
  p.players[0].ground = [{ card: ids.consular, damage: 1, ref: 'friend' }];
  const { state, refs: r } = scenario(p);
  const active = target(use(state, r.kylo!), r.friend!);
  expect(active.cards[r.kylo!]!.exhausted).toBe(true);
  expect(active.players.alice!.resources.filter(id => active.cards[id]!.exhausted)).toHaveLength(1);
  const forced = attack(active, r.friend!);
  expect(damage(forced)).toBe(6);
  expect(forced.execution.decision!.kind).toBe('action');
  const deployed = step(use(state, r.kylo!, 'deploy'), 'pass');
  for (const [id, power, hp] of [
    [r.kylo!, 3, 7],
    [r.friend!, 3, 6],
  ] as const) {
    const choice = attack(deployed, id);
    expect(choice.execution.frames[0]!.kind).toBe('combat-stat');
    expect(damage(mode(choice, 'power'))).toBe(power);
    expect(damage(mode(choice, 'remaining-hp'))).toBe(hp);
  }
  resume(active, choose(active, 'attack'));
});

test('Attacker and defender choose combat values independently before simultaneous damage', () => {
  const p = position();
  p.players[0].leader = { card: sky(3), deployedAs: 'unit' };
  p.players[0].ground = [{ card: ids.consular, damage: 1, ref: 'a' }];
  p.players[1].ground = [{ card: ids.consular, damage: 1, ref: 'b' }];
  p.attachments = [{ card: sky(53), unit: 'b', owner: 'bob' }];
  const { state, refs: r } = scenario(p);
  const first = attack(state, r.a!, r.b!);
  expect(first.execution.decision!.playerId).toBe('alice');
  const second = mode(first, 'remaining-hp');
  expect(second.execution.decision!.playerId).toBe('bob');
  expect(second.cards[r.b!]!.damage).toBe(1);
  const lethal = mode(second, 'remaining-hp');
  expect(lethal.cards[r.a!]!.zone).toBe('discard');
  expect(lethal.cards[r.b!]!.damage).toBe(7);
  const normal = mode(second, 'power');
  expect(normal.cards[r.a!]!.damage).toBe(4);
  resume(
    second,
    choose(second, i => i.kind === 'choose-mode' && i.mode === 'remaining-hp'),
  );
  const bad = structuredClone(second);
  bad.attacks[0]!.damageChoices![0]!.unit.instanceId = r.b!;
  expect(() => decodeState(encodeState(bad))).toThrow();
});

test('A single combat choice covers both defenders, including a lethal defense by Osha', () => {
  const p = board('darth-maul--revenge-at-last');
  p.players[0].leader = { card: sky(3), deployedAs: 'unit' };
  p.players[1].ground = [
    { card: ids.consular, ref: 'first' },
    { card: sky(257), ref: 'osha' },
  ];
  p.attachments = [{ card: sky(53), unit: 'first', owner: 'bob' }];
  const { state, refs: r } = scenario(p);
  const attacker = target(attack(state, r.card!, r.first!), r.osha!);
  const defender = mode(attacker, 'remaining-hp');
  expect(defender.execution.decision!.playerId).toBe('bob');
  expect(defender.attacks[0]!.ending!.defenders![0]!.source.instanceId).toBe(r.osha!);
  resume(
    defender,
    choose(defender, i => i.kind === 'choose-mode' && i.mode === 'remaining-hp'),
  );
  const purge = mode(defender, 'remaining-hp');
  expect(purge.facts.filter(f => f.type === 'damage').map(f => f.amount)).toEqual([6, 6, 10, 4]);
  expect(purge.execution.decision!.playerId).toBe('bob');
  expect(selection(purge).cards).toEqual([r.card!, r.osha!]);
  expect(accept(purge, r.card!).players.alice!.purged).toEqual([r.card!]);
});

test('A defender with Kylo’s Lightsaber chooses only after surviving earlier combat damage', () => {
  const p = position();
  p.players[0].ground = [{ card: 'incinerator-trooper', ref: 'a' }];
  p.players[1].ground = [{ card: ids.consular, ref: 'b', damage: 7 }];
  p.attachments = [{ card: sky(53), unit: 'b', owner: 'bob' }];
  const { state, refs: r } = scenario(p);
  const choice = attack(state, r.a!, r.b!);
  expect(choice.cards[r.b!]!.damage).toBe(9);
  expect(choice.execution.decision!.playerId).toBe('bob');
  expect(mode(choice, 'remaining-hp').cards[r.a!]!.damage).toBe(1);
  expect(mode(choice, 'power').cards[r.a!]!.zone).toBe('discard');
  p.players[1].ground![0]!.damage = 8;
  const g = scenario(p);
  const gone = attack(g.state, g.refs.a!, g.refs.b!);
  expect(gone.execution.decision!.kind).toBe('action');
  expect(gone.cards[g.refs.b!]!.zone).toBe('discard');
});

test('Every SKY suspension round-trips the next transition and all three projected views', () => {
  const fixtures = skyContinuations();
  expect(new Set(fixtures.map(f => f.name)).size).toBe(6);
  for (const { state, input } of fixtures) {
    const checkpoint = encodeState(state);
    const restored = decodeState(checkpoint);
    const direct = advance(state, input),
      recovered = advance(restored, input);
    expect(recovered).toEqual(direct);
    expect(encodeState(state)).toBe(checkpoint);
    for (const viewer of viewers) {
      const project = (s: typeof state) =>
        gameViewSchema.parse(new Projector(state.gameId, viewer, 's'.repeat(32)).project(s));
      expect(project(restored)).toEqual(project(state));
      expect(project(recovered.state)).toEqual(project(direct.state));
    }
  }
});

test('the 1.6.0 SKY replay preserves every command, checkpoint hash and public purge', () => {
  const { state } = verifyHistory(history as History, (before, after, entry) => {
    expect(stateDigest(encodeState(after))).toBe(entry.stateHash);
    if (after.revision === 4) {
      expect(after.players.alice!.blankNextEvent).toBe(true);
      const entrant = after.ground.find(id => after.cards[id]!.cardId === ids.marine)!;
      expect(tokens(after, entrant)).toBe(2);
    }
    if (after.revision === 5) {
      expect(after.players.alice!.blankNextEvent).toBeUndefined();
      expect(after.facts.slice(before.facts.length).map(f => f.type)).toEqual(['played']);
    }
  });
  expect(state.versions.engine).toBe('1.6.0');
  expect(state.revision).toBe(11);
  expect(damage(state, 'alice')).toBe(7);
  expect(state.players.bob!.discard.map(id => state.cards[id]!.cardId)).toEqual([
    sky(115),
    ids.marine,
  ]);
  for (const viewer of viewers) {
    const view = new Projector(state.gameId, viewer).project(state);
    for (const [owner, expected] of [
      ['alice', [sky(67), sky(165)]],
      ['bob', [sky(165)]],
    ] as const)
      expect(
        view.cards.filter(c => c.zone === 'purged' && c.owner === owner).map(c => c.face!.cardId),
      ).toEqual([...expected]);
  }
  expect(stateDigest(encodeState(state))).toBe(history.stateHash);
});
