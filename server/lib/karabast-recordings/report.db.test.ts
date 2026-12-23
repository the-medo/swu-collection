import { expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { calculationVersion } from './statistics.ts';
import { recordingReport } from './maintenance.ts';

const enabled = process.env.COMPANION_REPORT_TEST === '1';
test.skipIf(!enabled)(
  'recording health counts retained games and keeps system totals independent of UTC periods',
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_'))
      throw Error('Use an isolated worktree');
    await db.transaction(async tx => {
      // Temporary tables shadow the originals for this transaction only.
      await tx.execute(sql`CREATE TEMP TABLE karabast_recording
      (LIKE public.karabast_recording INCLUDING DEFAULTS) ON COMMIT DROP`);
      await tx.execute(sql`CREATE TEMP TABLE karabast_replay_object
      (LIKE public.karabast_replay_object INCLUDING DEFAULTS) ON COMMIT DROP`);
      expect(await recordingReport('all', tx)).toMatchObject({
        recordings: 0,
        local_count: 0,
        local_bytes: 0,
        archived: 0,
        archived_bytes: 0,
        partial_percent: null,
        avg_positions: null,
        p95_stored_bytes: null,
        upload_compression_ratio: null,
      });
      await tx.execute(sql`INSERT INTO pg_temp.karabast_recording
        (result_id,played_at,metadata,payload,positions,raw_bytes,uploaded_bytes,stored_bytes,stats_version,retry_at)
      VALUES
        (gen_random_uuid(),now(),'{"partial":false,"note":"private text"}','a',100,6000,1000,800,${calculationVersion},null),
        (gen_random_uuid(),date_trunc('day',now(),'UTC') - interval '144 hours','{"partial":true}',null,200,2000,1000,1200,${calculationVersion},null),
        (gen_random_uuid(),date_trunc('day',now(),'UTC') - interval '144 hours 1 second','{}','b',null,3000,null,null,0,now()),
        (gen_random_uuid(),date_trunc('day',now(),'UTC') - interval '720 hours','{}','c',400,10000,5000,3500,${calculationVersion},null),
        (gen_random_uuid(),null,'{}','d',null,null,null,null,${calculationVersion},null)`);
      await tx.execute(sql`INSERT INTO pg_temp.karabast_replay_object (result_id,retry_at)
      VALUES (null,now()),(null,null)`);
      const backlog = {
        local_count: 4,
        local_bytes: 4300,
        local_unmeasured: 2,
        archived: 1,
        archived_bytes: 1200,
        pending_rebuilds: 1,
        recording_retries: 1,
        pending_deletes: 2,
        delete_retries: 1,
      };
      const week = await recordingReport('7d', tx);
      expect(week).toMatchObject({
        ...backlog,
        recordings: 2,
        partial: 1,
        partial_percent: 50,
        avg_positions: 150,
        measured: 2,
        avg_stored_bytes: 1000,
        p95_stored_bytes: 1200,
        upload_compression_ratio: 4,
      });
      expect(JSON.stringify(week)).not.toContain('private text');
      expect(await recordingReport('30d', tx)).toMatchObject({
        ...backlog,
        recordings: 3,
        measured: 2,
        avg_raw_bytes: 4000,
        upload_compression_ratio: 4,
      });
      expect(await recordingReport(undefined, tx)).toMatchObject({
        ...backlog,
        recordings: 5,
        partial_percent: 20,
        position_samples: 3,
        storage_samples: 3,
        measured: 3,
        upload_compression_ratio: 2.57,
      });
      await tx.execute(
        sql`UPDATE pg_temp.karabast_recording SET metadata='{}',stored_bytes=200 WHERE stored_bytes=800`,
      );
      expect(await recordingReport('7d', tx)).toMatchObject({
        recordings: 2,
        partial: 1,
        local_bytes: 3700,
      });
    });
  },
);
