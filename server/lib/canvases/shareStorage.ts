import { sql } from 'drizzle-orm';
import type { Database } from '../creators/types.ts';

export class CanvasError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 413,
    message: string,
  ) {
    super(message);
  }
}

const shareLimitMiB = 100;
// Serialize the final accounting per owner. Read after acquiring the lock so
// concurrent publications on other canvases cannot both spend the same space.
export async function checkShareStorage(tx: Database, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('canvas-share-storage'), hashtext(${userId}))`,
  );
  const [usage] = await tx.execute(sql`select public.canvas_share_bytes(${userId}) as bytes`);
  if (Number(usage.bytes) > shareLimitMiB * 1024 * 1024)
    throw new CanvasError(
      413,
      `Shared images exceed your ${shareLimitMiB} MiB limit. Remove an old Canvas link and try again.`,
    );
}
