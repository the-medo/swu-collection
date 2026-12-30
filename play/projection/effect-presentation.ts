import { cardDefinition } from '../cards/catalog.ts';
import type { CardEffect } from '../cards/definition.ts';
import type { Frame, GameState } from '../engine/model.ts';
import { isUnit, unitStats } from '../engine/attachments.ts';
import { abilitiesFrom } from '../engine/effective-abilities.ts';
import { cardName } from '../engine/identity.ts';
import { boundUnit } from '../engine/bindings.ts';

// Describe only the current instruction. Never serialize execution frames or
// private bindings to the browser to explain a target choice.
export function effectPresentation(
  state: GameState,
  frame: Frame | undefined,
): { title: string; text: string } | undefined {
  if (frame?.kind === 'combat-stat') {
    const unit = state.cards[frame.source.instanceId]!;
    const { power, hp } = unitStats(state, unit);
    return {
      title: 'Choose combat damage',
      text: `Use this unit’s power (${power}) or its remaining HP (${Math.max(0, hp - unit.damage)}) for this attack.`,
    };
  }
  if (
    frame?.kind === 'optional-trigger' &&
    frame.trigger.abilityId === 'bolster' &&
    frame.trigger.subject
  ) {
    const { subject, abilities } = frame.trigger;
    const amount = abilitiesFrom(state, abilities).bolster!;
    const target = state.cards[subject.instanceId];
    const present = target && target.incarnation === subject.incarnation && isUnit(state, target);
    return {
      title: `Bolster ${amount}`,
      text: present
        ? `Defeat this unit to give ${amount} Experience token${amount === 1 ? '' : 's'} to ${cardName(state, subject)}.`
        : `${cardName(state, subject)} has left play. You may still defeat this unit, but no Experience will be given.`,
    };
  }
  if (frame?.kind === 'replacement-play-discard')
    return {
      title: 'Pay the replacement cost',
      text: 'Discard a matching card from your hand instead of paying the card’s other costs.',
    };
  if (frame?.kind === 'additional-play-payment')
    return {
      title: 'Pay the additional cost',
      text: 'Choose a friendly unit to take the damage required by the play cost.',
    };
  if (frame?.kind === 'combat-replacement')
    return {
      title: 'Replace the attacker',
      text: 'Reveal a unit from your hand and pay its replacement cost to put it into play as the attacker, or decline.',
    };
  if (frame?.kind === 'regroup-ready')
    return {
      title: `Choose ${frame.arena} units to ready`,
      text: `You can ready ${frame.limit} ${frame.arena} unit${frame.limit === 1 ? '' : 's'} during this regroup phase.`,
    };
  if (frame?.kind === 'attack-declaration')
    return {
      title: 'Choose a second defender',
      text: 'Attack another eligible unit in the same attack, or attack only the first unit.',
    };
  if (frame?.kind === 'unit-entry') {
    const unit = cardDefinition(state, frame.card.cardId);
    if (unit.kind === 'unit' && unit.gainPlayedOnEntry)
      return {
        title: 'Choose a unit for its When Played abilities',
        text: 'Enter play with that unit’s When Played abilities, or decline. Keep your own stats and traits.',
      };
    return {
      title: 'Choose a unit to copy',
      text: 'Enter play with its printed attributes, the Clone trait, and no uniqueness.',
    };
  }
  if (frame?.kind === 'group-damage')
    return {
      title: 'Choose a damage target',
      text: `Deal ${frame.dealers[frame.index]?.amount ?? 0} damage to a unit${frame.optional ? ', or decline' : ''}. All chosen damage resolves together.`,
    };
  if (frame?.kind !== 'effect') return;
  const effect = frame.effect;
  if (effect.kind === 'purge') {
    const unit = boundUnit(state, frame, 'source');
    return {
      title: 'Purge a card',
      text:
        unit && isUnit(state, unit)
          ? 'Permanently remove a card from either discard pile to give this unit an Experience token.'
          : 'You may permanently remove a card from either discard pile. The unit has left play and cannot receive Experience.',
    };
  }
  if (effect.kind === 'inherit') {
    const cards = effect.repeat
      ? `any number of ${effect.trait} cards`
      : `${effect.another ? 'another' : 'one'} ${effect.trait} card`;
    return {
      title: `Inherit ${effect.trait}`,
      text: `Permanently remove ${cards} from your discard pile, or skip.`,
    };
  }
  const damage = (amount: unknown) => (typeof amount === 'number' ? `${amount} damage` : 'damage');
  const targetEffect = (effects: readonly CardEffect[], bind: string) => {
    // Keep printed text for compound instructions rather than omitting a cost,
    // restriction, or another part of the chosen target's effect.
    if (effects.length !== 1) return;
    for (const next of effects) {
      if (next.kind === 'damage-target' && next.target === bind)
        return {
          title: 'Choose a damage target',
          text: `Deal ${damage(next.amount)} to the chosen target.`,
        };
      if (next.kind !== 'on-unit' || next.target !== bind) continue;
      const op = next.operation;
      if (op.kind === 'give-token') {
        const token =
          {
            shield: 'Shield',
            experience: 'Experience',
            advantage: 'Advantage',
            weakness: 'Weakness',
          }[op.token] ?? op.token;
        return {
          title: `Give ${token}`,
          text: `Give ${typeof op.count !== 'number' ? 'the indicated number of' : op.count === 1 ? (token === 'Experience' || token === 'Advantage' ? 'an' : 'a') : op.count} ${token} token${op.count === 1 ? '' : 's'} to a unit.`,
        };
      }
      if (
        op.kind === 'modify' &&
        typeof op.power === 'number' &&
        typeof op.hp === 'number' &&
        Object.keys(op).every(key => ['kind', 'power', 'hp', 'duration'].includes(key))
      ) {
        const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
        const filter =
          effect.kind === 'select-unit' && effect.filter.powerLessThan === 'any-friendly'
            ? ' with less power than a friendly unit'
            : '';
        const duration =
          op.duration === 'source-in-play'
            ? 'while the source remains in play'
            : op.duration === 'next-regroup'
              ? 'until the next regroup phase'
              : `for this ${op.duration}`;
        return {
          title: 'Choose a unit to modify',
          text: `Choose a unit${filter}. It gets ${sign(op.power)}/${sign(op.hp)} ${duration}.`,
        };
      }
      if (op.kind === 'ready' || op.kind === 'exhaust' || op.kind === 'defeat')
        return {
          title: `Choose a unit to ${op.kind}`,
          text: `${op.kind[0]!.toUpperCase()}${op.kind.slice(1)} the chosen unit.`,
        };
    }
  };
  switch (effect.kind) {
    case 'heal-base':
      return { title: 'Choose a base to heal', text: `Heal ${effect.amount} damage from a base.` };
    case 'heal-unit':
      return { title: 'Choose a unit to heal', text: `Heal ${effect.amount} damage from a unit.` };
    case 'damage-base':
      return { title: 'Choose a base to damage', text: `Deal ${effect.amount} damage to a base.` };
    case 'damage-units':
      return {
        title: 'Choose units to damage',
        text: `Deal ${damage(effect.amount)} to each chosen unit.`,
      };
    case 'select-captured':
      return {
        title: 'Choose a captured card',
        text: 'Choose a card guarded by an eligible unit.',
      };
    case 'select-unit':
    case 'select-target':
      return targetEffect(effect.effects, effect.bind);
    case 'select-resources':
      return {
        title: `Choose resources to ${effect.operation}`,
        text: `${effect.operation[0]!.toUpperCase()}${effect.operation.slice(1)} the selected resources.`,
      };
    default:
      return;
  }
}
