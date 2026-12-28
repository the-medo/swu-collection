import type { CardReference, GameState, Intent } from '../../engine/model.ts';
import { effectiveAbilities } from '../../engine/effective-abilities.ts';
import { boundReference } from '../../engine/bindings.ts';
import { unitDefeatChoice } from '../../engine/unit-defeat.ts';
import { damagePreventionChoice } from '../../engine/damage.ts';
import { playCost } from '../../engine/state.ts';
import type { Move } from '../eval/policy.ts';
import { bucket } from './card-features.ts';
import layout from './layout.json';

const kinds: Intent['kind'][] = [
  'initiative',
  'mulligan',
  'resource',
  'cancel-resource',
  'play',
  'attack',
  'use-ability',
  'take-initiative',
  'pass',
  'choose-player',
  'trigger-player',
  'delayed-player',
  'delayed',
  'trigger',
  'target',
  'choose-mode',
  'choose-token',
  'search',
  'accept-effect',
  'decline-effect',
  'keep-unique',
];

// Mirror the chooser's inspection permissions. A selectable hidden resource
// alone is an opaque slot. Neither its title nor its position in a deck is known.
export function inspectedCards(s: GameState) {
  const f = s.execution.frames[0]!;
  if (
    f.kind === 'search' ||
    f.kind === 'arrange-deck' ||
    f.kind === 'zone-inspection' ||
    f.kind === 'zone-search'
  )
    return f.cards.map(c => c.instanceId);
  if (f.kind === 'ability-payment') return s.execution.decision!.selection?.cards ?? [];
  if (f.kind === 'effect' && f.effect.kind === 'play-card') {
    const e = f.effect;
    if (e.from === 'deck' || (e.from === 'resources' && e.takeControl)) {
      if (e.group) return (f.groups?.[e.group] ?? []).map(c => c.instanceId);
      const ref = e.target && boundReference(f, e.target, s);
      if (ref) return [ref.instanceId];
    }
  }
  return [];
}

function promptSource(s: GameState): CardReference | undefined {
  const f = s.execution.frames[0]!;
  if (f.kind === 'exploit-payment' || f.kind === 'free-play-choice') return s.playPayment?.source;
  if (f.kind === 'optional-trigger') return f.trigger.source;
  if (f.kind === 'unit-defeat') return unitDefeatChoice(s, f) ?? undefined;
  if (f.kind === 'upgrade-defeat') return f.card;
  if (f.kind === 'damage') {
    const choice = damagePreventionChoice(s, f);
    const first = choice?.options[0]?.source;
    if (choice)
      return first &&
        choice.options.every(
          o =>
            o.source.instanceId === first.instanceId && o.source.incarnation === first.incarnation,
        )
        ? first
        : choice.target;
    return f.assignments.find(a => a.excessRoute)?.excessRoute?.source;
  }
  return 'source' in f ? (f.source ?? undefined) : undefined;
}

