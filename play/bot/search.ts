import type { GameState } from '../engine/model.ts';
import { evaluate } from './evaluate.ts';
import { input, options, type Choice, type Context } from './moves.ts';
import { seeded } from './random.ts';
import { simulate } from './sim.ts';

export type Variant = 'beam' | 'puct';
// Replays log only the scheduling boundary, never hidden worlds. Null
// denotes a search that exhausted its tree before its deadline.
export type Boundary = number | null;
export type Budget = { ms: number; work?: number; timed?: boolean; replay?: readonly Boundary[] };
type Node = {
  s: GameState;
  value: number;
  ply: number;
  world: number;
  next?: Choice[];
  children: Map<number, Node>;
};
type Root = { choice: Choice; values: number[]; worlds: Node[]; value: number; visits: number };
const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;

export class Search {
  nodes = 0;
  depth = 0;
  private checks = 0;
  cutoff: Boundary = null;
  readonly worlds: GameState[];
  private readonly profile: Context;
  private readonly end: number;
  private readonly work: number;
  private readonly seed: number;
  constructor(
    worlds: GameState[],
    ctx: Context,
    budget: Budget,
    seed: number,
    start: number,
    private readonly replayAt?: Boundary,
  ) {
    this.worlds = worlds;
    this.profile = ctx;
    this.seed = seed;
    this.end = budget.timed ? start + budget.ms : Infinity;
    this.work = budget.timed ? Infinity : (budget.work ?? budget.ms);
  }
  private finished() {
    if (this.end === Infinity) return this.nodes >= this.work;
    if (this.cutoff !== null) return true;
    this.checks++;
    const stop =
      this.replayAt === undefined ? performance.now() >= this.end : this.replayAt === this.checks;
    if (stop) this.cutoff = this.checks;
    return stop;
  }

  private node(s: GameState, ply: number, world: number): Node {
    return {
      s,
      ply,
      world,
      value: evaluate(s, this.profile.seat, this.profile.profile),
      children: new Map(),
    };
  }

  // The host can suspend in the middle of a play. Reach the next action
  // before spending a ply, resolving the entire trigger and payment chain
  // and carrying initiative through the resource choices at regroup.
  private next(s: GameState, c: Choice, ply: number, world: number): Node {
    const rng = seeded(this.seed ^ Math.imul(world + 1, 17431) ^ Math.imul(ply, 119313));
    let state = simulate(s, input(s, c.move), rng);
    this.nodes++;
    // A canceled Exploit restores the original declaration, even partway
    // through another ability. Do not retry the same unpayable card.
    const rejected = new Set<string>();
    const cancelled = (a: GameState, b: GameState) => {
      const p = a.playPayment;
      return p &&
        !b.playPayment &&
        b.cards[p.intent.card]?.zone === p.source.zone &&
        b.execution.decision?.options.some(
          o => o.intent.kind === 'play' && o.intent.card === p.intent.card,
        )
        ? p.intent.card
        : undefined;
    };
    const initial = cancelled(s, state);
    if (initial) rejected.add(initial);
    for (let n = 0; n < 128; n++) {
      if (state.result || state.execution.decision?.kind === 'action') {
        this.depth = Math.max(this.depth, ply);
        return this.node(state, ply, world);
      }
      const d = state.execution.decision!;
      const choices = options(state, this.profile)
        .filter(x => x.intent.kind !== 'play' || !rejected.has(x.intent.card))
        .slice(0, 4);
      if (!choices.length) throw new Error('No progress after payment cancellation');
      const mover = d.playerId === this.profile.seat ? 1 : -1;
      // Long chains can repeat a target and optional trigger dozens
      // of times within one action. Continue resolving the whole action
      // in public priority order after comparing six decision points.
      const test =
        n < 6 &&
        choices.length > 1 &&
        d.kind !== 'trigger' &&
        d.kind !== 'trigger-player' &&
        d.kind !== 'resource';
      const alternatives = test ? choices : [choices[0]!];
      let best = -Infinity,
        selected: GameState | undefined;
      const stream = rng(2 ** 32);
      if (alternatives.length === 1) {
        const child = simulate(state, input(state, alternatives[0]!.move), seeded(stream));
        const failed = cancelled(state, child);
        if (failed) rejected.add(failed);
        state = child;
        this.nodes++;
        continue;
      }
      for (const a of alternatives) {
        const child = simulate(state, input(state, a.move), seeded(stream));
        this.nodes++;
        // Use the positional value only when this choice finishes its
        // instruction. Otherwise follow the same public tactical ordering.
        const value =
          child.result || child.execution.decision?.kind === 'action'
            ? mover * evaluate(child, this.profile.seat, this.profile.profile)
            : mover * evaluate(state, this.profile.seat, this.profile.profile);
        const score = cancelled(state, child)
          ? -2
          : value + Math.min(0.075, Math.max(-0.1, a.rank * 0.008));
        if (score > best) {
          selected = child;
          best = score;
        }
      }
      const failed = cancelled(state, selected!);
      if (failed) rejected.add(failed);
      state = selected!;
    }
    throw new Error(
      'Unbounded action resolution in search ' +
        JSON.stringify([
          s.round,
          c.intent,
          state.round,
          state.phase,
          state.execution.frames.slice(0, 3).map(f => f.kind),
          state.execution.decision?.kind,
          state.execution.decision?.options.slice(0, 6).map(o => o.intent),
          state.execution.decision?.selection?.min,
        ]),
    );
  }

