import type { Aspect } from '../cards/definition.ts';
import { cardDefinition } from '../cards/registry.ts';
import { aspectPenalty } from '../engine/state.ts';
import { expand, type Deck } from './eval/decks.ts';

export type Role = 'space-aggro' | 'aggro' | 'ramp' | 'control' | 'midrange';
function mechanics(id: string) {
  const card = cardDefinition(id);
  const a = card.kind === 'leader' ? (card.faces.unit ?? card.faces.leader) : card;
  const unit = card.kind === 'unit' ? card : card.kind === 'leader' ? card.faces.unit : null;
  const kinds = new Set<string>();
  const timings = new Set<string>();
  const keywords = new Set('keywords' in a ? a.keywords : []);
  let blast = 0,
    ambush = keywords.has('Ambush'),
    attack = false;
  // Traverse the executable definitions, including conditional and
  // nested effects, never printed text or a closed list of exceptions.
  function visit(o: unknown) {
    if (!o || typeof o !== 'object') return;
    if ('kind' in o && typeof o.kind === 'string') {
      kinds.add(o.kind);
      if (
        [
          'damage-base',
          'damage-bases',
          'damage-chosen-bases',
          'damage-target',
          'indirect-damage',
          'damage-assignments',
        ].includes(o.kind)
      )
        blast = Math.max(blast, 'amount' in o && typeof o.amount === 'number' ? o.amount : 2);
      if (o.kind.includes('attack') || o.kind === 'ready-units') attack = true;
    }
    if ('timing' in o && typeof o.timing === 'string') timings.add(o.timing);
    if ('keywords' in o && Array.isArray(o.keywords) && o.keywords.includes('Ambush'))
      ambush = true;
    for (const child of Object.values(o)) visit(child);
  }
  visit(card);
  const contains = (pattern: RegExp) => [...kinds].some(k => pattern.test(k));
  const arena = unit?.arena,
    power = unit?.power ?? 0,
    hp = unit?.hp ?? 0;
  const cost = 'cost' in card ? card.cost : card.kind === 'leader' ? (card.printedCost ?? 0) : 0;
  const ready = !!(unit && 'entersReady' in unit && unit.entersReady);
  const stats = {
    id,
    name: card.name,
    kind: card.kind,
    aspects: card.aspects,
    cost,
    unique: !!card.unique,
    power,
    hp,
    arena,
    ready,
    ambush,
    blast,
    attack,
    keywords,
    raid: 'raid' in a ? (a.raid ?? 0) : 0,
    restore: 'restore' in a ? (a.restore ?? 0) : 0,
    onAttack: timings.has('attack'),
    onPlay: timings.has('played'),
    onDefeat: timings.has('defeated'),
    draw: contains(/^(draw-card|draw-cards|search-deck|search-zones)$/),
    removal: contains(
      /^(defeat|defeat-unit|defeat-units|defeat-target|defeat-bound|damage-unit|damage-units|damage-target|return-to-hand|capture|exhaust-units)$/,
    ),
    ramp: contains(
      /^(resource-top|resource-cards|self-resource|resource-card|resource-departed|create-credits)$/,
    ),
    buff:
      contains(
        /^(give-shield|give-experience|modify|modify-units|ready|ready-units|give-tokens)$/,
      ) || card.kind === 'upgrade',
    exploit: 'exploit' in card && !!card.exploit,
    plot: keywords.has('Plot'),
    smuggle: 'smuggle' in card && !!card.smuggle?.length,
    pilot: 'piloting' in card && !!card.piloting?.length,
    alternate: 'costReductions' in card && !!card.costReductions?.length,
    mass: contains(/^(defeat-units|damage-units)$/),
    heal: contains(/^(heal-base|heal|heal-target)$/),
  };
  return stats;
}
export type Features = ReturnType<typeof mechanics>;
const features = new Map<string, Features>();
export function describe(id: string): Features {
  let f = features.get(id);
  if (!f) {
    f = mechanics(id);
    features.set(id, f);
  }
  return f;
}

export type CardPlan = Features & {
  penalty: number;
  price: number;
  mulligan: number;
  resource: number;
};
export function planCard(id: string, aspects: readonly Aspect[]): CardPlan {
  const f = describe(id),
    penalty = aspectPenalty(f.aspects, aspects),
    price = f.cost + penalty;
  const pressure = f.power + f.raid + Number(f.onAttack) + Number(f.ready) + f.hp * 0.38;
  const impact = f.arena ? 2 + pressure / Math.max(1, price) : f.removal ? 1.8 : 0;
  const mulligan =
    (price <= 2 ? 4 : price === 3 ? 2 : price === 4 ? 0 : -price * 0.4) +
    impact +
    Number(f.ramp) * 2 +
    Number(f.draw) -
    penalty;
  const resource =
    penalty * 1.6 +
    Number(f.plot) * 5 +
    Number(f.smuggle) * 3 +
    Math.max(0, price - 4) * 0.85 -
    impact -
    Number(f.removal) -
    Number(f.draw) -
    Number(f.ramp) * 1.3;
  return { ...f, penalty, price, mulligan, resource };
}

