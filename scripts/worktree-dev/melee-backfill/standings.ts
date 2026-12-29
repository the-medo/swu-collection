import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { control, save, UsageError, type Control } from './store.ts';
import { perform, waitForSlot, type Runtime } from './worker.ts';
import { observe, type Job, type Outcome } from './standingsLookup.ts';
import { averageDelayMs, parserVersion } from './lookup.ts';

function initialize(db: Database, c: Control) {
  if (
    db
      .query(
        "SELECT 1 FROM items WHERE active=1 AND (guid IS NOT NULL OR state='conflict') LIMIT 1",
      )
      .get()
  )
    throw new UsageError('Use a clean inventory without existing identity evidence.');
  db.exec(`
 CREATE TABLE standing_jobs (
   id INTEGER PRIMARY KEY, stage TEXT NOT NULL, event TEXT NOT NULL,
   round INTEGER, offset INTEGER DEFAULT 0, total INTEGER,
   username TEXT COLLATE NOCASE UNIQUE, entrant INTEGER, deck TEXT, guid TEXT, observed INTEGER,
   state TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, retries INTEGER DEFAULT 0,
   sample INTEGER DEFAULT 0, reason TEXT
 );
 CREATE INDEX standing_queue ON standing_jobs(id) WHERE state='pending';
 CREATE INDEX standing_accounts ON standing_jobs(guid) WHERE guid IS NOT NULL;
 CREATE UNIQUE INDEX standing_events ON standing_jobs(event) WHERE username IS NULL;
 CREATE TABLE standing_links (
   event TEXT NOT NULL,deck TEXT NOT NULL,entrant INTEGER NOT NULL,
   username TEXT NOT NULL COLLATE NOCASE,observed INTEGER NOT NULL,
   PRIMARY KEY(event,deck),UNIQUE(event,entrant),UNIQUE(event,username)
 );
 CREATE INDEX standing_handles ON standing_links(username);
 INSERT INTO standing_jobs(stage,event)
  SELECT 'view',event FROM items WHERE active=1 GROUP BY event ORDER BY min(date),event;
 -- Bookend the pilot with two moderately sized tournaments from different dates.
 WITH candidates AS (SELECT event,min(date) AS day, count(*) BETWEEN 40 AND 150 AS preferred
   FROM items WHERE active=1 GROUP BY event)
 UPDATE standing_jobs SET sample=1 WHERE event IN (
   SELECT event FROM (SELECT event FROM candidates ORDER BY preferred DESC,day,event LIMIT 1)
   UNION SELECT event FROM (SELECT event FROM candidates ORDER BY preferred DESC,day DESC,event DESC LIMIT 1)
 );
 `);
  c.mode = 'standings';
  c.runId = randomUUID();
  c.requests = c.latencyMs = c.rateLimitResponses = 0;
  c.parserVersion = parserVersion;
  c.pilotPassed = false;
}

function pilotJob(db: Database): Job | null {
  const next = () =>
    db
      .query<
        Job,
        []
      >("SELECT * FROM standing_jobs WHERE sample=1 AND state='pending' ORDER BY id LIMIT 1")
      .get();
  const ready = next();
  if (ready) return ready;
  // Both events finish before choosing accounts. Prefer repeated handles.
  db.run(`UPDATE standing_jobs SET sample=1 WHERE id IN (
    SELECT j.id FROM standing_jobs j JOIN standing_links l ON l.username=j.username
    WHERE j.stage='details' AND j.sample=0 AND j.state='pending'
    GROUP BY j.id ORDER BY count(*) DESC,j.id
    LIMIT (SELECT max(0,5-count(*)) FROM standing_jobs WHERE sample=1 AND username IS NOT NULL)
 )`);
  return next();
}

function hold(
  db: Database,
  c: Control,
  job: Job,
  reason: string,
  pause: boolean,
  conflict = false,
) {
  db.run('UPDATE standing_jobs SET state=?,reason=? WHERE id=?', [
    conflict ? 'conflict' : 'held',
    reason,
    job.id,
  ]);
  if (!job.username) db.run('DELETE FROM standing_links WHERE event=?', [job.event]);
  if (pause) c.reason = reason;
}

