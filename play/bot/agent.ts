import type { Policy, Turn, Answer, SearchStats, Move } from './eval/policy.ts';
import { certain } from './eval/policy.ts';
import type { GameState } from '../engine/model.ts';
import { mulligan, mulliganDraws, profile } from './profile.ts';
import { trainingPrior, type Prior } from './beliefs/prior.ts';
import { Knowledge } from './beliefs/knowledge.ts';
import { seatReader } from './determinize.ts';
import { input, options, rootChoices, unspent, type Context } from './moves.ts';
import { breakdown, evaluate } from './evaluate.ts';
import { simulate } from './sim.ts';
import { coversAttacker, exposed, tactical } from './tactical.ts';
import { Search, type Budget, type Variant } from './search.ts';
import { guideForSeat, rawDecision, type Neural } from './nn/guide.ts';
import { seeded } from './random.ts';
import { FailedPlays } from './retries.ts';

export function setupBudget(budget: Budget): Budget {
  const ms = Math.min(1500, budget.ms * 2.5);
  if (budget.visits !== undefined) return { ...budget, ms };
  // Stop multiplying large work quotas once the timed equivalent
  // reaches the setup cap. Keep at least the ordinary fixed work.
  const scale = Math.max(1, ms / Math.max(1, budget.ms));
  return { ...budget, ms, work: Math.ceil((budget.work ?? budget.ms) * scale) };
}

function openingChoice(
  s: GameState,
  ctx: Context,
  draws: ReturnType<typeof seeded>,
  budget: Budget,
) {
  const rolloutSeed = draws(2 ** 32);
  // Equal work for the keep and each redraw makes timed replays exact.
  const share = Math.floor((budget.work ?? budget.ms) / (1 + mulliganDraws));
  const limit = Math.max(1, Math.min(13, share));
  let nodes = 0;
  const hand = (state: GameState) =>
    state.players[ctx.seat]!.hand.map(id => state.cards[id]!.cardId);
  const move = (take: boolean) => ({
    option: s.execution.decision!.options.findIndex(
      o => o.intent.kind === 'mulligan' && o.intent.take === take,
    ),
    picks: [],
  });
  // Shuffle back into our own sampled deck via the engine. Replay the
  // same opponent and chance stream for each short round-one rollout.
  const redraw = mulligan(ctx.profile, hand(s), take => {
    let state = simulate(s, input(s, move(take)), draws);
    nodes++;
    const cards = hand(state);
    const rng = seeded(rolloutSeed);
    let actions = 0,
      value = 0;
    for (let step = 1; state.phase !== 'regroup' && state.round <= 1; step++) {
      if (state.result || state.execution.decision!.kind === 'action') {
        value = evaluate(state, ctx.seat, ctx.profile);
        if (state.result || actions++ === 2) break;
      }
      if (step === limit) break;
      const next = options(state, ctx, 1)[0]!;
      state = simulate(state, input(state, next.move), rng);
      nodes++;
    }
    return { hand: cards, value };
  });
  return { ...certain(move(redraw)), nodes, reason: 'opening rollouts' };
}

// The first root already won. Prune unsafe alternatives, then resolve
// visit conflicts like the legacy teacher-quarter target. Adding N/3
// virtual visits mixes in 25% teacher mass. Use more for a one-visit
// lead if necessary. A gap of 0.25 (the base lethal-risk penalty)
// discounts a runner by 1/e. None of this feeds back into search.
export function policyWeights(
  ranked: readonly { root: { visits: number }; score: number; unsafe: boolean }[],
) {
  const best = ranked[0]!;
  const chosen = best.root.visits;
  let total = chosen,
    runner = 0;
  const weights = ranked.map(({ root, score, unsafe }, i) => {
    if (!i || unsafe) return 0;
    total += root.visits;
    runner = Math.max(runner, root.visits);
    return root.visits * Math.exp((score - best.score) / 0.25);
  });
  weights[0] = chosen > runner ? chosen : Math.max(runner + 1, chosen + total / 3);
  return weights;
}

