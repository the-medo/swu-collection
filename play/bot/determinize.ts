import type { CardInstance, GameState } from '../engine/model.ts';
import { opponent } from '../engine/state.ts';
import { inferOrdering, observationIds, sourceKey } from './observation.ts';
import { evidence } from './beliefs/evidence.ts';
import { boundReference } from '../engine/bindings.ts';
import { frameIntents, frameSelection } from '../engine/actions.ts';
import { plotCards } from '../engine/plot.ts';
import { reference } from '../engine/state.ts';
import { searchOwner } from '../engine/search.ts';
import { cardDefinition } from '../cards/catalog.ts';
import type { RandomSource } from '../host/session.ts';
import type { GameView } from '../view/types.ts';
import { simulationCopy } from './sim.ts';
import { shuffled } from './random.ts';
import { expand } from './eval/decks.ts';
import { remainder } from './beliefs/posterior.ts';
import type { FrozenText } from './nn/text.ts';
import type { Knowledge } from './beliefs/knowledge.ts';

// Policies may request a sampled world. Only a sampler constructed here
// receives the authority. Arbitrary callbacks cannot observe host state.
export type WorldReader = (authority: GameState, view: GameView, rng: RandomSource) => GameState;
const readers = new WeakMap<
  WorldReader,
  { seat: string; knowledge: Knowledge; text?: FrozenText }
>();
export function observeInspection(reader: WorldReader, state: GameState, view: GameView) {
  const binding = readers.get(reader);
  if (!binding || binding.seat !== state.execution.decision?.playerId)
    throw new Error('Untrusted inspection');
  inspectionIds(state, binding.seat, view, binding.knowledge);
}
export function seatReader(knowledge: Knowledge, text?: FrozenText): WorldReader {
  const seat = knowledge.seat;
  const read: WorldReader = (authority, view, rng) =>
    determinizeForSeat(authority, seat, { knowledge, view }, rng);
  readers.set(read, { seat, knowledge, text });
  return read;
}
// Only seat-owned inputs for the differential encoder audit.
export function seatInputs(read: WorldReader) {
  const item = readers.get(read);
  if (!item) throw new Error('Untrusted world reader');
  const { own, beliefs } = item.knowledge;
  return { own, belief: beliefs.expectedCopies(), text: item.text };
}
export function supply(read: WorldReader, authority: GameState, view: GameView, rng: RandomSource) {
  if (!readers.has(read)) throw new Error('Untrusted world reader');
  if (readers.get(read)!.seat !== authority.execution.decision?.playerId)
    throw new Error('Wrong world reader seat');
  return read(authority, view, rng);
}

export type BeliefSampler = { view: GameView; knowledge: Knowledge };
type Slots = Map<string, string | undefined>;
type World = {
  names: Map<string, string>;
  faces: Map<string, string>;
  slots: Slots;
  links: Map<string, string>;
};

// Projector enumerates these inspections in frame order. A filtered
// selection can omit cards the chooser is still entitled to see.
export function inspectionIds(
  state: GameState,
  seat: string,
  view: GameView,
  knowledge?: Knowledge,
) {
  const d = view.decision,
    frame = state.execution.frames[0];
  if (!frame || state.execution.decision?.playerId !== seat || !d?.inspectedCards.length) return [];
  let ids: string[] = [];
  if (
    frame.kind === 'search' ||
    frame.kind === 'zone-search' ||
    frame.kind === 'zone-inspection' ||
    frame.kind === 'arrange-deck'
  ) {
    ids = frame.cards.map(ref => ref.instanceId);
    if (frame.kind === 'zone-inspection' && frame.effect.zone !== 'discard')
      knowledge?.inspected(d, frame.owner, frame.effect.zone);
    if (frame.kind === 'arrange-deck') knowledge?.inspected(d, frame.owner, 'arrange');
    if (frame.kind === 'zone-search')
      knowledge?.inspectedZones(
        d,
        frame.owner,
        frame.effect.zones,
        state.players[frame.owner]!.deck.length,
        state.players[frame.owner]!.hand.length,
      );
    if (frame.kind === 'search')
      knowledge?.inspected(
        d,
        searchOwner(state, frame),
        frame.effect.destination === 'deck-top' ? 'deck-top' : 'search',
      );
  } else if (frame.kind === 'ability-payment') ids = state.execution.decision.selection!.cards;
  else if (frame.kind === 'effect' && frame.effect.kind === 'play-card') {
    const e = frame.effect;
    const target = e.target && boundReference(frame, e.target, state);
    ids = e.group
      ? (frame.groups?.[e.group] ?? []).map(c => c.instanceId)
      : target
        ? [target.instanceId]
        : [];
  }
  if (ids.length !== d.inspectedCards.length) throw new Error('Unmapped seat inspection');
  return ids;
}

