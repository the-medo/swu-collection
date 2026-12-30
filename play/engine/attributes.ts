import { currentQueries } from './queries.ts';
import { instanceDefinition } from './instance-definition.ts';
import { activeLasting } from './lasting.ts';
import { conditionMatches } from './conditions.ts';
import { evaluate } from './evaluation.ts';
import { grantedTraits } from './trait-grants.ts';
import { cardPrintedTraits } from './identity.ts';
import { cardDefinition } from '../cards/catalog.ts';
import { attachedUpgrades, isUnit } from './attachments.ts';
import { readAbilityOrigins } from './effective-abilities.ts';
import type { Evaluation } from './evaluation.ts';
import type { CardInstance, CardReference, GameState } from './model.ts';
import { upgradeProfile } from './roles.ts';
function activeUpgrade(state: GameState, card: CardInstance, evaluation?: Evaluation) {
  return readAbilityOrigins(state, card, evaluation).some(o => o.id === 'self' && !o.suppressed);
}
// These attributes are imposed by the upgrade itself. Losing the host's
// abilities does not remove its leader status or a granted trait.
export function unitIsLeader(
  state: GameState,
  ref: CardReference,
  evaluation?: Evaluation,
): boolean {
  const card = state.cards[ref.instanceId];
  if (card && card.incarnation === ref.incarnation && isUnit(state, card))
    return (
      instanceDefinition(state, card).kind === 'leader' ||
      attachedUpgrades(state, card).some(
        u =>
          upgradeProfile(instanceDefinition(state, u))?.hostIsLeader &&
          activeUpgrade(state, u, evaluation),
      )
    );
  return (
    state.departedUnits.find(
      e => e.reference.instanceId === ref.instanceId && e.reference.incarnation === ref.incarnation,
    )?.leaderUnit ?? false
  );
}
export function cardTraits(
  state: GameState,
  ref: CardReference,
  evaluation?: Evaluation,
  lastKnown = false,
): readonly string[] {
  const cache = !evaluation && !lastKnown ? currentQueries(state) : undefined;
  const known = cache?.traits?.get(ref);
  if (known) return known;
  const traits = readTraits(state, ref, evaluation, lastKnown);
  if (cache) (cache.traits ??= new Map()).set(ref, traits);
  return traits;
}

function readTraits(
  state: GameState,
  ref: CardReference,
  evaluation: Evaluation | undefined,
  lastKnown: boolean,
): readonly string[] {
  const current = state.cards[ref.instanceId];
  const card = current?.incarnation === ref.incarnation ? current : undefined;
  if (card?.zone === 'purged') return cardPrintedTraits(state, ref);
  const departed = state.departedUnits.find(
    entry =>
      entry.reference.instanceId === ref.instanceId &&
      entry.reference.incarnation === ref.incarnation,
  );
  const controller = card?.controller ?? departed?.controller;
  const losesTrait = (trait: string) =>
    controller !== undefined &&
    (state.traitLosses ?? []).some(
      loss =>
        loss.round === state.round &&
        loss.phase === state.phase &&
        loss.playerId !== controller &&
        loss.trait === trait,
    );
  if (card && isUnit(state, card))
    return [
      ...new Set([
        ...cardPrintedTraits(state, card),
        ...grantedTraits(state, card, evaluation),
        ...attachedUpgrades(state, card).flatMap(u => {
          const profile = upgradeProfile(instanceDefinition(state, u));
          // A non-granting token (notably Advantage) cannot contribute
          // traits. Resolving its suppression can re-enter these same
          // host traits through a conditional Lightsaber grant.
          if (!profile?.hostTraits?.length && !profile?.conditionalHostTraits?.length) return [];
          if (!activeUpgrade(state, u, evaluation)) return [];
          return [
            ...(profile?.hostTraits ?? []),
            ...(profile?.conditionalHostTraits ?? []).flatMap((grant, index) =>
              evaluate(evaluation, `host-traits:${u.instanceId}:${u.incarnation}:${index}`, next =>
                conditionMatches(state, card.controller, grant.condition, { source: card }, next),
              )
                ? [...grant.traits]
                : [],
            ),
          ];
        }),
      ]),
    ].filter(
      trait =>
        !losesTrait(trait) &&
        !activeLasting(state, card).some(e => e.loseTraits?.includes(trait)) &&
        !attachedUpgrades(state, card).some(
          u =>
            upgradeProfile(instanceDefinition(state, u))?.hostLosesTraits?.includes(trait) &&
            activeUpgrade(state, u, evaluation),
        ),
    );
  if (!lastKnown && card)
    return [
      ...new Set([...cardPrintedTraits(state, ref), ...grantedTraits(state, card, evaluation)]),
    ].filter(trait => !losesTrait(trait));
  return ((lastKnown ? departed?.traits : undefined) ?? cardPrintedTraits(state, ref)).filter(
    trait => !losesTrait(trait),
  );
}
