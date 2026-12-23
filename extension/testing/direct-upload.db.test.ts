import { expect, test } from 'bun:test';
import { gunzipSync } from 'node:zlib';
import { db } from '../../server/db';
import { digest, type Archive } from '../../server/lib/karabast-recordings/archive.ts';
import { recordingTransaction } from '../../server/lib/karabast-recordings/directUpload.ts';
import {
  archiveOne,
  rebuildOne,
  removeOne,
} from '../../server/lib/karabast-recordings/maintenance.ts';
import { readRecording, saveRecording } from '../../server/lib/karabast-recordings/store.ts';
import { saveReplayNote } from '../../server/lib/karabast-recordings/tracker.ts';
import { sampleRecording } from './replay-fixture.ts';

const enabled = process.env.COMPANION_ARCHIVE_TEST === '1';
const sql = db.$client;

async function fixture(
  run: (
    owner: string,
    archive: Archive,
    files: Map<string, Buffer>,
    keys: Set<string>,
  ) => Promise<void>,
) {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    process.env.ENVIRONMENT !== 'local' ||
    url.hostname !== '127.0.0.1' ||
    !url.pathname.startsWith('/swubase_')
  )
    throw Error('Use an isolated worktree');
  const owner = 'direct-test-' + crypto.randomUUID();
  const mode = process.env.KARABAST_REPLAY_STORAGE;
  const files = new Map<string, Buffer>();
  const keys = new Set<string>();
  const archive: Archive = {
    async get(id) {
      const data = files.get(id);
      if (!data) throw Error('Missing object');
      return data;
    },
    async put(id, payload) {
      keys.add(id);
      files.set(id, payload);
    },
    async remove(id) {
      files.delete(id);
    },
  };
  try {
    await sql`insert into "user" (id,name,display_name,email,email_verified,currency,role,created_at,updated_at)
      values (${owner},'Upload test',${owner},${owner + '@invalid.local'},true,'USD','user',now(),now())`;
    process.env.KARABAST_REPLAY_STORAGE = 'r2';
    await run(owner, archive, files, keys);
  } finally {
    if (mode === undefined) delete process.env.KARABAST_REPLAY_STORAGE;
    else process.env.KARABAST_REPLAY_STORAGE = mode;
    await sql`delete from "user" where id=${owner}`;
    if (keys.size)
      await sql`delete from karabast_replay_object where result_id is null and id in ${sql([...keys])}`;
  }
}

const sizes = { rawBytes: 4000, uploadedBytes: 950 };
async function storage(id: string) {
  const [row] =
    await sql`select r.payload is null as archived,r.retry_at is not null as retry,o.id as key
   from karabast_recording r left join karabast_replay_object o using(result_id) where r.result_id=${id}`;
  return row;
}

test.skipIf(!enabled)(
  'direct uploads verify bytes, preserve notes, reuse retries and retire replaced keys',
  async () => {
    await fixture(async (owner, archive, files, keys) => {
      const game = { ...sampleRecording(), note: 'Keep private' };
      const save = (value = game) => saveRecording(owner, value, sizes, () => archive);
      const [a, b] = await Promise.all([save(), save()]);
      expect(a?.id).toBe(b?.id);
      const id = a!.id;
      const row = await storage(id);
      expect(row).toMatchObject({ archived: true, retry: false });
      expect(keys.size).toBe(1);
      expect(gunzipSync(files.get(row.key)!).toString()).not.toContain(game.note);
      expect(await readRecording('other', id, archive)).toBeNull();
      expect(await saveReplayNote(owner, id, 'Edited')).toBe(true);
      await save({ ...game, partial: true });
      expect(await save({ ...game, lobbyId: crypto.randomUUID() })).toBeNull();
      expect(keys.size).toBe(1);
      expect(await removeOne(row.key, archive)).toBe(false);
      const corrected = { ...game, outcome: 'loss' as const };
      expect((await save(corrected))?.id).toBe(id);
      expect((await storage(id)).key).not.toBe(row.key);
      expect(await removeOne(row.key, archive)).toBe(true);
      expect(await rebuildOne(id, archive, true)).toBe(true);
      expect(await readRecording(owner, id, archive)).toMatchObject({
        outcome: 'loss',
        note: 'Edited',
      });
      const replacement = await storage(id);
      await sql`delete from game_result where id=${id} and user_id=${owner}`;
      expect(await readRecording(owner, id, archive)).toBeNull();
      expect(await removeOne(replacement.key, archive)).toBe(true);
      expect(files.size).toBe(0);
    });
  },
);

