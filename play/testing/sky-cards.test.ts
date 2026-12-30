import { expect, test } from 'bun:test';
import { bundledCatalog, release15Catalog, versionsFor } from '../cards/catalog.ts';
import { resolveCrossfireCatalog } from '../../server/lib/crossfire/catalog.ts';
import { prepareDeckSnapshot, decodeDeckSnapshot } from '../admission/decks.ts';
import { supportedCards } from '../cards/registry.ts';
import catalog from '../cards/sky/catalog.json';
import { playCost } from '../engine/state.ts';
import { LocalGame } from '../host/session.ts';
import { Projector } from '../projection/projector.ts';
import { config, setup } from './helpers.ts';
import {
  abilities,
  attack,
  attacks,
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
import { accept, attach, mode, selection, sky } from './sky-helpers.ts';

test('Each pinned SKY identity has exactly one 1.6 definition with its printed attributes and no 1.5 entry', () => {
  expect(catalog.map(c => c.cardNo)).toEqual([
    3, 14, 21, 22, 27, 28, 35, 44, 46, 49, 53, 58, 67, 97, 98, 103, 107, 115, 139, 149, 154, 162,
    165, 167, 194, 195, 206, 210, 212, 215, 219, 250, 257,
  ]);
  for (const row of catalog) {
    const d = bundledCatalog.definition(row.cardId);
    expect(supportedCards.filter(c => c.cardId === row.cardId)).toHaveLength(1);
    expect(() => release15Catalog.definition(row.cardId)).toThrow();
    expect(bundledCatalog.data.titles[row.cardId]).toBe(row.title);
    expect(d).toMatchObject({
      name: row.name,
      kind: row.type.toLowerCase(),
      traits: row.traits,
      aspects: row.aspects,
    });
    expect(!!d.unique).toBe(!!row.subtitle);
    if (d.kind === 'leader' || d.kind === 'unit') {
      expect(d.kind === 'unit' ? d : d.faces.unit).toMatchObject({
        arena: row.arenas[0]!.toLowerCase(),
        power: row.power,
        hp: row.hp,
      });
      expect(d.kind === 'unit' ? d.cost : d.printedCost).toBe(row.cost);
    }
    if (d.kind === 'upgrade')
      expect(d).toMatchObject({
        cost: row.cost,
        attachTo: 'non-vehicle',
        modifiers: { power: row.upgradePower, hp: row.upgradeHp },
      });
    if (d.kind === 'base') expect(d.hp).toBe(row.hp!);
    if (d.kind === 'event') expect(d.cost).toBe(row.cost!);
  }
});

const opening = (no: number) => {
  const deck = config('sky-start-' + no);
  deck.players[0].base = sky(no);
  return setup(new LocalGame(deck, () => 0));
};

test('Tomb of Bane optionally searches the top eight and discards a single card, then randomizes the rest on the bottom', () => {
  const start = opening(21);
  expect(step(start, 'decline-effect').players.alice!.discard).toEqual([]);
  const search = accept(start);
  const top = search.players.alice!.deck.slice(0, 8);
  expect(selection(search)).toEqual({ cards: top, min: 0, max: 1 });
  const result = step(search, 'search', [top[4]!]);
  expect(result.players.alice!.discard).toEqual([top[4]!]);
  expect(result.players.alice!.deck.slice(-7).sort()).toEqual(
    top.filter(id => id !== top[4]).sort(),
  );
  expect(result.players.alice!.deck[0]).toBe(search.players.alice!.deck[8]!);
  expect(result.phaseHistory.ownCardsDiscarded).toContain('alice');
  resume(search, choose(search, 'search', [top[4]!]));
});

test('The Imperial Palace gives both seats an extra card only on the first action phase', () => {
  const s = opening(27);
  expect(s.seats.map(id => s.players[id]!.hand.length)).toEqual([5, 5]);
  let next = step(step(s, 'pass'), 'pass');
  for (let n = 0; n < 2; n++) next = step(next, 'resource');
  expect(next.round).toBe(2);
  expect(next.seats.map(id => next.players[id]!.hand.length)).toEqual([7, 7]);
});

test('Caretaker Village draws two before its private choice, then publicly discards exactly two', () => {
  const s = opening(28);
  const hand = s.players.alice!.hand;
  expect(hand).toHaveLength(6);
  expect(s.players.bob!.hand).toHaveLength(4);
  expect(selection(s)).toMatchObject({ cards: hand, min: 2, max: 2 });
  expect(() => accept(s, hand[0]!)).toThrow();
  const after = accept(s, hand[0]!, hand[5]!);
  expect(after.players.alice!.hand).toEqual(hand.slice(1, 5));
  expect(after.players.alice!.discard).toEqual([hand[0]!, hand[5]!]);
});

test('Coven Enclave matches the friendly leader’s title, including after deployment, and only for units', () => {
  for (const deployedAs of [null, 'unit'] as const) {
    const p = position();
    p.players[0].base.card = sky(22);
    p.players[0].leader = { card: sky(14), deployedAs };
    p.players[0].hand = [
      { card: 'rey--keeping-the-past', ref: 'rey' },
      { card: sky(154), ref: 'anakin' },
      { card: sky(53), ref: 'upgrade' },
    ];
    const { state, refs: r } = scenario(p);
    expect(playCost(state, state.cards[r.rey!]!)).toBe(5);
    expect(playCost(state, state.cards[r.anakin!]!)).toBeGreaterThan(6);
    expect(playCost(state, state.cards[r.upgrade!]!)).toBeGreaterThan(2);
    p.players[0].base.card = ids.base;
    const comparison = scenario(p);
    expect(playCost(comparison.state, comparison.state.cards[comparison.refs.rey!]!)).toBe(7);
  }
});

test('Rey’s action pays for a unit, then privately searches the top three for a Jedi to discard', () => {
  const p = position();
  p.players[0].leader = { card: sky(14), ref: 'rey' };
  p.players[0].hand = [
    { card: ids.marine, ref: 'unit' },
    { card: sky(139), ref: 'event' },
  ];
  p.players[0].resources = resources(8);
  p.players[0].deck!.splice(
    0,
    4,
    { card: sky(58) },
    { card: sky(154), ref: 'match' },
    { card: sky(53) },
    { card: sky(165), ref: 'outside' },
  );
  const { state, refs: r } = scenario(p);
  const choice = use(state, r.rey!);
  expect(choice.cards[r.rey!]!.exhausted).toBe(true);
  expect(() => play(choice, r.event!)).toThrow();
  const search = play(choice, r.unit!);
  expect(search.cards[r.unit!]!.zone).toBe('ground');
  expect(search.players.alice!.resources.filter(id => search.cards[id]!.exhausted)).toHaveLength(
    playCost(state, state.cards[r.unit!]!),
  );
  expect(selection(search).cards).toEqual([r.match!]);
  for (const viewer of [{ role: 'spectator' }, { role: 'player', playerId: 'bob' }] as const) {
    const view = new Projector(search.gameId, viewer).project(search);
    for (const n of [58, 154, 53, 165]) expect(JSON.stringify(view)).not.toContain(sky(n));
    expect(view.decision).toBeNull();
  }
  const done = step(search, 'search', [r.match!]);
  expect(done.players.alice!.discard).toEqual([r.match!]);
  expect(done.players.alice!.deck[0]).toBe(r.outside!);
  resume(search, choose(search, 'search', [r.match!]));
});

test('Declining a Jedi and missing on Rey’s search are indistinguishable to every other viewer', () => {
  const searches = [sky(165), sky(58)].map(card => {
    const p = position();
    p.players[0].leader = { card: sky(14), ref: 'rey' };
    p.players[0].resources = resources(8);
    p.players[0].deck![0] = { card };
    p.players[0].hand = [{ card: ids.marine, ref: 'unit' }, { card }];
    const { state, refs: r } = scenario(p);
    return play(use(state, r.rey!), r.unit!);
  });
  expect(searches.map(s => selection(s).cards.length)).toEqual([1, 0]);
  for (const viewer of [{ role: 'spectator' }, { role: 'player', playerId: 'bob' }] as const) {
    const [match, miss] = searches.map(search => {
      const projector = new Projector(search.gameId, viewer, 's'.repeat(32));
      return [projector.project(search), projector.project(step(search, 'search'))];
    });
    expect(match).toEqual(miss);
  }
});

test('Grogu chooses one trait to inherit, even for a dual-trait card, then resolves the matching effects', () => {
  const p = board(sky(35), true);
  p.players[0].discard = [
    { card: 'sabine-wren--i-learned-the-hard-way', ref: 'both' },
    { card: sky(165), ref: 'jedi' },
  ];
  p.players[0].ground = [{ card: ids.consular, ref: 'friend' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const options = play(state, r.card!);
  expect(mode(options, 'decline-inherit').players.alice!.discard).toHaveLength(2);
  const jedi = accept(mode(options, 'inherit-jedi'), r.both!);
  const damageChoice = target(jedi, r.enemy!);
  expect(targets(damageChoice)).toEqual([state.players.alice!.base, state.players.bob!.base]);
  const dealt = target(damageChoice, state.players.bob!.base);
  expect(damage(dealt)).toBe(2);
  expect(dealt.cards[r.enemy!]!.damage).toBe(2);
  expect(tokens(dealt, r.card!)).toBe(0);
  const mando = mode(options, 'inherit-mandalorian');
  expect(selection(mando).cards).toEqual([r.both!]);
  const choice = accept(mando, r.both!);
  expect(targets(choice)).toEqual([r.friend!]);
  const given = target(choice, r.friend!);
  expect(tokens(given, r.card!)).toBe(1);
  expect(tokens(given, r.friend!)).toBe(1);
  expect(damage(given)).toBe(0);
});

test('Albrekh searches eight, draws the upgrade and discounts just the next copy by two', () => {
  const p = board(sky(46), true);
  p.players[0].deck![7] = { card: sky(53), ref: 'found' };
  p.players[0].deck![8] = { card: sky(167), ref: 'outside' };
  p.players[0].hand!.push({ card: sky(53), ref: 'copy' }, { card: sky(219), ref: 'other' });
  const { state, refs: r } = scenario(p);
  const search = play(state, r.card!);
  expect(selection(search).cards).toEqual([r.found!]);
  expect(step(search, 'search').playModifiers).toEqual([]);
  const next = step(step(search, 'search', [r.found!]), 'pass');
  expect(next.players.alice!.hand).toContain(r.found!);
  expect(next.players.alice!.deck[0]).toBe(r.outside!);
  const cost = playCost(state, state.cards[r.copy!]!);
  for (const id of [r.found!, r.copy!]) expect(playCost(next, next.cards[id]!)).toBe(cost - 2);
  expect(playCost(next, next.cards[r.other!]!)).toBe(playCost(state, state.cards[r.other!]!));
  const other = attach(next, r.other!, r.card!);
  expect(other.playModifiers).toHaveLength(1);
  const used = attach(step(other, 'pass'), r.copy!, r.card!);
  expect(used.playModifiers).toEqual([]);
  expect(playCost(used, used.cards[r.found!]!)).toBe(cost);
  resume(
    next,
    choose(next, i => i.kind === 'play' && i.card === r.copy),
  );
});

test('Supporting UA-TT can split up to five healing among damaged friendly units only', () => {
  const p = board(sky(49), true);
  p.players[0].base.damage = 4;
  p.players[0].ground = [
    { card: ids.consular, ref: 'first', damage: 2 },
    { card: ids.consular, ref: 'second', damage: 4 },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy', damage: 3 }];
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  expect(selection(choice)).toMatchObject({ cards: [r.first!, r.second!], min: 0, max: 5 });
  expect(() => accept(choice, r.first!, r.first!, r.first!)).toThrow();
  expect(accept(choice).cards[r.first!]!.damage).toBe(2);
  const healed = accept(choice, r.first!, r.first!, r.second!, r.second!, r.second!);
  expect(healed.cards[r.first!]!.damage).toBe(0);
  expect(healed.cards[r.second!]!.damage).toBe(1);
  expect(healed.cards[r.enemy!]!.damage).toBe(3);
  expect(damage(healed, 'alice')).toBe(4);
});

test('Small Fry requires another friendly unique unit, including a deployed leader', () => {
  for (const [card, deployed, amount] of [
    [ids.marine, false, 0],
    [sky(206), false, 1],
    [ids.marine, true, 1],
  ] as const) {
    const p = board(sky(58), true);
    if (deployed) p.players[0].leader.deployedAs = 'unit';
    p.players[0].ground = [{ card }];
    p.players[1].ground = [{ card: sky(165) }];
    const g = scenario(p);
    expect(tokens(play(g.state, g.refs.card!), g.refs.card!)).toBe(amount);
  }
});

test('Like My Father Before Me inherits a Jedi to defeat a non-leader and restores five on attack', () => {
  const p = board(sky(67), true);
  p.players[0].discard = [{ card: sky(154), ref: 'jedi' }, { card: sky(58) }];
  p.players[0].base.damage = 8;
  p.players[1].leader.deployedAs = 'unit';
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const inherit = play(state, r.card!);
  expect(selection(inherit).cards).toEqual([r.jedi!]);
  const choice = accept(inherit, r.jedi!);
  expect(targets(choice)).toContain(r.enemy!);
  expect(targets(choice)).not.toContain(state.players.bob!.leader);
  expect(target(choice, r.enemy!).cards[r.enemy!]!.zone).toBe('discard');
  const q = board(sky(67));
  q.players[0].base.damage = 8;
  const g = scenario(q);
  expect(damage(attack(g.state, g.refs.card!), 'alice')).toBe(3);
});

test('Trudgen triggers separately for each enemy defeat but never for a friendly defeat', () => {
  const p = board(sky(97));
  p.players[0].ground!.push({ card: ids.marine, ref: 'other' });
  p.players[1].ground = [{ card: ids.marine }, { card: ids.marine }];
  const { state, refs: r } = scenario(p);
  expect(defeat(state, r.other!).execution.decision!.kind).toBe('action');
  const choice = effects(state, [{ kind: 'defeat-units', filter: { controller: 'enemy' } }]);
  expect(targets(choice)).toEqual([r.card!, r.other!]);
  const second = target(choice, r.card!);
  expect(tokens(second, r.card!)).toBe(1);
  expect(tokens(target(second, r.other!), r.other!)).toBe(1);
});

test('Hux checks the current leader and enemy ground presence independently', () => {
  const p = board(sky(98));
  p.players[1].space = [{ card: ids.fighter }];
  const off = scenario(p);
  expect(stats(off.state, off.refs.card!)).toEqual({ power: 4, hp: 5 });
  expect(abilities(off.state, off.refs.card!).keywords).not.toContain('Overwhelm');
  expect(attacks(off.state)).toContain(off.state.players.bob!.base);
  p.players[0].leader.card = sky(3);
  p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  expect(stats(state, r.card!)).toEqual({ power: 4, hp: 7 });
  expect(abilities(state, r.card!).keywords).toContain('Overwhelm');
  expect(attacks(state)).toEqual([r.enemy!]);
  expect(attacks(defeat(state, r.enemy!))).toContain(state.players.bob!.base);
  expect(damage(attack(state, r.card!, r.enemy!))).toBe(1);
});

test('Night Buzzard intercepts space attacks with Sentinel and deals Overwhelm excess', () => {
  const p = board(sky(103));
  p.players[1].space = [{ card: ids.fighter, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  expect(attacks(step(state, 'pass'))).toEqual([r.card!]);
  expect(damage(attack(state, r.card!, r.enemy!))).toBe(4 - stats(state, r.enemy!).hp);
});

test('Shmi inherits a Force card, then searches the top five for a Force unit and draws it', () => {
  const p = board(sky(107), true);
  p.players[0].discard = [{ card: sky(58), ref: 'force' }, { card: ids.marine }];
  p.players[0].deck![0] = { card: 'force-choke' };
  p.players[0].deck![4] = { card: sky(149), ref: 'match' };
  p.players[0].deck![5] = { card: sky(165), ref: 'outside' };
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  expect(selection(choice).cards).toEqual([r.force!]);
  const search = accept(choice, r.force!);
  expect(selection(search).cards).toEqual([r.match!]);
  const result = step(search, 'search', [r.match!]);
  expect(result.players.alice!.hand).toEqual([r.match!]);
  expect(result.players.alice!.deck[0]).toBe(r.outside!);
  expect(result.players.alice!.purged).toEqual([r.force!]);
  expect(
    new Projector(state.gameId, { role: 'spectator' })
      .project(result)
      .events.some(e => e.cards.some(c => c.cardId === sky(149))),
  ).toBe(true);
});

test('Rose blanks the next opponent event on play or defeat while retaining its normal cost and play history', () => {
  const p = board(sky(115), true);
  p.players[1].resources = resources();
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  p.players[1].hand = [
    { card: sky(139), ref: 'a' },
    { card: sky(139), ref: 'b' },
  ];
  const { state, refs: r } = scenario(p);
  const active = play(state, r.card!);
  expect(active.players.alice!.blankNextEvent).toBeUndefined();
  expect(active.players.bob!.blankNextEvent).toBe(true);
  expect(
    new Projector(active.gameId, { role: 'spectator' }).project(active).players[1]!.blankNextEvent,
  ).toBe(true);
  for (const start of [active, defeat(active, r.card!)]) {
    const first = play(start, r.a!);
    expect(first.players.bob!.blankNextEvent).toBeUndefined();
    expect(first.execution.decision!.kind).toBe('action');
    expect(first.players.bob!.discard).toContain(r.a!);
    expect(first.roundHistory.plays.at(-1)!.card.instanceId).toBe(r.a!);
    expect(first.players.bob!.resources.filter(id => first.cards[id]!.exhausted)).toHaveLength(
      playCost(start, start.cards[r.a!]!),
    );
    expect(targets(play(step(first, 'pass'), r.b!))).toEqual([r.enemy!]);
  }
  const consumed = play(active, r.a!);
  expect(defeat(consumed, r.card!).players.bob!.blankNextEvent).toBe(true);
  const regroup = step(step(active, 'pass'), 'pass');
  expect(regroup.players.bob!.blankNextEvent).toBe(true);
  const next = step(step(regroup, 'resource'), 'resource');
  expect(next.players.bob!.blankNextEvent).toBeUndefined();
  resume(
    active,
    choose(active, i => i.kind === 'play' && i.card === r.a),
  );
});

test('Bash uses the chosen friendly dealer’s remaining HP and restricts the other unit to its arena', () => {
  const p = board(sky(139), true);
  p.players[0].ground = [
    { card: ids.consular, ref: 'dealer', damage: 2 },
    { card: ids.marine, ref: 'friend' },
  ];
  p.players[1].ground = [{ card: ids.consular, ref: 'other' }];
  p.players[1].space = [{ card: ids.fighter }];
  const { state, refs: r } = scenario(p);
  const dealer = play(state, r.card!);
  expect(targets(dealer)).toEqual([r.dealer!, r.friend!]);
  const choice = target(dealer, r.dealer!);
  expect(targets(choice)).toEqual([r.friend!, r.other!]);
  const result = target(choice, r.other!);
  expect(result.cards[r.other!]!.damage).toBe(5);
  expect(result.facts.find(f => f.type === 'damage')!.cards.map(c => c.instanceId)).toContain(
    r.dealer!,
  );
});

test('Vader counts each Anakin by title and immediately loses Saboteur when one is purged', () => {
  const p = board(sky(149));
  p.players[0].discard = [
    { card: sky(58) },
    { card: sky(154), ref: 'jedi' },
    { card: sky(58) },
    { card: sky(165) },
  ];
  p.players[1].discard = [{ card: sky(58) }];
  p.players[0].ground!.push({ card: sky(257), ref: 'osha' });
  const { state, refs: r } = scenario(p);
  expect(stats(state, r.card!).power).toBe(10);
  expect(abilities(state, r.card!).keywords).toContain('Saboteur');
  const next = accept(attack(state, r.osha!), r.jedi!);
  expect(stats(next, r.card!).power).toBe(8);
  expect(abilities(next, r.card!).keywords).not.toContain('Saboteur');
  expect(next.players.alice!.purged).toEqual([r.jedi!]);
});

test('I’m Taking Him Now chooses five to one enemy or two to every enemy in both arenas', () => {
  const p = board(sky(154), true);
  p.players[1].ground = [{ card: ids.consular, ref: 'ground' }];
  p.players[1].space = [{ card: sky(103), ref: 'space' }];
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  const one = mode(choice, 'deal-5-to-an-enemy-unit');
  expect(targets(one)).toEqual([r.ground!, r.space!]);
  const five = target(one, r.space!);
  expect(five.cards[r.ground!]!.damage).toBe(0);
  expect(five.cards[r.space!]!.damage).toBe(5);
  const both = mode(choice, 'deal-2-to-each-enemy-unit');
  for (const id of [r.space!, r.ground!]) expect(both.cards[id]!.damage).toBe(2);
  expect(both.cards[r.card!]!.damage).toBe(0);
  expect(abilities(both, r.card!).keywords).toContain('Overwhelm');
});

test('Adi Gallia grants either phase keyword and can stack her own Raid', () => {
  const p = board(sky(162), true);
  p.players[0].ground = [{ card: ids.marine, ref: 'friend' }];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  const raid = mode(choice, 'grant-raid-3');
  expect(targets(raid)).toEqual([r.friend!, r.card!]);
  const self = target(raid, r.card!);
  expect(abilities(self, r.card!).raid).toBe(6);
  expect(abilities(self, r.card!).keywords).toContain('Overwhelm');
  const ready = step(step(self, 'pass'), 'pass');
  expect(abilities(ready, r.card!).raid).toBe(3);
  const shared = target(mode(choice, 'grant-overwhelm'), r.friend!);
  expect(abilities(shared, r.friend!).keywords).toContain('Overwhelm');
});

test('Mace doubles his current power only when attacking a unit and keeps Overwhelm', () => {
  const p = board(sky(165));
  p.attachments = [{ card: 'experience', unit: 'card' }];
  p.players[1].ground = [{ card: ids.consular, ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  expect(damage(attack(state, r.card!))).toBe(5);
  const combat = attack(state, r.card!, r.enemy!);
  expect(combat.cards[r.enemy!]!.zone).toBe('discard');
  expect(damage(combat)).toBe(3);
  expect(stats(combat, r.card!).power).toBe(5);
});

test('The Skywalker Lightsaber inherits Jedi after attachment and deals four to any unit', () => {
  const p = board(sky(167), true);
  p.players[0].ground = [{ card: ids.consular, ref: 'friend' }];
  p.players[1].space = [{ card: sky(103), ref: 'enemy' }];
  p.players[0].discard = [{ card: sky(165), ref: 'jedi' }];
  const { state, refs: r } = scenario(p);
  const payment = attach(state, r.card!, r.friend!);
  expect(stats(payment, r.friend!)).toEqual({ power: 5, hp: 9 });
  const choice = accept(payment, r.jedi!);
  expect(targets(choice)).toEqual([r.friend!, r.enemy!]);
  expect(target(choice, r.enemy!).cards[r.enemy!]!.damage).toBe(4);
  expect(accept(payment).players.alice!.purged).toBeUndefined();
});

test('Shu Mai can inherit any number of Separatists before readying one resource per card', () => {
  const p = board(sky(194));
  p.players[0].discard = [
    { card: sky(194), ref: 'first' },
    { card: sky(194), ref: 'second' },
    { card: ids.marine },
  ];
  p.players[0].resources = resources(3).map(c => ({ ...c, exhausted: true }));
  const { state, refs: r } = scenario(p);
  const choice = attack(state, r.card!);
  expect(selection(choice)).toEqual({ min: 0, max: 2, cards: [r.first!, r.second!] });
  expect(damage(accept(choice))).toBe(2);
  const first = accept(choice, r.second!, r.first!);
  expect(first.players.alice!.purged).toEqual([r.second!, r.first!]);
  expect(damage(first)).toBe(0);
  const [a, b, c] = first.players.alice!.resources;
  const second = accept(first, a!);
  expect(second.cards[a!]!.exhausted).toBe(false);
  expect(second.cards[b!]!.exhausted).toBe(true);
  const done = accept(second, b!);
  expect(done.cards[b!]!.exhausted).toBe(false);
  expect(done.cards[c!]!.exhausted).toBe(true);
  expect(damage(done)).toBe(2);
  resume(second, choose(second, 'accept-effect', [b!]));
});

test('Aayla readies only the next Jedi unit played that phase', () => {
  const p = board(sky(206));
  p.players[0].hand = [
    { card: ids.marine, ref: 'other' },
    { card: 'jedi-knight', ref: 'a' },
    { card: 'jedi-knight', ref: 'b' },
  ];
  const { state, refs: r } = scenario(p);
  const choice = step(attack(state, r.card!), 'pass');
  const other = play(choice, r.other!);
  expect(other.cards[r.other!]!.exhausted).toBe(true);
  const first = play(step(other, 'pass'), r.a!);
  expect(first.cards[r.a!]!.exhausted).toBe(false);
  const second = play(step(first, 'pass'), r.b!);
  expect(second.cards[r.b!]!.exhausted).toBe(true);
  expect(step(choice, 'pass').playModifiers).toEqual([]);
});

test('Ezra optionally discards a card and returns a matching non-leader to its owner’s hand', () => {
  const p = board(sky(210), true);
  p.players[0].hand!.push({ card: ids.marine, ref: 'discard' });
  p.players[1].ground = [
    { card: ids.marine, controller: 'alice', ref: 'stolen' },
    { card: ids.consular, ref: 'too-expensive' },
  ];
  p.players[1].leader = { card: 'leia-organa--someone-who-loves-you', deployedAs: 'unit' };
  const { state, refs: r } = scenario(p);
  const optional = play(state, r.card!);
  expect(accept(optional).players.alice!.hand).toEqual([r.discard!]);
  const result = accept(optional, r.discard!);
  expect(targets(result)).toEqual([r.stolen!]);
  const done = target(result, r.stolen!);
  expect(done.players.alice!.discard).toEqual([r.discard!]);
  expect(done.players.bob!.hand).toEqual([r.stolen!]);
  resume(optional, choose(optional, 'accept-effect', [r.discard!]));
});

test('See You Around, Kid exhausts both sides of one arena, then defeats himself at regroup', () => {
  const p = board(sky(212), true);
  p.players[0].ground = [{ card: ids.marine, ref: 'own' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
  p.players[1].space = [{ card: ids.fighter, ref: 'fighter' }];
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  for (const arena of ['ground', 'space']) {
    const next = mode(choice, arena);
    expect(next.cards[r.own!]!.exhausted).toBe(arena === 'ground');
    expect(next.cards[r.enemy!]!.exhausted).toBe(arena === 'ground');
    expect(next.cards[r.fighter!]!.exhausted).toBe(arena === 'space');
    const regroup = step(step(next, 'pass'), 'pass');
    expect(regroup.phase).toBe('regroup');
    expect(regroup.cards[r.card!]!.zone).toBe('discard');
  }
});

test('Leia inherits another Force card and may return herself but cannot return a deployed leader', () => {
  const p = board(sky(215), true);
  p.players[0].discard = [{ card: sky(58), ref: 'force' }, { card: ids.marine }];
  p.players[1].ground = [{ card: ids.consular, ref: 'other' }];
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const choice = play(state, r.card!);
  expect(selection(choice).cards).toEqual([r.force!]);
  const inherited = accept(choice, r.force!);
  expect(targets(inherited).sort()).toEqual([r.card!, r.other!].sort());
  expect(target(inherited, r.card!).players.alice!.hand).toEqual([r.card!]);
  expect(target(inherited, r.other!).players.bob!.hand).toEqual([r.other!]);
});

test('Leia’s Lightsaber offers its first-strike attack only to Rey or Leia Organa', () => {
  for (const card of [sky(215), 'rey--skywalker', ids.marine]) {
    const p = board(sky(219), true);
    p.players[0].ground = [{ card, ref: 'user' }];
    p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
    const { state, refs: r } = scenario(p);
    const attached = attach(state, r.card!, r.user!);
    if (card === ids.marine) {
      expect(attached.execution.decision!.kind).toBe('action');
      continue;
    }
    expect(step(attached, 'decline-effect').cards[r.user!]!.exhausted).toBe(false);
    const result = attack(attached, r.user!, r.enemy!);
    expect(result.cards[r.enemy!]!.zone).toBe('discard');
    expect(result.cards[r.user!]!.damage).toBe(0);
    expect(result.cards[r.user!]!.exhausted).toBe(true);
  }
});

test('Kylo’s Helmet plays the exact discarded upgrade on Kylo only, charging its ordinary cost', () => {
  const p = position();
  p.players[0].leader = { card: sky(3), deployedAs: 'unit', ref: 'kylo' };
  p.players[0].resources = resources(1);
  p.players[0].discard = [
    { card: sky(250), ref: 'helmet' },
    { card: sky(250), ref: 'other' },
  ];
  p.players[0].ground = [{ card: ids.marine, ref: 'marine' }];
  const { state, refs: r } = scenario(p);
  const action = use(state, r.helmet!);
  expect(action.execution.decision!.options.map(o => o.intent)).toEqual([
    { kind: 'play', card: r.helmet!, target: r.kylo! },
  ]);
  const result = attach(action, r.helmet!, r.kylo!);
  expect(result.cards[r.helmet!]!.attachedTo!.instanceId).toBe(r.kylo!);
  expect(stats(result, r.kylo!).hp).toBe(9);
  expect(result.players.alice!.discard).toEqual([r.other!]);
  expect(result.cards[result.players.alice!.resources[0]!]!.exhausted).toBe(true);
  const poor = step(result, 'pass');
  expect(() => use(poor, r.other!)).toThrow();
  p.players[0].leader.deployedAs = null;
  const g = scenario(p);
  expect(() => use(g.state, g.refs.helmet!)).toThrow();
});

test('Each SKY upgrade can attach from hand to a non-Vehicle but never to a Vehicle', () => {
  for (const n of [53, 167, 219, 250]) {
    const p = board(sky(n), true);
    p.players[0].ground = [
      { card: ids.marine, ref: 'unit' },
      { card: sky(49), ref: 'vehicle' },
    ];
    const { state, refs: r } = scenario(p);
    expect(() => attach(state, r.card!, r.vehicle!)).toThrow();
    expect(attach(state, r.card!, r.unit!).cards[r.card!]!.attachedTo!.instanceId).toBe(r.unit!);
  }
});

test('Osha’s optional Ambush can immediately purge the unit she defeats', () => {
  const p = board(sky(257), true);
  p.players[1].ground = [{ card: 'guardian-of-the-whills', ref: 'enemy' }];
  const { state, refs: r } = scenario(p);
  const ambush = play(state, r.card!);
  expect(targets(ambush)).toEqual([r.enemy!]);
  const purge = target(ambush, r.enemy!);
  expect(selection(purge).cards).toEqual([r.enemy!]);
  const next = accept(purge, r.enemy!);
  expect(tokens(next, r.card!)).toBe(1);
  expect(next.players.bob!.purged).toEqual([r.enemy!]);
});

test('The preview-aware provider admits all 33 canonical SKY IDs only when present and supported, then freezes them', async () => {
  const versions = versionsFor(bundledCatalog);
  const rows = Object.fromEntries(catalog.map(card => [card.cardId, card]));
  let active = true;
  const provider = async () => (active ? rows : {});
  for (const [leader, base] of [
    [3, 21],
    [14, 22],
    [3, 27],
    [14, 28],
  ] as const) {
    const raw = {
      source: { deckId: '11111111-1111-4111-8111-111111111111', format: 1, kind: 'normal' },
      leader: sky(leader),
      leader2: null,
      base: sky(base),
      mainboard: catalog
        .filter(c => c.type !== 'Base' && c.type !== 'Leader')
        .map(c => ({ cardId: c.cardId, quantity: 2 })),
      sideboard: [],
      reserve: [],
    };
    active = true;
    const merged = await resolveCrossfireCatalog(provider);
    const admitted = prepareDeckSnapshot(raw, merged, versions.format);
    if (!admitted.ok) throw new Error(JSON.stringify(admitted.issues));
    expect(admitted.snapshot.cardIdentities).toHaveLength(29);
    expect(admitted.snapshot.versions.cards).toBe(bundledCatalog.pin);
    const previous = prepareDeckSnapshot(
      raw,
      merged,
      versions.format,
      versionsFor(release15Catalog),
    );
    expect(previous.ok).toBe(false);
    if (!previous.ok)
      expect(previous.issues.filter(i => i.code === 'unsupported-card')).toHaveLength(29);
    active = false;
    const expired = await resolveCrossfireCatalog(provider);
    expect(prepareDeckSnapshot(raw, expired, versions.format).ok).toBe(false);
    expect(decodeDeckSnapshot(admitted.snapshot, expired)).toEqual(admitted.snapshot);
  }
});
