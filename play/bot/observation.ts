import type { CardReference, GameState, Trigger } from '../engine/model.ts';
import { bundledCatalog } from '../cards/catalog.ts';
import type { GameView } from '../view/types.ts';
import type { RandomSource } from '../host/session.ts';

export function sourceKey(ref: CardReference) {
  return JSON.stringify([ref.instanceId, ref.incarnation, ref.visibility]);
}

const drawAbilities = bundledCatalog.data.cards.flatMap(c =>
  c.kind === 'unit'
    ? (c.triggers ?? [])
        .filter(t => t.timing === 'drawn')
        .map(t => ({ title: c.cardId, ability: t.id }))
    : [],
);

// A simultaneous draw can announce only the second player's trigger.
// If the resulting ordering choice explicitly offers the first player
// too, that prompt is public evidence. Infer a compatible ability from
// the catalog, never from the hidden source's printed identity.
export function inferOrdering(
  s: GameState,
  seat: string,
  view: GameView,
  announced: Set<string>,
  reveals: Map<string, string>,
  rng: RandomSource,
  waiting: boolean,
) {
  const foe = s.seats.find(id => id !== seat)!;
  const offered = view.decision?.options.some(
    o => o.kind === 'trigger-player' && o.playerId === foe,
  );
  if (!offered && !waiting) return;
  const batch = offered
    ? s.execution.frames[0]
    : s.execution.frames.findLast(
        f =>
          f.kind === 'trigger-batch' &&
          f.triggers.some(t => t.playerId === foe && t.source.zone === 'hand'),
      );
  if (batch?.kind !== 'trigger-batch') return;
  const theirs = batch.triggers.filter(t => t.playerId === foe);
  if (
    !theirs.length ||
    theirs.some(t => t.source.zone !== 'hand' || announced.has(sourceKey(t.source)))
  )
    return;
  const trigger = theirs[0]!;
  const option =
    drawAbilities.length === 1 ? drawAbilities[0] : drawAbilities[rng(drawAbilities.length)];
  if (!option) throw new Error('No compatible printed draw ability');
  const source = trigger.source;
  announced.add(sourceKey(source));
  reveals.set(source.instanceId, option.title);
  trigger.abilityId = option.ability;
  trigger.abilities = [
    { id: 'self', card: structuredClone(source), profile: 'printed', withoutSupport: false },
  ];
  return drawAbilities.length === 1 ? { owner: foe, id: option.title } : undefined;
}

// Draws can enqueue a hand trigger before the opposing player must act.
// If its owner alone was told, even the existence of the instruction is
// private. Remove it before binding any references or drawing any randomness.
function hideDraws(s: GameState, seat: string, announced: ReadonlySet<string>) {
  const keep = (t: Trigger) =>
    t.source.zone !== 'hand' || t.playerId === seat || announced.has(sourceKey(t.source));
  s.execution.pendingTriggers = s.execution.pendingTriggers.filter(keep);
  s.execution.frames = s.execution.frames.filter(f => {
    if (f.kind === 'optional-trigger') return keep(f.trigger);
    if (f.kind === 'queue-triggers' || f.kind === 'trigger-batch') {
      f.triggers = f.triggers.filter(keep);
      // A single player's ordinary triggers have the same ordering
      // regardless of who the host previously allowed to act first.
      if (
        f.kind === 'trigger-batch' &&
        !f.chooseOne &&
        !f.chooseAny &&
        f.triggers.every(t => t.playerId === f.triggers[0]?.playerId)
      )
        f.playerId = null;
      return f.triggers.length > 0;
    }
    return true;
  });
}

// Decisions, modifiers, triggers and printed stat activations share the
// host allocator. Even after an unannounced ability resolves, its gaps in
// that sequence must not survive sampling. Keep the relative timestamps
// needed for stat overrides. Physical cards are renamed separately.
const allocated = /^(?:scheduled-)?([adgklmnprt])([1-9]\d*)$/;
const withinKey = /\b[adgklmnprt][1-9]\d*\b/g;
export function observationIds(s: GameState, seat: string, announced: ReadonlySet<string>) {
  const saved: GameState | undefined = s.playPayment
    ? JSON.parse(s.playPayment.rollback)
    : undefined;
  if (saved?.playPayment) throw new Error('Nested payment');
  const states = saved ? [s, saved] : [s];
  const serials = new Set<number>();
  const allocatedIds = new Map<string, number>();
  const seen = new Set<object>();
  function visit(o: unknown) {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    if ('id' in o && typeof o.id === 'string') {
      const match = allocated.exec(o.id);
      if (match) {
        const n = Number(match[2]);
        serials.add(n);
        allocatedIds.set(match[1]! + match[2]!, n);
      }
    }
    for (const child of Object.values(o)) visit(child);
  }
  for (const state of states) {
    hideDraws(state, seat, announced);
    for (const effect of state.printedStatActivations) serials.add(effect.order);
    for (const [key, item] of Object.entries(state))
      if (key !== 'cards' && key !== 'players') visit(item);
  }
  const compact = new Map([...serials].sort((a, b) => a - b).map((id, i) => [id, i + 1]));
  for (const state of states) {
    state.revision = 0;
    state.nextId = compact.size + 1;
    for (const effect of state.printedStatActivations) effect.order = compact.get(effect.order)!;
  }
  const mapping = new Map([...allocatedIds].map(([id, n]) => [id, id[0]! + compact.get(n)!]));
  function rename(id: string) {
    const direct = mapping.get(id);
    if (direct) return direct;
    if (!id.includes('-') && !id.includes('"')) return id;
    return id.replace(withinKey, part => mapping.get(part) ?? part);
  }
  return { saved, rename };
}
