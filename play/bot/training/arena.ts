import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { assess } from '../eval/controls.ts';
import { scoreChains } from '../eval/chains.ts';
import { assertInvariance } from '../eval/invariance.ts';
import { readSplit, type Manifest } from '../eval/manifest.ts';
import { provenance } from '../eval/provenance.ts';
import { fixed, resolvePolicy, type Spec } from '../eval/registry.ts';
import { capacity, sha, storage } from '../eval/storage.ts';
import { oneHp, scorePairs } from '../eval/tactics.ts';
import { replayMatch, runShard, schedule, type Job } from '../eval/worker.ts';
import type { GameResult } from '../eval/arena.ts';
import { prepareBaseline, baseline } from './baseline.ts';
import { paired, controlStatus, completePairs } from './paired.ts';
import { writeJSON as atomic } from './artifacts.ts';

type Mode = 'raw' | 'pure' | 'blend';
type Model = 'A' | 'B';
type Cell = { key: string; variant: Model; mode: Mode; budget: number; x: Spec; y: Spec };
type Trial = { key: string; job: Job };
type Result = { games: GameResult[]; errors: string[]; loss?: { priority: number; seat: string } };
type Checks = {
  tactics: ReturnType<typeof scorePairs>;
  chains: ReturnType<typeof scoreChains>;
  invariant: boolean;
};
const greedy: Spec = { id: 'greedy', budget: 0 };
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const valid = (s: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(s);
function directory(path: string) {
  mkdirSync(path, { recursive: true });
  if (realpathSync(path) !== path) throw new Error('Refusing linked arena output');
}

// Compare the schedule and objective, including development manifest pins.
// The two selected epochs and stopping times are outcomes of that schedule.
export function trainingPlan(training: Record<string, unknown>) {
  const { step, selectedStep, selectedEpoch, ...plan } = training;
  const { steps, validation, complete, epochs } = plan;
  if (
    !(
      typeof step === 'number' &&
      Number.isSafeInteger(step) &&
      step > 0 &&
      typeof steps === 'number' &&
      Number.isSafeInteger(steps) &&
      step <= steps
    )
  )
    throw new Error('Invalid training schedule');
  if (!validation) {
    if (step !== steps || selectedEpoch !== undefined || selectedStep !== undefined)
      throw new Error('Incomplete training schedule');
    return plan;
  }
  if (
    !(
      complete === true &&
      typeof validation === 'object' &&
      'val-seen-leaders' in validation &&
      'val-unseen-cards' in validation &&
      typeof selectedEpoch === 'number' &&
      Number.isSafeInteger(selectedEpoch) &&
      selectedEpoch > 0 &&
      typeof epochs === 'number' &&
      Number.isSafeInteger(epochs) &&
      epochs >= selectedEpoch &&
      typeof selectedStep === 'number' &&
      Number.isSafeInteger(selectedStep) &&
      selectedStep > 0 &&
      selectedStep <= step &&
      selectedStep * epochs === steps * selectedEpoch
    )
  )
    throw new Error('Incomplete checkpoint selection');
  return plan;
}

function cells(names: { A: string; B?: string }) {
  const cells: Cell[] = [];
  let training: unknown;
  for (const variant of (names.B === undefined ? ['A'] : ['A', 'B']) as Model[]) {
    const name = names[variant];
    if (!name || !valid(name)) throw new Error('Bad model name');
    const meta = read(join(storage, 'models', name, 'export', 'model.json'));
    if (names.B === undefined || meta.training?.validation) {
      const checkpoint = join(storage, 'models', name, 'latest.pt');
      if (
        realpathSync(checkpoint) !== checkpoint ||
        sha(readFileSync(checkpoint)) !== meta.checkpoint
      )
        throw new Error('Unmatched checkpoint');
    }
    const plan = trainingPlan(meta.training ?? {});
    if (variant === 'A') training = plan;
    if (meta.variant !== variant || !meta.checkpoint || !isDeepStrictEqual(training, plan))
      throw new Error('Use trained, matched model exports');
    for (const mode of ['raw', 'pure', 'blend'] as const) {
      const raw = mode === 'raw';
      for (const budget of raw ? [0] : [300, 1000]) {
        const x: Spec = {
          id: 'neural',
          budget,
          timed: !raw,
          network: { name, hash: meta.weights.fp32, raw, alpha: mode === 'blend' ? 0.5 : 1 },
        };
        const y: Spec = raw ? greedy : { id: 'ef22785e', budget, timed: true };
        cells.push({ key: [variant, mode, budget].join('-'), variant, mode, budget, x, y });
      }
    }
  }
  return cells;
}

function diagnostics(spec: Spec, val: Manifest): Checks {
  const invariant = assertInvariance(resolvePolicy(fixed(spec)));
  const policy = resolvePolicy(spec);
  const tactics = scorePairs(oneHp(val, 128), policy);
  const chains = scoreChains(policy);
  console.log(
    JSON.stringify({
      spec,
      invariant,
      oneHp: tactics.both,
      chains: Object.values(chains).filter(Boolean).length,
    }),
  );
  return { tactics, chains, invariant };
}

function trials(c: Cell, m: Manifest, seed: number, pairs: number, controls: number): Trial[] {
  const opts = { offset: 0, openList: false };
  const self = fixed(c.x);
  const items = [
    ...schedule('self', m, self, self, { ...opts, pairs: 2, seed: seed ^ 0x7352 }),
    ...(c.mode === 'raw'
      ? []
      : schedule('baseline', m, c.x, greedy, { ...opts, pairs: controls, seed: seed ^ 0x5831 })),
    ...schedule('match', m, c.x, c.y, { ...opts, pairs, seed }),
  ];
  return items.map(job => ({ key: [c.key, m.split, job.series, job.index].join('-'), job }));
}

function runOne(dir: string, trial: Trial) {
  const { key, job } = trial;
  if (!valid(key)) throw new Error('Bad trial key');
  const out = runShard([job]);
  const loss = out.losses[0];
  const result: Result = {
    games: out.results.map(g => g.game),
    errors: out.failures?.map(f => f.message) ?? [],
    ...(loss ? { loss: { priority: loss.priority, seat: loss.game.seat } } : {}),
  };
  atomic(join(dir, key + '.json'), result);
  if (result.errors.length) console.error(key, result.errors);
}

function collect(dir: string, trial: Trial) {
  const { job, key } = trial;
  const path = join(dir, key + '.json');
  if (!existsSync(path)) return;
  const result: Result = read(path);
  if (
    result.games.length !== 2 ||
    result.games.some(
      (g, i) =>
        g.seed !== job.seed ||
        g.seat !== (i ? 'B' : 'A') ||
        g.decks[0] !== job.a.id ||
        g.decks[1] !== job.b.id,
    )
  )
    throw new Error('Unmatched result ' + key);
  return result;
}

type Replay = { trial: Trial; expected: GameResult };
function verify(dir: string, { trial, expected }: Replay) {
  const { game } = replayMatch(trial.job, expected);
  atomic(join(dir, trial.key + '.replay'), {
    digest: game.inputDigest,
    commands: game.commands,
    hidden: game.auditedPositions,
  });
}
type Batch = { dir: string; play: Trial[]; verify: Replay[]; deadline: number };
async function dispatch(
  dir: string,
  workers: number,
  deadline: number,
  play: Trial[],
  replays: Replay[],
) {
  const chunks: Batch[] = Array.from({ length: workers }, () => ({
    dir,
    play: [],
    verify: [],
    deadline,
  }));
  // Interleave all cells by pair index so interruptions retain balanced evidence.
  const rank = { self: 0, baseline: 1, match: 2 };
  play.sort((a, b) => rank[a.job.series] - rank[b.job.series] || a.job.index - b.job.index);
  for (const [i, t] of play.entries()) chunks[i % workers]!.play.push(t);
  for (const [i, t] of replays.entries()) chunks[i % workers]!.verify.push(t);
  const jobs = chunks.map(async (chunk, cpu) => {
    if (!chunk.play.length && !chunk.verify.length) return;
    const child = Bun.spawn(
      [
        'taskset',
        '-c',
        String(cpu),
        process.execPath,
        '--no-env-file',
        import.meta.path,
        '--worker',
      ],
      { stdin: new Blob([JSON.stringify(chunk)]), stdout: 'inherit', stderr: 'inherit' },
    );
    if ((await child.exited) !== 0) throw new Error('Arena worker failed ' + cpu);
  });
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') throw r.reason;
}
async function worker() {
  const { dir, play, verify: replays, deadline }: Batch = await Bun.stdin.json();
  const base = join(storage, 'arena');
  if (
    !dir.startsWith(base + '/') ||
    realpathSync(dir) !== dir ||
    !valid(dir.slice(base.length + 1))
  )
    throw new Error('Invalid arena directory');
  for (const [i, t] of play.entries()) {
    if (Date.now() > deadline) break;
    if (i % 50 === 0) capacity(300_000_000);
    runOne(dir, t);
  }
  for (const r of replays) {
    if (Date.now() > deadline) break;
    verify(dir, r);
  }
}
async function main() {
  const { values: v } = parseArgs({
    options: {
      run: { type: 'string' },
      a: { type: 'string' },
      b: { type: 'string' },
      'a-only': { type: 'boolean' },
      seed: { type: 'string', default: '78133' },
      workers: { type: 'string', default: '6' },
      pairs: { type: 'string', default: '146' },
      controls: { type: 'string', default: '12' },
      resume: { type: 'boolean' },
      report: { type: 'boolean' },
      'stop-at': { type: 'string' },
    },
  });
  const seed = Number(v.seed),
    workers = Number(v.workers),
    pairs = Number(v.pairs),
    controls = Number(v.controls);
  const deadline = v['stop-at'] ? Date.parse(v['stop-at']) : Number.MAX_SAFE_INTEGER;
  if (
    !v.run ||
    !v.a ||
    (v['a-only'] ? v.b !== undefined : !v.b) ||
    !valid(v.run) ||
    ![seed, workers, pairs, controls, deadline].every(Number.isSafeInteger) ||
    workers < 1 ||
    workers > 8 ||
    pairs < 1 ||
    pairs > 146 ||
    controls < 12 ||
    controls > 146
  )
    throw new Error('Expected run name, A, either --b or --a-only, and valid arena limits');
  capacity(800_000_000);
  const runs = join(storage, 'arena'),
    dir = join(runs, v.run);
  if (!v.report) {
    directory(runs);
    directory(dir);
  } else if (realpathSync(dir) !== dir) throw new Error('Invalid arena directory');
  const matrix = cells({ A: v.a, B: v.b });
  const seen = readSplit('val-seen-leaders'),
    unseen = readSplit('val-unseen-cards');
  const src = provenance();
  const info = {
    seed,
    pairs,
    controls,
    source: src.source,
    baseline,
    modules: prepareBaseline(!v.report),
    splits: [seen.hash, unseen.hash],
    matrix,
  };
  const pin = sha(JSON.stringify(info));
  const config = join(dir, 'config.json');
  if (v.resume || v.report) {
    if (read(config).pin !== pin) throw new Error('Arena configuration or source changed');
  } else {
    if (existsSync(config)) throw new Error('Use --resume with identical inputs');
    atomic(config, { info, pin, started: Date.now(), src });
  }
  const gates = join(dir, 'gates.json');
  if (!existsSync(gates)) {
    if (v.report) throw new Error('Diagnostics have not completed');
    const checks: Record<string, Checks> = {};
    for (const spec of [greedy, { id: 'ef22785e', budget: 300 }, { id: 'ef22785e', budget: 1000 }])
      assertInvariance(resolvePolicy(fixed(spec)));
    checks.teacher = diagnostics({ id: 'puct', budget: 100, work: 100 }, seen);
    for (const c of matrix) checks[c.key] = diagnostics(c.x, seen);
    atomic(gates, checks);
  }
  const checks = read(gates) as Record<string, Checks>;
  const teacher = checks.teacher!;
  if (
    !teacher.invariant ||
    teacher.tactics.both !== 128 ||
    Object.values(teacher.chains).filter(Boolean).length !== 6
  )
    throw new Error('Teacher failed tactical or invariance diagnostics');
  const schedules = [seen, unseen].flatMap(m =>
    matrix.map(c => ({ m, c, items: trials(c, m, seed, pairs, controls) })),
  );
  const pending = schedules.flatMap(x => x.items.filter(t => !collect(dir, t)));
  if (!v.report) await dispatch(dir, workers, deadline, pending, []);
  const replays: Replay[] = [];
  const contrasts: Record<string, ReturnType<typeof paired>> = {};
  const reference = new Map<string, GameResult[]>();
  const diagnosticContrasts: Record<string, ReturnType<typeof completePairs>> = {};
  const results = schedules.map(({ c, m, items }) => {
    const groups: Record<string, GameResult[]> = { self: [], baseline: [], match: [] };
    const errors: string[] = [];
    const losses: { priority: number; trial: Trial; expected: GameResult }[] = [];
    let missing = 0;
    for (const trial of items) {
      const result = collect(dir, trial);
      if (!result) {
        missing++;
        continue;
      }
      groups[trial.job.series]!.push(...result.games);
      errors.push(...result.errors);
      if (trial.job.series === 'match' && result.loss)
        losses.push({
          priority: result.loss.priority,
          trial,
          expected: result.games.find(g => g.seat === result.loss!.seat)!,
        });
    }
    const match = groups.match!,
      g = checks[c.key]!;
    const control = c.mode === 'raw' ? match : groups.baseline!;
    const assessment = assess(match, groups.self!, control, g.tactics, false);
    const key = [c.mode, c.budget, m.split].join('-');
    if (c.variant === 'A') reference.set(key, match);
    else if (match.length === 2 * pairs && reference.get(key)?.length === match.length) {
      contrasts[key] = paired(match, reference.get(key));
      if (!contrasts[key]) diagnosticContrasts[key] = completePairs(match, reference.get(key));
    }
    const worst = losses.sort((a, b) => b.priority - a.priority)[0];
    const replayFile = worst && join(dir, worst.trial.key + '.replay');
    if (worst && replayFile && !existsSync(replayFile) && !missing) replays.push(worst);
    return {
      cell: c.key,
      partition: m.split,
      paired: paired(match),
      diagnostic: match.some(g => g.score === null) ? completePairs(match) : undefined,
      ...assessment,
      status: controlStatus(assessment, g, missing, errors.length),
      errors,
      missing,
      replay: worst?.trial.key,
      oneHp: g.tactics.both,
      chains: Object.values(g.chains).filter(Boolean).length,
    };
  });
  if (!v.report) await dispatch(dir, workers, deadline, [], replays);
  const replayed = results.filter(r => {
    if (!r.replay) return false;
    const replay = join(dir, r.replay + '.replay');
    if (!existsSync(replay)) return false;
    const { digest, commands } = read(replay);
    const { games, loss } = read(join(dir, r.replay + '.json')) as Result;
    if (
      !games.some(g => g.seat === loss?.seat && g.inputDigest === digest && g.commands === commands)
    )
      throw new Error('Unmatched replay ' + r.replay);
    return true;
  }).length;
  const summary = {
    pin,
    wallSeconds: (Date.now() - read(config).started) / 1000,
    results,
    contrasts,
    diagnosticContrasts,
    replayed,
  };
  if (!v.report) atomic(join(dir, 'summary.json'), summary);
  for (const r of results)
    console.log(
      JSON.stringify([
        r.cell,
        r.partition,
        r.status,
        r.missing,
        r.main.wins,
        r.main.draws,
        r.main.losses,
        r.paired?.interval,
        r.baseline.winRate,
        r.oneHp,
        r.chains,
        r.errors.length,
      ]),
    );
  console.log(JSON.stringify({ wallSeconds: summary.wallSeconds, contrasts, replayed }));
  if (
    results.some(
      r =>
        r.errors.length ||
        r.main.finished !== r.main.games ||
        r.missing ||
        !r.controls.selfPlay ||
        !r.controls.complete,
    ) ||
    replayed < results.filter(r => r.replay).length
  )
    process.exitCode = 1;
}
if (import.meta.main) {
  if (process.argv[2] === '--worker') await worker();
  else await main();
}
