import type { GameState } from '../engine/model.ts';
import { evaluate } from './evaluate.ts';
import { input, options, rootChoices, type Choice, type Context } from './moves.ts';
import { seeded } from './random.ts';
import type { Guide } from './nn/guide.ts';
import { simulate } from './sim.ts';

export type Variant = 'beam' | 'puct';
// Replays log only the scheduling boundary, never hidden worlds. Null
// denotes a search that exhausted its tree before its deadline.
export type Boundary = number | null;
export type Budget = {
  ms: number;
  work?: number;
  timed?: boolean;
  replay?: readonly Boundary[];
  // Training only. A visit can require many engine inputs to settle one action.
  visits?: number;
  explore?: boolean;
};

// Independent of the chance, information-set and actual move streams.
export function noisyPrior(prior: number[], seed: number) {
  const rng = seeded(seed ^ 0x7db4a);
  const noise = prior.map(() => -Math.log((1 + rng(2 ** 32)) / (2 ** 32 + 1)));
  const sum = noise.reduce((a, b) => a + b, 0);
  return prior.map((p, i) => 0.8 * p + (0.2 * noise[i]!) / sum);
}
type Node = {
  s: GameState;
  value: number;
  ply: number;
  world: number;
  next?: Choice[];
  prior?: number[];
  children: Map<number, Node>;
};
type Root = {
  choice: Choice;
  values: number[];
  worlds: Node[];
  value: number;
  visits: number;
  finish?: boolean;
};
const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;

// The same rank-based PUCT prior at the root and every deeper decision.
function heuristicPrior(moves: Choice[]) {
  const weights = moves.map(c => Math.exp(Math.max(-4, Math.min(5, c.rank)) * 0.72));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => 0.12 / moves.length + (0.88 * w) / total);
}

// Pending visits consume exploration mass. An observed edge keeps its
// empirical mean until the batch returns. A fresh pending leaf takes a
// virtual loss from the mover's perspective to prevent duplicate work.
export function reservationValue(
  e: { n: number; sum: number; pending: number },
  sign: number,
  fpu: number,
  virtualMean: boolean,
) {
  if (!e.n && !e.pending) return fpu;
  if (virtualMean && e.n) return e.sum / e.n;
  return (e.sum - sign * e.pending) / (e.n + e.pending);
}

const settled = (s: GameState) => s.result || s.execution.decision?.kind === 'action';

