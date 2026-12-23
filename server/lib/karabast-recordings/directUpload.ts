import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db';
import { replayObject } from '../../db/schema/karabast_recording.ts';
import { privateArchive, uploadVerified, type Archive } from './archive.ts';
import type { Transaction } from './derived.ts';

// The deck version and final replay bytes are determined under the result
// lock. Bound both the number of connections waiting on R2 and their wait.
const maxDirectUploads = 3;
let active = 0;
type Upload = (payload: Buffer, sha: string) => Promise<string | null>;

async function tryUpload(archive: Archive, id: string, payload: Buffer, sha: string) {
  const signal = AbortSignal.timeout(3000);
  try {
    // The SDK handles request cancellation. Also bound a stalled response body.
    await Promise.race([
      uploadVerified(archive, id, payload, sha, signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    ]);
    return id;
  } catch {
    // An ambiguous PUT may have written bytes. Leave the key for cleanup.
    return null;
  }
}

// Undefined means PostgreSQL was requested. A failed upload returns null,
// so the recording remains local and is visible in the worker retry queue.
export async function recordingTransaction<T>(
  save: (tx: Transaction, upload?: Upload) => Promise<T>,
  getArchive: () => Archive = privateArchive,
) {
  if (process.env.KARABAST_REPLAY_STORAGE !== 'r2') return db.transaction(tx => save(tx));
  const local = () => db.transaction(tx => save(tx, async () => null));
  if (active >= maxDirectUploads) return local();
  let archive: Archive;
  try {
    archive = getArchive();
  } catch {
    return local();
  }

  active++;
  try {
    // Commit a detached key before PUT. Even a crash or SQL rollback leaves
    // a durable deletion request. Allow late writes time to settle on timeout.
    const [reserved] = await db
      .insert(replayObject)
      .values({ retryAt: sql`now() + interval '1 minute'` })
      .returning({ id: replayObject.id });
    const detached = and(eq(replayObject.id, reserved.id), isNull(replayObject.resultId));
    return await db.transaction(async tx => {
      let requested = false;
      const result = await save(tx, async (payload, sha) => {
        // Cleanup may have won the race before this transaction acquired its locks.
        requested = true;
        const [claim] = await tx
          .select({ id: replayObject.id })
          .from(replayObject)
          .where(detached)
          .for('update', { skipLocked: true });
        if (!claim) return null;
        return tryUpload(archive, claim.id, payload, sha);
      });
      // Rejected, stale and identical submissions never sent a PUT.
      if (!requested) await tx.delete(replayObject).where(detached);
      return result;
    });
  } finally {
    active--;
  }
}
