import { activeLasting } from './lasting.ts';
import { effectiveAbilities, potentialAbilitySources } from './effective-abilities.ts';
import { cardDefinition } from '../cards/catalog.ts';
import { supportsEngine } from './release.ts';
import { isUnit, unitStats } from './attachments.ts';
import { instance } from './state.ts';
import type { CardInstance, Frame, GameState, Intent } from './model.ts';
export const attackDefenders = (attack: GameState['attacks'][number]) => [
  attack.defender,
  ...(attack.additionalDefender ? [attack.additionalDefender] : []),
];
export type Attack = GameState['attacks'][number];
export function inCombat(
  state: GameState,
  attack: Attack,
  card: CardInstance,
  ref: Attack['attacker'],
) {
  return (
    isUnit(state, card) &&
    card.incarnation === ref.incarnation &&
    !attack.removedFromCombat.some(
      r => r.instanceId === ref.instanceId && r.incarnation === ref.incarnation,
    )
  );
}
export function combatAmount(state: GameState, attack: Attack, card: CardInstance) {
  if (activeLasting(state, card).some(e => e.cannotDealCombatDamage)) return 0;
  const stats = unitStats(state, card);
  const forced =
    attack.damageStat === 'remaining-hp' &&
    card.instanceId === attack.attacker.instanceId &&
    card.incarnation === attack.attacker.incarnation;
  return forced ||
    attack.damageChoices?.some(
      ({ unit, stat }) =>
        unit.instanceId === card.instanceId &&
        unit.incarnation === card.incarnation &&
        stat === 'remaining-hp',
    )
    ? Math.max(0, stats.hp - card.damage)
    : stats.power;
}
export function multiDefenderOrder(state: GameState, attack: Attack) {
  const a = effectiveAbilities(state, instance(state, attack.attacker.instanceId));
  const first = attack.attackerFirst || a.firstCombatDamage;
  const early: Attack['defender'][] = [],
    simultaneous: Attack['defender'][] = [],
    late: Attack['defender'][] = [];
  for (const ref of attackDefenders(attack)) {
    const unit = instance(state, ref.instanceId);
    if (!inCombat(state, attack, unit, ref)) continue;
    const last = effectiveAbilities(state, unit).combatDamageLast;
    if (
      attack.order === 'defender-first' ||
      (a.combatDamageLast && !(attack.order === 'attacker-first' && (first || last)))
    )
      early.push(ref);
    else if (attack.order === 'attacker-first' || first || last) late.push(ref);
    else simultaneous.push(ref);
  }
  return { early, simultaneous, late };
}

export function attackerDealsFirst(state: GameState, attack: Attack) {
  return (
    attack.order === 'attacker-first' ||
    (attack.order === undefined &&
      (attack.attackerFirst ||
        effectiveAbilities(state, instance(state, attack.attacker.instanceId)).firstCombatDamage))
  );
}

// Decide only for units about to deal damage. In an ordered attack the second
// unit must survive and uses its remaining HP after the first damage step.
export function combatStatChoice(state: GameState, step: Frame | undefined) {
  if (
    !supportsEngine('1.6.0', state.versions.engine) ||
    (step?.kind !== 'combat' && step?.kind !== 'combat-response' && step?.kind !== 'multi-combat')
  )
    return;
  const attack = state.attacks.find(a => a.id === step.attackId);
  if (!attack) return;
  const attacker = instance(state, attack.attacker.instanceId);
  if (!inCombat(state, attack, attacker, attack.attacker)) return;
  const defender = instance(state, attack.defender.instanceId);
  const defending = inCombat(state, attack, defender, attack.defender);
  const base = cardDefinition(state, defender.cardId).kind === 'base';
  let dealers: Attack['attacker'][];
  if (step.kind === 'multi-combat')
    dealers = step.stage === 'attacker' ? [attack.attacker, ...step.simultaneous] : step.late;
  else if (step.kind === 'combat-response')
    dealers = defending
      ? [attack.order === 'defender-first' ? attack.attacker : attack.defender]
      : [];
  else if (attack.additionalDefender) dealers = multiDefenderOrder(state, attack).early;
  else if (defending && attack.order === 'defender-first') dealers = [attack.defender];
  else
    dealers =
      defending && !attackerDealsFirst(state, attack)
        ? [attack.attacker, attack.defender]
        : [attack.attacker];

  for (const ref of dealers) {
    const card = instance(state, ref.instanceId);
    if (
      !inCombat(state, attack, card, ref) ||
      attack.damageChoices?.some(({ unit }) => unit.instanceId === ref.instanceId) ||
      activeLasting(state, card).some(e => e.cannotDealCombatDamage)
    )
      continue;
    if (card === attacker) {
      if (
        attack.damageStat ||
        !potentialAbilitySources(state, 'friendlyAttackUsingRemainingHp').some(
          source =>
            source.controller === card.controller &&
            effectiveAbilities(state, source).friendlyAttackUsingRemainingHp,
        )
      )
        continue;
      if (
        !base &&
        !attack.excessToUnit &&
        !attackDefenders(attack).some(d =>
          inCombat(state, attack, instance(state, d.instanceId), d),
        ) &&
        !effectiveAbilities(state, card).keywords?.includes('Overwhelm')
      )
        continue;
    } else if (!effectiveAbilities(state, card).defendUsingRemainingHp) continue;
    return {
      kind: 'combat-stat' as const,
      attackId: attack.id,
      playerId: card.controller,
      source: structuredClone(card),
    };
  }
}
export function combatOrderIntents(
  state: GameState,
  frame: Extract<Frame, { kind: 'combat-order' }>,
): Intent[] {
  const attack = state.attacks.find(a => a.id === frame.attackId);
  if (!attack || attack.order) return [];
  const attacker = instance(state, attack.attacker.instanceId),
    defender = instance(state, attack.defender.instanceId);
  if (
    !inCombat(state, attack, attacker, attack.attacker) ||
    !attackDefenders(attack).some(ref =>
      inCombat(state, attack, instance(state, ref.instanceId), ref),
    )
  )
    return [];
  const a = effectiveAbilities(state, attacker),
    d = {
      combatDamageLast: attackDefenders(attack).some(ref => {
        const unit = instance(state, ref.instanceId);
        return (
          inCombat(state, attack, unit, ref) && effectiveAbilities(state, unit).combatDamageLast
        );
      }),
    };
  const first = attack.attackerFirst || a.firstCombatDamage;
  if (a.combatDamageLast && (d.combatDamageLast || first))
    return ['attacker-first', 'defender-first'].map(mode => ({ kind: 'choose-mode', mode }));
  if (!a.defenderCombatFirst) return [];
  return [first || d.combatDamageLast ? 'attacker-first' : 'simultaneous', 'defender-first'].map(
    mode => ({ kind: 'choose-mode', mode }),
  );
}
