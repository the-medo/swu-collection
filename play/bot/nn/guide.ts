import { cardDefinition } from '../../cards/catalog.ts';
import type { GameState } from '../../engine/model.ts';
import type { Knowledge } from '../beliefs/knowledge.ts';
import { Posterior } from '../beliefs/posterior.ts';
import type { Prior } from '../beliefs/prior.ts';
import { expand } from '../eval/decks.ts';
import type { Answer } from '../eval/policy.ts';
import type { Choice } from '../moves.ts';
import { encode } from './encode.ts';
import type { Network, Prediction } from './network.ts';

// Matched timed search (search-bench.ts) is more representative than
// padding unrelated positions from the export corpus into the same batch.
export const cpuBatchSize = 8;
export type PriorSource = 'neural' | 'heuristic';
export type Neural = {
  network: Network;
  raw?: boolean;
  learnedOpenings?: boolean;
  priorSource?: PriorSource;
  alpha: number;
  batchSize?: number;
  virtualMean?: boolean;
};
type Leaf = { s: GameState; world: number; choices: Choice[] };
export type Guide = {
  alpha: number;
  priorSource?: PriorSource;
  batchSize: number;
  virtualMean?: boolean;
  eval(rows: Leaf[]): Prediction[];
};

// The other seat's deck in a simulation is the original determinization,
// never a lookup against the opponent's real list or the unredacted game.
function sampledList(s: GameState, seat: string) {
  const ids: string[] = [];
  for (const c of Object.values(s.cards)) {
    if (c.owner !== seat) continue;
    const d = cardDefinition(s, c.cardId);
    if (d.kind === 'event' || ((d.kind === 'unit' || d.kind === 'upgrade') && !d.token))
      ids.push(c.cardId);
  }
  return ids;
}

export function guideForSeat(
  k: Knowledge,
  prior: Prior,
  { network, alpha, priorSource = 'neural', batchSize = cpuBatchSize, virtualMean = true }: Neural,
  uniform = false,
) {
  if (
    !Number.isFinite(alpha) ||
    alpha < 0 ||
    alpha > 1 ||
    (priorSource !== 'neural' && priorSource !== 'heuristic') ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 8
  )
    throw new Error('Bad neural search settings');
  const own = expand(k.own);
  // Track the lower bound on publicly seen copies as of the real root.
  // Never update this posterior inside a simulation or from private zones.
  const reverse = new Posterior(prior, k.own.leader, k.own.base, undefined, uniform);
  return (worlds: GameState[]): Guide => {
    // The projected face of a copied unit is the copied title. The seat
    // knows its physical card, so use the sampled root's public board
    // and discard. Keep the two players' private zones out of this update.
    const s = worlds[0]!,
      counts = new Map<string, number>();
    for (const id of [
      ...s.ground,
      ...s.space,
      ...s.captured,
      ...s.seats.flatMap(p => [...s.players[p]!.discard, ...(s.players[p]!.purged ?? [])]),
    ]) {
      const c = s.cards[id]!;
      if (c.owner !== k.seat) continue;
      const d = cardDefinition(s, c.cardId);
      if (
        d.kind === 'leader' ||
        d.kind === 'base' ||
        d.kind === 'player-token' ||
        ('token' in d && d.token)
      )
        continue;
      counts.set(c.cardId, (counts.get(c.cardId) ?? 0) + 1);
    }
    for (const [id, n] of counts) reverse.see(id, n);
    const lists: string[][] = [];
    return {
      alpha,
      priorSource,
      batchSize,
      virtualMean,
      eval(rows) {
        const inputs = rows.map(({ s, world, choices }) => {
          const actor = s.execution.decision!.playerId;
          const self = actor === k.seat;
          const deck = self ? own : (lists[world] ??= sampledList(worlds[world]!, actor));
          const belief = self ? k.beliefs : reverse;
          return encode(
            s,
            actor,
            choices.map(c => c.move),
            deck,
            belief.expectedCopies(),
            network.text,
          );
        });
        const output = network.eval(inputs);
        if (output.length !== rows.length) throw new Error('Incomplete neural batch');
        return output.map(({ prior, value }, i) => {
          const { choices, s } = rows[i]!;
          if (
            !Number.isFinite(value) ||
            Math.abs(value) > 1 ||
            prior.length !== choices.length ||
            prior.some(x => x < 0 || !Number.isFinite(x)) ||
            Math.abs(prior.reduce((x, y) => x + y, 0) - 1) > 1e-6
          )
            throw new Error('Invalid neural evaluation');
          return { prior, value: s.execution.decision!.playerId === k.seat ? value : -value };
        });
      },
    };
  };
}

export function rawDecision(guide: Guide, s: GameState, choices: Choice[]): Answer {
  const { prior, value } = guide.eval([{ s, choices, world: 0 }])[0]!;
  const best = prior.indexOf(Math.max(...prior));
  return {
    move: choices[best]!.move,
    policy: choices.map((c, i) => ({ move: c.move, p: prior[i]! })),
    nodes: 0,
    value,
    reason: 'raw policy',
  };
}