// A card awaiting Credit payment was publicly revealed when the prompt opened.
export function pendingCreditPlayCards(state: GameState) {
  const items: { id: string; playerId: string }[] = [];
  for (const f of state.execution.frames) {
    if (f.kind !== 'credit-payment') continue;
    const intent = f.continuation.kind === 'ability-payment' ? f.continuation.intent : f.intent;
    if (intent.kind === 'play') items.push({ id: intent.card, playerId: f.playerId });
  }
  return items;
}

// Only the projected event supplies the identity. Match a pending reveal
// to this exact slot and visibility generation, never to the mere presence
// of the same title somewhere in the game's public history.
function announced(authority: GameState, seat: string, view: GameView, draws: Set<string>) {
  const shown = new Map<string, string>();
  const creditPlays = new Set(pendingCreditPlayCards(authority).map(x => x.id));
  if (
    !authority.searching.length &&
    !authority.playPayment &&
    !creditPlays.size &&
    !authority.execution.pendingTriggers.length &&
    authority.execution.frames.length === 1 &&
    authority.execution.frames[0]?.kind === 'action'
  )
    return shown;
  let index = 0;
  for (const fact of authority.facts) {
    if (fact.audience !== 'public' && !fact.audience.includes(seat)) continue;
    const event = view.events[index++];
    if (
      (fact.type !== 'revealed' && fact.type !== 'shown' && fact.type !== 'triggered') ||
      event?.type !== fact.type ||
      event.actor !== fact.actor
    )
      continue;
    for (const [i, ref] of fact.cards.entries()) {
      const card = authority.cards[ref.instanceId],
        visible = event.cards[i];
      if (fact.type === 'triggered' && visible) draws.add(sourceKey(ref));
      // A face shown in a previous instruction does not identify a
      // private selection from the same hand later. Only declarations
      // which are themselves public can attach a title to a pending link.
      const declared =
        (fact.type === 'triggered' && card?.zone === 'hand') ||
        (fact.type === 'shown' && fact.mode === 'plot' && card?.zone === 'resources') ||
        (fact.type === 'revealed' &&
          ((card?.zone === 'hand' &&
            fact.amount === null &&
            visible &&
            evidence(visible.cardId).drawnTrigger) ||
            (card?.zone === 'deck' && fact.amount !== null) ||
            authority.searching.includes(ref.instanceId) ||
            authority.playPayment?.source.instanceId === ref.instanceId ||
            creditPlays.has(ref.instanceId)));
      if (
        declared &&
        card &&
        visible &&
        card.visibility === ref.visibility &&
        card.incarnation === ref.incarnation
      )
        shown.set(ref.instanceId, visible.cardId);
    }
  }
  return shown;
}

