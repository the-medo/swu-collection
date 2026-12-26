import { ArenaFailure, playGame, type GameResult, type Loss } from './arena.ts';
import { resolvePolicy, type Spec } from './registry.ts';
import type { Entry } from './decks.ts';
import { roster, type Manifest } from './manifest.ts';
import { seeded } from '../random.ts';
import type { Policy } from './policy.ts';

export type Series = 'match' | 'self' | 'baseline';
export type Job = {
  series: Series;
  index: number;
  x: Spec;
  y: Spec;
  a: Entry;
  b: Entry;
  seed: number;
  openList: boolean;
};
export type Played = { series: Series; index: number; game: GameResult };
export type Outcome = {
  results: Played[];
  losses: Loss[];
  failure?: { message: string; game: GameResult; trace: Loss['trace'] };
};
export function schedule(
  series: Series,
  m: Manifest,
  x: Spec,
  y: Spec,
  params: { seed: number; pairs: number; offset: number; openList: boolean },
) {
  const { seed, pairs, offset, openList } = params;
  const entries = roster(m, seed);
  // One deck is a mirror, otherwise odd roster lengths cycle through a
  // different pairing on the next pass. Offset is measured in complete pairs.
  return Array.from({ length: pairs }, (_, i): Job => {
    const index = i + offset;
    return {
      series,
      index,
      x,
      y,
      a: entries[(2 * index) % entries.length]!,
      b: entries[(2 * index + 1) % entries.length]!,
      seed: seeded(seed ^ Math.imul(index + 1, 0x9e3779b9))(2 ** 32),
      openList,
    };
  });
}
export function worst(losses: Loss[]) {
  return losses
    .sort(
      (x, y) =>
        y.priority - x.priority ||
        x.game.seed - y.game.seed ||
        x.game.seat.localeCompare(y.game.seat),
    )
    .slice(0, 8);
}
export function runShard(jobs: Job[]): Outcome {
  const policies = new Map<string, Policy>();
  function get(spec: Spec) {
    const key = JSON.stringify(spec);
    if (!policies.has(key)) policies.set(key, resolvePolicy(spec));
    return policies.get(key)!;
  }
  const out: Outcome = { results: [], losses: [] };
  for (const { series, index, x, y, a, b, seed, openList } of jobs) {
    for (const seat of ['A', 'B'] as const) {
      try {
        const match = playGame(a, b, get(x), get(y), seat, {
          seed,
          openList,
          traces: series !== 'self',
        });
        out.results.push({ series, index, game: match.game });
        if (match.loss) out.losses = worst([...out.losses, match.loss]);
      } catch (e) {
        if (!(e instanceof ArenaFailure)) throw e;
        const message = e.message + '\n' + (e.cause instanceof Error ? e.cause.stack : '');
        out.results.push({ series, index, game: e.game });
        out.failure = { message, game: e.game, trace: e.trace };
        return out;
      }
    }
  }
  return out;
}

export async function distribute(jobs: Job[], workers: number): Promise<Outcome> {
  if (!Number.isInteger(workers) || workers < 1 || workers > 8)
    throw new Error('Worker limit exceeded');
  const chunks = Array.from({ length: Math.min(jobs.length, workers) }, () => [] as Job[]);
  for (const [i, job] of jobs.entries()) chunks[i % chunks.length]!.push(job);
  const runs = await Promise.allSettled(
    chunks.map(async (chunk, cpu) => {
      const task = Bun.spawn(
        ['taskset', '-c', String(cpu), process.execPath, '--no-env-file', import.meta.path],
        { stdin: new Blob([JSON.stringify(chunk)]), stdout: 'pipe', stderr: 'inherit' },
      );
      const [exit, json] = await Promise.all([task.exited, new Response(task.stdout).text()]);
      if (exit !== 0) throw new Error('Arena worker ' + cpu + ' failed with exit ' + exit);
      return JSON.parse(json) as Outcome;
    }),
  );
  const outcome: Outcome = { results: [], losses: [] };
  for (const run of runs) {
    if (run.status === 'rejected') throw run.reason;
    const batch = run.value;
    outcome.results.push(...batch.results);
    outcome.losses = worst([...outcome.losses, ...batch.losses]);
    if (batch.failure) outcome.failure ??= batch.failure;
  }
  outcome.results.sort(
    (x, y) =>
      x.series.localeCompare(y.series) ||
      x.index - y.index ||
      x.game.seat.localeCompare(y.game.seat),
  );
  return outcome;
}
if (import.meta.main) {
  const jobs: Job[] = JSON.parse(await Bun.stdin.text());
  await Bun.write(Bun.stdout, JSON.stringify(runShard(jobs)));
}
