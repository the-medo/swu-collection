import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { canvas, canvasSnapshot, canvasVersion } from '../server/db/schema/canvas.ts';
import { previewCard } from '../server/db/schema/preview_card.ts';
import {
  backgroundUrls,
  backgroundIds,
  clearBackgroundImage,
  lockBackgrounds,
} from '../server/lib/canvases/backgrounds.ts';
import { recoverMigratedCards } from '../server/lib/canvases/recoverPrintings.ts';
import type { Database } from '../server/lib/creators/types.ts';
import {
  draftSchema,
  canvasRequestLimit,
  isPresentation,
  type CanvasDraft,
  type CanvasPage,
} from '../shared/types/canvas.ts';
import { checkPrintings } from '../shared/canvas/printings.ts';
import { changesLockedObjects } from '../shared/canvas/editing.ts';
import type { CardList } from '../lib/swu-resources/types.ts';
import { ToolFailure } from './tools/results.ts';
import { editDraft, type operations } from './canvasDraft.ts';
import type { z } from 'zod';

export const fields = {
  canvasId: canvas.id,
  title: canvas.title,
  revision: canvas.revision,
  updatedAt: canvas.updatedAt,
};
export const owned = (userId: string, id: string) =>
  and(eq(canvas.userId, userId), eq(canvas.id, id));