// Hidden bindings are references to *a* card, not disclosures of which
// hand, deck or resource slot holds it. Draw an injective assignment in
// frame order. A public Plot announcement pins its title on that sampled
// slot even when the owner has another trigger to resolve first.
function bindings(
  s: GameState,
  seat: string,
  slots: Slots,
  memory: Slots,
  reveals: Map<string, string>,
  rng: RandomSource,
) {
  const fixed = new Set([...slots].filter(([, title]) => title).map(([id]) => id));
  const links = new Map<string, string>();
  const assigned = new Set<string>();
  const seen = new Set<object>();
  function visit(x: unknown, source = false) {
    if (!x || typeof x !== 'object' || seen.has(x)) return;
    seen.add(x);
    if ('kind' in x && x.kind === 'plot-reveal' && 'playerId' in x && x.playerId !== seat) return;
    if ('instanceId' in x && typeof x.instanceId === 'string') {
      const id = x.instanceId;
      if (!slots.has(id) || links.has(id) || fixed.has(id)) return;
      const card = s.cards[id]!;
      if (
        ('visibility' in x && card.visibility !== x.visibility) ||
        ('incarnation' in x && card.incarnation !== x.incarnation) ||
        ('zone' in x && card.zone !== x.zone)
      )
        return;
      const title = source ? reveals.get(id) : undefined;
      const pool = [...slots.keys()].filter(k => {
        const c = s.cards[k]!;
        return (
          !fixed.has(k) &&
          !assigned.has(k) &&
          c.zone === card.zone &&
          c.owner === card.owner &&
          c.controller === card.controller
        );
      });
      const matched = title ? pool.filter(k => memory.get(k) === title) : [];
      const unknown = pool.filter(k => !memory.get(k));
      // A hidden choice is just as likely to pick a remembered copy
      // as an unknown one. Only a public declaration constrains its title.
      const eligible = !title ? pool : matched.length ? matched : unknown.length ? unknown : pool;
      if (!eligible.length) throw new Error('No slot for a pending binding');
      const target = eligible[rng(eligible.length)]!;
      links.set(id, target);
      assigned.add(target);
      if (title) slots.set(target, title);
      return;
    }
    for (const [key, child] of Object.entries(x)) visit(child, key === 'source');
  }
  visit(s.playPayment?.source, true);
  for (const { id } of pendingCreditPlayCards(s)) visit({ instanceId: id }, true);
  visit(s.execution.pendingTriggers);
  visit(s.execution.frames);
  visit(s.grantedPlays);
  visit(s.delayedEffects);
  // Close each open path back to its start. An unbound slot at the
  // end must not alias an already assigned card in the same selection.
  const inverse = new Map([...links].map(([from, to]) => [to, from]));
  for (const end of assigned) {
    if (links.has(end)) continue;
    let start = end;
    while (inverse.has(start)) start = inverse.get(start)!;
    links.set(end, start);
  }
  return links;
}

function order(s: GameState) {
  const cards = s.seats.flatMap(id => {
    const p = s.players[id]!;
    return [
      p.base,
      p.leader,
      ...p.tokens,
      ...p.hand,
      ...p.resources,
      ...p.discard,
      ...(p.purged ?? []),
      ...p.deck,
    ];
  });
  return [
    ...new Set([...cards, ...s.ground, ...s.space, ...s.captured, ...s.searching, ...s.setAside]),
  ];
}

