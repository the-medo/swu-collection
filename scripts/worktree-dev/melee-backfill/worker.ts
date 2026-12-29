import type { Database } from 'bun:sqlite';
import {
  lookup,
  timeoutMs,
  minimumDelayMs,
  maximumDelayMs,
  type RequestPage,
  type Result,
  type Task,
} from './lookup.ts';
import { nextTask, save, start, type Control, type Start } from './store.ts';

export type Runtime = {
  request: RequestPage;
  now: () => number;
  random: () => number;
  wait: (ms: number) => Promise<void>;
  stopping: () => boolean;
};

function record(db: Database, c: Control, task: Task, result: Result, now: number, jitter: number) {
  let state: string = task.state;
  let reason: string | null = result.kind === 'success' ? null : result.reason;
  let due = 0;
  let retries = task.retries;
  let checked = 0;
  switch (result.kind) {
    case 'success': {
      if (task.state === 'pending') {
        db.run(
          `UPDATE items SET guid=?,username=?,observed=?,sourceGeneration=?,sourceParser=? WHERE event=? AND deck=?`,
          [result.guid, result.username, now, c.generation, c.parserVersion, task.event, task.deck],
        );
        const duplicate = db
          .query('SELECT 1 FROM items WHERE active=1 AND event=? AND guid=? AND deck<>? LIMIT 1')
          .get(task.event, result.guid, task.deck);
        if (duplicate) {
          state = 'conflict';
          reason = 'duplicate-account';
          c.reason = reason;
          db.run(
            "UPDATE items SET state='conflict',reason=? WHERE active=1 AND event=? AND guid=?",
            [reason, task.event, result.guid],
          );
          break;
        }
      } else checked = 1;
      state = task.sample && !checked ? 'verify' : 'confirmed';
      retries = 0;
      break;
    }
    case 'throttled':
      break;
    case 'blocked':
    case 'layout':
      // Stop globally, but never automatically retry an inaccessible page.
      state = 'unresolved';
      c.reason = reason!;
      break;
    case 'conflict':
      state = 'conflict';
      c.reason = reason!;
      break;
    case 'unavailable':
      state = 'unavailable';
      break;
    case 'unexpected':
      state = 'unresolved';
      break;
    case 'transient':
      if (retries >= 3) state = 'failed';
      else {
        due = now + 10_000 * 2 ** retries + jitter;
        retries++;
      }
      break;
  }
  if (task.state === 'verify' && reason && !reason.startsWith('profile-'))
    reason = 'profile-' + reason;
  db.run('UPDATE items SET state=?,reason=?,retries=?,due=?,checked=? WHERE event=? AND deck=?', [
    state,
    reason,
    retries,
    due,
    checked,
    task.event,
    task.deck,
  ]);
}

export async function collect(db: Database, command: Start, limit: number, runtime: Runtime) {
  const c = start(db, command);
  const initial = c.requests;
  while (c.reason === 'running') {
    const task = nextTask(db, c);
    if (!task) {
      c.reason = 'complete';
      break;
    }
    if (runtime.stopping()) {
      c.reason = 'interrupted';
      break;
    }
    if (c.requests - initial >= limit) {
      c.reason = 'request-limit';
      break;
    }
    if (!(await waitForSlot(c, runtime, task.due))) {
      c.reason = 'interrupted';
      break;
    }
    await perform(
      db,
      c,
      runtime,
      () =>
        db.run('UPDATE items SET attempts=attempts+1 WHERE event=? AND deck=?', [
          task.event,
          task.deck,
        ]),
      () => lookup(task, runtime.request, runtime.now),
      (result, now, jitter) => record(db, c, task, result, now, jitter),
    );
  }
  save(db, c);
  return c;
}

export async function waitForSlot(c: Control, runtime: Runtime, due = 0) {
  while (!runtime.stopping()) {
    const delay = Math.max(c.nextAt, due) - runtime.now();
    if (delay <= 0) return true;
    await runtime.wait(Math.min(delay, 1000));
  }
  return false;
}

// Reserve before I/O, then persist both the result and the next allowed request atomically.
export async function perform<T extends { kind: Result['kind']; retryAt?: number }>(
  db: Database,
  c: Control,
  runtime: Runtime,
  reserve: () => void,
  request: () => Promise<T>,
  record: (result: T, now: number, jitter: number) => void,
) {
  const started = runtime.now();
  db.transaction(() => {
    c.nextAt = started + timeoutMs + maximumDelayMs;
    c.requests++;
    reserve();
    save(db, c);
  })();
  const result = await request();
  const now = runtime.now();
  const random = runtime.random();
  const jitter = Math.floor(random * 1000);
  c.latencyMs += Math.max(0, now - started);
  c.nextAt = Math.max(
    now + minimumDelayMs + Math.floor(random * (maximumDelayMs - minimumDelayMs + 1)),
    result.retryAt ?? 0,
  );
  if (result.kind === 'throttled') {
    c.rateLimitResponses++;
    c.throttles++;
  }
  if (c.throttles) {
    c.cleanResponses = result.kind === 'success' ? c.cleanResponses + 1 : 0;
    if (c.cleanResponses >= 10) {
      c.throttles = 0;
      c.cleanResponses = 0;
    }
  }
  c.unexpected = result.kind === 'unexpected' || result.kind === 'transient' ? c.unexpected + 1 : 0;

  if (result.kind === 'throttled') {
    c.nextAt = Math.max(c.nextAt, now + 60_000 * 2 ** Math.min(c.throttles - 1, 6) + jitter);
    if (c.throttles >= 2) c.reason = 'repeated-throttling';
  } else if (result.kind === 'transient') {
    // Avoid cycling through fresh keys during an outage.
    if (c.unexpected >= 5) c.reason = 'repeated-transient-errors';
    c.nextAt = Math.max(c.nextAt, now + 5000 * 2 ** Math.min(c.unexpected - 1, 5) + jitter);
  } else if (result.kind === 'unexpected' && c.unexpected >= 3) c.reason = 'unexpected-responses';
  db.transaction(() => {
    record(result, now, jitter);
    save(db, c);
  })();
}