export function searchPolicy(
  variant: Variant,
  budget: Budget,
  prior: Prior = trainingPrior(),
  uniform = false,
  neural?: Neural,
  onOffer?: (moves: Move[]) => void,
): Policy {
  if (neural && variant !== 'puct') throw new Error('Neural guidance requires PUCT');
  const name = variant === 'puct' ? 'PUCT ISMCTS' : 'Beam Expectimax';
  return {
    name: neural
      ? neural.raw
        ? 'Raw Neural'
        : name + ' neural ' + neural.alpha
      : uniform
        ? name + ' (uniform aspects)'
        : name,
    create(setup) {
      const plan = profile(setup.own);
      const knowledge = new Knowledge(setup, prior, uniform);
      const retries = new FailedPlays(setup.seat);
      const guide = neural && guideForSeat(knowledge, prior, neural, uniform);
      let replayIndex = 0;
      return {
        observe(view) {
          knowledge.observe(view);
          retries.observe(view);
        },
        acted(view, move) {
          knowledge.acted(view, move);
          retries.acted(view, move);
        },
        sample: seatReader(knowledge, neural?.network.text),
        decide(turn: Turn): Answer {
          const start = performance.now();
          if (!turn.sample) throw new Error('Search requires a redacted world provider');
          const { seat, view, seed } = turn;
          const rng = seeded(seed);
          const first = turn.sample(rng);
          const foe = view.players.find(p => p.id !== seat)!.id;
          let names: string[] | undefined;
          const ctx: Context = {
            profile: plan,
            seat,
            avoid: retries.avoid,
            continuations: retries.continuations(first.revision),
            knownTop: knowledge.for(seat).top[0],
            rootRevision: first.revision,
            regroup: first.phase === 'regroup' && view.decision.kind === 'resource',
            get names() {
              return (names ??= [
                ...new Set([...knowledge.for(foe).hand, ...knowledge.beliefs.names(12)]),
              ]);
            },
          };
          if (
            !neural?.raw &&
            view.decision.kind === 'mulligan' &&
            view.decision.options.length === 2
          ) {
            const choices = options(first, ctx);
            onOffer?.(choices.map(c => c.move));
            const rollout = openingChoice(first, ctx, rng, budget);
            if (!neural?.learnedOpenings) return rollout;
            // Expert actors sample this distribution for whole-game credit.
            // Both sides of a promotion match use the deterministic maximum.
            const { prior } = guide!([first]).eval([{ s: first, world: 0, choices }])[0]!;
            const policy = choices.map(({ move }, i) => ({
              move,
              p:
                0.65 * prior[i]! +
                0.25 * Number(move.option === rollout.move.option) +
                0.1 / choices.length,
            }));
            const best = policy.reduce((a, b) => (a.p >= b.p ? a : b));
            return { move: best.move, policy, nodes: rollout.nodes, reason: 'learned mulligan' };
          }
          const all = options(first, ctx);
          if (retries.pending) retries.offer(all.map(c => c.move));
          // Optional offline recorder. Only positions in the chooser's
          // legal offer cross this boundary, never host state or IDs.
          onOffer?.(all.map(c => c.move));
          if (neural?.raw) return rawDecision(guide!([first]), first, all);
          if (all.length === 1 || ['initiative', 'mulligan'].includes(view.decision.kind))
            return { ...certain(all[0]!.move), reason: 'profile' };
          const proofStart = performance.now();
          const proof = tactical(
            first,
            all,
            ctx,
            Math.max(8, Math.min(28, Math.floor(budget.ms * 0.25))),
          );
          const search: SearchStats = {
            depth: 0,
            worlds: 0,
            proofMs: performance.now() - proofStart,
          };
          if (proof.win)
            return {
              ...certain(proof.win.move),
              search,
              nodes: proof.nodes,
              reason: 'visible win',
            };
          const available = all.filter(c => !proof.cancelled.has(c));
          // An unavoidable rollback is recorded and closes the exhausted
          // branch when the engine returns the declaration to the seat.
          if (!available.length)
            return {
              ...certain(all[0]!.move),
              search,
              nodes: proof.nodes,
              reason: 'cancel payment',
            };
          const safe = available.filter(c => !proof.unsafe.has(c));
          const pool = safe.some(c => !proof.pending.has(c)) ? safe : available;
          const candidates = rootChoices(first, pool, budget.ms >= 300 ? 14 : 10);
          if (candidates.length === 1)
            return {
              ...certain(candidates[0]!.move),
              search,
              nodes: proof.nodes,
              reason:
                proof.pending.has(candidates[0]!) || !safe.length || !proof.unsafe.size
                  ? 'legal continuation'
                  : 'prevent visible loss',
            };
          const worlds = [first];
          const target = budget.ms < 80 ? 1 : budget.ms < 300 ? 2 : budget.ms < 700 ? 3 : 4;
          const n =
            budget.visits === undefined
              ? target
              : Math.min(target, Math.floor(budget.visits / candidates.length));
          while (worlds.length < n) worlds.push(turn.sample(rng));
          const cutoff = budget.replay?.[replayIndex++];
          if (budget.replay && cutoff === undefined) throw new Error('Missing replay boundary');
          const opening =
            first.phase === 'setup' &&
            view.decision.kind === 'resource' &&
            view.decision.selection?.min === 2;
          const limit = opening ? setupBudget(budget) : budget;
          const tree = new Search(worlds, ctx, limit, seed, start, cutoff, guide?.(worlds));
          const roots = tree.run(candidates, variant);
          const unused = unspent(first);
          const board =
            view.decision.kind === 'resource' ? breakdown(first, seat, plan) : undefined;
          const race =
            board && (board.other.next >= board.own.health || board.own.next >= board.other.health);
          const loss = (r: (typeof roots)[number]) => {
            const i = r.choice.intent.kind;
            // A shallow rollout sees the spare resource immediately and
            // often ends before the lost card could be played. Give the
            // deck plan about one card's weight in close comparisons,
            // especially when changing whether to grow at all.
            if (i === 'resource' && !race && r.choice !== candidates[0])
              return r.choice.move.picks.length === candidates[0]!.move.picks.length ? 0.06 : 0.1;
            if (i === 'take-initiative' || (i === 'pass' && first.consecutivePasses))
              return Math.min(0.38, unused * 0.072);
            return i === 'pass' ? Math.min(0.18, unused * 0.04) : 0;
          };
          // Preserve a sound defense over a speculative out. Compare the
          // immediate loss frequencies on the *same* draws for each move.
          const threats = [...proof.unsafe].some(
            c => c.intent.kind === 'pass' || c.intent.kind === 'take-initiative',
          );
          const failures = roots.map(r => r.worlds.filter(w => exposed(w.s, seat)).length);
          const protectedTrade =
            threats && roots.some((r, i) => !failures[i] && coversAttacker(first, r.choice, seat));
          // When every move concedes immediate lethal, reply counts add
          // only noise. Prefer the strongest completed position before mate.
          const lost = !safe.length && roots.every((r, i) => failures[i] === r.worlds.length);
          const most = Math.max(...roots.map(r => r.visits));
          const ranked = roots.map((r, i) => {
            if (lost)
              return {
                root: r,
                score: r.values.reduce((a, b) => a + b, 0) / r.values.length,
                unsafe: true,
              };
            const move = r.choice.intent;
            const speculative =
              protectedTrade &&
              proof.uncertain.has(r.choice) &&
              move.kind === 'attack' &&
              first.cards[move.defender]!.zone === 'base' &&
              !r.worlds.every(w => w.s.result?.winner === seat);
            const danger = failures[i]!;
            const risk =
              (speculative ? 2 : 0) + (danger ? 0.25 + (0.6 * danger) / r.worlds.length : 0);
            // Each initial world counts once even before a single reply.
            const shallow =
              view.decision.kind === 'action' &&
              r.worlds.every(w => !w.s.result) &&
              r.visits <= Math.max(2, r.worlds.length) &&
              most >= 8 * r.visits;
            const score =
              (r.finish ? 1 : r.value - risk - loss(r)) +
              0.003 * Math.min(6, r.choice.rank) +
              (variant === 'puct' ? 0.025 * Math.log(r.visits) - (shallow ? 0.05 : 0) : 0);
            return { root: r, score, unsafe: risk > 0 || proof.unsafe.has(r.choice) };
          });
          ranked.sort((a, b) => b.score - a.score);
          const best = ranked[0]!.root;
          const puct = variant === 'puct';
          const mass = puct
            ? policyWeights(ranked)
            : ranked.map(({ root }) => Math.exp(12 * root.value));
          const sum = mass.reduce((a, b) => a + b, 0);
          if (puct) search.visits = roots.reduce((n, r) => n + r.visits, 0);
          search.depth = tree.depth;
          if (budget.timed) search.cutoff = tree.cutoff;
          search.worlds = best.worlds.length;
          return {
            move: best.choice.move,
            value: best.value,
            nodes: tree.nodes + proof.nodes,
            search,
            reason:
              variant +
              ' depth ' +
              tree.depth +
              ' worlds ' +
              best.worlds.length +
              ' value ' +
              best.value.toFixed(3),
            policy: ranked.map(({ root }, i) => ({
              move: root.choice.move,
              p: mass[i]! / sum,
              ...(puct ? { visits: root.visits } : {}),
            })),
          };
        },
      };
    },
  };
}