export async function assertOwner(db: Database, userId: string, id: string, lock = false) {
  const query = db.select({ id: canvas.id }).from(canvas).where(owned(userId, id));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw new ToolFailure('Canvas not found.', 404);
}
export async function lockDependencies(tx: Database, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('canvas-card-migration'))`);
  await lockBackgrounds(tx, userId);
}
export async function load(
  db: Database,
  userId: string,
  id: string,
  expected?: number,
  lock = false,
) {
  const query = db
    .select({ ...fields, document: canvas.document })
    .from(canvas)
    .where(owned(userId, id));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw new ToolFailure('Canvas not found.', 404);
  if (expected !== undefined && expected !== row.revision)
    throw new ToolFailure(
      'Canvas changed. Read the latest revision and retry with a new requestId.',
      409,
    );
  return {
    canvasId: id,
    revision: row.revision,
    updatedAt: row.updatedAt,
    draft: draftSchema.parse({ title: row.title, document: row.document }),
  };
}
type Current = Awaited<ReturnType<typeof load>>;
export async function version(db: Database, current: Current, revision?: number) {
  if (revision === undefined || revision === current.revision) return current.draft;
  const [row] = await db
    .select({ title: canvasVersion.title, document: canvasVersion.document })
    .from(canvasVersion)
    .where(and(eq(canvasVersion.canvasId, current.canvasId), eq(canvasVersion.revision, revision)));
  if (row) return draftSchema.parse(row);
  const [named] = await db
    .select({ draft: canvasSnapshot.draft })
    .from(canvasSnapshot)
    .where(
      and(eq(canvasSnapshot.canvasId, current.canvasId), eq(canvasSnapshot.revision, revision)),
    );
  if (!named) throw new ToolFailure('Canvas revision not found.', 404);
  return draftSchema.parse(named.draft);
}
export async function listVersions(db: Database, current: Current) {
  const items = await db
    .select({
      revision: canvasVersion.revision,
      title: canvasVersion.title,
      savedAt: canvasVersion.savedAt,
    })
    .from(canvasVersion)
    .where(eq(canvasVersion.canvasId, current.canvasId))
    .orderBy(desc(canvasVersion.revision))
    .limit(25);
  const rows = new Map(
    [
      { revision: current.revision, title: current.draft.title, savedAt: current.updatedAt },
      ...items,
    ].map(r => [
      r.revision,
      { ...r, name: null as string | null, snapshotId: null as string | null },
    ]),
  );
  const names = await db
    .select({
      snapshotId: canvasSnapshot.id,
      revision: canvasSnapshot.revision,
      name: canvasSnapshot.name,
      title: sql<string>`${canvasSnapshot.draft}->>'title'`,
      savedAt: canvasSnapshot.createdAt,
    })
    .from(canvasSnapshot)
    .where(eq(canvasSnapshot.canvasId, current.canvasId));
  for (const name of names)
    rows.set(name.revision, { ...name, savedAt: rows.get(name.revision)?.savedAt ?? name.savedAt });
  return [...rows.values()].sort((a, b) => b.revision - a.revision);
}
function diff<T extends { id: string }>(from: T[], to: T[]) {
  const previous = new Map(from.map(o => [o.id, o]));
  const existing = new Set(to.map(o => o.id));
  const oldOrder = from.filter(o => existing.has(o.id));
  const common = to.filter(o => previous.has(o.id));
  return {
    added: to.filter(o => !previous.has(o.id)).map(o => o.id),
    removed: from.filter(o => !existing.has(o.id)).map(o => o.id),
    reordered: common.some((o, i) => o.id !== oldOrder[i].id),
    changed: common.flatMap(o => {
      const before = previous.get(o.id)!;
      const fields = [...new Set([...Object.keys(before), ...Object.keys(o)])].filter(
        k => JSON.stringify(before[k as keyof T]) !== JSON.stringify(o[k as keyof T]),
      );
      return fields.length ? [{ id: o.id, fields }] : [];
    }),
  };
}
export function compare(from: CanvasDraft, to: CanvasDraft) {
  const pages = (draft: CanvasDraft) =>
    draft.document.pages.map(({ id, background, source }) => ({ id, background, source }));
  return {
    titleChanged: from.title !== to.title,
    typeChanged: isPresentation(from.document) !== isPresentation(to.document),
    pages: diff(pages(from), pages(to)),
    contents: to.document.pages.flatMap(page => {
      const old = from.document.pages.find(p => p.id === page.id);
      if (!old) return [];
      return [
        {
          pageId: page.id,
          objects: diff(old.objects, page.objects),
          groups: diff(old.groups, page.groups),
        },
      ];
    }),
  };
}
export async function imagesFor(db: Database, userId: string, pages: CanvasPage[]) {
  const ids = backgroundIds(pages);
  const images = await backgroundUrls(db, userId, ids);
  if (ids.some(id => !images[id]))
    throw new ToolFailure('Choose an existing background from your own uploads.', 404);
  return images;
}
export async function validated(
  db: Database,
  userId: string,
  value: CanvasDraft,
  catalog: CardList,
  current?: CanvasDraft,
) {
  const draft = draftSchema.parse(value);
  if (Buffer.byteLength(JSON.stringify({ ...draft, revision: 2147483646 })) > canvasRequestLimit)
    throw new ToolFailure('Canvas too large.', 413);
  // Pre-library images are private to the web editor. Existing placements
  // may survive a text or layout edit, but new references require an upload.
  const backgroundChanges = draft.document.pages.filter(
    page =>
      !current?.document.pages.some(
        p => p.id === page.id && p.background.imageId === page.background.imageId,
      ),
  );
  await imagesFor(db, userId, backgroundChanges);
  const ids = checkPrintings(draft, catalog, current?.document);
  if (!ids) throw new ToolFailure('A card or printing is unavailable.');
  if (ids.length) {
    const active = await db
      .select({ id: previewCard.id })
      .from(previewCard)
      .where(and(eq(previewCard.status, 'active'), inArray(previewCard.cardId, ids)));
    if (active.length !== ids.length)
      throw new ToolFailure('The catalog changed. Refresh your cards.', 409);
  }
  return draft;
}
type Edits = z.infer<typeof operations>;
export async function sourcesFor(db: Database, userId: string, edits: Edits) {
  const revisions = new Map<string, number>();
  for (const op of edits) {
    if (op.op !== 'copyFromCanvas') continue;
    const old = revisions.get(op.sourceCanvasId);
    if (old !== undefined && old !== op.sourceRevision)
      throw new ToolFailure('Use one revision per source.');
    revisions.set(op.sourceCanvasId, op.sourceRevision);
  }
  const sources = new Map<string, CanvasDraft>();
  for (const [id, revision] of revisions)
    sources.set(id, (await load(db, userId, id, revision)).draft);
  return sources;
}
// Historical layouts can predate an official printing or an upload deletion.
// Use the same recovery rules for a visual check and a subsequent restore.
export async function recoverVersion(
  db: Database,
  userId: string,
  current: Current,
  revision: number | undefined,
  catalog: CardList,
) {
  const value = await version(db, current, revision);
  let missingBackgrounds = 0;
  if (value === current.draft) return { draft: value, missingBackgrounds };
  await recoverMigratedCards(db, value, catalog);
  const urls = await backgroundUrls(db, userId, backgroundIds(value.document.pages));
  for (const page of value.document.pages) {
    if (page.background.imageId && !urls[page.background.imageId]) {
      clearBackgroundImage(page);
      missingBackgrounds++;
    }
  }

  return { draft: value, missingBackgrounds };
}
export async function proposed(
  db: Database,
  userId: string,
  current: Current,
  input: { operations: Edits } | { restoreRevision: number },
  catalog: CardList,
) {
  let value: CanvasDraft;
  let missingBackgrounds = 0;
  if ('operations' in input) {
    const sources = await sourcesFor(db, userId, input.operations);
    value = editDraft(
      current.draft,
      input.operations,
      catalog,
      sources,
      current.canvasId + ':' + current.revision,
    );
  } else {
    if (input.restoreRevision >= current.revision)
      throw new ToolFailure('Select an earlier revision.');
    ({ draft: value, missingBackgrounds } = await recoverVersion(
      db,
      userId,
      current,
      input.restoreRevision,
      catalog,
    ));
    if (
      current.draft.document.pages.some(before =>
        changesLockedObjects(
          before,
          value.document.pages.find(p => p.id === before.id),
        ),
      )
    )
      throw new ToolFailure('Unlock affected objects before restoring this version.');
  }
  return { draft: await validated(db, userId, value, catalog, current.draft), missingBackgrounds };
}