test.skipIf(!enabled)(
  'lost PUT response, corrupt readback and absent configuration fall back to a recoverable local copy',
  async () => {
    await fixture(async (owner, archive, files) => {
      const game = sampleRecording();
      const id = (await saveRecording(owner, game, sizes, () => archive))!.id;
      const original = await storage(id);
      for (const getArchive of [
        () => ({
          ...archive,
          async put(key: string, bytes: Buffer) {
            await archive.put(key, bytes);
            throw Error('Response lost');
          },
        }),
        () => ({
          ...archive,
          async get() {
            return Buffer.from('corrupt');
          },
        }),
        () => {
          throw Error('No storage credentials');
        },
      ]) {
        const changed = { ...game, outcome: 'loss' as const };
        expect((await saveRecording(owner, changed, sizes, getArchive))?.id).toBe(id);
        expect(await storage(id)).toMatchObject({ archived: false, retry: true, key: null });
        expect(await readRecording(owner, id)).toMatchObject({
          outcome: 'loss',
          frames: game.frames,
        });
        expect(
          (await sql`select round from karabast_round_stat where result_id=${id}`).length,
        ).toBeGreaterThan(0);
      }
      expect(files.size).toBe(3);
      expect(files.has(original.key)).toBe(true);
      for (const key of files.keys()) expect(await removeOne(key, archive)).toBe(true);
      expect(await archiveOne(id, archive)).toBe(true);
      expect(await storage(id)).toMatchObject({ archived: true, retry: false });
      expect((await readRecording(owner, id, archive))?.frames).toEqual(game.frames);
      for (const mode of ['postgres', 'cleanup']) {
        process.env.KARABAST_REPLAY_STORAGE = mode;
        const saved = await saveRecording(owner, sampleRecording(), sizes, () => archive);
        expect(await storage(saved!.id)).toMatchObject({
          archived: false,
          retry: false,
          key: null,
        });
      }
      expect(files.size).toBe(1);
    });
  },
);

test.skipIf(!enabled)(
  'cleanup skips active uploads and recovers a successful PUT after rollback',
  async () => {
    await fixture(async (_owner, archive, files) => {
      const bytes = Buffer.from('test');
      let key = '';
      await expect(
        recordingTransaction(
          async (_tx, upload) => {
            key = (await upload!(bytes, digest(bytes)))!;
            expect(await removeOne(key, archive)).toBe(false);
            throw Error('Rollback');
          },
          () => archive,
        ),
      ).rejects.toThrow('Rollback');
      expect(files.has(key)).toBe(true);
      expect(await removeOne(key, archive)).toBe(true);
      expect(files.size).toBe(0);
    });
  },
);

test.skipIf(!enabled)('a burst uses PostgreSQL when direct uploads are busy', async () => {
  await fixture(async (owner, archive) => {
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let active = 0;
    const busy = {
      ...archive,
      async put(id: string, bytes: Buffer) {
        if (++active === 3) entered.resolve();
        await gate.promise;
        await archive.put(id, bytes);
      },
    };
    const first = Promise.all(
      Array.from({ length: 3 }, () => saveRecording(owner, sampleRecording(), sizes, () => busy)),
    );
    try {
      await entered.promise;
      const saved = await saveRecording(owner, sampleRecording(), sizes, () => archive);
      expect(await storage(saved!.id)).toMatchObject({ archived: false, retry: true, key: null });
    } finally {
      gate.resolve();
      for (const saved of await first) expect((await storage(saved!.id)).archived).toBe(true);
    }
  });
});

test.skipIf(!enabled)(
  'a stalled request is aborted before the extension upload deadline',
  async () => {
    await fixture(async (owner, archive, _files, keys) => {
      let signal: AbortSignal | undefined;
      const saved = await saveRecording(owner, sampleRecording(), sizes, () => ({
        ...archive,
        async put(id, _payload, cancel) {
          signal = cancel;
          keys.add(id);
          await new Promise<void>(() => {});
        },
      }));
      expect(signal?.aborted).toBe(true);
      expect(await storage(saved!.id)).toMatchObject({ archived: false, retry: true, key: null });
    });
  },
  10000,
);
