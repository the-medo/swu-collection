import { eq, sql } from 'drizzle-orm';
import type { db } from '../../db';
import { canvas } from '../../db/schema/canvas.ts';
import { canvasLayoutSchema } from '../../../shared/types/canvas.ts';

export async function migrateCanvasCards(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  source: string,
  destination: string,
  variants: Record<string, string>,
) {
  // Serialize this rare scan with saves and copies, including those creating a new reference.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('canvas-card-migration'))`);
  const contains = JSON.stringify({ pages: [{ objects: [{ kind: 'card', cardId: source }] }] });
  const rows = await tx
    .select({ id: canvas.id, document: canvas.document })
    .from(canvas)
    .where(sql`${canvas.document} @> ${contains}::jsonb`)
    .for('update');
  let skipped = 0;
  for (const row of rows) {
    const parsed = canvasLayoutSchema.safeParse(row.document);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const document = parsed.data;
    let changed = false;
    for (const object of document.pages.flatMap(page => page.objects)) {
      if (object.kind !== 'card' || object.cardId !== source) continue;
      const variant = Object.prototype.hasOwnProperty.call(variants, object.variantId)
        ? variants[object.variantId]
        : object.variantId;
      if (source === destination && variant === object.variantId) continue;
      object.cardId = destination;
      object.variantId = variant;
      changed = true;
    }
    if (changed)
      await tx
        .update(canvas)
        .set({ document, revision: sql`${canvas.revision}+1`, updatedAt: new Date() })
        .where(eq(canvas.id, row.id));
  }
  if (skipped)
    console.warn('Skipped unsupported Canvas documents during preview migration', skipped);
}
