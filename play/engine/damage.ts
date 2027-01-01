import { remainingHpRecord } from './remaining-hp.ts';
import { withQueries } from './queries.ts';
import { supportsEngine } from './release.ts';
import { instanceDefinition } from './instance-definition.ts';
import { conditionMatches } from './conditions.ts';
import { losesOwnAbilities } from './lasting.ts';
import { activeLasting, survivesZeroHp } from './lasting.ts';
import { upgradeProfile } from './roles.ts';
import { recordPhasePlayer } from './phase-history.ts';
import { namedAbilityLoss } from './naming.ts';
import { cardTraits } from './attributes.ts';
import { effectiveAbilities, abilityOrigins, readAbilityOrigins } from './effective-abilities.ts';
import {
  abilitySources,
  collectTriggers,
  triggerDefinitions,
  declaredTriggerObservers,
} from './triggers.ts';
import { cardDefinition } from '../cards/catalog.ts';
import { attachedUpgrades, defeatUpgrade, isUnit, unitStats } from './attachments.ts';
import type { CardInstance, Frame, GameState } from './model.ts';
import { fact, instance, reference } from './state.ts';

export type DamageFrame = Extract<Frame, { kind: 'damage' }>;
export type PreventionOption = {
  card: CardInstance;
  source: CardInstance;
  kind:
    | 'shield'
    | 'sacrifice-trait'
    | 'shield-other'
    | 'double'
    | 'prevent-next'
    | 'prevent'
    | 'increase'
    | 'redirect';
  redirectTarget?: CardInstance;
  abilityId?: string;
  amount?: number;
  lastingId?: string;
};
export function damageIsUnpreventable(
  state: GameState,
  source: CardInstance | null | undefined,
): boolean {
  if (!source) return false;
  const traits = cardTraits(state, source, undefined, true);
  return abilitySources(state).some(
    host =>
      host.controller === source.controller &&
      effectiveAbilities(state, host).unpreventableDamageTraits?.some(trait =>
        traits.includes(trait),
      ),
  );
}
export function preventionOptions(
  state: GameState,
  target: CardInstance,
  reserved: ReadonlySet<string>,
): PreventionOption[] {
  if (!isUnit(state, target)) return [];
  const shields = (unit: CardInstance) =>
    attachedUpgrades(state, unit).filter(card => {
      const definition = instanceDefinition(state, card);
      return (
        definition.kind === 'upgrade' &&
        definition.replacement?.kind === 'shield' &&
        !reserved.has(card.instanceId)
      );
    });
  const options: PreventionOption[] = shields(target)
    .filter(card => !namedAbilityLoss(state, card))
    .map(card => ({
      card,
      source: card,
      kind: 'shield',
    }));
  const units = [...state.ground, ...state.space]
    .map(id => instance(state, id))
    .filter(card => isUnit(state, card));
  if (effectiveAbilities(state, target).preventSelfByTraitSacrifice) {
    const traits = cardTraits(state, target);
    for (const card of units)
      if (
        card.controller === target.controller &&
        card.instanceId !== target.instanceId &&
        !reserved.has(card.instanceId) &&
        cardTraits(state, card).some(t => traits.includes(t))
      )
        options.push({ card, source: target, kind: 'sacrifice-trait' });
  }
  for (const host of units)
    if (
      host.controller === target.controller &&
      host.instanceId !== target.instanceId &&
      effectiveAbilities(state, host).preventFriendlyByShield
    )
      options.push(
        ...shields(host).map(card => ({ card, source: host, kind: 'shield-other' as const })),
      );
  return options;
}
// Every replacement sees the damage left by the chosen earlier replacements.
// Full prevention ends that packet; one-use effects and payment cards are
// reserved across simultaneous assignments until the damage event is applied.
function damageOptions(
  state: GameState,
  assignment: DamageFrame['assignments'][number],
  reserved: ReadonlySet<string>,
  frame: DamageFrame,
): PreventionOption[] {
  const target = instance(state, assignment.target.instanceId);
  const applied = assignment.replacements ?? [];
  const options: PreventionOption[] = assignment.unpreventable
    ? []
    : preventionOptions(state, target, reserved);
  const attack = frame.combatAttackId && state.attacks.find(a => a.id === frame.combatAttackId);
  if (attack)
    for (const [index, redirect] of (attack.combatRedirections ?? []).entries()) {
      const recipient = state.cards[redirect.to.instanceId];
      const abilityId = `combat-redirection-${attack.id}-${index}`;
      if (
        redirect.from.instanceId === target.instanceId &&
        redirect.from.incarnation === target.incarnation &&
        recipient?.incarnation === redirect.to.incarnation &&
        isUnit(state, recipient) &&
        !applied.some(replacement => replacement.abilityId === abilityId)
      )
        options.push({
          card: recipient,
          source: redirect.source,
          kind: 'redirect',
          amount: assignment.amount,
          abilityId,
          redirectTarget: recipient,
        });
    }
  for (const upgrade of attachedUpgrades(state, target))
    if (
      !losesOwnAbilities(state, upgrade) &&
      upgradeProfile(instanceDefinition(state, upgrade))?.doubleHostDamage &&
      !applied.some(
        r =>
          r.kind === 'double' &&
          r.source.instanceId === upgrade.instanceId &&
          r.source.incarnation === upgrade.incarnation,
      )
    )
      options.push({ card: upgrade, source: upgrade, kind: 'double', amount: 2 });
  if (!assignment.unpreventable)
    for (const lasting of activeLasting(state, target))
      if (lasting.preventNextDamage && !reserved.has(lasting.id))
        options.push({
          card: lasting.source,
          source: lasting.source,
          kind: 'prevent-next',
          amount:
            lasting.preventNextDamage === 'all' ? assignment.amount : lasting.preventNextDamage,
          lastingId: lasting.id,
        });
  if (!assignment.unpreventable)
    for (const lasting of [
      ...activeLasting(state, target),
      ...(frame.combatAttackId && assignment.source
        ? activeLasting(state, assignment.source).filter(e => e.preventCombatDamage === true)
        : []),
    ])
      if (
        (lasting.preventDamage ||
          lasting.preventAllDamage ||
          (frame.combatAttackId && lasting.preventCombatDamage)) &&
        !applied.some(r => r.abilityId === lasting.id)
      )
        options.push({
          card: lasting.source,
          source: lasting.source,
          kind: 'prevent',
          amount: lasting.preventDamage ?? assignment.amount,
          abilityId: lasting.id,
        });
  const first =
    !state.phaseHistory.damageAttempts.some(
      r => r.instanceId === target.instanceId && r.incarnation === target.incarnation,
    ) &&
    !frame.assignments
      .slice(
        0,
        frame.assignments.findIndex(a => a.target === assignment.target),
      )
      .some(
        a =>
          a.target.instanceId === target.instanceId &&
          a.target.incarnation === target.incarnation &&
          (a.originalAmount ?? a.amount) > 0,
      );
  for (const host of abilitySources(state))
    for (const rule of effectiveAbilities(state, host).damageReplacements ?? []) {
      const self = host.instanceId === target.instanceId && host.incarnation === target.incarnation;
      const targetRole = rule.targetRole ?? 'unit';
      if (
        rule.condition &&
        !conditionMatches(state, host.controller, rule.condition, { source: host })
      )
        continue;
      if (
        (targetRole === 'unit' && !isUnit(state, target)) ||
        (targetRole === 'base' && instanceDefinition(state, target).kind !== 'base') ||
        (rule.minimumAmount !== undefined && assignment.amount < rule.minimumAmount) ||
        (!rule.dealtByFriendlyAbility &&
          (rule.target === 'attached'
            ? host.attachedTo?.instanceId !== target.instanceId ||
              host.attachedTo?.incarnation !== target.incarnation
            : rule.target === 'self'
              ? !self
              : host.controller !== target.controller ||
                (rule.target === 'other-friendly' && self))) ||
        (rule.dealtByFriendlyAbility &&
          (frame.combatAttackId ||
            !assignment.source ||
            assignment.source.controller !== host.controller)) ||
        (rule.friendlySourceTrait &&
          (!isUnit(state, target) ||
            !assignment.source ||
            !isUnit(state, assignment.source) ||
            assignment.source.controller !== host.controller ||
            !cardTraits(state, assignment.source, undefined, true).includes(
              rule.friendlySourceTrait,
            ))) ||
        (rule.enemyAbilityOnly &&
          (frame.combatAttackId ||
            !assignment.source ||
            (frame.actor ?? assignment.source.controller) === target.controller)) ||
        (rule.otherSourceOnly &&
          (!assignment.source ||
            (assignment.source.instanceId === host.instanceId &&
              assignment.source.incarnation === host.incarnation))) ||
        (rule.firstEachPhase && !first) ||
        (rule.operation === 'prevent' && assignment.unpreventable) ||
        applied.some(
          r =>
            r.source.instanceId === host.instanceId &&
            r.source.incarnation === host.incarnation &&
            r.abilityId === rule.id,
        )
      )
        continue;
      options.push({
        card: host,
        source: host,
        kind: rule.operation,
        amount: rule.amount === 'all' ? assignment.amount : rule.amount,
        abilityId: rule.id,
      });
    }
  return options.filter(
    option =>
      !assignment.declinedReplacements?.some(
        declined =>
          declined.source.instanceId === option.source.instanceId &&
          declined.source.incarnation === option.source.incarnation &&
          declined.abilityId === option.abilityId,
      ),
  );
}
function optionalReplacement(state: GameState, option: PreventionOption) {
  return (
    !!option.abilityId &&
    !!effectiveAbilities(state, option.source).damageReplacements?.find(
      rule => rule.id === option.abilityId,
    )?.optional
  );
}
export function damagePreventionChoice(state: GameState, frame: DamageFrame) {
  const reserved = new Set(
    frame.assignments.flatMap(a => [
      ...(a.preventedBy ? [a.preventedBy.instanceId] : []),
      ...(a.replacements ?? []).flatMap(r => (r.lastingId ? [r.lastingId] : [])),
    ]),
  );
  for (const assignment of frame.assignments) {
    const target = instance(state, assignment.target.instanceId);
    if (
      !frame.multiExcessResolved &&
      state.attacks.find(a => a.id === frame.combatAttackId)?.additionalDefender &&
      instanceDefinition(state, target).kind === 'base'
    )
      continue;
    if (
      !assignment.amount ||
      assignment.preventedBy ||
      assignment.preventionDeclined ||
      target.incarnation !== assignment.target.incarnation ||
      (!isUnit(state, target) && instanceDefinition(state, target).kind !== 'base')
    )
      continue;
    const options = damageOptions(state, assignment, reserved, frame);
    const selected = assignment.optionalReplacement;
    const optional = selected
      ? options.find(
          o =>
            o.source.instanceId === selected.source.instanceId &&
            o.source.incarnation === selected.source.incarnation &&
            o.abilityId === selected.abilityId,
        )
      : options.length === 1 && optionalReplacement(state, options[0]!)
        ? options[0]
        : undefined;
    if (optional)
      return {
        assignment,
        target,
        options: [optional],
        playerId: optional.source.controller,
        mandatory: false,
        optional: true,
      };
    if (options.length)
      return {
        assignment,
        target,
        options,
        playerId: target.controller,
        optional: false,
        mandatory: options.some(
          o =>
            (optionalReplacement(state, o) && o.source.controller !== target.controller) ||
            o.kind === 'shield' ||
            o.kind === 'redirect' ||
            o.kind === 'double' ||
            o.kind === 'prevent-next' ||
            o.kind === 'prevent' ||
            (o.kind === 'increase' &&
              !effectiveAbilities(state, o.source).damageReplacements?.find(
                rule => rule.id === o.abilityId,
              )?.optional),
        ),
      };
  }
  return null;
}
export function reservePrevention(
  assignment: DamageFrame['assignments'][number],
  option: PreventionOption,
) {
  if (option.kind === 'redirect') {
    if (!option.redirectTarget) throw new Error('Missing damage redirection target');
    assignment.originalAmount ??= assignment.amount;
    assignment.originalTarget ??= assignment.target;
    (assignment.replacements ??= []).push({
      kind: 'redirect',
      source: reference(option.source),
      amount: assignment.amount,
      abilityId: option.abilityId!,
      redirectTarget: reference(option.redirectTarget),
    });
    assignment.target = reference(option.redirectTarget);
    delete assignment.declinedReplacements;
    delete assignment.optionalReplacement;
    delete assignment.preventionDeclined;
  } else if (
    option.kind === 'double' ||
    option.kind === 'prevent-next' ||
    option.kind === 'prevent' ||
    option.kind === 'increase'
  ) {
    assignment.originalAmount ??= assignment.amount;
    (assignment.replacements ??= []).push({
      kind: option.kind,
      source: reference(option.source),
      amount: option.amount!,
      ...(option.abilityId ? { abilityId: option.abilityId } : {}),
      ...(option.lastingId ? { lastingId: option.lastingId } : {}),
    });
    assignment.amount =
      option.kind === 'double'
        ? assignment.amount * option.amount!
        : option.kind === 'increase'
          ? assignment.amount + option.amount!
          : Math.max(0, assignment.amount - option.amount!);
  } else {
    assignment.preventedBy = reference(option.card);
    if (option.kind !== 'shield')
      assignment.prevention = { kind: option.kind, source: reference(option.source) };
  }
}
export function assertDamageReplacements(state: GameState, frame: DamageFrame) {
  const reserved = new Set<string>();
  for (const assignment of frame.assignments) {
    const declined = assignment.declinedReplacements ?? [];
    const optional = assignment.optionalReplacement;
    const options = damageOptions(
      state,
      { ...assignment, declinedReplacements: undefined },
      reserved,
      frame,
    );
    if (
      new Set(declined.map(d => JSON.stringify(d))).size !== declined.length ||
      [...declined, ...(optional ? [optional] : [])].some(
        item =>
          !options.some(
            o =>
              o.source.instanceId === item.source.instanceId &&
              o.source.incarnation === item.source.incarnation &&
              o.source.cardId === item.source.cardId &&
              o.abilityId === item.abilityId &&
              optionalReplacement(state, o),
          ),
      )
    )
      throw new Error('Invalid optional damage replacement');
    const steps = assignment.replacements ?? [];
    if ((assignment.originalAmount !== undefined) !== steps.length > 0)
      throw new Error('Invalid damage replacement history');
    const replay = {
      ...assignment,
      target: assignment.originalTarget ?? assignment.target,
      amount: assignment.originalAmount ?? assignment.amount + (assignment.redirectedAmount ?? 0),
      replacements: [] as NonNullable<typeof assignment.replacements>,
    };
    for (const step of steps) {
      const option = damageOptions(state, replay, reserved, frame).find(
        o =>
          o.kind === step.kind &&
          o.source.instanceId === step.source.instanceId &&
          o.source.incarnation === step.source.incarnation &&
          o.source.cardId === step.source.cardId &&
          o.source.visibility === step.source.visibility &&
          o.abilityId === step.abilityId &&
          o.lastingId === step.lastingId &&
          o.amount === step.amount &&
          (o.redirectTarget
            ? !!step.redirectTarget &&
              o.redirectTarget.instanceId === step.redirectTarget.instanceId &&
              o.redirectTarget.incarnation === step.redirectTarget.incarnation &&
              o.redirectTarget.cardId === step.redirectTarget.cardId &&
              o.redirectTarget.visibility === step.redirectTarget.visibility
            : !step.redirectTarget),
      );
      if (!option || !replay.amount) throw new Error('Invalid damage transformation');
      reservePrevention(replay, option);
      if (step.lastingId) reserved.add(step.lastingId);
    }
    if (
      replay.target.instanceId !== assignment.target.instanceId ||
      replay.target.incarnation !== assignment.target.incarnation ||
      replay.target.cardId !== assignment.target.cardId ||
      replay.target.visibility !== assignment.target.visibility ||
      !!assignment.originalTarget !== steps.some(step => step.kind === 'redirect') ||
      replay.amount !== assignment.amount + (assignment.redirectedAmount ?? 0)
    )
      throw new Error('Invalid transformed damage amount');
    if (
      assignment.preventionDeclined &&
      damageOptions(state, assignment, reserved, frame).some(
        o =>
          (optionalReplacement(state, o) &&
            o.source.controller !== instance(state, assignment.target.instanceId).controller) ||
          o.kind === 'shield' ||
          o.kind === 'redirect' ||
          o.kind === 'double' ||
          o.kind === 'prevent-next' ||
          o.kind === 'prevent' ||
          (o.kind === 'increase' &&
            !effectiveAbilities(state, o.source).damageReplacements?.find(
              rule => rule.id === o.abilityId,
            )?.optional),
      )
    )
      throw new Error('Cannot decline mandatory damage replacement');
  }
}
function recordBaseDamage(state: GameState, source: CardInstance | null | undefined) {
  if (source && isUnit(state, source))
    for (const attack of state.attacks) {
      if (
        !attack.baseDamageSources.some(
          r => r.instanceId === source.instanceId && r.incarnation === source.incarnation,
        )
      )
        attack.baseDamageSources.push(reference(source));
    }
  if (
    source &&
    isUnit(state, source) &&
    !state.phaseHistory.baseDamageSources.some(
      r => r.instanceId === source.instanceId && r.incarnation === source.incarnation,
    )
  )
    state.phaseHistory.baseDamageSources.push(reference(source));
}
export function applyDamage(state: GameState, frame: DamageFrame) {
  const replacementEffects = frame.assignments.flatMap(assignment =>
    (assignment.replacements ?? []).flatMap(replacement => {
      if (!replacement.abilityId) return [];
      const source = state.cards[replacement.source.instanceId];
      if (!source || source.incarnation !== replacement.source.incarnation) return [];
      const rule = effectiveAbilities(state, source).damageReplacements?.find(
        candidate => candidate.id === replacement.abilityId,
      );
      return rule?.effects?.length
        ? [{ playerId: source.controller, source: structuredClone(source), effects: rule.effects }]
        : [];
    }),
  );
  for (const assignment of frame.assignments) {
    const target = state.cards[assignment.target.instanceId];
    if (
      (assignment.originalAmount ?? assignment.amount) > 0 &&
      target &&
      isUnit(state, target) &&
      target.incarnation === assignment.target.incarnation &&
      !state.phaseHistory.damageAttempts.some(
        r => r.instanceId === target.instanceId && r.incarnation === target.incarnation,
      )
    )
      state.phaseHistory.damageAttempts.push(reference(target));
  }
  const limits = new Map<string, { amount: number; source: CardInstance }>();
  for (const source of abilitySources(state)) {
    const amount = effectiveAbilities(state, source).baseDamageLimit;
    if (
      amount !== undefined &&
      amount < (limits.get(source.controller)?.amount ?? Number.MAX_SAFE_INTEGER)
    )
      limits.set(source.controller, { amount, source: structuredClone(source) });
  }
  const cap = (target: CardInstance, amount: number, unpreventable?: boolean) => {
    const limit = limits.get(target.controller);
    if (
      unpreventable ||
      instanceDefinition(state, target).kind !== 'base' ||
      !limit ||
      amount <= limit.amount
    )
      return amount;
    fact(
      state,
      'damage-prevented',
      target.controller,
      [limit.source, target],
      amount - limit.amount,
    );
    return limit.amount;
  };
  // Consume once-only prevention as part of this event, including a packet
  // reduced to zero. Choosing a Shield first leaves these effects unused.
  for (const assignment of frame.assignments) {
    let amount = assignment.originalAmount ?? assignment.amount;
    for (const replacement of assignment.replacements ?? []) {
      if (replacement.kind === 'double') amount *= replacement.amount;
      else if (replacement.kind === 'increase') amount += replacement.amount;
      else {
        const prevented = Math.min(amount, replacement.amount);
        amount -= prevented;
        state.lastingEffects = state.lastingEffects.filter(e => e.id !== replacement.lastingId);
        fact(
          state,
          'damage-prevented',
          state.cards[assignment.target.instanceId]!.controller,
          [replacement.source, assignment.target],
          prevented,
        );
      }
    }
  }

  const nonCombatPlayers = new Set<string>();
  const nonCombatTargetCounts = new Map<string, number>();
  // All five observer timings use the same pre-damage board. Resolve each
  // source once, preserving seat and registry order. Detach every snapshot
  // before the first assignment changes a card.
  const candidates = withQueries(state, () => {
    const sources = abilitySources(state);
    return state.seats.flatMap(player =>
      sources
        .filter(c => c.controller === player)
        .map(source => {
          const origins = readAbilityOrigins(state, source);
          return { source, origins, triggers: triggerDefinitions(state, source, origins) };
        }),
    );
  });
  const observing = (timing: import('../cards/definition.ts').TriggerDefinition['timing']) =>
    candidates
      .filter(c => c.triggers.some(t => t.timing === timing))
      .map(({ source, origins }) => ({
        source: structuredClone(source),
        origins: structuredClone(origins),
      }));
  const beforeDamage = frame.combatAttackId
    ? []
    : abilitySources(state).map(source => ({
        source: structuredClone(source),
        origins: abilityOrigins(state, source),
      }));
  const baseObservers = frame.assignments.some(
    a => a.excess || instanceDefinition(state, a.target).kind === 'base',
  )
    ? observing('own-base-damaged')
    : [];
  const enemyBaseObservers = frame.assignments.some(
    a => a.excess || instanceDefinition(state, a.target).kind === 'base',
  )
    ? declaredTriggerObservers(state, 'enemy-base-damage')
    : [];
  const baseEvents: {
    target: CardInstance;
    source: CardInstance | null;
    amount: number;
    origins: ReturnType<typeof abilityOrigins>;
  }[] = [];
  const friendlyUnitBaseObservers = observing('friendly-unit-base-damage');
  const friendlyCombatObservers = frame.combatAttackId
    ? observing('friendly-combat-base-damage-dealt')
    : [];
  const damageObservers = observing('friendly-damage-dealt');
  const dealtEvents: { target: CardInstance; dealer: string; amount: number }[] = [];
  const dealtBaseEvents: { target: CardInstance; dealer: string; amount: number }[] = [];
  const recordBaseEvent = (target: CardInstance, source: CardInstance | null, amount: number) => {
    if (amount > 0) recordPhasePlayer(state.phaseHistory.basesDamaged, target.controller);
    if (amount > 0)
      for (const dealer of new Set(
        [source?.controller, frame.actor].filter(
          (p): p is string => !!p && p !== target.controller,
        ),
      )) {
        state.phaseHistory.enemyBaseDamage[dealer] =
          (state.phaseHistory.enemyBaseDamage[dealer] ?? 0) + amount;
        dealtBaseEvents.push({ target: structuredClone(target), dealer, amount });
      }
    const live = source && state.cards[source.instanceId];
    const unit =
      live && live.incarnation === source!.incarnation && isUnit(state, live) ? live : null;
    baseEvents.push({
      target: structuredClone(target),
      source: unit ? structuredClone(unit) : null,
      amount,
      origins: unit ? abilityOrigins(state, unit) : [],
    });
  };
  const unitDamageObservers = frame.assignments.some(assignment => {
    const target = state.cards[assignment.target.instanceId];
    return (
      assignment.amount > 0 &&
      !assignment.preventedBy &&
      assignment.source &&
      isUnit(state, assignment.source) &&
      target &&
      isUnit(state, target) &&
      target.incarnation === assignment.target.incarnation &&
      target.controller !== assignment.source.controller
    );
  })
    ? observing('friendly-unit-damage')
    : [];
  const unitDamage: {
    target: import('./model.ts').CardReference;
    amount: number;
    source: CardInstance | null;
  }[] = [];
  const damaged: CardInstance[] = [];
  const sacrificed: CardInstance[] = [];
  const attack = frame.combatAttackId
    ? state.attacks.find(a => a.id === frame.combatAttackId)
    : undefined;
  for (const assignment of frame.assignments) {
    const target = instance(state, assignment.target.instanceId);
    if (
      target.incarnation !== assignment.target.incarnation ||
      (!isUnit(state, target) && instanceDefinition(state, target).kind !== 'base')
    )
      continue;
    if (!assignment.amount) continue;
    assignment.amount = cap(target, assignment.amount, assignment.unpreventable);
    if (
      assignment.excess &&
      (survivesZeroHp(state, target) ||
        assignment.amount < unitStats(state, target).hp - target.damage)
    )
      delete assignment.excess;
    if (assignment.excess && !assignment.preventedBy) {
      const base = instance(state, assignment.excess.target.instanceId);
      assignment.excess.amount = cap(base, assignment.excess.amount, assignment.unpreventable);
    }

    if (assignment.preventedBy) {
      const shield = instance(state, assignment.preventedBy.instanceId);
      fact(
        state,
        'damage-prevented',
        target.controller,
        [shield, target],
        assignment.amount + (assignment.excess?.amount ?? 0),
      );
      if (assignment.prevention?.kind === 'sacrifice-trait') sacrificed.push(shield);
      else defeatUpgrade(state, shield);
    } else {
      target.damage += assignment.amount;
      const dealer = assignment.source?.controller ?? frame.actor;
      if (
        supportsEngine('1.5.0', state.versions.engine) &&
        isUnit(state, target) &&
        assignment.amount > 0
      )
        target.remainingHpChange = remainingHpRecord(
          state,
          target,
          // A departed/captured Bounty source is no longer a controlled unit.
          // A unit still in play takes precedence over the ability controller.
          assignment.source &&
            state.cards[assignment.source.instanceId]?.incarnation ===
              assignment.source.incarnation &&
            isUnit(state, state.cards[assignment.source.instanceId]!)
            ? assignment.source.controller
            : (frame.actor ?? dealer ?? null),
        );
      if (dealer && assignment.amount > 0)
        dealtEvents.push({ target: structuredClone(target), dealer, amount: assignment.amount });
      if (dealer && assignment.indirect)
        recordPhasePlayer(state.phaseHistory.indirectDamage, dealer);
      if (
        dealer &&
        instanceDefinition(state, target).kind === 'base' &&
        target.controller !== dealer
      )
        recordPhasePlayer(state.phaseHistory.enemyBaseDamaged, dealer);
      if (!frame.combatAttackId) {
        if (assignment.source) {
          nonCombatPlayers.add(assignment.source.controller);
          if (frame.actor) nonCombatPlayers.add(frame.actor);
        }
        if (assignment.amount > 0)
          nonCombatTargetCounts.set(
            target.controller,
            (nonCombatTargetCounts.get(target.controller) ?? 0) + 1,
          );
      }
      if (instanceDefinition(state, target).kind === 'base') {
        recordBaseDamage(state, assignment.source);
        recordBaseEvent(target, assignment.source, assignment.amount);
      }
      if (isUnit(state, target)) {
        if (
          assignment.amount > 0 &&
          !state.phaseHistory.damagedUnits.some(
            ref => ref.instanceId === target.instanceId && ref.incarnation === target.incarnation,
          )
        )
          state.phaseHistory.damagedUnits.push(reference(target));
        damaged.push(target);
        unitDamage.push({
          target: reference(target),
          amount: assignment.amount,
          source: assignment.source,
        });
      }
      if (attack && assignment.source)
        attack.combatDamage.push({
          source: reference(assignment.source),
          target: reference(target),
          amount: assignment.amount,
        });
      if (attack && assignment.source && assignment.amount > 0)
        collectTriggers(state, 'combat-damage-dealt', [assignment.source], target);
      const source: CardInstance | null = assignment.source;
      fact(
        state,
        'damage',
        source?.controller ?? frame.actor,
        source ? [source, target] : [target],
        assignment.amount,
      );
      if (assignment.excess) {
        const base = instance(state, assignment.excess.target.instanceId);
        base.damage += assignment.excess.amount;
        if (!frame.combatAttackId && assignment.excess.amount > 0)
          nonCombatTargetCounts.set(
            base.controller,
            (nonCombatTargetCounts.get(base.controller) ?? 0) + 1,
          );
        if (dealer && assignment.excess.amount > 0)
          dealtEvents.push({
            target: structuredClone(base),
            dealer,
            amount: assignment.excess.amount,
          });
        if (dealer && assignment.excess.amount > 0 && base.controller !== dealer)
          recordPhasePlayer(state.phaseHistory.enemyBaseDamaged, dealer);
        recordBaseDamage(state, assignment.source);
        recordBaseEvent(base, assignment.source, assignment.excess.amount);
        if (attack && assignment.source)
          attack.combatDamage.push({
            source: reference(assignment.source),
            target: reference(base),
            amount: assignment.excess.amount,
          });
        fact(
          state,
          'damage',
          source?.controller ?? frame.actor,
          source ? [source, base] : [base],
          assignment.excess.amount,
        );
      }
    }
  }
  for (const event of unitDamage) {
    const target = state.cards[event.target.instanceId]!;
    collectTriggers(state, 'damaged', [target], undefined, { values: { damage: event.amount } });
    if (
      !event.source ||
      !isUnit(state, event.source) ||
      target.controller === event.source.controller
    )
      continue;
    for (const observer of unitDamageObservers.filter(
      o => o.source.controller === event.source!.controller,
    ))
      collectTriggers(state, 'friendly-unit-damage', [observer.source], target, {
        origins: observer.origins,
        bindings: { dealer: reference(event.source) },
        values: { damage: event.amount },
      });
  }
  for (const event of dealtEvents)
    for (const observer of damageObservers.filter(o => o.source.controller === event.dealer))
      collectTriggers(state, 'friendly-damage-dealt', [observer.source], event.target, {
        origins: observer.origins,
        values: { damage: event.amount },
      });
  for (const event of dealtBaseEvents)
    for (const observer of enemyBaseObservers.filter(o => o.source.controller === event.dealer))
      collectTriggers(state, 'enemy-base-damage', [observer.source], event.target, {
        origins: observer.origins,
        values: { 'base-damage': event.amount },
      });
  if (attack)
    for (const event of unitDamage) {
      const dealer = event.source && state.cards[event.source.instanceId];
      if (
        dealer &&
        isUnit(state, dealer) &&
        dealer.incarnation === event.source!.incarnation &&
        dealer.instanceId === attack.attacker.instanceId &&
        dealer.incarnation === attack.attacker.incarnation
      )
        collectTriggers(state, 'attacking-unit-damage-dealt', [dealer], undefined, {
          bindings: { 'damaged-unit': event.target },
        });
    }
  for (const event of baseEvents) {
    const context = {
      bindings: { 'damaged-base': reference(event.target) },
      values: {
        'base-damage': event.amount,
        'enemy-combat-damage': Number(
          !!attack && !!event.source && event.source.controller !== event.target.controller,
        ),
      },
    };
    for (const observer of baseObservers.filter(
      o => o.source.controller === event.target.controller,
    ))
      collectTriggers(state, 'own-base-damaged', [observer.source], undefined, {
        ...context,
        origins: observer.origins,
      });
    if (event.source) {
      if (isUnit(state, event.source) && event.target.controller !== event.source.controller)
        for (const observer of friendlyUnitBaseObservers.filter(
          o => o.source.controller === event.source!.controller,
        ))
          collectTriggers(state, 'friendly-unit-base-damage', [observer.source], event.source, {
            ...context,
            origins: observer.origins,
          });
      collectTriggers(state, 'base-damage-dealt', [event.source], undefined, {
        ...context,
        origins: event.origins,
      });
      if (attack)
        collectTriggers(state, 'combat-base-damage-dealt', [event.source], undefined, {
          ...context,
          origins: event.origins,
        });
      if (attack && event.target.controller !== event.source.controller)
        for (const observer of friendlyCombatObservers.filter(
          o => o.source.controller === event.source!.controller,
        ))
          collectTriggers(
            state,
            'friendly-combat-base-damage-dealt',
            [observer.source],
            event.source,
            {
              ...context,
              origins: observer.origins,
            },
          );
    }
  }
  const splitNonCombat = supportsEngine('1.6.1', state.versions.engine);
  for (const observer of beforeDamage) {
    const controller = observer.source.controller;
    if (!splitNonCombat) {
      if (nonCombatPlayers.has(controller))
        collectTriggers(state, 'non-combat-damage', [observer.source], undefined, {
          origins: observer.origins,
        });
      continue;
    }
    const targetCount = nonCombatTargetCounts.get(controller) ?? 0;
    const dealt = nonCombatPlayers.has(controller);
    if (!dealt && !targetCount) continue;
    // Cham Syndulla observes non-combat damage dealt *to* each friendly unit or base
    // (`retaliate`), while Boba Fett observes non-combat damage dealt *by* his
    // controller once per simultaneous event. Keep the 1.6.0 card bundle checksum
    // intact and split by ability.
    const chamTarget =
      observer.source.cardId === 'cham-syndulla--hammer-of-ryloth' ||
      observer.origins.some(
        o => (o.card.copiedCardId ?? o.card.cardId) === 'cham-syndulla--hammer-of-ryloth',
      );
    if (dealt)
      collectTriggers(state, 'non-combat-damage', [observer.source], undefined, {
        origins: observer.origins,
        filter: ability => !(ability.id === 'retaliate' && chamTarget),
      });
    if (chamTarget && targetCount)
      for (let i = 0; i < targetCount; i++)
        collectTriggers(state, 'non-combat-damage', [observer.source], undefined, {
          origins: observer.origins,
          filter: ability => ability.id === 'retaliate',
        });
  }
  if (attack) {
    const attacker = state.cards[attack.attacker.instanceId];
    if (attacker && isUnit(state, attacker) && attacker.incarnation === attack.attacker.incarnation)
      attack.ending = {
        source: structuredClone(attacker),
        abilities: abilityOrigins(state, attacker),
        observers: attack.ending?.observers ?? [],
        ...(attack.ending?.defenders ? { defenders: attack.ending.defenders } : {}),
      };
  }
  const observers = abilitySources(state);
  for (const assignment of frame.assignments) {
    const target = instance(state, assignment.target.instanceId);
    if (
      assignment.indirect &&
      assignment.amount &&
      target.incarnation === assignment.target.incarnation &&
      isUnit(state, target)
    )
      collectTriggers(state, 'indirect-unit-damaged', observers, target);
  }
  return {
    baseDamage: baseEvents.reduce((n, e) => n + e.amount, 0),
    sacrificed,
    damaged: damaged.map(reference),
    unitDamage,
    observers: observers.map(source => ({
      source: structuredClone(source),
      origins: abilityOrigins(state, source),
    })),
    replacementEffects,
  };
}
