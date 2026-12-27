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
type RecordedLoss = Loss & Pick<Job, 'series' | 'index'>;
type Failure = {
  message: string;
  game: GameResult;
  trace: Loss['trace'];
  endEvents: Loss['endEvents'];
  series: Series;
  index: number;
};
export type Outcome = {
  results: Played[];
  losses: RecordedLoss[];
  failure?: Failure;
  failures?: Failure[];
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
// Replay a timed result on any CPU by stopping at exactly the same tree
// checkpoints. Reconstruct all inputs from policies, views and seat seeds.
export function replayMatch(job: Job, expected: GameResult) {
  if (
    job.seed !== expected.seed ||
    job.a.id !== expected.decks[0] ||
    job.b.id !== expected.decks[1] ||
    expected.score === null ||
    !expected.inputDigest
  )
    throw new Error('Wrong or incomplete replay job');
  const boundaries = (searches: GameResult['searches']) =>
    (searches ?? []).flatMap(s => (s.cutoff === undefined ? [] : [s.cutoff]));
  const x = resolvePolicy(job.x, job.x.timed ? boundaries(expected.searches) : undefined);
  const y = resolvePolicy(job.y, job.y.timed ? boundaries(expected.opponentSearches) : undefined);
  const match = playGame(job.a, job.b, x, y, expected.seat, {
    seed: job.seed,
    openList: job.openList,
    traces: true,
  });
  if (
    match.game.inputDigest !== expected.inputDigest ||
    expected.score !== match.game.score ||
    expected.end !== match.game.end ||
    expected.commands !== match.game.commands ||
    JSON.stringify(boundaries(expected.searches)) !==
      JSON.stringify(boundaries(match.game.searches)) ||
    JSON.stringify(boundaries(expected.opponentSearches)) !==
      JSON.stringify(boundaries(match.game.opponentSearches))
  )
    throw new Error('Divergent replay at pair ' + job.index);
  return match;
}
export function worst(losses: RecordedLoss[]) {
  return losses
    .sort(
      (x, y) =>
        Number(y.series === 'match') - Number(x.series === 'match') ||
        y.priority - x.priority ||
        x.game.seed - y.game.seed ||
        x.game.seat.localeCompare(y.game.seat),
    )
    .slice(0, 8);
}
export function runShard(jobs: Job[], play = playGame): Outcome {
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
        const match = play(a, b, get(x), get(y), seat, {
          seed,
          openList,
          traces: series !== 'self',
        });
        out.results.push({ series, index, game: match.game });
        if (match.loss) out.losses = worst([...out.losses, { ...match.loss, series, index }]);
      } catch (e) {
        if (!(e instanceof ArenaFailure)) throw e;
        const message = e.message + '\n' + (e.cause instanceof Error ? e.cause.stack : '');
        out.results.push({ series, index, game: e.game });
        // A failed game is never retried. Finish the independent games
        // so a failure doesn't censor the rest of the roster. The CLI
        // rejects the entire run after writing the evidence.
        const failure = {
          message,
          game: e.game,
          trace: e.trace,
          endEvents: e.endEvents,
          series,
          index,
        };
        out.failure ??= failure;
        (out.failures ??= []).push(failure);
      }
    }
  }
  return out;
}

type Replay = { job: Job; expected: GameResult };
type Verification = Pick<GameResult, 'commands' | 'auditedPositions'>;

async function parallel<T, R>(items: T[], workers: number, mode: 'play' | 'verify') {
  if (!Number.isInteger(workers) || workers < 1 || workers > 8)
    throw new Error('Worker limit exceeded');
  const chunks = Array.from({ length: Math.min(items.length, workers) }, () => [] as T[]);
  for (const [i, item] of items.entries()) chunks[i % chunks.length]!.push(item);
  const runs = await Promise.allSettled(
    chunks.map(async (chunk, cpu) => {
      const task = Bun.spawn(
        ['taskset', '-c', String(cpu), process.execPath, '--no-env-file', import.meta.path, mode],
        { stdin: new Blob([JSON.stringify(chunk)]), stdout: 'pipe', stderr: 'inherit' },
      );
      const [exit, json] = await Promise.all([task.exited, new Response(task.stdout).text()]);
      if (exit !== 0) throw new Error('Arena worker ' + cpu + ' failed with exit ' + exit);
      return JSON.parse(json) as R;
    }),
  );
  return runs.map(run => {
    if (run.status === 'rejected') throw run.reason;
    return run.value;
  });
}

// Recreate each retained loss with the original policy and both players'
// exact search boundaries. Only counts leave the verifying worker.
export async function verifyLosses(jobs: Job[], losses: RecordedLoss[], workers: number) {
  const requests = losses.map(({ series, index, game }) => {
    const job = jobs.find(j => j.series === series && j.index === index);
    if (!job || series === 'self' || game.score !== 0) throw new Error('Unmatched loss');
    return { job, expected: game };
  });
  const verified = (await parallel<Replay, Verification[]>(requests, workers, 'verify')).flat();
  if (verified.length !== requests.length) throw new Error('Missing loss replays');
  return {
    verified: verified.length,
    commands: verified.reduce((t, v) => t + v.commands, 0),
    auditedPositions: verified.reduce((t, v) => t + (v.auditedPositions ?? 0), 0),
  };
}

export async function distribute(jobs: Job[], workers: number): Promise<Outcome> {
  const batches = await parallel<Job, Outcome>(jobs, workers, 'play');
  const outcome: Outcome = { results: [], losses: [] };
  for (const batch of batches) {
    outcome.results.push(...batch.results);
    outcome.losses = worst([...outcome.losses, ...batch.losses]);
    if (batch.failure) {
      outcome.failure ??= batch.failure;
      (outcome.failures ??= []).push(...(batch.failures ?? [batch.failure]));
    }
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
  const batch = JSON.parse(await Bun.stdin.text());
  if (process.argv[2] === 'verify') {
    const verified = (batch as Replay[]).map(({ job, expected }) => {
      const { commands, auditedPositions } = replayMatch(job, expected).game;
      return { commands, auditedPositions };
    });
    await Bun.write(Bun.stdout, JSON.stringify(verified));
  } else await Bun.write(Bun.stdout, JSON.stringify(runShard(batch)));
}