// Exploit rollback can return to the same nested declaration. Exclude
// that exact declaration along this line. Other targets remain available.
const cancelled = (a: GameState, b: GameState) => {
  const p = a.playPayment;
  return p &&
    !b.playPayment &&
    b.cards[p.intent.card]?.zone === p.source.zone &&
    b.execution.decision?.options.some(
      o => o.intent.kind === 'play' && o.intent.card === p.intent.card,
    )
    ? JSON.stringify(p.intent)
    : undefined;
};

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
  private readonly visits?: number;
  private readonly explore: boolean;
  constructor(
    worlds: GameState[],
    ctx: Context,
    budget: Budget,
    seed: number,
    start: number,
    private readonly replayAt?: Boundary,
    private readonly guide?: Guide,
  ) {
    this.worlds = worlds;
    this.profile = ctx;
    this.seed = seed;
    this.end = budget.timed ? start + budget.ms : Infinity;
    this.visits = budget.visits;
    this.explore = !!budget.explore;
    if (
      this.visits !== undefined &&
      (!Number.isSafeInteger(this.visits) ||
        this.visits < 1 ||
        this.visits > 160 ||
        budget.timed ||
        budget.replay ||
        this.replayAt !== undefined ||
        budget.work !== undefined)
    )
      throw new Error('Invalid visit budget');
    if (this.explore && this.visits === undefined)
      throw new Error('Exploration requires a visit cap');
    this.work = budget.timed || this.visits !== undefined ? Infinity : (budget.work ?? budget.ms);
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
      value: s.result?.winner
        ? (s.result.winner === this.profile.seat ? 1 : -1) * (1 - 0.002 * ply)
        : this.guide?.alpha === 1
          ? 0
          : evaluate(s, this.profile.seat, this.profile.profile),
      children: new Map(),
    };
  }

  // The host can suspend in the middle of a play. Reach the next action
  // before spending a ply, resolving the entire trigger and payment chain
  // and carrying initiative through the resource choices at regroup.
  private next(s: GameState, c: Choice, ply: number, world: number): Node {
    const rng = seeded(this.seed ^ Math.imul(world + 1, 17431) ^ Math.imul(ply, 119313));
    const state = simulate(s, input(s, c.move), rng);
    this.profile.continuations?.follow(s, c.move, state);
    this.nodes++;
    const result = settled(state) ? state : this.resolve(state, cancelled(s, state), rng);
    this.depth = Math.max(this.depth, ply);
    return this.node(result, ply, world);
  }

  // First follow the greedy line to the next action. Compare alternatives
  // against that *completed* position, reusing the winning line's remaining
  // prompts. Resolve nested modes before comparing their parent targets.
  private resolve(start: GameState, failed: string | undefined, rng: ReturnType<typeof seeded>) {
    type Fork = {
      state: GameState;
      step: number;
      choices: Choice[];
      rejected: Set<string>;
      cancelled: boolean;
    };
    const streams: number[] = [];
    // One linear pass is required even for very long chains. Bound all
    // extra work together, including repeated targets and trigger orders.
    let extra = 12;
    const follow = (state: GameState, from?: Fork, alternative?: Choice) => {
      const forks: Fork[] = [];
      let rejected = from?.rejected ?? new Set(failed ? [failed] : []);
      for (let step = from?.step ?? 0; step < 128; step++) {
        if (from && extra <= 0) return;
        const choices = alternative
          ? [alternative]
          : options(state, this.profile)
              .filter(
                x =>
                  !rejected.size ||
                  x.intent.kind !== 'play' ||
                  !rejected.has(JSON.stringify(x.intent)),
              )
              .slice(0, 4);
        if (!choices.length) throw new Error('No progress after payment cancellation');
        const stream = (streams[step] ??= rng(2 ** 32));
        const child = simulate(state, input(state, choices[0]!.move), seeded(stream));
        this.profile.continuations?.follow(state, choices[0]!.move, child);
        this.nodes++;
        if (from) extra--;
        const retry = cancelled(state, child);
        if (alternative && retry) return;
        if (step < 6 && choices.length > 1 && state.execution.decision!.kind !== 'resource')
          forks.push({ state, step, choices, rejected, cancelled: !!retry });
        if (settled(child)) return { state: child, forks };
        if (retry) rejected = new Set(rejected).add(retry);
        state = child;
        alternative = undefined;
      }
      throw new Error('Unbounded action resolution in search');
    };
    type Line = NonNullable<ReturnType<typeof follow>>;
    const improve = (line: Line, modesOnly = false): Line => {
      while (line.forks.length && extra > 0) {
        const at = line.forks.findLastIndex(
          (f, i) =>
            f.choices[0]!.intent.kind === 'choose-mode' &&
            (modesOnly ||
              line.forks
                .slice(0, i)
                .some(parent => parent.choices.some(c => c.intent.kind === 'target'))),
        );
        if (at < 0 && modesOnly) break;
        const index = Math.max(0, at);
        const fork = line.forks.splice(index, 1)[0]!;
        const mover = fork.state.execution.decision!.playerId === this.profile.seat ? 1 : -1;
        const score = (end: GameState, choice: Choice) =>
          mover * evaluate(end, this.profile.seat, this.profile.profile) +
          Math.min(0.075, Math.max(-0.1, choice.rank * 0.008));
        let best = fork.cancelled ? -2 : score(line.state, fork.choices[0]!);
        for (const choice of fork.choices.slice(1)) {
          const branch = follow(fork.state, fork, choice);
          if (!branch) continue;
          const completed = choice.intent.kind === 'target' ? improve(branch, true) : branch;
          const value = score(completed.state, choice);
          if (value > best) {
            line = {
              state: completed.state,
              forks: [...line.forks.slice(0, index), ...completed.forks],
            };
            best = value;
          }
        }
      }
      return line;
    };
    return improve(follow(start)!).state;
  }

  private expand(node: Node, i: number): Node {
    const old = node.children.get(i);
    if (old) return old;
    const child = this.next(node.s, node.next![i]!, node.ply + 1, node.world);
    node.children.set(i, child);
    return child;
  }
  private legal(node: Node) {
    if (node.next) return node.next;
    const choices = options(node.s, this.profile);
    const top = choices.slice(0, 10);
    // At deeper plies intervene only when one action type fills every
    // slot, for example ten payments for a single ability.
    const crowded = choices.length > 10 && top.every(c => c.intent.kind === top[0]!.intent.kind);
    return (node.next = crowded ? rootChoices(node.s, choices, 10) : top);
  }

  private infer(nodes: Node[]) {
    const guide = this.guide;
    if (!guide) return;
    const pending = nodes.filter(n => !n.s.result && !n.prior);
    for (let i = 0; i < pending.length; i += guide.batchSize) {
      const group = pending.slice(i, i + guide.batchSize);
      const output = guide.eval(
        group.map(node => ({ s: node.s, world: node.world, choices: this.legal(node) })),
      );
      for (const [j, node] of group.entries()) {
        const { value, prior } = output[j]!;
        node.prior = guide.priorSource === 'heuristic' ? heuristicPrior(this.legal(node)) : prior;
        // A terminal result outranks every network estimate.
        node.value =
          (1 - guide.alpha) * node.value + guide.alpha * Math.min(0.98, Math.max(-0.98, value));
      }
    }
  }

  run(choices: Choice[], variant: Variant) {
    if (this.guide && variant !== 'puct') throw new Error('Batched leaves require PUCT');
    if (
      this.visits !== undefined &&
      (variant !== 'puct' || choices.length * this.worlds.length > this.visits)
    )
      throw new Error('Visit budget must cover all roots and worlds');
    const roots: Root[] = choices.map(choice => ({
      choice,
      worlds: [],
      values: [],
      visits: 0,
      value: 0,
    }));
    // Compare every retained root on common worlds, with the same chance
    // stream at each ply. An incomplete stratum never biases a root mean.
    const leaves: Node[] = [];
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
        if (this.guide) leaves.push(node);
        root.visits++;
      }
      // Flush whole batches as we go so inference counts against the
      // deadline. Carry the remainder across world boundaries.
      if (this.guide && leaves.length >= this.guide.batchSize)
        this.infer(leaves.splice(0, leaves.length - (leaves.length % this.guide.batchSize)));
    }
    this.infer(leaves);
    for (const root of roots) {
      root.values = root.worlds.map(w => w.value);
      root.value = mean(root.values);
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

  // A first-action win after regroup must use the same play across
  // hidden worlds. Check that play for every resource option, including
  // roots that PUCT has visited less often. Drop an unfinished comparison.
  private checkFinish(roots: Root[], play: Choice) {
    const key = JSON.stringify(play.intent);
    const winners: Root[] = [];
    for (const root of roots) {
      let wins = true;
      for (const w of root.worlds) {
        if (w.s.execution.decision?.playerId !== this.profile.seat) {
          wins = false;
          break;
        }
        const i = this.legal(w).findIndex(c => JSON.stringify(c.intent) === key);
        if (i < 0) {
          wins = false;
          break;
        }
        if (!w.children.has(i) && this.finished()) return;
        if (this.expand(w, i).s.result?.winner !== this.profile.seat) {
          wins = false;
          break;
        }
      }
      if (wins) winners.push(root);
    }
    for (const root of winners) root.finish = true;
  }

  // Single-observer information-set PUCT. Aggregate statistics across
  // samples. Each descent only considers actions offered in that world.
  private puct(roots: Root[]) {
    type Edge = { n: number; sum: number; pending: number; next: Map<string, Edge> };
    const edge = (n = 0, sum = 0): Edge => ({ n, sum, pending: 0, next: new Map() });
    const tree = roots.map(r => edge(r.visits, r.value * r.visits));
    // At regroup or setup, a branch stopping just after our play can
    // look much better than one that includes the opponent's reply.
    // Track outcomes by resource choice, sampled world and action ply.
    const samples =
      roots[0]!.choice.intent.kind === 'resource'
        ? roots.map(r => r.worlds.map(w => [[w.value]]))
        : undefined;
    const virtualMean = this.guide?.virtualMean ?? true;
    function select(edges: Edge[], p: number[], sign: number, fpu: number) {
      const size = Math.sqrt(edges.reduce((t, e) => t + e.n + e.pending, 1));
      let best = -Infinity,
        index = 0;
      for (const [i, e] of edges.entries()) {
        const count = e.n + e.pending;
        const q = reservationValue(e, sign, fpu, virtualMean);
        const u = sign * q + (1.18 * p[i]! * size) / (1 + count);
        if (u > best) {
          best = u;
          index = i;
        }
      }
      return index;
    }
    const choices = roots.map(r => r.choice);
    const original =
      !this.guide || this.guide.priorSource === 'heuristic'
        ? heuristicPrior(choices)
        : this.guide.eval([{ s: this.worlds[0]!, world: 0, choices }])[0]!.prior;
    const rootPrior = this.explore ? noisyPrior(original, this.seed) : original;
    type Descent = { node: Node; index: number; path: Edge[] };
    const pending: Descent[] = [];
    const backup = ({ node, index, path }: Descent) => {
      let value = node.value;
      if (samples) (samples[index]![node.world]![node.ply - 1] ??= []).push(value);
      for (let j = path.length - 1; j >= 0; j--) {
        const e = path[j]!;
        if (this.guide) e.pending--;
        e.n++;
        e.sum += value;
        if (!node.s.result) value *= 0.99;
      }
    };
    const flush = () => {
      if (!pending.length) return;
      this.infer([...new Set(pending.map(d => d.node))]);
      for (const d of pending) backup(d);
      pending.length = 0;
    };
    let checkFinish = this.profile.regroup;
    let unchanged = 0;
    const remaining =
      this.visits === undefined ? undefined : this.visits - roots.reduce((n, r) => n + r.visits, 0);
    for (
      let i = 0;
      remaining === undefined ? !this.finished() && unchanged < 32 : i < remaining;
      i++
    ) {
      const before = this.nodes;
      const index = select(tree, rootPrior, 1, 0);
      const root = roots[index]!;
      let current = tree[index]!;
      const path = [current];
      let node = root.worlds[(current.n + current.pending) % root.worlds.length]!;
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
        const at = select(edges, node.prior ?? heuristicPrior(choices), sign, node.value);
        current = edges[at]!;
        path.push(current);
        const expanded = node.children.has(at);
        node = this.expand(node, at);
        if (
          checkFinish &&
          node.ply === 2 &&
          sign === 1 &&
          node.s.result?.winner === this.profile.seat &&
          choices[at]!.intent.kind === 'play'
        ) {
          checkFinish = false;
          this.checkFinish(roots, choices[at]!);
        }
        // A sibling may have reserved this node, or checkFinish may
        // have expanded it solely to test a terminal. Never descend
        // through a nonterminal without its policy and value.
        if (!expanded || (this.guide && !node.prior)) break;
      }
      if (this.guide) {
        for (const e of path) e.pending++;
        pending.push({ node, index, path });
        if (pending.length >= this.guide.batchSize) flush();
      } else backup({ node, index, path });
      unchanged = this.nodes === before ? unchanged + 1 : 0;
    }
    flush();
    for (const [i, r] of roots.entries()) {
      if (tree[i]!.pending) throw new Error('Pending PUCT visit after final flush');
      r.value = tree[i]!.sum / tree[i]!.n;
      r.visits = tree[i]!.n;
    }
    if (samples) {
      const plan = roots[0]!;
      for (const [i, root] of roots.entries()) {
        if (root === plan) continue;
        const advantages = samples[i]!.map((world, w) => {
          let sum = 0,
            count = 0;
          for (const [depth, values] of world.entries()) {
            const reference = samples[0]![w]![depth];
            if (!values || !reference) continue;
            const pairs = Math.min(values.length, reference.length);
            sum += pairs * (mean(values) - mean(reference));
            count += pairs;
          }
          // All roots share at least the initial state for this world.
          return sum / count;
        });
        // Keep some weight on deeper lines unique to this choice.
        const matched = Math.max(-1, Math.min(1, plan.value + mean(advantages)));
        root.value = 0.25 * root.value + 0.75 * matched;
      }
    }
  }
}
