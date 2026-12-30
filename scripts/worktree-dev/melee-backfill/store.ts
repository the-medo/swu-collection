import { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { root, type Candidate } from './inventory.ts';
import { parserVersion, averageDelayMs, type Task } from './lookup.ts';

export class UsageError extends Error {}

export function privateDirectory() {
  const base = process.env.XDG_STATE_HOME || join(homedir(), '.local/state');
  const dir = resolve(base, 'swubase/melee-backfill');
  if (!isAbsolute(base) || dir.startsWith(root + sep))
    throw new UsageError('Use an absolute state directory outside the checkout.');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid!() ||
    stat.mode & 0o077 ||
    realpathSync(dir).startsWith(root + sep)
  )
    throw new UsageError(
      'The backfill directory must be private, owner-only and outside the checkout.',
    );
  return dir;
}

export type Control = {
  runId: string;
  generation: string;
  parserVersion: number;
  mode: 'inventory' | 'pilot' | 'run' | 'standings';
  pilotPassed?: boolean;
  reason: string;
  nextAt: number;
  rateLimitResponses: number;
  throttles: number;
  cleanResponses: number;
  unexpected: number;
  requests: number;
  latencyMs: number;
};

export function control(db: Database) {
  const row = db.query<{ value: string }, []>('SELECT value FROM control').get();
  if (!row) throw new UsageError('Save an inventory first.');
  return JSON.parse(row.value) as Control;
}

export function save(db: Database, state: Control) {
  db.run('INSERT OR REPLACE INTO control (id,value) VALUES(1,?)', [JSON.stringify(state)]);
}

// A separate SQLite file provides an OS-backed lock released even after SIGKILL.
// The queue is committed on each response and remains readable by status.
export async function withStore<T>(
  dir: string,
  action: 'create' | 'write' | 'read',
  f: (db: Database) => T | Promise<T>,
) {
  const path = join(dir, 'queue.sqlite');
  if (action !== 'create' && !existsSync(path))
    throw new UsageError('No saved inventory. Run inventory --save first.');
  const lock = action === 'read' ? null : new Database(join(dir, 'writer.lock'));
  try {
    try {
      lock?.run('BEGIN EXCLUSIVE');
    } catch {
      throw new UsageError('Another backfill writer is running or the lock is unavailable.');
    }
    const db = new Database(path, action === 'read' ? { readonly: true } : { create: true });
    try {
      db.run('PRAGMA busy_timeout=5000');
      if (action === 'create')
        db.exec(`
        CREATE TABLE IF NOT EXISTS control (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS items (
          event TEXT NOT NULL, deck TEXT NOT NULL, date TEXT NOT NULL,
          active INTEGER DEFAULT 1, pilot INTEGER DEFAULT 0, sample INTEGER DEFAULT 0,
          state TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, retries INTEGER DEFAULT 0,
          due INTEGER DEFAULT 0, reason TEXT, guid TEXT, username TEXT, observed INTEGER,
          sourceGeneration TEXT, sourceParser INTEGER, checked INTEGER DEFAULT 0,
          PRIMARY KEY(event,deck)
        );
        CREATE INDEX IF NOT EXISTS ready ON items(due,date,event,deck)
          WHERE active=1 AND state IN ('pending','verify');
        CREATE INDEX IF NOT EXISTS account ON items(event,guid) WHERE guid IS NOT NULL;
      `);
      return await f(db);
    } finally {
      db.close();
    }
  } finally {
    lock?.close();
  }
}

export function snapshot(db: Database, generation: string, keys: Candidate[]) {
  if (!keys.length) throw new UsageError('No candidates. Existing inventory left unchanged.');
  const last = db.query('SELECT id FROM control').get() ? control(db) : null;
  if (last?.mode === 'standings')
    throw new UsageError(
      'The standings inventory is locked. Use a new private state directory for a new snapshot.',
    );
  if (last && last.parserVersion > parserVersion)
    throw new UsageError('Use the newer parser that created this inventory.');
  if (last && !['ready', 'complete'].includes(last.reason))
    throw new UsageError(
      'The previous run was interrupted or paused. Resume it before replacing the inventory.',
    );
  db.transaction(() => {
    db.run('UPDATE items SET active=0, pilot=0');
    const insert = db.prepare(`INSERT INTO items(event,deck,date) VALUES(?,?,?)
      ON CONFLICT(event,deck) DO UPDATE SET active=1,date=excluded.date`);
    for (const row of keys) insert.run(row.event, row.deck, row.date);
    // Two selections verified separately may now overlap in the same event.
    db.run(`UPDATE items SET state='conflict',reason='duplicate-account'
      WHERE active=1 AND (event,guid) IN (
        SELECT event,guid FROM items WHERE active=1 AND guid IS NOT NULL
        GROUP BY event,guid HAVING count(*)>1
      )`);
    save(db, {
      generation,
      parserVersion,
      runId: randomUUID(),
      mode: 'inventory',
      reason: 'ready',
      nextAt: last?.nextAt ?? 0,
      rateLimitResponses: 0,
      throttles: last?.throttles ?? 0,
      cleanResponses: last?.cleanResponses ?? 0,
      unexpected: 0,
      requests: 0,
      latencyMs: 0,
    });
  })();
}

function spread<T>(values: T[], count: number) {
  return Array.from(
    { length: Math.min(count, values.length) },
    (_, i) => values[Math.floor(((i + 0.5) * values.length) / Math.min(count, values.length))]!,
  );
}

