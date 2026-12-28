import type { CardInstance, GameState } from '../engine/model.ts';
import { activeLasting } from '../engine/lasting.ts';
import { damageIsUnpreventable } from '../engine/damage.ts';
import { withQueries } from '../engine/queries.ts';
import { effectiveAbilities } from '../engine/effective-abilities.ts';
import { isUnit, unitStats, attachedUpgrades } from '../engine/attachments.ts';
import { opponent } from '../engine/state.ts';
import { cardDefinition } from '../cards/catalog.ts';
import { attacking, describe, handQuality, plan, type Profile } from './profile.ts';

export function life(s: GameState, seat: string) {
  const base = s.cards[s.players[seat]!.base]!;
  const def = cardDefinition(s, base.cardId);
  if (def.kind !== 'base') throw new Error('Bad base identity');
  return def.hp - base.damage;
}

export function combat(s: GameState, c: CardInstance) {
  const stat = unitStats(s, c);
  const a = effectiveAbilities(s, c);
  const keywords = a.keywords ?? [];
  const upgrades = attachedUpgrades(s, c);
  const shield = upgrades.filter(u => u.cardId === 'shield').length;
  const power = stat.power;
  const raid = a.raid ?? 0;
  const blocked = activeLasting(s, c).filter(
    e =>
      e.cannotDealCombatDamage || (e.preventCombatDamage === true && !damageIsUnpreventable(s, c)),
  );
  const full = a.cannotAttack ? 0 : Math.max(0, power + raid);
  const attack = blocked.length ? 0 : full;
  const hp = Math.max(0, stat.hp - c.damage);
  return {
    c,
    attack,
    counter: blocked.length ? 0 : power,
    nextAttack: blocked.some(e => e.expires.kind === 'source-in-play') ? 0 : full,
    hp,
    power,
    raid,
    shield,
    upgrades: upgrades.length,
    restore: a.restore ?? 0,
    sentinel: keywords.includes('Sentinel'),
    saboteur: keywords.includes('Saboteur'),
    overwhelm: keywords.includes('Overwhelm'),
    grit: keywords.includes('Grit'),
    ambush: keywords.includes('Ambush'),
    ready: !c.exhausted && !a.cannotAttack,
    base: !a.cannotAttackBases,
    first: !!a.firstCombatDamage,
    bounties: a.bounties?.length ?? 0,
    engine: !!a.triggers?.some(t => t.timing !== 'played' && t.timing !== 'defeated'),
  };
}
export type Combat = ReturnType<typeof combat>;

export function material(u: Combat) {
  const size = 0.72 * u.power + 0.43 * Math.min(u.hp, 9) + 0.25;
  const shield = Math.min(2.4, 0.65 + 0.34 * u.power + 0.12 * u.hp) * Math.min(u.shield, 2);
  return (
    size +
    shield +
    0.1 * u.upgrades +
    0.43 * u.raid +
    0.55 * u.restore +
    Number(u.sentinel) * (0.4 + 0.08 * u.hp) +
    Number(u.overwhelm) * 0.33 +
    Number(u.saboteur) * 0.22 +
    Number(u.grit) * 0.25 +
    Number(u.ambush) * 0.04 +
    Number(u.first) * 0.65 +
    Number(u.engine) * 0.45
  );
}

