import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../creators/types.ts';
import { userFile as files, userFileStorage as quotas } from '../../db/schema/user_file.ts';
import { userAlbum, userAlbumItem } from '../../db/schema/user_album.ts';
import { userFilesPageSize, type UserFile, type UserFiles } from '../../../types/UserFile.ts';
import { recommendedHeaderImageWidth } from '../../../types/ImageGallery.ts';
import { UserFileError } from './errors.ts';
import { canvasFileUsage, detachBackgrounds } from '../canvases/backgrounds.ts';
import { optimizeUserImage } from './optimize.ts';
import {
  createUserFileStorage,
  userFileObjectKeys,
  type UserFileObjectStorage,
} from './storage.ts';

const owned = (userId: string, id: string) => and(eq(files.userId, userId), eq(files.id, id));
function dto(row: typeof files.$inferSelect, storage: UserFileObjectStorage): UserFile {
  const { userId, imageKey, thumbnailKey, ...file } = row;
  return {
    ...file,
    url: storage.publicUrl(imageKey),
    thumbnailUrl: storage.publicUrl(thumbnailKey),
  };
}
const usageColumns = {
  usedBytes: sql<number>`coalesce(sum(${files.byteSize}::bigint + ${files.thumbnailByteSize}), 0)::float8`,
  fileCount: sql<number>`count(*)::int`,
};
export function createUserFileService(
  db: Database,
  storage: UserFileObjectStorage = createUserFileStorage(),
  prepareQuota: (db: Database, userId: string, lock?: boolean) => Promise<void> = async (
    database,
    userId,
    lock,
  ) => {
    await database.insert(quotas).values({ userId }).onConflictDoNothing();
    if (lock)
      await database
        .select({ userId: quotas.userId })
        .from(quotas)
        .where(eq(quotas.userId, userId))
        .for('update');
  },
) {
  return {
    async list(userId: string, page: number): Promise<UserFiles> {
      await prepareQuota(db, userId);
      return db.transaction(
        async tx => {
          const [quota] = await tx.select().from(quotas).where(eq(quotas.userId, userId));
          const [usage] = await tx.select(usageColumns).from(files).where(eq(files.userId, userId));
          const rows = await tx
            .select()
            .from(files)
            .where(eq(files.userId, userId))
            .orderBy(desc(files.createdAt), desc(files.id))
            .limit(userFilesPageSize + 1)
            .offset(page * userFilesPageSize);
          return {
            files: rows.slice(0, userFilesPageSize).map(row => dto(row, storage)),
            ...usage,
            quotaBytes: quota.quotaBytes,
            hasMore: rows.length > userFilesPageSize,
            uploadsEnabled: storage.available(),
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
    async create(
      userId: string,
      file: File,
      purpose: 'image' | 'header' = 'image',
      prepared?: Awaited<ReturnType<typeof optimizeUserImage>>,
    ) {
      if (!storage.available()) throw new UserFileError('Image storage is not configured.', 503);
      const optimized =
        prepared ??
        (await optimizeUserImage(
          file,
          purpose === 'header' ? { preserveWidth: recommendedHeaderImageWidth } : {},
        ));
      const id = crypto.randomUUID();
      const keys = userFileObjectKeys(userId, id);
      let attemptedUpload = false;
      try {
        return await db.transaction(async tx => {
          await prepareQuota(tx, userId, true);
          // Lock the entitlement across the quota check and both object writes.
          // Concurrent uploads and quota changes cannot overspend the allowance.
          const [quota] = await tx.select().from(quotas).where(eq(quotas.userId, userId));
          const [usage] = await tx.select(usageColumns).from(files).where(eq(files.userId, userId));
          if (
            usage.usedBytes + optimized.image.length + optimized.thumbnail.length >
            quota.quotaBytes
          )
            throw new UserFileError('Storage is full. Delete some images and try again.', 409);
          attemptedUpload = true;
          await storage.put(keys.imageKey, optimized.image);
          await storage.put(keys.thumbnailKey, optimized.thumbnail);
          const [row] = await tx
            .insert(files)
            .values({
              id,
              userId,
              ...keys,
              fileName:
                file.name
                  .split(/[\\/]/)
                  .pop()!
                  .replace(/[\u0000-\u001f\u007f]/g, '')
                  .slice(0, 255) || 'image',
              originalByteSize: file.size,
              byteSize: optimized.image.length,
              thumbnailByteSize: optimized.thumbnail.length,
              width: optimized.width,
              height: optimized.height,
            })
            .returning();
          return dto(row, storage);
        });
      } catch (error) {
        // Also clean up an uncertain/partially successful object write.
        if (attemptedUpload) {
          const cleanup = await Promise.allSettled(
            Object.values(keys).map(key => storage.remove(key)),
          );
          if (cleanup.some(result => result.status === 'rejected'))
            console.error('User image upload cleanup failed', { id });
        }
        throw error;
      }
    },
    async read(id: string, thumbnail: boolean) {
      const [row] = await db
        .select({ imageKey: files.imageKey, thumbnailKey: files.thumbnailKey })
        .from(files)
        .where(eq(files.id, id));
      if (!row) throw new UserFileError('Image not found.', 404);
      return { redirect: storage.publicUrl(thumbnail ? row.thumbnailKey : row.imageKey) };
    },
    async canvasUsage(userId: string, id: string) {
      const [row] = await db.select({ id: files.id }).from(files).where(owned(userId, id));
      if (!row) throw new UserFileError('Image not found.', 404);
      return canvasFileUsage(db, userId, row.id);
    },
    async remove(userId: string, id: string, confirmation?: string) {
      await db.transaction(async tx => {
        // Match upload lock ordering and keep metadata/quota on storage failure for retry.
        await tx.select().from(quotas).where(eq(quotas.userId, userId)).for('update');
        const [row] = await tx.select().from(files).where(owned(userId, id)).for('update');
        if (!row) throw new UserFileError('Image not found.', 404);
        await detachBackgrounds(tx, userId, row.id, confirmation);
        for (const key of [row.imageKey, row.thumbnailKey]) await storage.remove(key);
        // Membership cascades and cover SET NULL happen with the file deletion.
        // Increment revisions first, while holding the same lock as album writes.
        await tx
          .update(userAlbum)
          .set({
            revision: sql`${userAlbum.revision} + 1`,
            updatedAt: new Date().toISOString(),
          })
          .where(
            and(
              eq(userAlbum.userId, userId),
              inArray(
                userAlbum.id,
                tx
                  .select({ albumId: userAlbumItem.albumId })
                  .from(userAlbumItem)
                  .where(eq(userAlbumItem.fileId, id)),
              ),
            ),
          );
        await tx.delete(files).where(owned(userId, id));
      });
      return { id };
    },
  };
}