export type Start =
  | { mode: 'pilot'; size: number; checks: number; include?: string }
  | { mode: 'run' | 'resume' };

export function start(db: Database, command: Start) {
  const c = control(db);
  if (c.mode === 'standings') throw new UsageError('Use the standings workflow for this queue.');
  if (c.parserVersion > parserVersion)
    throw new UsageError('Use the newer parser that created this inventory.');
  c.parserVersion = parserVersion;
  db.transaction(() => {
    if (command.mode === 'resume') {
      if (c.mode === 'inventory' || c.reason === 'complete')
        throw new UsageError('No interrupted run to resume.');
    } else {
      if (!['ready', 'complete'].includes(c.reason))
        throw new UsageError('Resume the existing run first.');
      db.run('UPDATE items SET pilot=0, sample=0 WHERE active=1');
      if (command.mode === 'pilot') {
        const rows = db
          .query<{ deck: string }, []>(
            `SELECT deck FROM items WHERE active=1 AND state='pending' ORDER BY date,event,deck`,
          )
          .all()
          .map(row => row.deck);
        if (!rows.length) throw new UsageError('No pending pilot candidates.');
        if (command.include && !rows.includes(command.include))
          throw new UsageError('Included list is not a pending candidate.');
        const sample = spread(rows, command.size);
        if (command.include && !sample.includes(command.include)) sample[0] = command.include;
        const checks = new Set(spread(sample, command.checks));
        if (command.include && command.checks && !checks.has(command.include)) {
          checks.delete([...checks][0]!);
          checks.add(command.include);
        }
        const update = db.prepare('UPDATE items SET pilot=1,sample=? WHERE active=1 AND deck=?');
        for (const deck of sample) update.run(Number(checks.has(deck)), deck);
      }
      c.mode = command.mode;
      c.runId = randomUUID();
      c.requests = 0;
      c.rateLimitResponses = 0;
      c.latencyMs = 0;
    }
    // Grant a new failure budget only on a fresh run or a reviewed safety pause.
    // Short request caps and interruptions must not reset it.
    if (
      command.mode !== 'resume' ||
      c.reason === 'unexpected-responses' ||
      c.reason === 'repeated-transient-errors'
    )
      c.unexpected = 0;
    c.reason = 'running';
    save(db, c);
  })();
  return c;
}

export function requeue(db: Database, state: 'failed' | 'unavailable' | 'unresolved') {
  const c = control(db);
  if (c.mode === 'standings') throw new UsageError('Use the standings workflow for this queue.');
  if (c.mode === 'inventory') throw new UsageError('Start a pilot or run first.');
  const scope = c.mode === 'pilot' ? 'AND pilot=1' : '';
  return db.transaction(() => {
    // A failed profile check already has evidence. Only repeat the check.
    const updated = db.run(
      `UPDATE items SET state=CASE WHEN guid IS NULL THEN 'pending' ELSE 'verify' END,
        retries=0,due=0,reason=NULL WHERE active=1 ${scope} AND state=?`,
      [state],
    );
    if (updated.changes && c.reason === 'complete') {
      c.reason = 'requeued';
      save(db, c);
    }
    return updated.changes;
  })();
}

export function nextTask(db: Database, c: Control) {
  const pilot = c.mode === 'pilot' ? 'AND pilot=1' : '';
  return db
    .query<Task, []>(
      `SELECT event,deck,date,state,guid,username,retries,due,sample FROM items
    WHERE active=1 AND state IN ('pending','verify') ${pilot}
    ORDER BY due,date,event,deck LIMIT 1`,
    )
    .get();
}

export function status(db: Database) {
  const c = control(db);
  if (c.mode === 'standings') throw new UsageError('Use the standings workflow for this queue.');
  const scope = c.mode === 'pilot' ? 'AND pilot=1' : '';
  const counts = db
    .query<{ state: string; reason: string | null; n: number }, []>(
      `SELECT state,reason,count(*) AS n FROM items
    WHERE active=1 ${scope} GROUP BY state,reason ORDER BY state,reason`,
    )
    .all();
  const totals = db
    .query<
      { total: number; remaining: number; verified: number; checksLeft: number; accounts: number },
      []
    >(
      `
    SELECT count(*) total, sum(state IN ('pending','verify')) remaining,sum(checked) verified,
      sum(state='pending' AND sample=1) checksLeft, count(DISTINCT CASE WHEN state='confirmed' THEN guid END) accounts
    FROM items WHERE active=1 ${scope}`,
    )
    .get()!;
  const meanLatencyMs = c.requests ? Math.round(c.latencyMs / c.requests) : 0;
  const confirmed = counts.find(x => x.state === 'confirmed')?.n ?? 0;
  const completed = totals.total - totals.remaining;
  const next = nextTask(db, c);
  const delay = next ? Math.max(next.due, c.nextAt) : 0;
  return {
    ...c,
    ...totals,
    counts,
    meanLatencyMs,
    confirmed,
    successPercent: completed ? Number(((100 * confirmed) / completed).toFixed(2)) : null,
    earliestRequestAt: delay ? new Date(delay).toISOString() : null,
    estimatedSeconds: Math.ceil(
      ((totals.remaining + totals.checksLeft) * (averageDelayMs + meanLatencyMs) +
        Math.max(0, delay - Date.now())) /
        1000,
    ),
  };
}
