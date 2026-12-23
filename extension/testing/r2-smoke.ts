// Opt-in live round trip. Only this test's synthetic game and its opaque key
// are touched, even when the worktree contains other developer data.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { db } from '../../server/db';
import { privateArchive } from '../../server/lib/karabast-recordings/archive.ts';
import {
  archiveOne,
  rebuildOne,
  removeOne,
} from '../../server/lib/karabast-recordings/maintenance.ts';
import { readRecording, saveRecording } from '../../server/lib/karabast-recordings/store.ts';
import { sampleRecording } from './replay-fixture.ts';

const database = new URL(process.env.DATABASE_URL!);
if (
  process.env.COMPANION_R2_TEST !== '1' ||
  process.env.ENVIRONMENT !== 'local' ||
  database.hostname !== '127.0.0.1' ||
  !database.pathname.startsWith('/swubase_') ||
  process.env.KARABAST_REPLAY_R2_BUCKET !== 'swu-replays-dev'
) {
  throw Error('Use an isolated worktree and a token scoped to swu-replays-dev.');
}
const archive = privateArchive();
// A freshly issued development key may briefly return 401. Check access
// before creating a fixture that would also need credentials for cleanup.
const probe = crypto.randomUUID();
for (let attempts = 0; ; attempts++) {
  try {
    await archive.get(probe);
    throw Error('Expected an unused replay key');
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (error.name === 'NoSuchKey') break;
    if (error.name !== 'Unauthorized' || attempts >= 4) throw error;
    await Bun.sleep(2000);
  }
}
const sql = db.$client;
const owner = 'archive-test-' + crypto.randomUUID();
process.env.KARABAST_REPLAY_STORAGE = 'r2';
const game = sampleRecording();
const raw = Buffer.from(JSON.stringify(game));
let id: string | undefined;
let key: string | undefined;
try {
  await sql`insert into "user" (id,name,display_name,email,email_verified,currency,role,created_at,updated_at)
    values (${owner},'R2 test',${owner},${owner + '@invalid.local'},true,'USD','user',now(),now())`;
  id = (
    await saveRecording(
      owner,
      game,
      { rawBytes: raw.length, uploadedBytes: gzipSync(raw).length },
      () => ({
        ...archive,
        put(id, bytes, signal) {
          key = id;
          return archive.put(id, bytes, signal);
        },
      }),
    )
  )?.id;
  assert.ok(id);
  const [row] = await sql`select o.id, r.payload is null as archived from karabast_replay_object o
    join karabast_recording r using(result_id) where r.result_id=${id}`;
  assert.ok(row, 'Expected direct storage before the worker runs');
  assert.equal(row.id, key);
  assert.ok(key && row.archived);
  assert.equal(await archiveOne(id, archive), false);
  const saved = await readRecording(owner, id);
  assert.ok(saved);
  assert.deepEqual(saved.frames, game.frames);
  assert.equal(await readRecording('different-user', id, archive), null);
  assert.deepEqual(await readRecording(owner, id, archive), saved);
  assert.equal(await rebuildOne(id, archive, true), true);
  assert.deepEqual(await readRecording(owner, id, archive), saved);
  // Restore a paired object and result snapshot in the isolated database.
  const backup = await archive.get(key);
  const [snapshot] =
    await sql`select row_to_json(r)::text as data from karabast_recording r where result_id=${id}`;
  await sql`delete from karabast_recording where result_id=${id}`;
  assert.equal(await readRecording(owner, id, archive), null);
  assert.equal(await removeOne(key, archive), true);
  await assert.rejects(archive.get(key), { name: 'NoSuchKey' });
  await archive.put(key, backup);
  await sql.begin(async tx => {
    await tx`insert into karabast_recording select * from json_populate_record(null::karabast_recording,${snapshot.data}::json)`;
    await tx`insert into karabast_replay_object (id,result_id) values (${key!},${id!})`;
  });
  assert.deepEqual(await readRecording(owner, id, archive), saved);
  assert.ok(await rebuildOne(id, archive, true));
  await sql`delete from game_result where id=${id} and user_id=${owner}`;
  assert.equal(await readRecording(owner, id, archive), null);
  assert.equal(await removeOne(key, archive), true);
  await assert.rejects(archive.get(key), { name: 'NoSuchKey' });
  key = undefined;
  console.log(
    'Direct private R2 upload, playback, isolation, rebuild, restore and deletion passed.',
  );
} finally {
  try {
    if (id && !key)
      key = (await sql`select id from karabast_replay_object where result_id=${id}`)[0]?.id;
    await sql`delete from "user" where id=${owner}`;
    if (key) {
      // A failure between restoring the blob and restoring its row can leave an unlinked object.
      if (!(await removeOne(key, archive))) await archive.remove(key);
    }
  } finally {
    await sql.end();
  }
}
