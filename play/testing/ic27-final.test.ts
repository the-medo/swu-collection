import sky from '../cards/sky/catalog.json';
import { expect, test } from 'bun:test';
import { bundledCatalog, release15Catalog } from '../cards/catalog.ts';
import { additions } from '../cards/release-1.6.ts';
import { cardDefinition, supportedCards } from '../cards/registry.ts';
import { playCost } from '../engine/state.ts';
import { encodeState, decodeState } from '../engine/checkpoint.ts';
import { advance } from '../engine/advance.ts';
import {
  ids,
  card,
  gameWith,
  scenario,
  resources,
  step,
  target,
  play,
  attack,
  use,
  choose,
} from './ic27-helpers.ts';
import {
  abilities,
  damage,
  stats,
  targets,
  resume,
  blank,
  defeat,
  board,
  tokens,
} from './early-set-completion-helpers.ts';
import pins from './fixtures/ts26-ic27.json';
import icons from '../cards/ic27/catalog.json';
import {
  abilityOrigins,
  abilitiesFrom,
  hasUnitAbilities,
  supportOrigins,
} from '../engine/effective-abilities.ts';

test('Crossfire has one definition per official identity and preserves the 1.5 preview bundle', async () => {
  const official = await Bun.file(
    new URL('../../server/db/json/card-list.json', import.meta.url),
  ).json();
  expect(Object.keys(official)).toHaveLength(2559);
  for (const [set, count] of [
    ['ic27', 196],
    ['ts26', 87],
  ] as const) {
    const ids = Object.keys(official).filter(id =>
      Object.values<{ set: string }>(official[id].variants).some(v => v.set === set),
    );
    expect(ids).toHaveLength(count);
    for (const id of ids) expect(bundledCatalog.definition(id).cardId).toBe(id);
  }
  const officialIds = supportedCards.map(c => c.cardId).filter(id => Object.hasOwn(official, id));
  expect(officialIds.sort()).toEqual(Object.keys(official).sort());
  expect(supportedCards.map(c => c.cardId).sort()).toEqual(
    [...Object.keys(official), ...sky.map(c => c.cardId)].sort(),
  );
  expect(bundledCatalog.data.titles).toEqual({
    ...Object.fromEntries(Object.keys(official).map(id => [id, official[id].title])),
    ...Object.fromEntries(sky.map(c => [c.cardId, c.title])),
  });
  expect(release15Catalog.data.cards).toHaveLength(2473);
  expect(release15Catalog.pin).toBe(
    '1.5.0@f36112a927f9b5d2a82bafb3c7cdd5797c801e0c83ac9adf0410cbfc3a62761d',
  );
  expect(release15Catalog.find('rose--in-the-fight')).toBeDefined();
  expect(bundledCatalog.find('rose--in-the-fight')).toBeUndefined();
  expect(cardDefinition('rose-tico--in-the-fight').name).toBe('Rose Tico, In the Fight');
  for (const row of icons) {
    const source = official[row.cardId];
    expect(row.name).toBe(source.name);
    expect(row.title).toBe(source.title);
    expect(row.type).toBe(source.type);
    expect(row.cost).toBe(source.cost);
    expect(row.power).toBe(source.power);
    expect(row.hp).toBe(source.hp);
    for (const key of ['aspects', 'arenas', 'traits'] as const)
      expect(row[key].toSorted()).toEqual(source[key].toSorted());
  }
  expect(icons.find(row => row.cardNo === 57)!.text).toBe(official[card(57)].text);
  expect(additions).toHaveLength(86);
  for (const definition of additions) {
    const source = official[definition.cardId];
    const pin = pins[definition.cardId as keyof typeof pins];
    const { unique, ...text } = pin;
    expect(source).toMatchObject(text);
    expect(!!cardDefinition(definition.cardId).unique).toBe(unique);
    expect(definition.name).toBe(source.name);
    expect([...definition.aspects].sort()).toEqual([...source.aspects].sort());
    expect([...definition.traits].sort()).toEqual([...source.traits].sort());
  }
});

test('1.6.0 Krennic discounts printed costs seven and eight but excludes six', () => {
  const p = gameWith(57, false);
  p.players[0].resources = resources(6);
  p.players[0].hand = [
    { card: 'hyperspace-wayfarer', ref: 'six' },
    { card: 'ohnaka-gang-bandits', ref: 'seven' },
    { card: 'rey--skywalker', ref: 'eight' },
  ];
  const { state, refs: r } = scenario(p);
  const choice = use(state, r.card!);
  expect(choice.cards[r.card!]!.exhausted).toBe(true);
  expect(
    choice.execution.decision!.options.flatMap(o =>
      o.intent.kind === 'play' ? [o.intent.card] : [],
    ),
  ).toEqual([r.seven!, r.eight!]);
  for (const [id, paid] of [
    [r.seven!, 5],
    [r.eight!, 6],
  ] as const) {
    const next = play(choice, id);
    expect(next.cards[id]!.zone).toBe('ground');
    expect(next.players.alice!.resources.filter(c => next.cards[c]!.exhausted)).toHaveLength(paid);
  }
  expect(step(choice, 'decline-effect').players.alice!.hand).toHaveLength(3);
  resume(
    choice,
    choose(choice, i => i.kind === 'play' && i.card === r.eight),
  );
});