function record(db: Database, c: Control, job: Job, result: Outcome, now: number, jitter: number) {
  if (result.kind !== 'success') {
    if (result.kind === 'throttled') return;
    if (result.kind === 'transient' && job.retries < 3) {
      c.nextAt = Math.max(c.nextAt, now + 10000 * 2 ** job.retries + jitter);
      db.run('UPDATE standing_jobs SET retries=retries+1,reason=? WHERE id=?', [
        result.reason,
        job.id,
      ]);
      return;
    }
    return hold(
      db,
      c,
      job,
      result.reason,
      ['layout', 'conflict', 'blocked', 'transient'].includes(result.kind),
      result.kind === 'conflict',
    );
  }
  db.run('UPDATE standing_jobs SET retries=0,reason=NULL WHERE id=?', [job.id]);
  switch (result.stage) {
    case 'view':
      db.run("UPDATE standing_jobs SET stage='page',round=? WHERE id=?", [result.round, job.id]);
      return;
    case 'page': {
      const add =
        db.prepare(`INSERT OR IGNORE INTO standing_links(event,deck,entrant,username,observed)
     VALUES(?,?,?,?,?)`);
      const included = db.prepare('SELECT 1 FROM items WHERE active=1 AND event=? AND deck=?');
      for (const link of result.links) {
        if (!included.get(job.event, link.deck)) continue;
        if (!add.run(job.event, link.deck, link.entrant, link.username, now).changes)
          return hold(db, c, job, 'ambiguous-standings', true, true);
      }
      db.run('UPDATE standing_jobs SET offset=?,total=? WHERE id=?', [
        result.offset,
        result.total,
        job.id,
      ]);
      if (result.offset < result.total) return;
      if (!db.query('SELECT 1 FROM standing_links WHERE event=? LIMIT 1').get(job.event))
        return hold(db, c, job, 'no-matching-lists', false);
      if (
        !c.pilotPassed &&
        db
          .query(
            'SELECT 1 FROM items i WHERE active=1 AND event=? AND NOT EXISTS (SELECT 1 FROM standing_links l WHERE l.event=i.event AND l.deck=i.deck) LIMIT 1',
          )
          .get(job.event)
      )
        return hold(db, c, job, 'partial-standings', true);
      // A group is anchored by one specific entrant and their original decklist.
      // Wait for the whole event before making any membership visible.
      db.run(
        `INSERT INTO standing_jobs(stage,event,username,entrant,deck)
      SELECT 'details',event,username,entrant,deck FROM standing_links WHERE event=?
      ON CONFLICT(username) DO NOTHING`,
        [job.event],
      );
      break;
    }
    case 'details': {
      db.run('UPDATE standing_jobs SET guid=?,observed=? WHERE id=?', [result.guid, now, job.id]);
      if (
        db
          .query('SELECT 1 FROM standing_jobs WHERE guid=? AND id<>? LIMIT 1')
          .get(result.guid, job.id)
      ) {
        db.run(
          "UPDATE standing_jobs SET state='conflict',reason='duplicate-account' WHERE guid=?",
          [result.guid],
        );
        c.reason = 'duplicate-account';
        return;
      }
      if (db.query('SELECT 1 FROM standing_jobs WHERE id=? AND sample=1').get(job.id)) {
        db.run("UPDATE standing_jobs SET stage='profile' WHERE id=?", [job.id]);
        return;
      }
      break;
    }
    case 'profile':
      break;
  }
  db.run("UPDATE standing_jobs SET state='done' WHERE id=?", [job.id]);
}

export function retryStandings(db: Database, reason: string) {
  const c = control(db);
  if (c.mode !== 'standings') throw new UsageError('Use --state for the decklist workflow.');
  // A held event has no published links. Re-read all pages, including its round selector.
  return db.transaction(() => {
    const result = db.run(
      "UPDATE standing_jobs SET state='pending',reason=NULL,retries=0,stage=CASE WHEN username IS NULL THEN 'view' ELSE stage END, round=NULL,offset=0,total=NULL WHERE state='held' AND reason=?",
      [reason],
    );
    if (result.changes) {
      c.reason = 'requeued';
      c.unexpected = 0;
      save(db, c);
    }
    return result.changes;
  })();
}