  private expand(node: Node, i: number): Node {
    const old = node.children.get(i);
    if (old) return old;
    const child = this.next(node.s, node.next![i]!, node.ply + 1, node.world);
    node.children.set(i, child);
    return child;
  }
  private legal(node: Node) {
    return (node.next ??= options(node.s, this.profile, 10));
  }

  run(choices: Choice[], variant: Variant) {
    const roots: Root[] = choices.map(choice => ({
      choice,
      worlds: [],
      values: [],
      visits: 0,
      value: 0,
    }));
    // Compare every retained root on common worlds, with the same chance
    // stream at each ply. An incomplete stratum never biases a root mean.
    for (const [w, s] of this.worlds.entries()) {
      const batch: Node[] = [];
      for (const c of choices) {
        if (w && this.finished()) break;
        batch.push(this.next(s, c, 1, w));
      }
      if (batch.length !== roots.length) break;
      for (const [i, node] of batch.entries()) {
        const root = roots[i]!;
        root.worlds.push(node);
        root.values.push(node.value);
        root.visits++;
        root.value = mean(root.values);
      }
    }
    if (variant === 'beam') this.beam(roots);
    else this.puct(roots);
    return roots;
  }

  private beam(roots: Root[]) {
    let surviving = [...roots];
    for (let depth = 2; depth <= 6 && !this.finished(); depth++) {
      const values = new Map<Root, number>();
      for (const root of surviving) {
        const row: number[] = [];
        for (const node of root.worlds) {
          const value = this.expect(node, depth, depth === 2 ? 3 : 2);
          if (value === undefined) return;
          row.push(value);
        }
        values.set(root, mean(row));
      }
      for (const [root, n] of values) {
        root.value = root.value * 0.24 + 0.76 * n;
        root.visits += root.worlds.length;
      }
      surviving.sort((a, b) => b.value - a.value);
      surviving = surviving.slice(0, Math.max(2, Math.ceil(surviving.length * 0.6)));
    }
  }

  private expect(node: Node, depth: number, width: number): number | undefined {
    if (node.s.result || node.ply >= depth) return node.value;
    if (this.finished()) return;
    const multiplier = node.s.execution.decision!.playerId === this.profile.seat ? 1 : -1;
    const moves = this.legal(node);
    let best = -Infinity,
      total = 0,
      n = 0;
    for (let i = 0; i < Math.min(width, moves.length); i++) {
      if (this.finished()) return;
      const child = this.expand(node, i);
      const v = this.expect(child, depth, Math.min(width, 2));
      if (v === undefined) return;
      best = Math.max(best, multiplier * v);
      total += v;
      n++;
    }
    return 0.84 * best * multiplier + (0.16 * total) / n;
  }

  // Single-observer information-set PUCT. Aggregate statistics across
  // samples. Each descent only considers actions offered in that world.
  private puct(roots: Root[]) {
    type Edge = { n: number; sum: number; next: Map<string, Edge> };
    const edge = (n = 0, sum = 0): Edge => ({ n, sum, next: new Map() });
    const tree = roots.map(r => edge(r.visits, r.value * r.visits));
    const prior = (moves: Choice[]) => {
      const weights = moves.map(c => Math.exp(Math.max(-4, Math.min(5, c.rank)) * 0.72));
      const total = weights.reduce((a, b) => a + b, 0);
      return weights.map(w => 0.12 / moves.length + (0.88 * w) / total);
    };
    function select(edges: Edge[], p: number[], sign: number, fpu: number) {
      const size = Math.sqrt(edges.reduce((t, e) => t + e.n, 1));
      let best = -Infinity,
        index = 0;
      for (const [i, e] of edges.entries()) {
        const q = e.n ? e.sum / e.n : fpu;
        const u = sign * q + (1.18 * p[i]! * size) / (1 + e.n);
        if (u > best) {
          best = u;
          index = i;
        }
      }
      return index;
    }
    const rootPrior = prior(roots.map(r => r.choice));
    let unchanged = 0;
    for (let i = 0; !this.finished() && unchanged < 32; i++) {
      const before = this.nodes;
      const index = select(tree, rootPrior, 1, 0);
      const root = roots[index]!;
      let current = tree[index]!;
      const path = [current];
      let node = root.worlds[current.n % root.worlds.length]!;
      while (!node.s.result && node.ply < 7 && !this.finished()) {
        const choices = this.legal(node);
        const sign = node.s.execution.decision!.playerId === this.profile.seat ? 1 : -1;
        const edges = choices.map(c => {
          // A play becomes observable by title, never by the index of a
          // hypothetical private hand card. Other intents refer to public IDs.
          const intent = c.intent;
          const key = JSON.stringify(
            intent.kind === 'play'
              ? { ...intent, card: node.s.cards[intent.card]!.cardId }
              : intent,
          );
          let child = current.next.get(key);
          if (!child) {
            child = edge();
            current.next.set(key, child);
          }
          return child;
        });
        const at = select(edges, prior(choices), sign, node.value);
        current = edges[at]!;
        path.push(current);
        const expanded = node.children.has(at);
        node = this.expand(node, at);
        if (!expanded) break;
      }
      let value = node.value;
      for (let j = path.length - 1; j >= 0; j--) {
        const e = path[j]!;
        e.n++;
        e.sum += value;
        value *= 0.99;
      }
      unchanged = this.nodes === before ? unchanged + 1 : 0;
    }
    for (const [i, r] of roots.entries()) {
      r.value = tree[i]!.sum / tree[i]!.n;
      r.visits = tree[i]!.n;
    }
  }
}