// Official IC27 face text, v8 §§3.4, 6.4 and 7.6. A use pays costs before
// targeting. A deployment threshold counts exhausted resources too.
test('Maul pays one resource and exhausts, deploys ready and may decline his attack damage', () => {
  const p = gameWith(5);
  p.players[0].resources = resources(5);
  p.players[1].ground = [
    { card: ids.consular, ref: 'one' },
    { card: ids.consular, ref: 'two' },
  ];
  const { state, refs: r } = scenario(p);
  let s = use(state, r.card!);
  expect(s.cards[r.card!]!.exhausted).toBe(true);
  expect(s.players.alice!.resources.filter(id => s.cards[id]!.exhausted)).toHaveLength(1);
  expect(targets(s)).toEqual([r.one!, r.two!]);
  expect(() => step(s, 'decline-effect')).toThrow();
  resume(
    s,
    choose(s, i => i.kind === 'target' && i.card === r.two),
  );
  s = target(s, r.two!);
  expect(s.cards[r.one!]!.damage).toBe(0);
  expect(s.cards[r.two!]!.damage).toBe(1);
  s = use(step(s, 'pass'), r.card!, 'deploy');
  expect(stats(s, r.card!)).toMatchObject({ power: 4, hp: 5 });
  expect(s.cards[r.card!]!.exhausted).toBe(false);
  s = attack(step(s, 'pass'), r.card!);
  expect(targets(s)).toContain(r.card!);
  expect(damage(step(s, 'decline-effect'))).toBe(4);
  const hit = target(s, r.two!);
  expect(hit.cards[r.two!]!.damage).toBe(2);
  const returned = defeat(hit, r.card!);
  expect(returned.cards[r.card!]!).toMatchObject({
    zone: 'base',
    exhausted: true,
    abilityUses: { deploy: 1 },
  });
});
test('Maul has no free action with no resources and a failed Epic uses its independent limit', () => {
  const p = gameWith(5);
  p.players[0].resources = [];
  const { state, refs: r } = scenario(p);
  expect(() => use(state, r.card!)).toThrow();
  const early = use(state, r.card!, 'deploy');
  expect(early.cards[r.card!]!).toMatchObject({ zone: 'base', abilityUses: { deploy: 1 } });
  expect(() => use(step(early, 'pass'), r.card!, 'deploy')).toThrow();
});

