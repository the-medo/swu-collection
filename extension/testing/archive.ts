import { S3Client } from '@aws-sdk/client-s3';
import { expect } from 'playwright/test';
import type postgres from 'postgres';
import { archiveClient } from '../../server/lib/karabast-recordings/archive.ts';
import {
  archiveOne,
  rebuildOne,
  removeOne,
} from '../../server/lib/karabast-recordings/maintenance.ts';
import { readRecording } from '../../server/lib/karabast-recordings/store.ts';
import { calculationVersion } from '../../server/lib/karabast-recordings/statistics.ts';

// A signed S3 round trip against a loopback-only fixture. Work only with the
// disposable result and its specific object keys, never drain a real queue.
export async function testArchive(
  sql: postgres.Sql,
  owner: string,
  id: string,
  replace: () => Promise<void>,
) {
  const files = new Map<string, Buffer>();
  let corrupt = true,
    refuseDelete = true,
    reads = 0;
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (!req.headers.has('authorization') || !path.startsWith('/fixture/karabast/'))
        return new Response(null, { status: 403 });
      if (req.method === 'PUT') {
        files.set(path, Buffer.from(await req.arrayBuffer()));
        return new Response(null, { status: 200 });
      }
      if (req.method === 'GET') {
        reads++;
        const file = files.get(path);
        return new Response(corrupt ? 'bad' : file ? new Uint8Array(file) : null, {
          status: file ? 200 : 404,
        });
      }
      if (refuseDelete) return new Response(null, { status: 403 });
      files.delete(path);
      return new Response(null, { status: 204 });
    },
  });
  const client = new S3Client({
    endpoint: server.url.href,
    region: 'auto',
    forcePathStyle: true,
    credentials: { accessKeyId: 'local-only', secretAccessKey: 'local-only' },
    maxAttempts: 1,
  });
  const archive = archiveClient(client, 'fixture');
  const keys: string[] = [];
  try {
    // A lost PUT response leaves the original payload and its reserved key
    // intact. The next attempts must reuse that key, even after a bad read.
    await expect(
      archiveOne(id, {
        ...archive,
        async put(key, bytes) {
          await archive.put(key, bytes);
          throw Error('Interrupted upload');
        },
      }),
    ).rejects.toThrow('Interrupted upload');
    expect(files.size).toBe(1);
    await expect(archiveOne(id, archive)).rejects.toThrow('verification');
    expect(
      (
        await sql`select payload is not null as local from karabast_recording where result_id=${id}`
      )[0].local,
    ).toBe(true);
    corrupt = false;
    const competing = await Promise.all([archiveOne(id, archive), archiveOne(id, archive)]);
    expect(competing.filter(Boolean)).toHaveLength(1);
    expect(files.size).toBe(1);
    const [first] = await sql`select id from karabast_replay_object where result_id=${id}`;
    keys.push(first.id);
    expect(await removeOne(first.id, archive)).toBe(false);
    const readsBefore = reads;
    expect(await readRecording('other', id, archive)).toBeNull();
    expect(reads).toBe(readsBefore);
    expect((await readRecording(owner, id, archive))?.frames.length).toBe(3);
    const rows = async () => [
      ...(await sql`select * from karabast_card_stat where result_id=${id} order by card_id`),
      ...(await sql`select * from karabast_round_stat where result_id=${id} order by round`),
    ];
    const original = await rows();
    await sql`update karabast_recording set stats_version=0 where result_id=${id}`;
    await sql`delete from karabast_card_stat where result_id=${id}`;
    const rebuilt = await Promise.all([rebuildOne(id, archive), rebuildOne(id, archive)]);
    expect(rebuilt.filter(Boolean)).toHaveLength(1);
    expect(await rebuildOne(id, archive)).toBe(false);
    expect(await rows()).toEqual(original);
    expect(
      (await sql`select stats_version,payload from karabast_recording where result_id=${id}`)[0],
    ).toMatchObject({ stats_version: calculationVersion, payload: null });
    expect(
      (
        await sql`select damage from karabast_card_stat where result_id=${id} and card_id='battlefield-marine'`
      )[0].damage,
    ).toBe(30);
    await replace();
    await expect(removeOne(first.id, archive)).rejects.toThrow();
    refuseDelete = false;
    expect(await removeOne(first.id, archive)).toBe(true);
    expect(await removeOne(first.id, archive)).toBe(false);
    expect(files.size).toBe(0);
    // Delete the game inside PUT. A delayed write must neither block that
    // deletion nor survive cleanup. A worker cannot clean the key too soon.
    let deletedKey = '';
    expect(
      await archiveOne(id, {
        ...archive,
        async put(key, payload) {
          deletedKey = key;
          keys.push(key);
          expect(key).not.toBe(first.id);
          await sql.begin(async tx => {
            await tx`set local lock_timeout='2s'`;
            await tx`delete from game_result where id=${id} and user_id=${owner}`;
          });
          expect(await removeOne(key, archive)).toBe(false);
          await archive.put(key, payload);
        },
      }),
    ).toBe(false);
    expect(files.size).toBe(1);
    expect(await sql`select result_id from karabast_round_stat where result_id=${id}`).toHaveLength(
      0,
    );
    expect(await readRecording(owner, id, archive)).toBeNull();
    expect(await removeOne(deletedKey, archive)).toBe(true);
    expect(files.size).toBe(0);
    console.log(
      'Private archive verification, reprocessing, replacement, retries and cascade cleanup passed',
    );
  } finally {
    await sql`delete from karabast_replay_object where result_id=${id}`;
    if (keys.length) await sql`delete from karabast_replay_object where id in ${sql(keys)}`;
    server.stop(true);
    client.destroy();
  }
}
