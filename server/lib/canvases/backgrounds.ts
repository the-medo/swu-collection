import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { canvas } from '../../db/schema/canvas.ts';
import { userFile } from '../../db/schema/user_file.ts';
import type { Connection, Transaction } from '../creators/types.ts';
import { createUserFileStorage } from '../user-files/storage.ts';
import { UserFileError } from '../user-files/errors.ts';
import type { CanvasPage } from '../../../shared/types/canvas.ts';

const storage = createUserFileStorage();

export function backgroundIds(pages: CanvasPage[]) {
  return [...new Set(pages.flatMap(p => (p.background.imageId ? [p.background.imageId] : [])))];
}

export function clearBackgroundImage({ background }: CanvasPage) {
  delete background.imageId;
  if (!background.color && !background.aspects.length) background.grain = true;
}

// Serialize deletion with new references, including copies. Acquire before
// locking individual canvases, without waiting for unrelated uploads.
export async function lockBackgrounds(tx: Connection, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtext('canvas-backgrounds'), hashtext(${userId}))`,
  );
}

export async function backgroundUrls(
  db: Connection,
  userId: string,
  ids: string[],
  thumbnail = false,
) {
  if (!ids.length) return {};
  const rows = await db
    .select({
      id: userFile.id,
      key: thumbnail ? userFile.thumbnailKey : userFile.imageKey,
    })
    .from(userFile)
    .where(and(eq(userFile.userId, userId), inArray(userFile.id, ids)));
  return Object.fromEntries(rows.map(row => [row.id, storage.publicUrl(row.key)]));
}

async function affected(db: Connection, userId: string, fileId: string, lock = false) {
  const match = JSON.stringify({ pages: [{ background: { imageId: fileId } }] });
  const query = db
    .select({
      id: canvas.id,
      title: canvas.title,
      revision: canvas.revision,
      document: canvas.document,
    })
    .from(canvas)
    .where(and(eq(canvas.userId, userId), sql`${canvas.document} @> ${match}::jsonb`))
    .orderBy(asc(canvas.id));
  const rows = await (lock ? query.for('update') : query);
  // A confirmation only covers the exact canvases and revisions the owner reviewed.
  const confirmation = rows.length
    ? createHash('sha256')
        .update(JSON.stringify([fileId, rows.map(row => [row.id, row.revision])]))
        .digest('hex')
    : undefined;
  const slides = rows.reduce(
    (count, row) =>
      count + row.document.pages.filter(page => page.background.imageId === fileId).length,
    0,
  );
  return {
    rows,
    usage: {
      count: rows.length,
      slides,
      titles: rows.slice(0, 3).map(row => row.title),
      confirmation,
    },
  };
}

export async function canvasFileUsage(db: Connection, userId: string, fileId: string) {
  return (await affected(db, userId, fileId)).usage;
}

// The caller holds the user's quota and file locks. Storage failures roll
// back these edits together with library and album metadata.
export async function detachBackgrounds(
  tx: Transaction,
  userId: string,
  fileId: string,
  confirmation?: string,
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('canvas-backgrounds'), hashtext(${userId}))`,
  );
  const { rows, usage } = await affected(tx, userId, fileId, true);
  if (usage.confirmation !== confirmation)
    throw new UserFileError(
      'Canvas usage changed. Review the affected canvases before deleting.',
      409,
    );
  for (const row of rows) {
    for (const page of row.document.pages) {
      if (page.background.imageId === fileId) clearBackgroundImage(page);
    }
    await tx
      .update(canvas)
      .set({
        document: row.document,
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(canvas.id, row.id), eq(canvas.userId, userId)));
  }
}