test('Obi-Wan chooses between a discounted exact defeat and a unit that just entered', () => {
  const p = gameWith(42);
  p.players[0].discard = [
    { card: ids.marine, ref: 'old' },
    { card: ids.marine, ref: 'new' },
  ];
  p.players[1].ground = [
    { card: ids.marine, ref: 'in' },
    { card: ids.marine, ref: 'out' },
  ];
  p.defeatedThisPhase = ['new'];
  p.enteredThisPhase = ['in'];
  const { state, refs: r } = scenario(p);
  const s = step(play(state, r.card!), 'accept-effect');
  const recover = step(s, i => i.kind === 'choose-mode' && i.mode === 'recover');
  expect(() => play(recover, r.old!)).toThrow();
  expect(play(recover, r.new!).cards[r.new!]!.resourcesPaid).toBe(0);
  const weaken = step(s, i => i.kind === 'choose-mode' && i.mode === 'weaken');
  expect(targets(weaken)).toContain(r.in!);
  expect(targets(weaken)).not.toContain(r.out!);
  expect(target(weaken, r.in!).cards[r.in!]!.zone).toBe('discard');
});
test('Exhausted Raddus taxes opposing plays only, and restores three on attack', () => {
  const p = gameWith(43, false);
  p.players[0].base.damage = 5;
  p.players[1].hand = [{ card: ids.marine, ref: 'hand' }];
  p.players[0].hand = [{ card: ids.marine, ref: 'ours' }];
  const { state, refs: r } = scenario(p);
  const before = playCost(state, state.cards[r.hand!]!);
  const s = attack(state, r.card!);
  expect(damage(s, 'alice')).toBe(2);
  expect(playCost(s, s.cards[r.hand!]!)).toBe(before + 3);
  expect(playCost(s, s.cards[r.ours!]!)).toBe(before);
  blank(s, r.card!);
  expect(playCost(s, s.cards[r.hand!]!)).toBe(before);
});
test('Padmé buffs other friendly Heroism units only, while Tantive IV grants Rebel Raid and Saboteur', () => {
  const p = gameWith(83, false);
  p.players[0].ground!.push(
    { card: ids.marine, ref: 'rebel' },
    { card: ids.trooper, ref: 'enemy' },
  );
  p.players[0].space = [{ card: card(160), ref: 'ship' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'other' }];
  const { state: s, refs: r } = scenario(p);
  expect(abilities(s, r.card!).keywords).toContain('Sentinel');
  expect(stats(s, r.card!).power).toBe(5);
  expect(stats(s, r.rebel!)).toMatchObject({ power: 6, hp: 6 });
  expect(stats(s, r.other!).power).toBe(3);
  expect(stats(s, r.enemy!).power).toBe(3);
  expect(abilities(s, r.rebel!).keywords).toContain('Saboteur');
  expect(abilities(s, r.ship!).raid).toBe(0);
  expect(damage(attack(s, r.rebel!))).toBe(8);
});
test('Third Sister collects both ground targets before simultaneous damage, even with no enemy ground unit', () => {
  const p = gameWith(102, false);
  p.players[1].space = [{ card: ids.fighter, ref: 'ship' }];
  const solo = scenario(p);
  expect(
    target(attack(solo.state, solo.refs.card!), solo.refs.card!).cards[solo.refs.card!]!.damage,
  ).toBe(1);
  p.players[1].ground = [{ card: ids.marine, ref: 'unit' }];
  const { state, refs: r } = scenario(p);
  const s = target(attack(state, r.card!), r.card!);
  expect(s.cards[r.card!]!.damage).toBe(0);
  expect(targets(s)).toEqual([r.unit!]);
  const hit = target(s, r.unit!);
  expect(hit.cards[r.unit!]!.damage).toBe(1);
  expect(hit.cards[r.card!]!.damage).toBe(1);
});
test('Kylo readies only on the first attack of the exact incarnation this phase', () => {
  const { state, refs: r } = scenario(gameWith(106, false));
  const once = attack(state, r.card!);
  expect(once.cards[r.card!]!.exhausted).toBe(false);
  const twice = attack(step(once, 'pass'), r.card!);
  expect(twice.cards[r.card!]!.exhausted).toBe(true);
  expect(damage(twice)).toBe(10);
});
test('Snoke draws for defeats among the other damaged friendly copies only', () => {
  const p = gameWith(109);
  p.players[0].ground = [
    { card: ids.marine, ref: 'dead' },
    { card: ids.marine, ref: 'safe' },
  ];
  p.players[1].ground = [{ card: ids.marine, ref: 'enemy' }];
  p.attachments = [{ card: 'shield', unit: 'safe' }];
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.cards[r.dead!]!.zone).toBe('discard');
  expect(s.cards[r.enemy!]!.zone).toBe('discard');
  expect(s.cards[r.safe!]!.zone).toBe('ground');
  expect(tokens(s, r.safe!, 'shield')).toBe(0);
  expect(s.cards[r.card!]!.damage).toBe(0);
  expect(s.players.alice!.hand).toHaveLength(1);
});
test('Hera observes another Rebel play and can damage either base', () => {
  const p = gameWith(117);
  p.players[0].hand!.push({ card: ids.marine, ref: 'unit' });
  const { state, refs: r } = scenario(p);
  const other = play(step(play(state, r.card!), 'pass'), r.unit!);
  expect(targets(other)).toHaveLength(2);
  expect(damage(target(other, other.players.bob!.base))).toBe(1);
});
test('R2-D2 can ready, damage ground only or privately inspect the top card', () => {
  const p = gameWith(151, false);
  p.players[0].resources = [{ card: ids.marine, ref: 'resource', exhausted: true }];
  p.players[1].space = [{ card: ids.fighter }];
  const { state, refs: r } = scenario(p);
  const s = attack(state, r.card!);
  const pick = (mode: string) => step(s, i => i.kind === 'choose-mode' && i.mode === mode);
  expect(step(pick('ready'), 'accept-effect', [r.resource!]).cards[r.resource!]!.exhausted).toBe(
    false,
  );
  expect(targets(pick('damage'))).toEqual([r.card!]);
  expect(pick('look').execution.decision!.playerId).toBe('alice');
});
test('Han searches before random discard and the selected card is in the random pool', () => {
  const p = gameWith(155);
  p.players[0].hand!.push({ card: ids.fighter, ref: 'other' });
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(s.execution.decision!.selection!.cards).toHaveLength(10);
  let next = advance(s, choose(s, 'search', [s.players.alice!.deck[1]!])).state;
  expect(next.execution.random!.bounds).toHaveLength(8);
  const input = {
    type: 'random' as const,
    gameId: next.gameId,
    expectedRevision: next.revision,
    requestId: next.execution.random!.id,
    values: next.execution.random!.bounds.map(() => 0),
  };
  resume(next, input);
  next = advance(next, input).state;
  expect(next.execution.random!.bounds).toEqual([2]);
  const result = advance(next, {
    ...input,
    expectedRevision: next.revision,
    requestId: next.execution.random!.id,
    values: [1],
  }).state;
  expect(result.players.alice!.hand).toEqual([r.other!]);
});
test('Chewbacca gains four power only while damaged', () => {
  const p = gameWith(162, false);
  const initial = scenario(p);
  expect(stats(initial.state, initial.refs.card!).power).toBe(4);
  p.players[0].ground![0]!.damage = 1;
  const g = scenario(p);
  expect(stats(g.state, g.refs.card!).power).toBe(8);
  expect(abilities(g.state, g.refs.card!).keywords).toContain('Sentinel');
});
test('Luke puts the opposing unit on the bottom and its owner draws twice, even under stolen control', () => {
  const p = gameWith(165);
  p.players[0].ground = [{ card: ids.marine, controller: 'bob', ref: 'stolen' }];
  p.players[1].ground = [{ card: ids.marine, ref: 'foe' }];
  p.players[1].leader.deployedAs = 'unit';
  const { state, refs: r } = scenario(p);
  const s = play(state, r.card!);
  expect(targets(s).sort()).toEqual([r.foe!, r.stolen!].sort());
  const back = target(s, r.stolen!);
  expect(back.players.alice!.deck.at(-1)).toBe(r.stolen!);
  expect(back.players.alice!.hand).toHaveLength(2);
  expect(target(s, r.foe!).players.bob!.hand).toHaveLength(2);
  expect(step(s, 'decline-effect').players.bob!.hand).toHaveLength(0);
});
test('Razor Crest strips the donor’s defeat trigger for Support without blanking the recipient', () => {
  const p = gameWith(172, false);
  p.players[0].ground = [{ card: 'rex--outserved-his-purpose' }];
  p.players[0].space!.push(
    { card: 'onyx-squadron-brute', ref: 'donor' },
    { card: 'onyx-squadron-brute', ref: 'attacker' },
  );
  const { state: s, refs: r } = scenario(p);
  const donor = s.cards[r.donor!]!;
  expect(hasUnitAbilities(s, donor)).toBe(false);
  expect(stats(s, r.donor!).power).toBe(3);
  const granted = supportOrigins(s, donor);
  const after = defeat(s, r.card!);
  const combined = abilitiesFrom(after, [
    ...abilityOrigins(after, after.cards[r.attacker!]!),
    ...granted,
  ]);
  expect(combined.triggers?.filter(t => t.timing === 'defeated').map(t => t.id)).toEqual([
    'when-defeated',
  ]);
  expect(stats(after, r.donor!).power).toBe(2);
});
test('Razor Crest suppresses printed and granted When Defeated abilities on both sides, not Bounty', () => {
  const p = gameWith(172, false);
  p.players[0].space!.push({ card: 'onyx-squadron-brute', ref: 'ours' });
  p.players[1].ground = [{ card: ids.marine, ref: 'theirs' }];
  p.attachments = [{ card: 'sith-traditions', unit: 'theirs' }];
  const { state: s, refs: r } = scenario(p);
  const defeated = (id: string) => abilities(s, id).triggers?.some(t => t.timing === 'defeated');
  expect(defeated(r.ours!)).toBe(false);
  expect(defeated(r.theirs!)).toBe(false);
  expect(abilities(s, r.theirs!).triggers?.some(t => t.timing === 'attack')).toBe(true);
  expect(defeat(s, r.ours!).execution.decision!.kind).toBe('action');
  blank(s, r.card!);
  expect(defeated(r.ours!)).toBe(true);
  expect(defeated(r.theirs!)).toBe(true);
  const bounty = board('fortune-and-glory--hondo-s-luxury-yacht');
  bounty.players[0].space!.push({ card: card(172) });
  const g = scenario(bounty);
  expect(abilities(g.state, g.refs.card!).bounties).toHaveLength(1);
});
test.each([ids.marine, 'luke-skywalker--jedi-knight'])(
  'Morgan reveals %s and draws only an expensive card',
  top => {
    const p = gameWith(179, false);
    p.players[0].deck![0] = { card: top, ref: 'top' };
    const { state, refs: r } = scenario(p);
    const s = attack(state, r.card!);
    expect(s.cards[r.top!]!.zone).toBe(top === ids.marine ? 'discard' : 'hand');
    expect(decodeState(encodeState(s))).toEqual(s);
  },
);
