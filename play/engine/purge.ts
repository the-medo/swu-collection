import type { CardEffect } from '../cards/definition.ts';
import { boundUnit } from './bindings.ts';
import { cardTraits } from './attributes.ts';
import { allocateId, fact, instance, move, reference } from './state.ts';
import type { AbilityOrigin, CardInstance, CardReference, Frame, GameState } from './model.ts';
import { captureTriggers, effectFrames } from './triggers.ts';

type EffectFrame = Extract<Frame, { kind: 'effect' }>;
type Purge = Extract<CardEffect, { kind: 'inherit' | 'purge' }>;

// Inherit names a trait and always uses the ability controller's own discard.
// The unqualified instruction on Osha permits either public discard pile.
export function purgeSelection(state: GameState, frame: EffectFrame, effect: Purge) {
  const owners = effect.kind === 'inherit' ? [frame.playerId] : state.seats;
  const cards = owners
    .flatMap(id => state.players[id]!.discard)
    .filter(
      id =>
        effect.kind === 'purge' ||
        ((!effect.another || frame.source.instanceId !== id) &&
          cardTraits(state, instance(state, id)).includes(effect.trait)),
    );
  return {
    cards,
    min: 0,
    max: effect.kind === 'inherit' && effect.repeat ? cards.length : Math.min(1, cards.length),
  };
}

export function purgeCards(
  state: GameState,
  frame: EffectFrame,
  effect: Purge,
  selections: string[],
) {
  if (!selections.length) return;
  const { playerId, source } = frame;
  const cards = selections.map(id => instance(state, id));
  // Complete the purge before any "for each" instructions. This is neither
  // a defeat nor a discard, even if a unit card is removed.
  for (const card of cards) move(state, card, 'purged');
  fact(state, 'purged', playerId, [source, ...cards], cards.length);
  state.execution.frames.unshift(
    ...cards.flatMap(card =>
      effectFrames(playerId, source, effect.effects, {
        ...frame,
        bindings: {
          ...frame.bindings,
          ...(effect.kind === 'inherit' ? { inherited: reference(card) } : {}),
        },
      }),
    ),
  );
}

export function matchesPurgedCard(card: CardInstance, ref: CardReference | undefined) {
  return (
    card.zone === 'purged' &&
    card.instanceId === ref?.instanceId &&
    card.cardId === ref.cardId &&
    card.incarnation === ref.incarnation &&
    card.visibility === ref.visibility &&
    card.leaderSide === ref.leaderSide &&
    card.copiedCardId === ref.copiedCardId
  );
}

// A purged card never changes zones again. A restored pile must exactly match
// the public removal history, including each physical copy and its owner.
export function assertPurgeHistory(state: GameState) {
  const counts = new Map<string, number>();
  for (const event of state.facts) {
    if (event.type !== 'purged') continue;
    const source = event.cards[0];
    const current = source && state.cards[source.instanceId];
    if (
      !current ||
      current.cardId !== source.cardId ||
      current.incarnation < source.incarnation ||
      current.visibility < source.visibility ||
      !event.actor ||
      !state.seats.includes(event.actor) ||
      event.audience !== 'public' ||
      !event.amount ||
      event.amount !== event.cards.length - 1
    )
      throw new Error('Invalid purge history');
    for (const ref of event.cards.slice(1)) {
      const card = instance(state, ref.instanceId);
      const index = counts.get(card.owner) ?? 0;
      if (
        !matchesPurgedCard(card, ref) ||
        state.players[card.owner]!.purged?.[index] !== card.instanceId
      )
        throw new Error('Invalid purged card reference');
      counts.set(card.owner, index + 1);
    }
  }
  for (const id of state.seats)
    if ((state.players[id]!.purged?.length ?? 0) !== (counts.get(id) ?? 0))
      throw new Error('Missing purge history');
}

// The inherited card supplies the explicit ability. The invoking unit remains
// its source, including for self references, attack targets and nested uses.
export function useInheritedAbilities(
  state: GameState,
  frame: EffectFrame,
  timing: 'played' | 'attack',
) {
  const inherited = boundUnit(state, frame, 'inherited');
  if (!inherited || inherited.zone !== 'purged' || inherited.owner !== frame.playerId)
    throw new Error('Missing inherited card');
  const origins: AbilityOrigin[] = [
    { id: 'self', card: frame.source, profile: 'printed', withoutSupport: false, suppressed: true },
    { id: allocateId(state, 'g'), card: inherited, profile: 'inherited', withoutSupport: false },
  ];
  const triggers = captureTriggers(state, timing, [frame.source], undefined, {
    origins,
    bindings: frame.bindings,
    groups: frame.groups,
    values: frame.values,
    names: frame.names,
  });
  if (triggers.length)
    state.execution.frames.unshift({ kind: 'trigger-batch', playerId: frame.playerId, triggers });
}
