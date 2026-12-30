import type { Abilities, Aspect } from '../cards/definition.ts';
import type { CardInstance, CardReference, GameState } from './model.ts';

// Derived data exists only for a synchronous read. Resolution mutates in place,
// even within a revision. Never retain results on the state or across settle.
// Keys are objects, not instance IDs: historical and hypothetical copies can
// have different controllers, incarnations, zones, or active faces.
type QueryCache = {
  board?: CardInstance[];
  withDiscard?: CardInstance[];
  auraHosts?: CardInstance[];
  sources?: Map<string, CardInstance[]>;
  abilities?: Map<CardInstance, Abilities>;
  traits?: Map<CardReference, readonly string[]>;
  aspects?: Map<CardReference, readonly Aspect[]>;
  attachments?: Map<CardInstance, CardInstance[]>;
};
const reads = new WeakMap<object, QueryCache>();
export function currentQueries(state: object) {
  return reads.get(state);
}

export function withQueries<T>(state: GameState, read: () => T): T {
  if (reads.has(state)) return read();
  reads.set(state, {});
  try {
    return read();
  } finally {
    reads.delete(state);
  }
}

// Object insertion order used to determine action/trigger order. Zone order
// differs after a shuffle, deployment, or arena move. Preserve even a decoded
// checkpoint's order. The physical card registry is append-only, including
// tokens. This index contains no mutable card attributes or query results.
type RegistryOrder = {
  positions: Map<string, number>;
  input: string[];
  sorted: string[];
};
const order = new WeakMap<GameState['cards'], RegistryOrder>();
function byRegistry(state: GameState, cards: CardInstance[]) {
  const previous = order.get(state.cards);
  // Reuse only the permutation, after checking every member in zone order.
  // Always read current instances, including after a role/control change.
  if (
    previous &&
    cards.length === previous.input.length &&
    cards.every((c, i) => c.instanceId === previous.input[i])
  ) {
    for (let i = 0; i < cards.length; i++) cards[i] = state.cards[previous.sorted[i]!]!;
    return cards;
  }
  const positions =
    previous && cards.every(c => previous.positions.has(c.instanceId))
      ? previous.positions
      : new Map(Object.keys(state.cards).map((id, i) => [id, i]));
  const input = cards.map(c => c.instanceId);
  cards.sort((a, b) => positions.get(a.instanceId)! - positions.get(b.instanceId)!);
  order.set(state.cards, { positions, input, sorted: cards.map(c => c.instanceId) });
  return cards;
}

export function inPlayCards(state: GameState) {
  const cache = currentQueries(state);
  if (cache?.board) return cache.board;
  const cards: CardInstance[] = [];
  for (const seat of state.seats) {
    // Scenario construction can move a deployed leader before adding seat 2.
    const p = state.players[seat];
    if (!p) continue;
    cards.push(state.cards[p.base]!);
    const leader = state.cards[p.leader]!;
    if (leader.zone === 'base') cards.push(leader);
    for (const id of p.tokens) {
      const token = state.cards[id]!;
      if (token.zone === 'base') cards.push(token);
    }
  }
  for (const id of state.ground) cards.push(state.cards[id]!);
  for (const id of state.space) cards.push(state.cards[id]!);
  byRegistry(state, cards);
  if (cache) cache.board = cards;
  return cards;
}

export function boardAndDiscard(state: GameState) {
  const cache = currentQueries(state);
  if (cache?.withDiscard) return cache.withDiscard;
  const cards = inPlayCards(state).slice();
  for (const seat of state.seats)
    for (const id of state.players[seat]?.discard ?? []) cards.push(state.cards[id]!);
  byRegistry(state, cards);
  if (cache) cache.withDiscard = cards;
  return cards;
}