export function actionTensors(
  s: GameState,
  legal: readonly Move[],
  ids: Map<string, number>,
  names: Map<string, number>,
  n: number,
  cost: (index: number) => number,
) {
  const d = s.execution.decision!,
    f = s.execution.frames[0]!;
  const actions = new Float32Array(legal.length * layout.action);
  const links = new Int32Array(legal.length * 2);
  const picks = new Float32Array(legal.length * n);
  const slot = (id?: string) => (id ? (ids.get(id) ?? 0) : 0);
  // Historical sources never relink to a new incarnation of the same copy.
  function exact(ref?: CardReference | null) {
    if (!ref) return 0;
    const c = s.cards[ref.instanceId];
    return c?.incarnation === ref.incarnation && c.visibility === ref.visibility
      ? slot(ref.instanceId)
      : 0;
  }
  // Use the full source definition before checking affordability or
  // mode limits. For runtime-only alternatives group by visible source.
  // Never feed physical or ability identifiers to the network.
  const groups = new Map<string, Map<string, number>>();
  const ordinals = new Map<number, number>();
  const operations = new Map<number, string>();
  for (const [i, { intent }] of d.options.entries()) {
    let key: string, id: string;
    if (intent.kind === 'use-ability') {
      const card = s.cards[intent.card]!;
      if (
        ['ground', 'space', 'discard', 'base'].includes(card.zone) ||
        card.controller === d.playerId
      ) {
        const actions = effectiveAbilities(s, card).actions ?? [];
        const ix = actions.findIndex(a => a.id === intent.abilityId);
        if (ix >= 0) {
          ordinals.set(i, ix);
          operations.set(i, actions[ix]!.effects[0]?.kind ?? 'ability');
          continue;
        }
      }
      key = 'ability/' + slot(intent.card);
      id = intent.abilityId;
    } else if (intent.kind === 'trigger' && f.kind === 'trigger-batch') {
      key = 'trigger/' + exact(f.triggers.find(t => t.id === intent.triggerId)?.source);
      id = intent.triggerId;
    } else if (intent.kind === 'choose-mode') {
      if (f.kind === 'effect' && f.effect.kind === 'choose-mode') {
        const ix = f.effect.options.findIndex(a => a.id === intent.mode);
        if (ix >= 0) {
          ordinals.set(i, ix);
          operations.set(i, f.effect.options[ix]!.effects[0]?.kind ?? 'mode');
          continue;
        }
      }
      key = 'mode';
      id = intent.mode;
    } else if (intent.kind === 'delayed' && f.kind === 'delayed-batch') {
      key = 'delayed/' + exact(f.effects.find(e => e.id === intent.effectId)?.source);
      id = intent.effectId;
    } else continue;
    if (!groups.has(key)) groups.set(key, new Map());
    const group = groups.get(key)!;
    if (!group.has(id)) group.set(id, group.size);
    ordinals.set(i, group.get(id)!);
  }
  const origin = exact(promptSource(s));
  const effect = 'effect' in f && f.effect && 'kind' in f.effect ? f.effect.kind : f.kind;
  for (let i = 0; i < legal.length; i++) {
    const m = legal[i]!,
      a = i * layout.action;
    const intent = d.options[m.option]!.intent;
    let src = origin,
      dst = 0;
    actions[a] = 1;
    actions[a + 1 + kinds.indexOf(intent.kind)] = 1;
    actions[a + 22] = Number('playerId' in intent && intent.playerId === d.playerId);
    actions[a + 23] = Number(intent.kind === 'mulligan' && intent.take);
    actions[a + 24] = m.picks.length / 6;
    actions[a + 25] = Number(d.selection?.min === 0 && m.picks.length === 0);
    actions[a + 26] = Number(!!d.selection?.allocation);
    actions[a + 27] = Number(!!d.selection?.disclose);
    actions[a + 28] = Number(!!d.selection?.budget);
    actions[a + 29] = (m.chosenNumber ?? 0) / 10;
    actions[a + 30] = Number(m.namedCardId !== undefined);
    actions[a + 31] = Number(intent.kind === 'choose-token' && intent.token === 'shield');
    actions[a + 48 + bucket(operations.get(m.option) ?? effect, 16)] = 1;
    switch (intent.kind) {
      case 'attack':
        src = slot(intent.attacker);
        dst = slot(intent.defender);
        break;
      case 'play': {
        src = slot(intent.card);
        dst = slot(intent.target);
        actions[a + 32] = Number(!!intent.piloting);
        actions[a + 33] = Number(!!intent.smuggle);
        actions[a + 34] = Number(!!intent.plotPayment);
        const card = s.cards[intent.card]!;
        if (card.controller === d.playerId && d.kind === 'action') {
          actions[a + 35] =
            src && card.zone === 'hand' && !intent.target && !intent.smuggle && !intent.piloting
              ? cost(src)
              : playCost(
                  s,
                  card,
                  0,
                  intent.piloting,
                  intent.target ? s.cards[intent.target] : undefined,
                  false,
                  false,
                  intent.smuggle ? 'smuggle' : undefined,
                  intent.smuggle,
                ) / 10;
        }
        break;
      }
      case 'use-ability':
        src = slot(intent.card);
        dst = slot(intent.costTarget);
        actions[a + 36] = Number(intent.abilityId === 'deploy');
        break;
      case 'choose-mode':
        if (f.kind === 'combat-order') {
          const attack = s.attacks.find(x => x.id === f.attackId)!;
          src = exact(attack.attacker);
          dst = exact(attack.defender);
        } else if (f.kind === 'effect' && f.effect.kind === 'choose-mode' && f.effect.chooserOf)
          dst = exact(boundReference(f, f.effect.chooserOf, s));
        actions[a + 37] = Number(intent.mode === 'defender-first');
        actions[a + 38] = Number(intent.mode === 'attacker-first');
        actions[a + 39] = Number(intent.mode === 'simultaneous');
        actions[a + 40] = Number(intent.mode === 'play-for-free');
        break;
      case 'trigger':
        if (f.kind === 'trigger-batch')
          src = exact(f.triggers.find(t => t.id === intent.triggerId)?.source);
        break;
      case 'delayed':
        if (f.kind === 'delayed-batch') {
          const e = f.effects.find(e => e.id === intent.effectId);
          src = exact(e?.source);
          dst = exact(e?.target);
        }
        break;
      case 'target':
      case 'keep-unique':
        dst = slot(intent.card);
        break;
    }
    // Preserve both exact setup cards and the full multiplicity of an
    // allocation. Ordinary payments and longer selections use the same path.
    for (const [j, pick] of m.picks.entries()) {
      const id = d.selection!.cards[pick]!;
      const t = slot(id);
      if (!t) throw new Error('Unrepresented selection in ' + f.kind);
      const at = i * n + t;
      picks[at] = picks[at]! + 1 / m.picks.length;
      if (j === 0 && !dst) dst = t;
      if (j === 1 && !src) src = t;
    }
    if (m.namedCardId) dst = names.get(m.namedCardId)!;
    actions[a + 41] = Number(src !== 0);
    actions[a + 42] = Number(dst !== 0);
    const ordinal = ordinals.get(m.option);
    if (ordinal !== undefined) {
      if (ordinal < 4) actions[a + 43 + ordinal] = 1;
      actions[a + 47] = ordinal / 4;
    }
    links[i * 2] = src;
    links[i * 2 + 1] = dst;
  }
  return { actions, links, picks };
}
