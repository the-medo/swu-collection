import type { GameView, VisibleCard } from '../../view/types.ts';
import type { Answer } from './policy.ts';

const hp = (card: VisibleCard) => (card.face!.hp ?? 0) - card.damage;
export function publicBalance(view: GameView, seat: string) {
  let n = 0;
  for (const c of view.cards) {
    if (c.face?.kind === 'base') n += (c.controller === seat ? 1 : -1) * hp(c);
    if (c.face?.kind === 'unit' && ['space', 'ground'].includes(c.zone))
      n +=
        (c.controller === seat ? 1 : -1) *
        ((c.face.power ?? 0) * (c.exhausted ? 0.65 : 1) + hp(c) * 0.45);
  }
  return Math.round(n * 10) / 10;
}

export const eventsSince = (view: GameView, since: number) =>
  view.events.slice(since).map(e => [e.actor, e.type, e.cards.map(c => c.cardId), e.amount]);

// Projected traces only. A row is a checkpoint for a human reviewing a
// loss, never a private recording or a source of policy-training targets.
export function point(view: GameView, seat: string, answer: Answer, since: number) {
  const d = view.decision!,
    move = answer.move;
  const cards = new Map(view.cards.map(c => [c.id, c]));
  const inspected = new Map(d.inspectedCards.map(c => [c.id, c.face.cardId]));
  const name = (id: string) => cards.get(id)?.face?.cardId ?? inspected.get(id) ?? '?';
  const option = d.options[move.option]!;
  const baseAttacks = d.options.filter(
    o => o.kind === 'attack' && cards.get(o.cards[1]!)?.face?.kind === 'base',
  );
  const readyDamage = baseAttacks.reduce(
    (t, o) => t + Math.max(0, cards.get(o.cards[0]!)?.face?.power ?? 0),
    0,
  );
  const threatensLethal = (o: typeof option) => {
    if (o.kind !== 'attack') return false;
    const target = cards.get(o.cards[1]!);
    return (
      target?.face?.kind === 'base' && (cards.get(o.cards[0]!)?.face?.power ?? 0) >= hp(target)
    );
  };
  const possibleLethal = d.options.some(threatensLethal);
  const missedFinish = possibleLethal && !threatensLethal(option);
  const units = view.cards.filter(
    c => c.face?.kind === 'unit' && ['space', 'ground'].includes(c.zone),
  );
  return {
    round: view.round,
    kind: d.kind,
    effect: d.effect,
    initiative: view.initiative,
    advantage: publicBalance(view, seat),
    possibleLethal,
    missedFinish,
    readyDamage,
    choice: option.kind,
    action: option.action?.id,
    cards: option.cards.map(name),
    selected: move.picks.map(i => name(d.selection!.cards[i]!)),
    mode: option.mode,
    number: move.chosenNumber,
    name: move.namedCardId,
    reason: answer.reason,
    hand: view.cards.filter(c => c.zone === 'hand' && c.owner === seat).map(c => name(c.id)),
    bases: view.cards.filter(c => c.face?.kind === 'base').map(c => [c.controller, hp(c)]),
    units: units.map(c => [
      c.controller,
      c.zone,
      name(c.id),
      c.face!.power,
      hp(c),
      c.exhausted ? 'spent' : 'ready',
    ]),
    resources: view.players.map(p => [
      p.id,
      view.cards.filter(c => c.zone === 'resources' && !c.face?.token && c.controller === p.id)
        .length,
    ]),
    events: eventsSince(view, since),
  };
}
export type TracePoint = ReturnType<typeof point>;
export function lossPriority(trace: TracePoint[]) {
  // Suspicions for replay review. Displayed power alone is not proof of lethal.
  const possible = trace.some(p => p.missedFinish);
  const lead = Math.max(0, ...trace.map(p => p.advantage));
  const idle = trace.filter(
    p => p.kind === 'action' && ['pass', 'take-initiative'].includes(p.choice) && p.readyDamage > 0,
  ).length;
  return lead + Number(possible) * 50 + Math.min(idle, 5);
}
