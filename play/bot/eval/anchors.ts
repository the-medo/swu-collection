import { bundledCatalog } from '../../cards/catalog.ts';
import type { VisibleCard } from '../../view/types.ts';
import { seeded, shuffled } from '../random.ts';
import { certain, type Policy, type Move, type Turn } from './policy.ts';
import { complete, descending } from './choices.ts';

export const printedCost = (id: string | undefined) => {
  const d = id && bundledCatalog.find(id);
  return d && 'cost' in d ? d.cost : 0;
};
const hp = (card: VisibleCard) => (card.face?.hp ?? 0) - card.damage;
const attack = (card: VisibleCard) => Math.max(0, card.face?.power ?? 0);

function baseline({ seat, seed, view }: Turn, random: boolean) {
  const rng = seeded(seed),
    d = view.decision;
  const visible = new Map(view.cards.map(c => [c.id, c]));
  const known = new Map(d.inspectedCards.map(c => [c.id, c.face]));
  const value = (id: string) => printedCost((visible.get(id)?.face ?? known.get(id))?.cardId);
  const own = view.cards.filter(c => c.controller === seat);
  const resources = own.filter(c => c.zone === 'resources' && !c.face?.token);
  const ownBase = own.find(c => c.face?.kind === 'base')!;
  const hostile = view.cards.filter(
    c => c.controller !== seat && c.face?.kind === 'unit' && !c.exhausted,
  );
  const cancelled = view.events.findLast(e => e.type === 'play-cancelled' && e.actor === seat)
    ?.cards[0]?.currentCardId;
  const early = own.filter(c => c.zone === 'hand' && value(c.id) <= 2).length;
  const rank = (o: (typeof d.options)[number]) => {
    const first = visible.get(o.cards[0]!),
      second = visible.get(o.cards[1]!);
    switch (o.kind) {
      case 'initiative':
      case 'trigger-player':
      case 'choose-player':
        return o.playerId === seat ? 2 : 1;
      case 'mulligan':
        return o.takeMulligan === (early === 0) ? 2 : 1;
      case 'attack': {
        if (!first || !second) throw new Error('Missing public attack target');
        if (second.face?.kind === 'base')
          return (attack(first) >= hp(second) ? 1000 : 60) + attack(first);
        const defeats = attack(first) >= hp(second);
        if (defeats && hostile.includes(second) && attack(second) >= hp(ownBase)) return 900;
        return (defeats && hp(first) > attack(second) ? 75 : 40) + (defeats ? attack(second) : 0);
      }
      case 'play':
        return cancelled === o.cards[0]
          ? -100
          : 45 + value(o.cards[0]!) + (second?.controller === seat ? 1 : 0);
      case 'use-ability':
        // Crossfire allows spending the Epic Action below its threshold.
        // Preserve the deployment when that is all this action would do.
        return o.action?.deploymentAvailable ? 85 : o.action?.deploymentOnly ? -200 : 12;
      case 'take-initiative':
        return 4;
      case 'pass':
        return 3;
      case 'target': {
        if (!first) return 1;
        const helps = /heal|ready|shield|experience/.test(d.effect ?? '');
        return (
          (helps === (first.controller === seat) ? 20 : 0) +
          attack(first) +
          (first.face?.kind === 'base' ? 3 : 0)
        );
      }
      case 'decline-effect':
        return 0;
      case 'keep-unique':
        return first ? hp(first) : 0;
      default:
        return 1;
    }
  };
  const s = d.selection;
  const score = (id: string) => {
    const card = visible.get(id);
    if (d.kind === 'resource' || d.effect === 'exploit-payment' || d.effect === 'ability-payment')
      return d.kind === 'resource' ? value(id) : -value(id);
    if (d.effect === 'allocate-indirect' || d.effect === 'allocate-damage')
      return card?.controller === seat
        ? card.face?.kind === 'base'
          ? 1
          : 0
        : card?.face?.kind === 'base'
          ? 10
          : 2;
    return value(id);
  };
  const order = s
    ? random
      ? shuffled(
          s.cards.map((_, i) => i),
          rng,
        )
      : descending(s.cards, score)
    : [];
  let want = s?.max ?? 0;
  if (s && random) want = s.min + rng(s.max - s.min + 1);
  if (!random && d.kind === 'resource' && resources.length >= 7) want = 0;
  const picks = s ? complete(s, order, want) : [];
  const valid = d.options
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => picks || o.kind === 'decline-effect');
  if (!valid.length) throw new Error('No legal baseline completion');
  const { o, i } = random
    ? valid[rng(valid.length)]!
    : valid.sort((a, b) => rank(b.o) - rank(a.o))[0]!;
  const move: Move = {
    option: i,
    picks: o.kind === 'decline-effect' && (s?.allocation || s?.disclose) ? [] : (picks ?? []),
  };
  if (d.effect === 'name-card')
    move.namedCardId = random
      ? bundledCatalog.data.cards[rng(bundledCatalog.data.cards.length)]!.cardId
      : 'battlefield-marine';
  if (d.effect === 'choose-number') move.chosenNumber = random ? rng(11) : 3;
  return certain(move);
}
export const random: Policy = {
  name: 'Random',
  create: () => ({ decide: turn => baseline(turn, true) }),
};
export const greedy: Policy = {
  name: 'Greedy-Script',
  create: () => ({ decide: turn => baseline(turn, false) }),
};