export function standingsStatus(db: Database) {
  const c = control(db);
  const meanLatencyMs = c.requests ? Math.round(c.latencyMs / c.requests) : 0;
  const metrics = db
    .query<
      {
        events: number;
        eventsDone: number;
        eventsLeft: number;
        handles: number;
        accounts: number;
        profilesChecked: number;
        held: number;
        handlesLeft: number;
      },
      []
    >(
      `SELECT count(*) FILTER(WHERE username IS NULL) events,
 count(*) FILTER(WHERE username IS NULL AND state='done') eventsDone,
 count(*) FILTER(WHERE username IS NULL AND state='pending') eventsLeft,
 count(username) handles,count(*) FILTER(WHERE username IS NOT NULL AND state='done') accounts,
 count(*) FILTER(WHERE stage='profile' AND state='done') profilesChecked,
 count(*) FILTER(WHERE state IN ('held','conflict')) held,
 count(*) FILTER(WHERE username IS NOT NULL AND state='pending') handlesLeft FROM standing_jobs`,
    )
    .get()!;
  const coverage = db
    .query<{ total: number; linked: number; resolved: number }, []>(
      `
 SELECT (SELECT count(*) FROM items WHERE active=1) total,count(*) linked,
 count(*) FILTER (WHERE a.state='done') resolved
 FROM standing_links l JOIN standing_jobs e ON e.event=l.event AND e.username IS NULL AND e.state='done'
 JOIN standing_jobs a ON a.username=l.username`,
    )
    .get()!;
  const counts = db
    .query('SELECT stage,state,reason,count(*) AS n FROM standing_jobs GROUP BY stage,state,reason')
    .all();
  const progress = db
    .query<
      {
        expected: number;
        missing: number;
        partialEvents: number;
        sampleExpected: number;
        sampleLinked: number;
      },
      []
    >(
      `
    WITH scanned AS (
      SELECT e.id,e.sample,count(*) expected,count(l.deck) matched FROM standing_jobs e
      JOIN items i ON i.event=e.event AND i.active=1
      LEFT JOIN standing_links l ON l.event=i.event AND l.deck=i.deck
      WHERE e.username IS NULL AND e.state!='pending' GROUP BY e.id
    )
    SELECT coalesce(sum(expected),0) expected,coalesce(sum(expected-matched),0) missing,
      count(*) FILTER (WHERE matched>0 AND matched<expected) partialEvents,
      coalesce(sum(expected*sample),0) sampleExpected,coalesce(sum(matched*sample),0) sampleLinked
    FROM scanned`,
    )
    .get()!;
  return {
    ...c,
    ...metrics,
    ...coverage,
    ...progress,
    counts,
    meanLatencyMs,
    estimatedSeconds: metrics.eventsLeft
      ? null
      : Math.ceil((metrics.handlesLeft * (averageDelayMs + meanLatencyMs)) / 1000),
  };
}

export async function collectStandings(
  db: Database,
  check: boolean,
  limit: number,
  runtime: Runtime,
) {
  const c = control(db);
  if (c.parserVersion !== parserVersion) throw new UsageError('Unexpected parser version.');
  db.transaction(() => {
    if (c.mode !== 'standings') {
      if (!check) throw new UsageError('Run standings --check first.');
      initialize(db, c);
    }
    if (!check && !c.pilotPassed) throw new UsageError('The standings check has not passed.');
    if (check && c.pilotPassed) throw new UsageError('The standings check already passed.');
    // A reviewed safety stop starts a fresh failure budget. Routine continuation does not.
    if (!['request-limit', 'interrupted', 'running'].includes(c.reason)) c.unexpected = 0;
    c.reason = 'running';
    save(db, c);
  })();
  const initial = c.requests;
  while (c.reason === 'running') {
    const job = check
      ? pilotJob(db)
      : db
          .query<Job, []>("SELECT * FROM standing_jobs WHERE state='pending' ORDER BY id LIMIT 1")
          .get();
    if (!job) {
      if (check) {
        const s = standingsStatus(db);
        c.pilotPassed =
          s.eventsDone > 0 &&
          s.sampleExpected === s.sampleLinked &&
          s.held === 0 &&
          s.profilesChecked === Math.min(5, s.handles) &&
          s.profilesChecked > 0;
        c.reason = c.pilotPassed ? 'check-passed' : 'check-failed';
      } else c.reason = 'complete';
      break;
    }
    if (c.requests - initial >= limit) {
      c.reason = 'request-limit';
      break;
    }
    if (!(await waitForSlot(c, runtime))) {
      c.reason = 'interrupted';
      break;
    }
    await perform(
      db,
      c,
      runtime,
      () => db.run('UPDATE standing_jobs SET attempts=attempts+1 WHERE id=?', [job.id]),
      () => observe(job, runtime.request, runtime.now),
      (result, now, jitter) => record(db, c, job, result, now, jitter),
    );
  }
  save(db, c);
  return c;
}