function visibleMainboard(s: GameState, c: CardInstance) {
  const d = cardDefinition(s, c.cardId);
  return (
    d.kind !== 'leader' &&
    d.kind !== 'base' &&
    d.kind !== 'player-token' &&
    !('token' in d && d.token)
  );
}
function assign(
  s: GameState,
  seat: string,
  belief: BeliefSampler,
  rng: RandomSource,
  reveals: Map<string, string>,
): World {
  const { view, knowledge } = belief;
  if (seat !== knowledge.seat || view.gameId !== s.gameId)
    throw new Error('Wrong seat belief context');
  const foe = opponent(s, seat),
    enemy = s.players[foe]!,
    own = s.players[seat]!;
  const slots: Slots = new Map();
  for (const id of [...own.deck, ...enemy.deck, ...enemy.hand, ...enemy.resources, ...s.searching])
    slots.set(id, undefined);
  const knownHand = view.cards.filter(c => c.zone === 'hand' && c.owner === foe);
  const sharedHand = knownHand.length === enemy.hand.length;
  // Only a public deck reveal with unchanged incarnation and visibility
  // fixes a particular live position. A private reorder invalidates it.
  for (const [id, title] of reveals)
    if (s.cards[id]!.zone === 'deck' && slots.has(id)) slots.set(id, title);
  if (view.privateDeckTop && own.deck.length)
    slots.set(own.deck[0]!, view.privateDeckTop.face.cardId);
  for (const [i, id] of inspectionIds(s, seat, view, knowledge).entries())
    if (slots.has(id)) slots.set(id, view.decision!.inspectedCards[i]!.face.cardId);
  // A searched card awaiting play and an Exploit declaration are public
  // reveals, even when the physical card hasn't left its hidden zone.
  if (s.searching.length) {
    for (const id of s.searching) {
      if (slots.get(id)) continue;
      const title = reveals.get(id);
      if (!title) throw new Error('Unannounced pending play');
      slots.set(id, title);
    }
  }
  if (s.playPayment && slots.has(s.playPayment.source.instanceId)) {
    const source = s.playPayment.source;
    if (!reveals.has(source.instanceId)) throw new Error('Unannounced payment');
    if (sharedHand && enemy.hand.includes(source.instanceId))
      slots.set(source.instanceId, reveals.get(source.instanceId));
  }
  for (const { id, playerId } of pendingCreditPlayCards(s)) {
    if (!slots.has(id)) continue;
    const title = reveals.get(id);
    if (!title) throw new Error('Unannounced credit payment');
    const zone = s.cards[id]!.zone;
    if (zone === 'deck' || (zone === 'hand' && sharedHand) || playerId === seat)
      slots.set(id, title);
  }

  const remembered: Slots = new Map();
  for (const owner of s.seats) {
    const p = s.players[owner]!,
      m = knowledge.for(owner);
    m.top.forEach((card, i) => {
      if (i < p.deck.length) remembered.set(p.deck[i]!, card);
    });
    const blocks = new Map<readonly string[], string[]>();
    m.bottom.forEach((known, i) => {
      const index = p.deck.length - m.bottom.length + i;
      if (index < 0 || known === undefined) return;
      if (typeof known === 'string') remembered.set(p.deck[index]!, known);
      else {
        if (!blocks.has(known)) blocks.set(known, shuffled(known, rng));
        remembered.set(p.deck[index]!, blocks.get(known)!.pop());
      }
    });
  }
  const memory = knowledge.for(foe);
  for (const [i, card] of memory.hand.entries())
    if (enemy.hand[i]) remembered.set(enemy.hand[i]!, card);
  const hidden = view.cards.filter(c => c.controller === foe && c.zone === 'resources' && !c.face);
  if (hidden.length !== enemy.resources.length)
    throw new Error('Mismatched face-down resource count');
  for (const [i, id] of enemy.resources.entries())
    remembered.set(id, memory.resources.get(hidden[i]!.id));

  for (const f of s.execution.frames)
    if (f.kind === 'resource' && f.playerId !== seat) delete f.queuedResources;
  const links = bindings(s, seat, slots, remembered, reveals, rng);
  // Sharing the whole hand reveals the faces in order. It does not show
  // which card the opponent chose inside a pending simultaneous effect.
  if (sharedHand)
    for (const [i, id] of enemy.hand.entries()) slots.set(id, knownHand[i]!.face!.cardId);
  const ids = order(s);
  if (ids.length !== Object.keys(s.cards).length)
    throw new Error('Unclassified card in simulation');
  const names = new Map(ids.map((id, i) => [id, 'world' + i]));
  const faces = new Map<string, string>();
  for (const owner of s.seats) {
    const accounted: string[] = [],
      pending: string[] = [];
    for (const id of ids) {
      const c = s.cards[id]!;
      if (c.owner !== owner) continue;
      if (!slots.has(id)) {
        if (visibleMainboard(s, c)) accounted.push(c.cardId);
      } else if (slots.get(id)) {
        const pinned = slots.get(id)!;
        faces.set(id, pinned);
        accounted.push(pinned);
      } else pending.push(id);
    }
    const exact = owner === seat ? knowledge.own : knowledge.open;
    const remaining = exact ? remainder(expand(exact), accounted, true) : undefined;
    const unknown: string[] = [];
    for (const id of pending) {
      const saved = remembered.get(id);
      const at = saved && remaining ? remaining.indexOf(saved) : undefined;
      if (!saved || at === -1) unknown.push(id);
      else {
        if (at !== undefined) remaining!.splice(at, 1);
        accounted.push(saved);
        faces.set(id, saved);
      }
    }
    const values = remaining
      ? shuffled(remaining, rng)
      : knowledge.beliefs.draw(unknown.length, accounted, rng);
    if (values.length !== unknown.length)
      throw new Error('Supplied deck does not match visible zones');
    for (const [i, id] of unknown.entries()) faces.set(id, values[i]!);
  }
  return { names, faces, slots, links };
}