function side(s: GameState, seat: string, units: Combat[], p?: Profile) {
  const player = s.players[seat]!,
    enemy = opponent(s, seat);
  const own = units.filter(u => u.c.controller === seat);
  const opposing = units.filter(u => u.c.controller === enemy);
  const done = s.phase === 'action' && s.initiative.claimed && s.initiative.holder === seat;
  let ground = 0,
    space = 0,
    ready = 0,
    now = 0,
    next = 0,
    biggest = 0,
    incomingDraw = 0;
  for (const u of own) {
    const same = opposing.filter(v => v.c.zone === u.c.zone);
    const clear = u.saboteur || !same.some(v => v.sentinel);
    // Bounty is a liability while in play. Keep it out of the attack
    // target value, so a collectible reward never discourages a kill.
    const bounty = Math.min(1.2, u.bounties * (u.shield ? 0.2 : same.length ? 0.55 : 0.3));
    const value = material(u) + (same.length ? 0 : 0.14 * u.attack) - bounty;
    if (u.c.zone === 'ground') ground += value;
    else space += value;
    if (u.engine && describe(u.c.cardId).draw) incomingDraw += 0.6;
    if (u.ready && !done) {
      ready += u.attack * 0.6 + u.restore * 0.42 + 0.15;
      if (u.base && clear) {
        now += u.attack;
        biggest = Math.max(biggest, u.attack);
      }
    }
    if (u.base && clear) next += u.nextAttack;
  }
  const health = life(s, seat);
  const base = s.cards[player.base]!;
  const face = cardDefinition(s, base.cardId);
  const epic =
    face.kind === 'base' &&
    face.actions?.some(a => a.limit === 'once-per-game' && !base.abilityUses[a.id])
      ? 0.6 + Math.min(0.9, health * 0.1)
      : 0;
  // Captives are public. Keep only a fraction of their value as a
  // guard incentive, since a rescue already restores the unit itself.
  let captives = 0;
  for (const id of s.captured) {
    const captive = s.cards[id]!;
    const link = captive.capturedBy;
    if (!link || captive.owner !== enemy) continue;
    const guard = s.cards[link.instanceId];
    if (guard?.controller === seat && guard.incarnation === link.incarnation)
      captives += Math.min(1.2, 0.25 + 0.15 * describe(captive.cardId).cost);
  }
  const hand = player.hand.length;
  const count = player.resources.length;
  const leader = s.cards[player.leader]!;
  const canDeploy = leader.zone === 'base' && !leader.abilityUses.deploy;
  let cards = 0.92 * Math.min(6, hand) + 0.35 * Math.max(0, hand - 6) + incomingDraw;
  // The opponent's sampled hand and resource faces are never features.
  if (p) {
    // Curve coverage matters most while we have several choices and
    // scarce resources. Avoid paying a second full premium for holding
    // the last playable card when the flat count already values it.
    const horizon = Math.min(1, hand / 4, 3 / Math.max(1, count));
    cards +=
      horizon *
      handQuality(
        player.hand.map(id => plan(p, s.cards[id]!.cardId)),
        count,
      );
    let alternatives = 0;
    for (const id of player.resources) {
      const card = describe(s.cards[id]!.cardId);
      if (card.smuggle || (card.plot && canDeploy)) alternatives++;
    }
    cards += 0.4 * Math.min(3, alternatives);
  }
  const available = done ? 0 : player.resources.filter(id => !s.cards[id]!.exhausted).length;
  const credits = player.tokens.filter(id => s.cards[id]!.cardId === 'credit').length;
  const mana =
    Math.min(count, p?.target ?? 7) * 0.64 +
    Math.min(available, hand * 4 + 1) * 0.52 +
    credits * 0.8;
  const definition = cardDefinition(s, leader.cardId);
  const cost = definition.kind === 'leader' ? definition.printedCost : null;
  const reserve = cost && canDeploy ? (count >= cost ? 2.45 : count + 1 >= cost ? 1.55 : 0.5) : 0;
  const action = !done && !leader.exhausted && leader.zone === 'base' ? 0.36 : 0;
  const lead = s.initiative.holder === seat ? (s.initiative.claimed ? 1.1 : 0.35) : 0;
  return {
    health,
    ground,
    space,
    ready,
    cards,
    mana,
    reserve,
    epic,
    captives,
    action,
    lead,
    now,
    next,
    biggest,
  };
}
type Side = ReturnType<typeof side>;
function subtotal(x: Side) {
  return (
    x.ground +
    x.space +
    x.ready +
    x.cards +
    x.mana +
    x.reserve +
    x.epic +
    x.captives +
    x.action +
    x.lead
  );
}
// Predict pressure through the next initiative window. Board access here
// is an estimate. Only simulation is allowed to declare a win or safe reply.
function clock(s: GameState, seat: string, x: Side, target: Side) {
  const priority = s.execution.decision?.playerId === seat;
  const first = priority ? 1 : 0.5;
  const answer = s.initiative.holder === seat ? 0.64 : 0.42;
  const expected = x.now + answer * x.next;
  const immediate =
    target.health <= x.biggest && priority ? 17 : target.health <= x.now ? 6 * first : 0;
  return immediate + Math.min(5, Math.max(0, expected - target.health + 2) * 0.55) * first;
}
export function breakdown(s: GameState, seat: string, p: Profile) {
  return withQueries(s, () => {
    const units = [...s.ground, ...s.space]
      .map(id => s.cards[id]!)
      .filter(c => isUnit(s, c))
      .map(c => combat(s, c));
    const foe = opponent(s, seat);
    const own = side(s, seat, units, p),
      other = side(s, foe, units);
    const close = Math.min(own.health, other.health) < 10;
    const race = attacking(p) ? 1.05 : p.role === 'control' ? 0.71 : 0.87;
    const health = (own.health - other.health) * (close ? 1.14 : race);
    const danger = clock(s, seat, own, other) - clock(s, foe, other, own);
    const board = (subtotal(own) - subtotal(other)) * (close ? 0.85 : 1);
    const tempo = s.activePlayer === seat ? 0.42 : -0.42;
    const total = board + health + danger + tempo;
    return { own, other, board, health, danger, tempo, total };
  });
}
export function evaluate(s: GameState, seat: string, p: Profile) {
  if (s.result) return s.result.winner === null ? 0 : s.result.winner === seat ? 1 : -1;
  const value = breakdown(s, seat, p).total;
  return (0.95 * value) / Math.sqrt(16 * 16 + value * value);
}
