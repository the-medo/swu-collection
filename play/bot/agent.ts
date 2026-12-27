import type { Policy, Turn, Answer, SearchStats } from './eval/policy.ts';
import { certain } from './eval/policy.ts';
import { profile } from './profile.ts';
import { trainingPrior, type Prior } from './beliefs/prior.ts';
import { Knowledge } from './beliefs/knowledge.ts';
import { seatReader } from './determinize.ts';
import { options, unspent, type Context } from './moves.ts';
import { coversAttacker, exposed, tactical } from './tactical.ts';
import { Search, type Budget, type Variant } from './search.ts';
import { seeded } from './random.ts';

export function searchPolicy(
  variant: Variant,
  budget: Budget,
  prior: Prior = trainingPrior(),
  uniform = false,
): Policy {
  const name = variant === 'puct' ? 'PUCT ISMCTS' : 'Beam Expectimax';
  return {
    name: uniform ? name + ' (uniform aspects)' : name,
    create(setup) {
      const plan = profile(setup.own);
      const knowledge = new Knowledge(setup, prior, uniform);
      let replayIndex = 0;
      return {
        observe: view => knowledge.observe(view),
        acted: (view, move) => knowledge.acted(view, move),
        sample: seatReader(knowledge),
        decide(turn: Turn): Answer {
          const start = performance.now();
          if (!turn.sample) throw new Error('Search requires a redacted world provider');
          const { seat, view, seed } = turn;
          const rng = seeded(seed);
          const first = turn.sample(rng);
          const avoid = new Set<string>();
          for (let i = view.events.length - 1; i >= 0; i--) {
            const e = view.events[i]!;
            if (e.type === 'round' || e.type === 'played' || e.type === 'attacked') break;
            if (e.type === 'play-cancelled' && e.actor === seat && e.cards[0])
              avoid.add(e.cards[0].cardId);
          }
          const foe = view.players.find(p => p.id !== seat)!.id;
          let names: string[] | undefined;
          const ctx: Context = {
            profile: plan,
            seat,
            avoid,
            knownTop: knowledge.for(seat).top[0],
            rootRevision: first.revision,
            get names() {
              return (names ??= [
                ...new Set([...knowledge.for(foe).hand, ...knowledge.beliefs.names(12)]),
              ]);
            },
          };
          const all = options(first, ctx);
          if (
            all.length === 1 ||
            ['initiative', 'mulligan', 'resource'].includes(view.decision.kind)
          )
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
          const safe = all.filter(c => !proof.unsafe.has(c));
          const filtered = (safe.length ? safe : all).filter(c => c.rank > -9);
          const candidates = (filtered.length ? filtered : all).slice(
            0,
            budget.ms >= 300 ? 14 : 10,
          );
          if (candidates.length === 1)
            return {
              ...certain(candidates[0]!.move),
              search,
              nodes: proof.nodes,
              reason: 'prevent visible loss',
            };
          const worlds = [first];
          const n = budget.ms < 80 ? 1 : budget.ms < 300 ? 2 : budget.ms < 700 ? 3 : 4;
          while (worlds.length < n) worlds.push(turn.sample(rng));
          const cutoff = budget.replay?.[replayIndex++];
          if (budget.replay && cutoff === undefined) throw new Error('Missing replay boundary');
          const tree = new Search(worlds, ctx, budget, seed, start, cutoff);
          const roots = tree.run(candidates, variant);
          const unused = unspent(first);
          const loss = (r: (typeof roots)[number]) => {
            const i = r.choice.intent.kind;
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
          const scores = new Map(
            roots.map((r, i) => {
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
              const score =
                r.value -
                risk -
                loss(r) +
                0.003 * Math.min(6, r.choice.rank) +
                (variant === 'puct' ? 0.025 * Math.log(r.visits) : 0);
              return [r, score];
            }),
          );
          roots.sort((a, b) => scores.get(b)! - scores.get(a)!);
          const mass = roots.map(r => (variant === 'puct' ? r.visits : Math.exp(12 * r.value)));
          const sum = mass.reduce((a, b) => a + b, 0);
          search.depth = tree.depth;
          if (budget.timed) search.cutoff = tree.cutoff;
          search.worlds = roots[0]!.worlds.length;
          return {
            move: roots[0]!.choice.move,
            nodes: tree.nodes + proof.nodes,
            search,
            reason:
              variant +
              ' depth ' +
              tree.depth +
              ' worlds ' +
              roots[0]!.worlds.length +
              ' value ' +
              roots[0]!.value.toFixed(3),
            policy: roots.map((r, i) => ({ move: r.choice.move, p: mass[i]! / sum })),
          };
        },
      };
    },
  };
}
