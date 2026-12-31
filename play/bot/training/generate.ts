import { parseArgs, isDeepStrictEqual } from 'node:util';
import { join, basename as leaf } from 'node:path';
import {
  mkdirSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { bundledCatalog } from '../../cards/catalog.ts';
import { parseVersion } from '../../engine/release.ts';
import { precompute } from '../nn/card-features.ts';
import { capacity, quota, sha, storage } from '../eval/storage.ts';
import { provenance } from '../eval/provenance.ts';
import { loadText } from '../nn/text.ts';
import layout from '../nn/layout.json';
import { expertSchedule, schedule, splits, type Partition, type Pairing } from './mix.ts';
import { prepareBaseline } from './baseline.ts';
import { leagueClient, leagueSchema, opponentFor, type League } from './league.ts';
import { trajectory, trajectoryVersion } from './trajectory.ts';
import { durable, writeJSON } from './artifacts.ts';

const LIMIT = 256 * 1024 * 1024;
type Chunk = { part: Partition; start: number; jobs: Pairing[] };
type RecordFile = {
  file: string;
  part: Partition;
  start: number;
  games: number;
  rows: number;
  counts: Record<string, number>;
  bytes: number;
  sha256: string;
  audited: number;
  plan: string;
  worker: number;
  seconds: number;
};
type Request = {
  dir: string;
  end: number;
  plan: string;
  held: string[];
  chunks: Chunk[];
  workers: number;
  worker: number;
  text: string | null;
  cloud: boolean;
  disk: number;
  expert?: { seed: number; port: number; league: League };
};

function directory(path: string) {
  mkdirSync(path, { recursive: true });
  if (realpathSync(path) !== path) throw new Error('Artifact path must be local and unlinked');
}

function readJSON(file: string) {
  if (realpathSync(file) !== file) throw new Error('Refusing linked metadata');
  return JSON.parse(readFileSync(file, 'utf8'));
}
const basename = (index: number) => 'chunk-' + String(index).padStart(7, '0');
export function committed(
  dir: string,
  chunk: Chunk,
  plan: string | ReadonlySet<string>,
): RecordFile[] {
  const allowed = typeof plan === 'string' ? new Set([plan]) : plan;
  const records: RecordFile[] = [];
  const folder = join(dir, chunk.part);
  let start = chunk.start;
  while (start < chunk.start + chunk.jobs.length) {
    const base = basename(start),
      path = join(folder, base + '.json');
    if (!existsSync(path)) break;
    const r: RecordFile = readJSON(path);
    if (
      r.part !== chunk.part ||
      !allowed.has(r.plan) ||
      r.file !== base + '.swg' ||
      r.start !== start ||
      !Number.isSafeInteger(r.games) ||
      r.games < 1 ||
      start + r.games > chunk.start + chunk.jobs.length
    )
      throw new Error('Invalid shard manifest ' + path);
    const file = join(folder, r.file);
    // A missing file was never committed. A present but changed file is corruption.
    if (!existsSync(file)) break;
    if (realpathSync(file) !== file) throw new Error('Linked shard');
    const data = readFileSync(file);
    if (r.bytes !== data.length || sha(data) !== r.sha256) throw new Error('Corrupt shard ' + file);
    records.push(r);
    start += r.games;
  }
  return records;
}

async function produce(request: Request) {
  const { dir, end, chunks, worker, workers, plan } = request,
    held = new Set(request.held);
  if (
    realpathSync(dir) !== dir ||
    dir !== join(storage, 'shards', leaf(dir)) ||
    !Number.isInteger(workers) ||
    workers < 1 ||
    workers > (request.cloud ? 256 : 8) ||
    !Number.isInteger(worker) ||
    worker < 0 ||
    worker >= workers ||
    chunks.some(
      c => !splits.includes(c.part) || c.jobs.length > 100 || !Number.isSafeInteger(c.start),
    )
  )
    throw new Error('Bad actor request');
  const lockPath = join(dir, 'actor.lock');
  const writer = readJSON(lockPath);
  if (
    writer.pid !== process.ppid ||
    writer.host !== hostname() ||
    readJSON(join(dir, 'run.json')).plan !== plan
  )
    throw new Error('Stale actor request');
  const text = request.text ? loadText() : undefined;
  if ((text?.hash ?? null) !== request.text) throw new Error('Mismatched actor cache');
  precompute(bundledCatalog.data.cards);
  const limit = quota(request.cloud, request.disk);
  const client =
    request.expert && leagueClient(request.expert.league, request.expert.seed, request.expert.port);
  const stop = () =>
    Date.now() >= end || existsSync(join(dir, 'STOP')) || process.ppid !== writer.pid;
  try {
    for (const chunk of chunks) {
      if (stop()) break;
      const startTime = Date.now(),
        out: Buffer[] = [],
        counts: Record<string, number> = {};
      const { start, part, jobs } = chunk;
      let rows = 0,
        audited = 0,
        bytes = 0;
      capacity(workers * (LIMIT + 16384), storage, limit);
      try {
        for (const job of jobs) {
          if (stop()) break;
          let game;
          try {
            game = trajectory(job, {
              part,
              held,
              ms: client ? 300 : 100,
              text,
              expert: client?.game(job.index),
            });
          } catch (error) {
            writeJSON(join(dir, 'failure-' + part + '-' + job.index + '.json'), {
              plan,
              part,
              index: job.index,
              seed: job.seed,
              error: String(error).slice(0, 512),
            });
            throw error;
          }
          if (bytes + game.bytes.length > LIMIT) throw new Error('Shard too large');
          out.push(game.bytes);
          bytes += game.bytes.length;
          rows += game.rows;
          audited += game.audited;
          for (const [k, v] of Object.entries(game.counts)) counts[k] = (counts[k] ?? 0) + v;
        }
      } finally {
        if (out.length) {
          // One compressed chunk only. The commit marker is written last.
          // An orphaned data file is safe to replace on a later resume.
          capacity(workers * (LIMIT + 16384), storage, limit);
          const dirPart = join(dir, part),
            base = basename(start);
          if (process.ppid !== writer.pid || readJSON(lockPath).pid !== writer.pid)
            throw new Error('Writer stopped');
          const data = Buffer.concat(out);
          const summary: RecordFile = {
            file: base + '.swg',
            part,
            start,
            games: out.length,
            rows,
            counts,
            bytes,
            sha256: sha(data),
            audited,
            plan,
            worker,
            seconds: (Date.now() - startTime) / 1000,
          };
          durable(join(dirPart, summary.file), data);
          writeJSON(join(dirPart, base + '.json'), summary);
          console.log(
            JSON.stringify({
              part,
              worker,
              start,
              games: out.length,
              rows,
              bytes,
              seconds: summary.seconds,
            }),
          );
        }
      }
    }
  } finally {
    await client?.close();
  }
}

export function lock(dir: string) {
  const path = join(dir, 'actor.lock');
  if (existsSync(path)) {
    const previous = readJSON(path);
    if (previous.host !== hostname() || !Number.isSafeInteger(previous.pid) || previous.pid < 1)
      throw new Error('Unknown writer');
    try {
      process.kill(previous.pid, 0);
      throw new Error('Another actor is running');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e;
    }
    unlinkSync(path);
  }
  writeFileSync(path, JSON.stringify({ host: hostname(), pid: process.pid }), {
    flag: 'wx',
    mode: 0o600,
  });
  return () => unlinkSync(path);
}

function checkPlan(previous: { plan: string; info: unknown }, plan: string, info: unknown) {
  if (previous.plan !== plan || !isDeepStrictEqual(previous.info, info))
    throw new Error('Cannot resume a different data schedule or actor source');
}

export function sameSchedule(a: Record<string, unknown>, b: Record<string, unknown>) {
  const versionOf = (info: Record<string, unknown>) => {
    const engine = (info.versions as Record<string, unknown> | undefined)?.engine;
    if (typeof engine !== 'string') return null;
    try {
      return parseVersion(engine);
    } catch {
      return null;
    }
  };
  const va = versionOf(a),
    vb = versionOf(b);
  if (!va || !vb || va[0] !== vb[0] || va[1] !== vb[1] || vb[2] < va[2]) return false;
  const normalize = (info: Record<string, unknown>) => {
    const { actorHash: _actor, versions, ...rest } = info;
    const pinnedVersions =
      versions && typeof versions === 'object'
        ? Object.fromEntries(Object.entries(versions).filter(([k]) => k !== 'engine'))
        : versions;
    return { ...rest, versions: pinnedVersions };
  };
  return isDeepStrictEqual(normalize(a), normalize(b));
}

// Do this before removing STOP. An expired resume must never erase a failure.
export function checkResume(
  previous: { plan: string; info: unknown; deadline: number },
  plan: string,
  info: unknown,
  now: number,
) {
  checkPlan(previous, plan, info);
  if (!Number.isSafeInteger(previous.deadline) || now >= previous.deadline - 30_000)
    throw new Error('Original actor deadline has expired');
}

type Failure = { part: Partition; index: number; seed: number; plan: string; error: string };
export function partitionChunks(chunks: Chunk[], quarantine: number[]) {
  const result: Chunk[] = [];
  const excluded = new Set(quarantine);
  for (const c of chunks) {
    if (c.part !== 'train') {
      result.push(c);
      continue;
    }
    let start = 0;
    for (let i = 0; i <= c.jobs.length; i++) {
      if (i < c.jobs.length && !excluded.has(c.jobs[i]!.index)) continue;
      if (i > start) result.push({ ...c, start: c.start + start, jobs: c.jobs.slice(start, i) });
      start = i + 1;
    }
  }
  return result;
}

async function run() {
  const { values: v } = parseArgs({
    options: {
      run: { type: 'string' },
      workers: { type: 'string', default: '8' },
      minutes: { type: 'string', default: '120' },
      seed: { type: 'string', default: '45231' },
      train: { type: 'string', default: '3840' },
      validation: { type: 'string', default: '128' },
      chunk: { type: 'string', default: '64' },
      resume: { type: 'boolean' },
      'allow-source-fix': { type: 'boolean' },
      'exclude-failed': { type: 'string' },
      'ast-only': { type: 'boolean' },
      'plan-only': { type: 'boolean' },
      league: { type: 'string' },
      port: { type: 'string' },
      cloud: { type: 'boolean' },
      smoke: { type: 'boolean' },
      'disk-gb': { type: 'string', default: '40' },
    },
  });
  const league = v.league === undefined ? undefined : leagueSchema.parse(JSON.parse(v.league));
  const cloud = !!v.cloud,
    disk = Number(v['disk-gb']),
    limit = quota(cloud, disk);
  const portText = v.port ?? '';
  const ports = /^\d+(,\d+)*$/.test(portText) ? portText.split(',').map(Number) : [];
  const train = Number(v.train),
    validation = league ? 0 : Number(v.validation),
    seed = Number(v.seed),
    workers = Number(v.workers),
    chunk = v.smoke ? Math.ceil(train / workers) : Number(v.chunk),
    minutes = Number(v.minutes);
  if (
    (league &&
      (!v['ast-only'] ||
        v['exclude-failed'] !== undefined ||
        (v['plan-only'] ? v.port !== undefined && !ports.length : !ports.length) ||
        ports.length > workers ||
        new Set(ports).size !== ports.length ||
        ports.some(p => !Number.isSafeInteger(p) || p < 1 || p > 65535))) ||
    (v['allow-source-fix'] && (!v.resume || !league || !cloud)) ||
    (v.smoke && (!league || cloud || train > 30)) ||
    (v['exclude-failed'] !== undefined &&
      (!v.resume || !/^\d+(,\d+)*$/.test(v['exclude-failed']))) ||
    ![train, validation, seed, workers, chunk, minutes].every(Number.isSafeInteger) ||
    chunk < (v.smoke ? 1 : 50) ||
    chunk > 100 ||
    workers < 1 ||
    workers > (cloud ? 256 : 8) ||
    minutes < 1 ||
    minutes > (cloud ? 10080 : 120) ||
    seed < 0 ||
    seed > 2 ** 32 - 1 ||
    !v.run ||
    v.run.startsWith('test-') ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(v.run)
  )
    throw new Error('Invalid actor options');
  const started = Date.now();
  capacity(workers * (LIMIT + 16384), storage, limit);
  const root = join(storage, 'shards');
  directory(root);
  const dir = join(root, v.run);
  const { jobs, held, audit } = league
    ? expertSchedule(seed, train)
    : schedule(seed, train, validation);
  const parts: readonly Partition[] = league ? ['train'] : splits;
  const text = v['ast-only'] ? null : loadText().hash;
  // The source pin covers the engine, cards, host, adapter, belief model,
  // redaction and all bot modules. A git commit alone misses local edits.
  const source = provenance();
  const actorHash = source.source;
  const chunks: Chunk[] = [];
  for (const part of [...splits.slice(1), 'train' as const]) {
    for (let start = 0; start < jobs[part].length; start += chunk)
      chunks.push({ part, start, jobs: jobs[part].slice(start, start + chunk) });
  }
  const info = {
    version: trajectoryVersion,
    layout,
    teacher: league ? 'expert-v1' : 'puct-step0',
    budgetMs: league ? null : 100,
    ...(league
      ? {
          league,
          opponents: sha(
            JSON.stringify(
              jobs.train.map(job => {
                const { seat, pool, name, pin } = opponentFor(league, seed, job.index);
                return [seat, pool, name, pin];
              }),
            ),
          ),
        }
      : {}),
    seed,
    train,
    validation,
    chunk,
    text,
    audit,
    actorHash,
    versions: source.versions,
    plans: chunks.map(c => [c.part, c.start, c.jobs.length]),
  };
  const plan = sha(JSON.stringify(info));
  if (v['plan-only']) return console.log(JSON.stringify({ plan, info }));
  directory(dir);
  if (league) prepareBaseline();
  for (const part of parts) directory(join(dir, part));
  const unlock = lock(dir);
  try {
    const path = join(dir, 'run.json');
    if (existsSync(path) !== !!v.resume)
      throw new Error('Specify --resume only for an existing run');
    const previous = v.resume ? readJSON(path) : undefined;
    // A generation must finish in full. An explicit resume can renew its
    // worker lease, never a partial-cohort distillation deadline.
    const continuing = previous && league && cloud;
    const allowFix = !!v['allow-source-fix'];
    const priorPlansRaw: unknown = previous?.previousPlans;
    if (
      priorPlansRaw !== undefined &&
      (!Array.isArray(priorPlansRaw) ||
        priorPlansRaw.some(p => typeof p !== 'string' || !p) ||
        new Set(priorPlansRaw).size !== priorPlansRaw.length)
    )
      throw new Error('Invalid previousPlans metadata');
    const priorPlans = (priorPlansRaw as string[] | undefined) ?? [];
    if (priorPlans.length && !(league && cloud))
      throw new Error('previousPlans is only valid for cloud expert runs');
    const sourceChanged = !!previous && previous.plan !== plan;
    const verifyResume = () => {
      if (continuing && allowFix) {
        if (!sameSchedule(previous.info, info))
          throw new Error('Cannot resume a different data schedule across a source fix');
        if (sourceChanged && priorPlans.includes(plan))
          throw new Error('Cannot revert to an earlier actor plan');
      } else if (continuing) checkPlan(previous, plan, info);
      else if (previous) checkResume(previous, plan, info, Date.now());
    };
    verifyResume();
    const previousPlans = sourceChanged ? [...priorPlans, previous.plan] : priorPlans;
    const sourceHistory = sourceChanged
      ? [
          ...(Array.isArray(previous.sourceHistory) ? previous.sourceHistory : []),
          {
            plan: previous.plan,
            actorHash: previous.info.actorHash,
            engine: previous.info.versions?.engine ?? null,
            replacedAt: started,
          },
        ]
      : previous?.sourceHistory;
    const meta = previous
      ? sourceChanged
        ? {
            ...previous,
            plan,
            info,
            source,
            previousPlans,
            sourceHistory,
          }
        : previous
      : {
          plan,
          info,
          started,
          source,
          deadline: started + minutes * 60_000,
        };
    const acceptedPlans = new Set<string>([plan, ...previousPlans]);
    if (!previous || sourceChanged) writeJSON(path, meta);
    const end = (continuing ? started + minutes * 60_000 : meta.deadline) - 30_000;
    const requests = Array.from(
      { length: workers },
      (_, worker): Request => ({
        dir,
        plan,
        held,
        worker,
        workers,
        chunks: [],
        end,
        text,
        cloud,
        disk,
        expert: league ? { seed, port: ports[worker % ports.length]!, league } : undefined,
      }),
    );
    const stop = join(dir, 'STOP');
    const readFailures = () => {
      const rows = readdirSync(dir)
        .filter(name => /^failure-[a-z-]+-\d+\.json$/.test(name))
        .map(f => readJSON(join(dir, f)) as Failure);
      if (rows.some(f => !acceptedPlans.has(f.plan) || jobs[f.part][f.index]?.seed !== f.seed))
        throw new Error('Mismatched failed trajectory');
      return rows;
    };
    const previousFailures = readFailures();
    const excluded = v['exclude-failed']?.split(',').map(Number) ?? [];
    const exclusionFile = join(dir, 'excluded.json');
    const priorExclusions: number[] = existsSync(exclusionFile) ? readJSON(exclusionFile) : [];
    if (
      new Set(excluded).size !== excluded.length ||
      priorExclusions.some(i => !excluded.includes(i)) ||
      excluded.some(i => !previousFailures.some(f => f.part === 'train' && f.index === i))
    )
      throw new Error(
        'Only previously recorded failed training indices may be excluded. Retain all earlier exclusions.',
      );
    if (excluded.some(i => existsSync(join(dir, 'train', basename(i) + '.json'))))
      throw new Error('Cannot exclude a committed index');
    const segments = partitionChunks(chunks, excluded);
    let next = 0;
    for (const c of segments) {
      const done = committed(dir, c, acceptedPlans).reduce((sum, f) => sum + f.games, 0);
      if (done === c.jobs.length) continue;
      requests[next++ % workers]!.chunks.push({
        ...c,
        start: c.start + done,
        jobs: c.jobs.slice(done),
      });
    }
    if (excluded.length) writeJSON(exclusionFile, excluded);
    if (existsSync(stop)) {
      verifyResume();
      unlinkSync(stop);
    }
    const tasks = requests
      .filter(r => r.chunks.length)
      .map(async r => {
        const proc = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, '--worker'], {
          stdin: Buffer.from(JSON.stringify(r)),
          stdout: 'inherit',
          stderr: 'inherit',
        });
        const code = await proc.exited;
        if (code !== 0) {
          durable(stop, 'Worker failure ' + r.worker);
          throw new Error('Failed actor ' + r.worker);
        }
      });
    const results = await Promise.allSettled(tasks);
    const failed = results.find(r => r.status === 'rejected');
    const failures = readFailures();
    let unresolved = 0;
    for (const part of parts) {
      const shards = segments
        .filter(c => c.part === part)
        .flatMap(c => committed(dir, c, acceptedPlans));
      const counts: Record<string, number> = {};
      for (const f of shards)
        for (const [k, v] of Object.entries(f.counts)) counts[k] = (counts[k] ?? 0) + v;
      const quarantine = failures.filter(
        f => f.part === part && part === 'train' && excluded.includes(f.index),
      );
      const pending = failures.filter(
        f =>
          f.part === part &&
          !quarantine.includes(f) &&
          !shards.some(s => s.start <= f.index && f.index < s.start + s.games),
      );
      unresolved += pending.length;
      const manifest = {
        part,
        pending,
        quarantine,
        failed: !!failed,
        timeLimited: !failed && !existsSync(stop) && Date.now() >= end,
        plan,
        layout,
        text,
        counts,
        games: shards.reduce((n, f) => n + f.games, 0),
        target: jobs[part].length,
        rows: shards.reduce((n, f) => n + f.rows, 0),
        audited: shards.reduce((n, f) => n + f.audited, 0),
        bytes: shards.reduce((n, f) => n + f.bytes, 0),
      };
      writeJSON(join(dir, part, 'manifest.json'), { ...manifest, shards });
      if (league && !failed && manifest.games !== manifest.target)
        throw new Error('Expert generation incomplete. Resume from committed chunks');
      console.log(
        JSON.stringify({
          ...manifest,
          wallSeconds: (Date.now() - meta.started) / 1000,
          shards: shards.length,
        }),
      );
    }
    if (failed) throw failed.reason;
    if (unresolved) throw new Error('Unresolved training game failures');
  } finally {
    unlock();
  }
}

if (import.meta.main) {
  if (process.argv[2] === '--worker') await produce(await Bun.stdin.json());
  else await run();
}