function fresh(c: CardInstance, id: string, cardId: string): CardInstance {
  return {
    instanceId: id,
    cardId,
    zone: c.zone,
    owner: c.owner,
    controller: c.controller,
    incarnation: 1,
    visibility: 1,
    damage: 0,
    exhausted: c.zone === 'resources' && c.exhausted,
    deployedAs: null,
    capturedBy: null,
    attachedTo: null,
    abilityUses: {},
  };
}

// Rewrite all physical links, including ID-keyed selection budgets, use
// keys, internal groups and embedded snapshots. Stale references stay stale.
function redact(
  s: GameState,
  seat: string,
  world: World,
  rename: (id: string) => string,
  saved?: GameState,
) {
  const { names, faces, slots, links } = world;
  const originals = s.cards;
  const cards: GameState['cards'] = {};
  if (s.playPayment && saved) {
    redact(saved, seat, world, rename);
    s.playPayment.rollback = JSON.stringify(saved);
  }
  for (const f of s.execution.frames)
    if (f.kind === 'resource' && f.playerId !== seat) delete f.queuedResources;
  // A snapshot of a public unit can outlive its return to a shuffled
  // deck. Its identity is public but its new draw position is not.
  // Assign stale links in observation order, never by hidden position.
  // Use existing proxy IDs so an engine lookup can still test staleness.
  const proxies = new Map(
    s.seats.map(owner => [owner, [...slots.keys()].filter(id => originals[id]?.owner === owner)]),
  );
  const stale = new Map<string, string>();
  function past(id: string) {
    if (!stale.has(id)) stale.set(id, proxies.get(originals[id]!.owner)!.shift()!);
    return stale.get(id)!;
  }
  const linkFor = (id: string) => names.get(links.get(id) ?? id) ?? id;
  function usage(key: string) {
    const [id, inc, ...tail] = JSON.parse(key) as [string, number, ...unknown[]];
    if (slots.has(id)) return JSON.stringify([names.get(past(id)), 0, ...tail]);
    return JSON.stringify([linkFor(id), inc, ...tail]);
  }
  const seen = new Set<object>();
  function rewrite(x: unknown, key = ''): unknown {
    if (typeof x === 'string') {
      if (key === 'rollback' || key === 'cardId' || key === 'copiedCardId') return x;
      if (key === 'triggerUses') return rename(usage(x));
      if (names.has(x))
        return ['instanceId', 'deck', 'resources', 'hand', 'searching'].includes(key)
          ? names.get(x)
          : linkFor(x);
      if (key === 'gameId' || s.seats.includes(x)) return x;
      const text = rename(x);
      return text.includes('c') && /[-":]/.test(text) ? text.replace(/\bc\d+\b/g, linkFor) : text;
    }
    if (x === null || typeof x !== 'object' || seen.has(x)) return x;
    seen.add(x);
    if (Array.isArray(x)) {
      for (let i = 0; i < x.length; i++) x[i] = rewrite(x[i], key);
      return x;
    }
    const obj = x as Record<string, unknown>;
    const id = obj.instanceId;
    if (typeof id === 'string' && slots.has(id)) {
      const original = originals[id]!;
      const visibleHistory = ['ground', 'space', 'discard', 'purged', 'base', 'captured'].includes(
        String(obj.zone),
      );
      const expired =
        visibleHistory ||
        ('incarnation' in obj && obj.incarnation !== original.incarnation) ||
        ('visibility' in obj && obj.visibility !== original.visibility);
      const link = expired ? past(id) : (links.get(id) ?? id);
      obj.instanceId = link;
      if (!visibleHistory && obj.cardId !== undefined) {
        obj.cardId = faces.get(link)!;
        delete obj.copiedCardId;
        if (obj.abilityUses) obj.abilityUses = {};
        if ('exhausted' in obj)
          obj.exhausted = obj.zone === 'resources' && originals[link]!.exhausted;
      }
      if ('incarnation' in obj) obj.incarnation = expired ? 0 : 1;
      if ('visibility' in obj) obj.visibility = expired ? 0 : 1;
    }
    for (const [k, v] of Object.entries(obj)) {
      const next = names.has(k)
        ? linkFor(k)
        : key === 'reductions'
          ? rename(k).replace(
              /^source-(c\d+)-(\d+)-/,
              (_, id, n) => 'source-' + linkFor(id) + '-' + (slots.has(id) ? 1 : n) + '-',
            )
          : rename(k);
      if (next !== k) delete obj[k];
      obj[next] = rewrite(v, k);
    }
    return obj;
  }
  s.cards = {};
  rewrite(s);
  for (const [old, id] of names) {
    const c = originals[old];
    if (!c) continue;
    cards[id] = slots.has(old) ? fresh(c, id, faces.get(old)!) : (rewrite(c) as CardInstance);
  }
  s.cards = cards;
  if (Object.keys(cards).length !== Object.keys(originals).length)
    throw new Error('Missing rollback card');
  for (const f of s.execution.frames)
    if (f.kind === 'plot-reveal' && f.playerId !== seat)
      f.cards = plotCards(s, f.playerId).map(reference);
  const d = s.execution.decision,
    frame = s.execution.frames[0];
  if (d && d.playerId !== seat && frame) {
    // Never hand the private legal-option set of the other player to a
    // policy. Re-offer it on the sampled faces, including private costs.
    d.options = frameIntents(s, frame).map((intent, i) => ({ id: 'o' + i, intent }));
    d.selection = frameSelection(s, frame, d.playerId);
  }
}

export function determinizeForSeat(
  authority: GameState,
  seat: string,
  belief: BeliefSampler,
  rng: RandomSource,
): GameState {
  const s = simulationCopy(authority);
  const draws = new Set<string>();
  const reveals = announced(authority, seat, belief.view, draws);
  const known = inferOrdering(
    s,
    seat,
    belief.view,
    draws,
    reveals,
    rng,
    belief.knowledge.pendingDrawOrder,
  );
  if (known) {
    belief.knowledge.pendingDrawOrder = true;
    const hand = belief.knowledge.for(known.owner).hand;
    belief.knowledge.beliefs.see(known.id);
    if (!hand.includes(known.id) && hand.length < s.players[known.owner]!.hand.length)
      hand.push(known.id);
  }
  const { saved, rename } = observationIds(s, seat, draws);
  const world = assign(s, seat, belief, rng, reveals);
  redact(s, seat, world, rename, saved);
  return s;
}