export function profile(deck: Deck) {
  const leader = cardDefinition(deck.leader),
    base = cardDefinition(deck.base);
  if (leader.kind !== 'leader' || base.kind !== 'base') throw new Error('Invalid deck profile');
  const aspects = [...leader.aspects, ...base.aspects];
  const cards = new Map(deck.deck.map(({ cardId }) => [cardId, planCard(cardId, aspects)]));
  const all = expand(deck).map(id => cards.get(id)!);
  const n = all.length;
  if (!n) throw new Error('No cards to profile');
  const curve = Array<number>(13).fill(0);
  const icons: Partial<Record<Aspect, number>> = {};
  let average = 0;
  for (const f of all) {
    const c = Math.min(12, f.price);
    curve[c] = curve[c]! + 1;
    average += f.price / n;
    for (const a of f.aspects) icons[a] = (icons[a] ?? 0) + 1;
  }
  const fraction = (p: (f: CardPlan) => boolean) => all.filter(p).length / n;
  const ground = fraction(f => f.arena === 'ground'),
    space = fraction(f => f.arena === 'space');
  const removal = fraction(f => f.removal),
    draw = fraction(f => f.draw),
    ramp = fraction(f => f.ramp),
    buff = fraction(f => f.buff);
  const early = fraction(f => !!f.arena && f.price <= 2),
    late = fraction(f => f.price >= 6);
  const fast = early >= 0.2 && average < 3.6 && late < 0.16;
  const role: Role =
    space >= 0.32 && space >= ground && average < 4
      ? 'space-aggro'
      : ramp >= 0.07 && late >= 0.1
        ? 'ramp'
        : (removal >= 0.25 && early < 0.18) || ground + space < 0.46
          ? 'control'
          : fast
            ? 'aggro'
            : 'midrange';
  const deploy = leader.printedCost ?? 0;
  const p85 = all.map(f => f.price).sort((a, b) => a - b)[Math.floor(n * 0.85)]!;
  const target =
    role === 'control' || role === 'ramp'
      ? Math.min(10, Math.max(8, deploy, p85 + 1))
      : fast || role === 'space-aggro'
        ? Math.min(6, Math.max(5, deploy))
        : Math.min(8, Math.max(6, deploy, p85));
  return {
    aspects,
    icons,
    cards,
    average,
    early,
    late,
    curve,
    ground,
    space,
    removal,
    draw,
    ramp,
    buff,
    role,
    target,
    deploy,
  };
}
export type Profile = ReturnType<typeof profile>;
export const attacking = (p: Profile) => p.role === 'aggro' || p.role === 'space-aggro';
export const plan = (p: Profile, id: string) => p.cards.get(id) ?? planCard(id, p.aspects);

export function mulligan(p: Profile, hand: string[]) {
  const cards = hand.map(id => plan(p, id));
  const first = cards.filter(c => c.price <= 2 && !!c.arena);
  if (!first.length) {
    const response = cards.some(c => c.price <= 2 && (c.removal || c.ramp));
    const next = cards.some(c => c.price <= 3 && (!!c.arena || c.ramp));
    return !(response && next && !attacking(p));
  }
  return (
    !cards.some(c => c !== first[0] && c.price <= 3 && (!!c.arena || c.ramp || c.removal)) &&
    p.early > 0.18
  );
}

export function resourceOrder(p: Profile, ids: string[], next: number, onBoard: Set<string>) {
  const hand = ids.map(id => plan(p, id));
  // Jointly rank the hand. Keep one of a pair of unique copies, and
  // protect both the opening action and a distinct round-two play.
  const protectedCards = new Set<number>();
  const scores = hand.map((f, i) => {
    const duplicate = hand.slice(0, i).some(other => other.name === f.name);
    const unlikely = Math.max(0, f.price - next - 1) * 0.86;
    const later = (f.price > p.target && !f.alternate ? 3 : 0) + unlikely;
    const redundancy = duplicate || onBoard.has(f.name) ? (f.unique ? 7 : 1.6) : 0;
    return (
      f.resource +
      later +
      redundancy +
      Number(next >= 5 && f.price <= 2) * 1.8 -
      Number(next >= 4 && f.price <= next && f.price >= next - 1) * 3 -
      Number(next >= 5 && f.arena && f.price >= 5) * 3
    );
  });
  for (const budget of [next, next + 1]) {
    let best = -Infinity,
      at = -1;
    for (const [i, f] of hand.entries()) {
      if (protectedCards.has(i) || f.price > budget || (!f.arena && !f.ramp)) continue;
      const priority =
        f.price * 2 +
        f.power +
        f.raid +
        Number(f.ramp && next < 5) * 4 +
        Number(f.ambush) * 2 -
        scores[i]! * 0.25;
      if (priority > best) {
        best = priority;
        at = i;
      }
    }
    if (at >= 0) {
      protectedCards.add(at);
      scores[at] = scores[at]! - (budget === next ? 8 : 4);
    }
  }
  return scores.map((_, i) => i).sort((a, b) => scores[b]! - scores[a]!);
}
