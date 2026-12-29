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
import { precompute } from '../nn/card-features.ts';
import { capacity, sha, storage } from '../eval/storage.ts';
import { provenance } from '../eval/provenance.ts';
import { loadText } from '../nn/text.ts';
import layout from '../nn/layout.json';
import { schedule, splits, type Partition, type Pairing } from './mix.ts';
import { trajectory } from './trajectory.ts';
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
export function committed(dir: string, chunk: Chunk, plan: string): RecordFile[] {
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
      r.plan !== plan ||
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

function produce(request: Request) {
  const { dir, end, chunks, worker, workers, plan } = request,
    held = new Set(request.held);
  if (
    realpathSync(dir) !== dir ||
    dir !== join(storage, 'shards', leaf(dir)) ||
    !Number.isInteger(workers) ||
    workers < 1 ||
    workers > 8 ||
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
  const stop = () =>
    Date.now() >= end || existsSync(join(dir, 'STOP')) || process.ppid !== writer.pid;
  for (const chunk of chunks) {
    if (stop()) break;
    const startTime = Date.now(),
      out: Buffer[] = [],
      counts: Record<string, number> = {};
    const { start, part, jobs } = chunk;
    let rows = 0,
      audited = 0,
      bytes = 0;
    capacity(workers * (LIMIT + 16384));
    try {
      for (const job of jobs) {
        if (stop()) break;
        let game;
        try {
          game = trajectory(job, { part, held, ms: 100, text });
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
        capacity(workers * (LIMIT + 16384));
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

// Do this before removing STOP. An expired resume must never erase a failure.
export function checkResume(
  previous: { plan: string; info: unknown; deadline: number },
  plan: string,
  info: unknown,
  now: number,
) {
  if (previous.plan !== plan || !isDeepStrictEqual(previous.info, info))
    throw new Error('Cannot resume a different data schedule or actor source');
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
      'exclude-failed': { type: 'string' },
      'ast-only': { type: 'boolean' },
      'plan-only': { type: 'boolean' },
    },
  });
  const train = Number(v.train),
    validation = Number(v.validation),
    chunk = Number(v.chunk),
    seed = Number(v.seed),
    workers = Number(v.workers),
    minutes = Number(v.minutes);
  if (
    (v['exclude-failed'] !== undefined &&
      (!v.resume || !/^\d+(,\d+)*$/.test(v['exclude-failed']))) ||
    ![train, validation, seed, workers, chunk, minutes].every(Number.isSafeInteger) ||
    chunk < 50 ||
    chunk > 100 ||
    workers < 1 ||
    workers > 8 ||
    minutes < 1 ||
    minutes > 120 ||
    seed < 0 ||
    seed > 2 ** 32 - 1 ||
    !v.run ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(v.run)
  )
    throw new Error('Invalid actor options');
  const started = Date.now();
  capacity(workers * (LIMIT + 16384));
  const root = join(storage, 'shards');
  directory(root);
  const dir = join(root, v.run);
  const { jobs, held, audit } = schedule(seed, train, validation);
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
    version: 1,
    layout,
    teacher: 'puct-step0',
    budgetMs: 100,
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
  for (const part of splits) directory(join(dir, part));
  const unlock = lock(dir);
  try {
    const path = join(dir, 'run.json');
    if (existsSync(path) !== !!v.resume)
      throw new Error('Specify --resume only for an existing run');
    const previous = v.resume ? readJSON(path) : undefined;
    if (previous) checkResume(previous, plan, info, Date.now());
    const meta = previous ?? {
      plan,
      info,
      started,
      source,
      deadline: started + minutes * 60_000,
    };
    if (!previous) writeJSON(path, meta);
    const end = meta.deadline - 30_000;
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
      }),
    );
    const stop = join(dir, 'STOP');
    const readFailures = () => {
      const rows = readdirSync(dir)
        .filter(name => /^failure-[a-z-]+-\d+\.json$/.test(name))
        .map(f => readJSON(join(dir, f)) as Failure);
      if (rows.some(f => f.plan !== plan || jobs[f.part][f.index]?.seed !== f.seed))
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
      const done = committed(dir, c, plan).reduce((sum, f) => sum + f.games, 0);
      if (done === c.jobs.length) continue;
      requests[next++ % workers]!.chunks.push({
        ...c,
        start: c.start + done,
        jobs: c.jobs.slice(done),
      });
    }
    if (excluded.length) writeJSON(exclusionFile, excluded);
    if (existsSync(stop)) {
      if (previous) checkResume(previous, plan, info, Date.now());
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
    for (const part of splits) {
      const shards = segments.filter(c => c.part === part).flatMap(c => committed(dir, c, plan));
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
  if (process.argv[2] === '--worker') produce(await Bun.stdin.json());
  else await run();
}
