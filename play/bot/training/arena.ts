import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { assess } from '../eval/controls.ts';
import { scoreChains } from '../eval/chains.ts';
import { assertInvariance } from '../eval/invariance.ts';
import { readSplit, type Manifest } from '../eval/manifest.ts';
import { provenance } from '../eval/provenance.ts';
import { fixed, resolvePolicy, type Spec } from '../eval/registry.ts';
import type { PriorSource } from '../nn/guide.ts';
import { capacity, quota, sha, storage } from '../eval/storage.ts';
import { oneHp, scorePairs } from '../eval/tactics.ts';
import { replayMatch, runShard, schedule, type Job } from '../eval/worker.ts';
import type { GameResult } from '../eval/arena.ts';
import { prepareBaseline, baseline } from './baseline.ts';
import { paired, controlStatus, completePairs } from './paired.ts';
import { writeJSON as atomic } from './artifacts.ts';

type Mode = 'raw' | 'pure' | 'blend' | `alpha-${string}`;
type Model = 'A' | 'B';
type Cell = { key: string; variant: Model; mode: Mode; budget: number; x: Spec; y: Spec };
type Trial = { key: string; job: Job };
type Result = {
  games: GameResult[];
  errors: string[];
  loss?: { priority: number; seat: string };
  checksum?: string;
};
type Checks = {
  tactics: ReturnType<typeof scorePairs>;
  chains: ReturnType<typeof scoreChains>;
  invariant: boolean;
};
const greedy: Spec = { id: 'greedy', budget: 0 };
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const valid = (s: string) => /^(?!test-)[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(s);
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

function modelExport(name: string, verify: boolean) {
  if (!name || !valid(name)) throw new Error('Bad model name');
  const root = join(storage, 'models', name);
  const meta = read(join(root, 'export', 'model.json'));
  if (verify || meta.training?.validation) {
    const checkpoint = join(root, 'latest.pt');
    const model = join(root, 'export', 'fp32.onnx');
    if (
      realpathSync(checkpoint) !== checkpoint ||
      sha(readFileSync(checkpoint)) !== meta.checkpoint ||
      realpathSync(model) !== model ||
      sha(readFileSync(model)) !== meta.weights.fp32
    )
      throw new Error('Unmatched checkpoint or export');
  }
  return meta;
}

type Comparison = {
  alphas: number[];
  budgets: number[];
  priorSource: PriorSource;
  learnedOpenings: boolean;
  raw: boolean;
};

export function anchorCells(variant: Model, name: string, hash: string, comparison: Comparison) {
  const cells: Cell[] = [];
  const { priorSource, learnedOpenings } = comparison;
  if (comparison.raw) {
    const x: Spec = {
      id: 'neural',
      budget: 0,
      timed: false,
      network: { name, hash, raw: true, alpha: 1 },
    };
    cells.push({ key: variant + '-raw-0', variant, mode: 'raw', budget: 0, x, y: greedy });
  }
  for (const alpha of comparison.alphas) {
    // Keep the historical cell names for the default comparison.
    const mode: Mode =
      alpha === 1 ? 'pure' : alpha === 0.5 ? 'blend' : `alpha-${String(alpha).replace('.', 'p')}`;
    for (const budget of comparison.budgets) {
      const x: Spec = {
        id: 'neural',
        budget,
        timed: true,
        network: { name, hash, raw: false, alpha, priorSource, learnedOpenings },
      };
      const y: Spec = { id: 'ef22785e', budget, timed: true };
      cells.push({ key: [variant, mode, budget].join('-'), variant, mode, budget, x, y });
    }
  }
  return cells;
}

function cells(names: { A: string; B?: string }, comparison: Comparison) {
  const cells: Cell[] = [];
  let training: unknown;
  for (const variant of (names.B === undefined ? ['A'] : ['A', 'B']) as Model[]) {
    const name = names[variant];
    if (!name) throw new Error('Missing model name');
    const meta = modelExport(name, names.B === undefined);
    const plan = trainingPlan(meta.training ?? {});
    if (variant === 'A') training = plan;
    if (meta.variant !== variant || !meta.checkpoint || !isDeepStrictEqual(training, plan))
      throw new Error('Use trained, matched model exports');
    cells.push(...anchorCells(variant, name, meta.weights.fp32, comparison));
  }
  return cells;
}

// Equal search conditions on both seats. A smoke run only promotes within
// its own local league and uses a reproducible work budget on both sides.
function gate(candidate: string, incumbent: string, budget: number, smoke: boolean): Cell[] {
  const challenger = modelExport(candidate, true),
    prior = modelExport(incumbent, true);
  if (
    candidate === incumbent ||
    !isDeepStrictEqual(challenger.training?.initial, { name: incumbent, pin: prior.checkpoint })
  )
    throw new Error('Wrong league challenger');
  const spec = (name: string, meta: typeof challenger): Spec => {
    trainingPlan(meta.training ?? {});
    if (meta.variant !== 'A' || meta.text) throw new Error('Expected AST-only gate');
    return {
      id: 'neural',
      budget,
      ...(smoke ? { work: 32 } : { timed: true }),
      network: { name, hash: meta.weights.fp32, raw: false, alpha: 0.5, learnedOpenings: true },
    };
  };
  return [
    {
      key: 'A-gate-' + budget,
      variant: 'A',
      mode: 'blend',
      budget,
      x: spec(candidate, challenger),
      y: spec(incumbent, prior),
    },
  ];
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

// Different prior sources and openings can share a cell name. Bind every
// saved swap to both policy specifications as well as the outcomes.
export function pairChecksum(key: string, x: Spec, y: Spec, result: Result) {
  return sha(JSON.stringify([key, x, y, result.games, result.errors, result.loss]));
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
  result.checksum = pairChecksum(key, job.x, job.y, result);
  atomic(join(dir, key + '.json'), result);
  if (result.errors.length) console.error(key, result.errors);
}

function collect(dir: string, trial: Trial) {
  const { job, key } = trial;
  const path = join(dir, key + '.json');
  if (!existsSync(path)) return;
  const result: Result = read(path);
  if (
    result.checksum !== pairChecksum(key, job.x, job.y, result) ||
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
// Do not put simultaneous timed searches on SMT siblings. Respect cpusets
// and any narrower affinity chosen by the operator on a shared cloud host.
export function physicalCpus(topology: string, affinity: string, workers: number) {
  const allowed = affinity
    .trim()
    .split(',')
    .map(s => {
      if (!/^\d+(-\d+)?$/.test(s)) throw new Error('Invalid CPU affinity');
      const [a, b] = s.split('-').map(Number);
      return [a!, b ?? a!] as const;
    });
  const cores = new Set<string>();
  const cpus: number[] = [];
  for (const line of topology.split('\n')) {
    if (!/^\d+,\d+,\d+$/.test(line)) continue;
    const [cpu, socket, core] = line.split(',').map(Number);
    const id = socket + '-' + core;
    if (cores.has(id) || !allowed.some(([lo, hi]) => lo <= cpu! && cpu! <= hi)) continue;
    cores.add(id);
    cpus.push(cpu!);
    if (cpus.length === workers) break;
  }
  if (!cpus.length) throw new Error('No physical cores in arena affinity');
  return cpus;
}

function cloudCpus(workers: number) {
  const topology = execFileSync('lscpu', ['--parse=CPU,SOCKET,CORE'], { encoding: 'utf8' });
  const mask = execFileSync('taskset', ['-cp', String(process.pid)], { encoding: 'utf8' });
  return physicalCpus(topology, mask.slice(mask.lastIndexOf(':') + 1), workers);
}

export function timeoutOnly(results: (Pick<Result, 'errors' | 'games'> | undefined)[]) {
  return (
    results.some(r => r?.games.some(g => g.end === 'timeout')) &&
    results.every(
      r =>
        r &&
        !r.errors.length &&
        r.games.length === 2 &&
        r.games.every(
          g => g.end === 'timeout' || (g.score !== null && g.inputDigest && g.auditedPositions),
        ),
    )
  );
}

type Resources = { cloud: boolean; disk: number; cpus?: number[] };
type Batch = {
  dir: string;
  play: Trial[];
  verify: Replay[];
  deadline: number;
  resources: Resources;
};
async function dispatch(
  dir: string,
  workers: number,
  deadline: number,
  play: Trial[],
  replays: Replay[],
  resources: Resources,
) {
  const chunks: Batch[] = Array.from({ length: workers }, () => ({
    dir,
    play: [],
    verify: [],
    deadline,
    resources,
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
        String(resources.cpus?.[cpu] ?? cpu),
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
  const { dir, play, verify: replays, deadline, resources }: Batch = await Bun.stdin.json();
  const limit = quota(resources.cloud, resources.disk);
  const base = join(storage, 'arena');
  if (
    !dir.startsWith(base + '/') ||
    realpathSync(dir) !== dir ||
    !valid(dir.slice(base.length + 1))
  )
    throw new Error('Invalid arena directory');
  for (const [i, t] of play.entries()) {
    if (Date.now() > deadline) break;
    if (i % 50 === 0) capacity(300_000_000, storage, limit);
    runOne(dir, t);
  }
  for (const r of replays) {
    if (Date.now() > deadline) break;
    verify(dir, r);
  }
}
function numbers(flag: string, list: string, valid: (x: number) => boolean) {
  const values = list
    .split(',')
    .map(s => (/^(?:\d+\.?\d*|\.\d+)$/.test(s.trim()) ? Number(s) : NaN));
  if (!values.every(valid) || new Set(values).size !== values.length)
    throw new Error('Invalid or duplicate --' + flag);
  return values;
}

export function arenaOptions(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      run: { type: 'string' },
      a: { type: 'string' },
      b: { type: 'string' },
      'a-only': { type: 'boolean' },
      alphas: { type: 'string' },
      budgets: { type: 'string' },
      'prior-source': { type: 'string' },
      'learned-openings': { type: 'boolean' },
      'search-only': { type: 'boolean' },
      'gate-against': { type: 'string' },
      'gate-ms': { type: 'string', default: '300' },
      smoke: { type: 'boolean' },
      cloud: { type: 'boolean' },
      'disk-gb': { type: 'string', default: '40' },
      seed: { type: 'string', default: '78133' },
      workers: { type: 'string', default: '6' },
      pairs: { type: 'string', default: '146' },
      controls: { type: 'string', default: '12' },
      resume: { type: 'boolean' },
      'retry-timeouts': { type: 'boolean' },
      report: { type: 'boolean' },
      'stop-at': { type: 'string' },
    },
  });
  const seed = Number(v.seed),
    workers = Number(v.workers),
    pairs = Number(v.pairs),
    controls = Number(v.controls);
  const deadline = v['stop-at'] ? Date.parse(v['stop-at']) : Number.MAX_SAFE_INTEGER;
  const resources: Resources = { cloud: !!v.cloud, disk: Number(v['disk-gb']) };
  const incumbent = v['gate-against'],
    ms = Number(v['gate-ms']);
  if (
    !v.run ||
    !v.a ||
    (incumbent !== undefined &&
      (!incumbent || !v['a-only'] || pairs < 12 || ![300, 1000].includes(ms))) ||
    (v.smoke && (!incumbent || v.cloud)) ||
    (v['retry-timeouts'] && (!v.resume || v.report || !v.cloud)) ||
    (v['a-only'] ? v.b !== undefined : !v.b) ||
    !valid(v.run) ||
    ![seed, workers, pairs, controls, deadline].every(Number.isSafeInteger) ||
    workers < 1 ||
    workers > (resources.cloud ? 256 : 8) ||
    pairs < 1 ||
    pairs > 146 ||
    controls < 12 ||
    controls > 146
  )
    throw new Error('Expected run name, A, either --b or --a-only, and valid arena limits');
  if (
    incumbent &&
    (v.alphas !== undefined ||
      v.budgets !== undefined ||
      v['prior-source'] !== undefined ||
      v['learned-openings'] ||
      v['search-only'])
  )
    throw new Error('Anchor options cannot change a promotion gate');
  const priorSource = v['prior-source'] ?? 'neural';
  if (priorSource !== 'neural' && priorSource !== 'heuristic')
    throw new Error('Expected --prior-source neural or heuristic');
  const comparison: Comparison = {
    alphas: numbers('alphas', v.alphas ?? '1,0.5', n => n >= 0 && n <= 1),
    budgets: numbers('budgets', v.budgets ?? '300,1000', n => n === 300 || n === 1000),
    priorSource,
    learnedOpenings: !!v['learned-openings'],
    raw: !v['search-only'],
  };
  return {
    v: { ...v, run: v.run, a: v.a },
    seed,
    workers,
    pairs,
    controls,
    deadline,
    resources,
    incumbent,
    ms,
    comparison,
  };
}

async function main() {
  const { v, seed, workers, pairs, controls, deadline, resources, incumbent, ms, comparison } =
    arenaOptions(process.argv.slice(2));
  if (v.cloud && !v.report) resources.cpus = cloudCpus(workers);
  const concurrency = resources.cpus?.length ?? workers;
  capacity(800_000_000, storage, quota(resources.cloud, resources.disk));
  const runs = join(storage, 'arena'),
    dir = join(runs, v.run);
  if (!v.report) {
    directory(runs);
    directory(dir);
  } else if (realpathSync(dir) !== dir) throw new Error('Invalid arena directory');
  const matrix = incumbent
    ? gate(v.a, incumbent, v.smoke ? 100 : ms, !!v.smoke)
    : cells({ A: v.a, B: v.b }, comparison);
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
    atomic(config, { info, pin, started: Date.now(), src, cpus: resources.cpus });
  }
  const gates = join(dir, 'gates.json');
  if (!existsSync(gates)) {
    if (v.report) throw new Error('Diagnostics have not completed');
    const checks: Record<string, Checks> = {};
    for (const spec of [greedy, { id: 'ef22785e', budget: 300 }, { id: 'ef22785e', budget: 1000 }])
      assertInvariance(resolvePolicy(fixed(spec)));
    checks.teacher = diagnostics({ id: 'puct', budget: 100, work: 100 }, seen);
    if (incumbent) assertInvariance(resolvePolicy(fixed(matrix[0]!.y)));
    for (const c of matrix) checks[c.key] = diagnostics(c.x, seen);
    atomic(gates, incumbent ? { checks, checksum: sha(JSON.stringify([pin, checks])) } : checks);
  }
  const savedGates = read(gates);
  if (incumbent && savedGates.checksum !== sha(JSON.stringify([pin, savedGates.checks])))
    throw new Error('Changed gate diagnostics');
  const checks = (incumbent ? savedGates.checks : savedGates) as Record<string, Checks>;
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
  // An infrastructure timeout invalidates the entire arena. Never reroll
  // individual losses, cutoffs, engine errors, missing evidence or a clean gate.
  if (v['retry-timeouts']) {
    const archive = dir + '.timed-out';
    const results = schedules.flatMap(x => x.items.map(t => collect(dir, t)));
    if (existsSync(archive) || !timeoutOnly(results))
      throw new Error('Expected a first, complete arena with only timeout failures');
    renameSync(dir, archive);
    directory(dir);
    atomic(config, { info, pin, started: Date.now(), src, cpus: resources.cpus, retry: 'timeout' });
    atomic(gates, savedGates);
  }
  const pending = schedules.flatMap(x => x.items.filter(t => !collect(dir, t)));
  if (!v.report) await dispatch(dir, concurrency, deadline, pending, [], resources);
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
      if (incumbent && result.games.some(g => !g.inputDigest || !g.auditedPositions))
        throw new Error('Missing audited game evidence');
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
      network: c.x.network,
      partition: m.split,
      paired: paired(match),
      diagnostic: match.some(g => g.score === null) ? completePairs(match) : undefined,
      ...assessment,
      status: controlStatus(assessment, g, missing, errors.length),
      errors,
      missing,
      replay: worst?.trial.key,
      oneHp: g.tactics.both,
      invariant: g.invariant,
      chains: Object.values(g.chains).filter(Boolean).length,
    };
  });
  if (!v.report) await dispatch(dir, concurrency, deadline, [], replays, resources);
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
  else if (incumbent) {
    const saved = read(join(dir, 'summary.json'));
    if (
      saved.pin !== pin ||
      !isDeepStrictEqual(saved.results, JSON.parse(JSON.stringify(results))) ||
      saved.replayed !== replayed
    )
      throw new Error('Gate summary no longer matches the paired evidence');
  }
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
