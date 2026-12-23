import { and, eq, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import {
  karabastRecording as recording,
  replayObject as object,
} from '../../db/schema/karabast_recording.ts';
import { decodePayload, digest, uploadVerified, type Archive } from './archive.ts';
import { replaceStatistics, type Transaction } from './derived.ts';
import { calculationVersion, extractStatistics } from './statistics.ts';

// Serialize only the workers touching this object. Game updates and deletions
// can detach the key while R2 is in flight. Cleanup must wait for that PUT.
async function claimObject(tx: Transaction, key: string) {
  const [lock] = await tx.execute(
    sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${'replay:' + key}, 0)) as claimed`,
  );
  return lock.claimed === true;
}

export async function rebuildOne(id: string, archive?: Archive, force = false) {
  const [row] = await db
    .select({
      payload: recording.payload,
      digest: recording.digest,
      objectId: object.id,
      version: recording.statsVersion,
    })
    .from(recording)
    .leftJoin(object, eq(object.resultId, recording.resultId))
    .where(eq(recording.resultId, id));
  if (!row || row.version > calculationVersion || (!force && row.version === calculationVersion))
    return false;
  const { replay, payload } = await decodePayload(row, archive);
  const statistics = extractStatistics(replay);
  return db.transaction(async tx => {
    const [current] = await tx
      .select({ digest: recording.digest, version: recording.statsVersion })
      .from(recording)
      .where(eq(recording.resultId, id))
      .for('update', { skipLocked: true });
    if (!current || current.digest !== row.digest || current.version !== row.version) return false;
    await replaceStatistics(tx, id, statistics);
    // Legacy uploads have no wire measurements. Leave those counters null.
    await tx
      .update(recording)
      .set({
        playedAt: new Date(replay.startedAt),
        positions: replay.frames.length,
        storedBytes: payload.length,
        digest: digest(payload),
        statsVersion: calculationVersion,
        retryAt: null,
      })
      .where(eq(recording.resultId, id));
    return true;
  });
}

// Commit the opaque object ID before PUT. A crash or timeout can be retried
// with that same ID. Replacing or deleting the recording detaches it for cleanup.
export async function archiveOne(id: string, archive: Archive) {
  const key = await db.transaction(async tx => {
    const [row] = await tx
      .select({ id: recording.resultId })
      .from(recording)
      .where(and(eq(recording.resultId, id), isNotNull(recording.payload)))
      .for('update', { skipLocked: true });
    if (!row) return;
    await tx.insert(object).values({ resultId: id }).onConflictDoNothing();
    const [entry] = await tx.select({ id: object.id }).from(object).where(eq(object.resultId, id));
    return entry.id;
  });
  if (!key) return false;
  return db.transaction(async tx => {
    if (!(await claimObject(tx, key))) return false;
    const [row] = await tx
      .select({ payload: recording.payload, digest: recording.digest })
      .from(recording)
      .innerJoin(object, eq(object.resultId, recording.resultId))
      .where(and(eq(recording.resultId, id), eq(object.id, key)));
    if (!row?.payload) return false;
    const sha = digest(row.payload);
    if (row.digest && row.digest !== sha) throw Error('Local replay integrity check failed');
    await uploadVerified(archive, key, row.payload, sha);
    const [current] = await tx
      .select({ digest: recording.digest })
      .from(recording)
      .innerJoin(object, eq(object.resultId, recording.resultId))
      .where(and(eq(recording.resultId, id), eq(object.id, key), isNotNull(recording.payload)))
      .for('update', { of: recording, skipLocked: true });
    if (!current || current.digest !== row.digest) return false;
    await tx
      .update(recording)
      .set({ payload: null, retryAt: null, digest: sha, storedBytes: row.payload.length })
      .where(eq(recording.resultId, id));
    return true;
  });
}

export async function removeOne(id: string, archive: Archive) {
  return db.transaction(async tx => {
    if (!(await claimObject(tx, id))) return false;
    const [row] = await tx
      .select()
      .from(object)
      .where(and(eq(object.id, id), isNull(object.resultId)))
      // An API upload holds this row until the verified key is attached.
      .for('update', { skipLocked: true });
    if (!row) return false;
    await archive.remove(row.id);
    await tx.delete(object).where(eq(object.id, row.id));
    return true;
  });
}

export async function maintainRecordings(limit: number, archive?: Archive, movePayloads = true) {
  if (!archive && (await db.select({ id: object.id }).from(object).limit(1)).length)
    throw Error('Use cleanup or r2 mode while replay objects exist.');
  const ready = (retryAt: typeof object.retryAt | typeof recording.retryAt) =>
    or(isNull(retryAt), lte(retryAt, sql`now()`));
  const summary = { rebuilt: 0, archived: 0, removed: 0, failed: 0 };
  async function processBatch(
    rows: { id: string }[],
    key: 'rebuilt' | 'archived' | 'removed',
    run: (id: string) => Promise<boolean>,
  ) {
    for (const { id } of rows) {
      try {
        if (await run(id)) summary[key]++;
      } catch {
        summary.failed++;
        // Keep a batch of bad payloads or unavailable keys from starving the queue.
        // Leave the actual data intact, and do not persist error messages.
        const retryAt = sql`now() + interval '15 minutes'`;
        if (key === 'removed') {
          await db
            .update(object)
            .set({ retryAt })
            .where(and(eq(object.id, id), isNull(object.resultId)));
        } else {
          await db
            .update(recording)
            .set({ retryAt })
            .where(
              and(
                eq(recording.resultId, id),
                key === 'rebuilt'
                  ? lt(recording.statsVersion, calculationVersion)
                  : isNotNull(recording.payload),
              ),
            );
        }
      }
    }
  }
  if (archive) {
    const stale = await db
      .select({ id: object.id })
      .from(object)
      .where(and(isNull(object.resultId), ready(object.retryAt)))
      .orderBy(sql`${object.retryAt} NULLS FIRST`, object.id)
      .limit(limit);
    await processBatch(stale, 'removed', id => removeOne(id, archive));
  }
  const outdated = await db
    .select({ id: recording.resultId })
    .from(recording)
    .where(and(lt(recording.statsVersion, calculationVersion), ready(recording.retryAt)))
    .orderBy(sql`${recording.retryAt} NULLS FIRST`, recording.statsVersion, recording.resultId)
    .limit(limit);
  await processBatch(outdated, 'rebuilt', id => rebuildOne(id, archive));
  if (archive && movePayloads) {
    const local = await db
      .select({ id: recording.resultId })
      .from(recording)
      .where(
        and(
          isNotNull(recording.payload),
          eq(recording.statsVersion, calculationVersion),
          ready(recording.retryAt),
        ),
      )
      .orderBy(sql`${recording.retryAt} NULLS FIRST`, recording.resultId)
      .limit(limit);
    await processBatch(local, 'archived', id => archiveOne(id, archive));
  }
  return summary;
}

// One sample per retained result. Keep the CLI's all-time field names. Neither
// the payload nor any identifiers need to leave PostgreSQL for this report.
export const recordingPeriods = ['7d', '30d', 'all'] as const;
type RecordingReport = {
  recordings: number;
  measured: number;
  partial: number;
  partial_percent: number | null;
  position_samples: number;
  storage_samples: number;
  avg_positions: number | null;
  avg_raw_bytes: number | null;
  avg_upload_bytes: number | null;
  avg_stored_bytes: number | null;
  p95_stored_bytes: number | null;
  upload_compression_ratio: number | null;
  local_count: number;
  local_bytes: number;
  local_unmeasured: number;
  archived: number;
  archived_bytes: number;
  archived_unmeasured: number;
  recording_retries: number;
  delete_retries: number;
  pending_rebuilds: number;
  pending_deletes: number;
};

export async function recordingReport(
  period: (typeof recordingPeriods)[number] = 'all',
  database: Pick<typeof db, 'execute'> = db,
) {
  // Today and the preceding UTC calendar days. Include undated legacy
  // recordings only in all-time figures. Queue and storage loads are global.
  const selected =
    period === 'all'
      ? sql`true`
      : sql`played_at >=
    (SELECT date_trunc('day',now(),'UTC') - ${period === '7d' ? 6 : 29} * interval '24 hours')
    AND played_at <= now()`;
  const [report] = await database.execute<RecordingReport>(sql`
    SELECT
      count(*) FILTER (WHERE selected)::int AS recordings,
      count(*) FILTER (WHERE selected AND measured)::int AS measured,
      count(*) FILTER (WHERE selected AND metadata->>'partial'='true')::int AS partial,
      round(100.0 * count(*) FILTER (WHERE selected AND metadata->>'partial'='true')
        / nullif(count(*) FILTER (WHERE selected),0),2)::float8 AS partial_percent,
      count(positions) FILTER (WHERE selected)::int AS position_samples,
      count(stored_bytes) FILTER (WHERE selected)::int AS storage_samples,
      round(avg(positions) FILTER (WHERE selected))::float8 AS avg_positions,
      round(avg(raw_bytes) FILTER (WHERE selected AND measured))::float8 AS avg_raw_bytes,
      round(avg(uploaded_bytes) FILTER (WHERE selected AND measured))::float8 AS avg_upload_bytes,
      round(avg(stored_bytes) FILTER (WHERE selected))::float8 AS avg_stored_bytes,
      percentile_disc(0.95) WITHIN GROUP (ORDER BY stored_bytes)
        FILTER (WHERE selected) AS p95_stored_bytes,
      round((sum(raw_bytes) FILTER (WHERE selected AND measured))::numeric
        / nullif(sum(uploaded_bytes) FILTER (WHERE selected AND measured),0),2)::float8
        AS upload_compression_ratio,
      count(*) FILTER (WHERE local_payload)::int AS local_count,
      coalesce(sum(stored_bytes) FILTER (WHERE local_payload),0)::float8 AS local_bytes,
      count(*) FILTER (WHERE local_payload AND stored_bytes IS NULL)::int AS local_unmeasured,
      count(*) FILTER (WHERE NOT local_payload)::int AS archived,
      coalesce(sum(stored_bytes) FILTER (WHERE NOT local_payload),0)::float8 AS archived_bytes,
      count(*) FILTER (WHERE NOT local_payload AND stored_bytes IS NULL)::int AS archived_unmeasured,
      count(retry_at)::int AS recording_retries,
      count(*) FILTER (WHERE stats_version < ${calculationVersion})::int AS pending_rebuilds,
      (SELECT count(*)::int FROM karabast_replay_object WHERE retry_at IS NOT NULL) AS delete_retries,
      (SELECT count(*)::int FROM karabast_replay_object WHERE result_id IS NULL) AS pending_deletes
    FROM (
      SELECT metadata, positions, raw_bytes, uploaded_bytes, stored_bytes, retry_at, stats_version,
        payload IS NOT NULL AS local_payload, (${selected}) AS selected,
        raw_bytes IS NOT NULL AND uploaded_bytes > 0 AS measured
      FROM karabast_recording
    ) AS retained`);
  return report;
}
