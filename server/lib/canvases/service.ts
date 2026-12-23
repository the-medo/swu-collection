import { checkPrintings } from '../../../shared/canvas/printings.ts';
import { and, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import {
  backgroundIds,
  backgroundUrls,
  clearBackgroundImage,
  lockBackgrounds,
} from './backgrounds.ts';
import { db } from '../../db';
import { canvas, canvasShare, canvasVersion } from '../../db/schema/canvas.ts';
import { previewCard } from '../../db/schema/preview_card.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { recoverMigratedCards } from './recoverPrintings.ts';
import { CanvasError } from './shareStorage.ts';
import type { CardList } from '../../../lib/swu-resources/types.ts';
import {
  blankCanvas,
  isPresentation,
  visiblePages,
  canvasLayoutSchema,
  type CanvasImages,
  type CanvasDraft,
  type CanvasPage,
  type CanvasRecord,
  type CanvasTile,
  type CanvasFilters,
} from '../../../shared/types/canvas.ts';
import { copyPage } from '../../../shared/canvas/copy.ts';
import { endpoint } from '../../../shared/canvas/geometry.ts';

export { CanvasError } from './shareStorage.ts';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Row = typeof canvas.$inferSelect;
const layoutFields = {
  id: canvas.id,
  title: canvas.title,
  revision: canvas.revision,
  document: canvas.document,
  createdAt: canvas.createdAt,
  updatedAt: canvas.updatedAt,
};
type LayoutRow = Pick<Row, keyof typeof layoutFields>;
const owned = (userId: string, id: string) => and(eq(canvas.userId, userId), eq(canvas.id, id));
function summary(row: LayoutRow) {
  const { id, title, revision, createdAt, updatedAt } = row;
  return {
    id,
    title,
    revision,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
function readLayout(document: unknown) {
  const parsed = canvasLayoutSchema.safeParse(document);
  if (!parsed.success)
    throw new CanvasError(409, 'This canvas requires a different editor version.');
  return parsed.data;
}
function read(row?: LayoutRow & { images?: CanvasImages | null }): CanvasRecord {
  if (!row) throw new CanvasError(404, 'Canvas not found.');
  const document = readLayout(row.document);
  return {
    ...summary(row),
    document: row.images ? { ...document, images: row.images } : document,
  };
}
function tile(
  row: LayoutRow & { thumbnail: string | null; sharing: CanvasTile['sharing'] },
): CanvasTile {
  const document = canvasLayoutSchema.safeParse(row.document);
  const details = {
    ...summary(row),
    sharing: row.sharing,
    presentation: document.success && isPresentation(document.data),
  };
  if (!document.success) return { ...details, preview: null };
  const page = document.data.pages[0];
  // Keep the main shapes and a few representative printings. Never send note bodies.
  let remaining = 12;
  const preview: CanvasPage = {
    ...page,
    groups: [],
    objects: page.objects.slice(0, 100).map(o => {
      if (o.kind === 'arrow')
        return { ...o, start: endpoint(page, o.start), end: endpoint(page, o.end) };
      if (o.kind === 'note') return { ...o, text: '' };
      if (o.kind === 'headline' || o.kind === 'highlight') return o;
      if (o.kind === 'card' && remaining > 0) {
        remaining--;
        return o;
      }
      return {
        id: o.id,
        kind: 'highlight',
        x: o.x,
        y: o.y,
        w: o.w,
        h: o.h,
        rotation: o.rotation,
        color: o.kind === 'card' ? '#ffffff' : o.color,
      };
    }),
  };
  const imageId = page.background.imageId;
  const image = row.thumbnail;
  return { ...details, preview, images: imageId && image ? { [imageId]: image } : undefined };
}

// Keep only the private, embedded images still in use, without uploading them.
function retainedBackgrounds(row: Pick<Row, 'images' | 'thumbnails'>, pages: CanvasPage[]) {
  if (!row.images) return;
  const ids = new Set(backgroundIds(pages));
  const keep = (images: CanvasImages | null) => {
    const entries = Object.entries(images ?? {}).filter(([id]) => ids.has(id));
    return entries.length ? Object.fromEntries(entries) : null;
  };
  return { images: keep(row.images), thumbnails: keep(row.thumbnails) };
}

async function resolveBackgrounds(
  connection: Transaction | typeof db,
  userId: string,
  pages: CanvasPage[],
  legacy?: CanvasImages | null,
  missing: 'reject' | 'clear' = 'reject',
) {
  const ids = backgroundIds(pages);
  if (!ids.length) return;
  const urls: CanvasImages = await backgroundUrls(connection, userId, ids);
  for (const page of pages) {
    const id = page.background.imageId;
    if (!id) continue;
    if (legacy?.[id]) urls[id] = legacy[id];
    if (urls[id]) continue;
    if (missing === 'reject')
      throw new CanvasError(400, 'Background unavailable. Choose another image from your uploads.');
    clearBackgroundImage(page);
  }
  return Object.keys(urls).length ? urls : undefined;
}

// A cold cache can query the database. Resolve it before holding a transaction connection.
async function catalogFor(draft: CanvasDraft) {
  return draft.document.pages.some(page => page.objects.some(o => o.kind === 'card'))
    ? getMergedCardList()
    : undefined;
}
async function validateCards(
  tx: Transaction,
  draft: CanvasDraft,
  catalog: CardList | undefined,
  current?: CanvasDraft['document'],
) {
  if (!catalog) return;
  const previews = checkPrintings(draft, catalog, current);
  if (!previews)
    throw new CanvasError(400, 'A card or printing is unavailable. Choose a replacement.');
  // Lock active previews until commit so a concurrent migration sees this write.
  if (previews.length) {
    const active = await tx
      .select({ id: previewCard.id })
      .from(previewCard)
      .where(and(inArray(previewCard.cardId, previews), eq(previewCard.status, 'active')))
      .for('share');
    if (active.length !== previews.length)
      throw new CanvasError(409, 'The card catalog changed. Refresh your canvas.');
  }
}

async function checked(tx: Transaction, userId: string, id: string, revision: number) {
  const [row] = await tx
    .select({
      ...layoutFields,
      images: canvas.images,
      thumbnails: canvas.thumbnails,
    })
    .from(canvas)
    .where(owned(userId, id))
    .for('update');
  if (!row) throw new CanvasError(404, 'Canvas not found.');
  if (row.revision !== revision)
    throw new CanvasError(409, 'This canvas changed in another session.');
  return row;
}

export const canvasService = {
  async list(
    userId: string,
    cursor?: { createdAt: string; id: string },
    filters: CanvasFilters = {},
  ) {
    const sharing = sql<
      CanvasTile['sharing']
    >`case when ${canvasShare.canvasId} is null then 'private' when ${canvasShare.liveRevision} is null then 'fixed' else 'live' end`;
    // Match isPresentation for layouts saved before the type selector existed.
    const type = sql`coalesce(${canvas.document}->>'type', case when jsonb_array_length(${canvas.document}->'pages') > 1 then 'presentation' else 'classic' end)`;
    const rows = await db
      .select({
        ...layoutFields,
        sharing,
        thumbnail: sql<
          string | null
        >`${canvas.thumbnails} ->> (${canvas.document} #>> '{pages,0,background,imageId}')`,
      })
      .from(canvas)
      .leftJoin(canvasShare, eq(canvasShare.canvasId, canvas.id))
      .where(
        and(
          eq(canvas.userId, userId),
          filters.search
            ? sql`strpos(lower(${canvas.title}), lower(${filters.search})) > 0`
            : undefined,
          filters.type ? eq(type, filters.type) : undefined,
          filters.sharing ? eq(sharing, filters.sharing) : undefined,
          cursor
            ? sql`(${canvas.createdAt},${canvas.id}) < (${cursor.createdAt}::timestamptz,${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(canvas.createdAt), desc(canvas.id))
      .limit(13);
    const items = rows.slice(0, 12).map(tile);
    const covers = items.flatMap(item => (item.preview && !item.images ? [item.preview] : []));
    const urls: CanvasImages = await backgroundUrls(db, userId, backgroundIds(covers), true);
    for (const item of items) {
      const id = item.preview?.background.imageId;
      if (id && urls[id]) item.images = { [id]: urls[id] };
    }
    const last = items[items.length - 1];
    return { items, next: rows.length > 12 ? { createdAt: last.createdAt, id: last.id } : null };
  },
  async versions(userId: string, id: string) {
    const rows = await db
      .select({
        version: {
          revision: canvasVersion.revision,
          title: canvasVersion.title,
          savedAt: canvasVersion.savedAt,
        },
      })
      .from(canvas)
      .leftJoin(canvasVersion, eq(canvas.id, canvasVersion.canvasId))
      .where(owned(userId, id))
      .orderBy(desc(canvasVersion.revision))
      .limit(25);
    if (!rows.length) throw new CanvasError(404, 'Canvas not found.');
    return rows.flatMap(({ version }) => (version ? [version] : []));
  },
  // Prepare a preview for restoration. The editor applies it as a new, revision-checked save.
  async recover(userId: string, id: string, source: number | CanvasDraft) {
    const [row] = await db
      .select({
        images: canvas.images,
        title: canvasVersion.title,
        document: canvasVersion.document,
      })
      .from(canvas)
      .leftJoin(
        canvasVersion,
        and(
          eq(canvas.id, canvasVersion.canvasId),
          eq(canvasVersion.revision, typeof source === 'number' ? source : -1),
        ),
      )
      .where(owned(userId, id));
    if (!row || (typeof source === 'number' && !row.document))
      throw new CanvasError(404, 'Version unavailable.');
    const draft: CanvasDraft =
      typeof source === 'number'
        ? { title: row.title!, document: readLayout(row.document) }
        : source;
    const catalog = await catalogFor(draft);
    if (catalog) await db.transaction(tx => recoverMigratedCards(tx, draft, catalog));
    const missing = backgroundIds(draft.document.pages);
    draft.document.images = await resolveBackgrounds(
      db,
      userId,
      draft.document.pages,
      row.images,
      'clear',
    );
    return { draft, missingBackgrounds: missing.some(id => !draft.document.images?.[id]) };
  },
  async get(userId: string, id: string) {
    const [row] = await db
      .select({ ...layoutFields, images: canvas.images })
      .from(canvas)
      .where(owned(userId, id));
    const record = read(row);
    // A deletion can commit between the layout and file reads.
    record.document.images = await resolveBackgrounds(
      db,
      userId,
      record.document.pages,
      row.images,
      'clear',
    );
    return record;
  },
  async create(
    userId: string,
    draft = blankCanvas(),
    source?: Pick<CanvasRecord, 'id' | 'revision'>,
  ) {
    const catalog = await catalogFor(draft);
    return db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('canvas-card-migration'))`);
      if (backgroundIds(draft.document.pages).length) await lockBackgrounds(tx, userId);
      // Copies have fresh placement IDs. Retain missing printings only if
      // they occur in a saved version owned by this user.
      let existing: CanvasDraft['document'] | undefined;
      const input = source ? structuredClone(draft) : draft;
      let legacy: Pick<Row, 'images' | 'thumbnails'> | undefined;
      if (source) {
        if (catalog) await recoverMigratedCards(tx, input, catalog);
        const [row] = await tx
          .select({ ...layoutFields, images: canvas.images, thumbnails: canvas.thumbnails })
          .from(canvas)
          .where(owned(userId, source.id))
          .for('share');
        if (row && row.revision >= source.revision) {
          existing = canvasLayoutSchema.safeParse(row.document).data;
          legacy = retainedBackgrounds(row, input.document.pages);
        }
      }
      await validateCards(tx, input, catalog, existing);
      const { images: _, ...document } = input.document;
      // Saving a conflicted tab as a copy must preserve edits even when
      // the owner has deleted a background in another tab.
      const images = await resolveBackgrounds(
        tx,
        userId,
        document.pages,
        legacy?.images,
        source ? 'clear' : 'reject',
      );
      const [row] = await tx
        .insert(canvas)
        .values({ userId, title: input.title, document, ...legacy })
        .returning();
      return read({ ...row, images });
    });
  },
  async save(
    userId: string,
    id: string,
    { revision, ...draft }: CanvasDraft & { revision: number },
  ) {
    const catalog = await catalogFor(draft);
    const { images: _, ...document } = draft.document;
    return db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('canvas-card-migration'))`);
      if (backgroundIds(document.pages).length) await lockBackgrounds(tx, userId);
      const stored = await checked(tx, userId, id, revision);
      const current = read(stored);
      await resolveBackgrounds(tx, userId, document.pages, current.document.images);
      await validateCards(tx, draft, catalog, current.document);
      // Never silently retarget a live page link when its slide is deleted or hidden.
      if (!isPresentation(document) && isPresentation(current.document))
        await tx
          .delete(canvasShare)
          .where(
            and(
              eq(canvasShare.canvasId, id),
              eq(canvasShare.scope, 'presentation'),
              isNotNull(canvasShare.liveRevision),
            ),
          );
      const retained = visiblePages(draft.document).map(p => p.id);
      if (visiblePages(current.document).some(p => !retained.includes(p.id)))
        await tx
          .delete(canvasShare)
          .where(
            and(
              eq(canvasShare.canvasId, id),
              isNotNull(canvasShare.liveRevision),
              notInArray(canvasShare.pageId, retained),
            ),
          );
      const [row] = await tx
        .update(canvas)
        .set({
          title: draft.title,
          document,
          ...retainedBackgrounds(stored, document.pages),
          updatedAt: new Date(),
          revision: revision + 1,
        })
        .where(and(owned(userId, id), eq(canvas.revision, revision)))
        .returning(layoutFields);
      return read(row);
    });
  },
  async duplicate(userId: string, id: string, revision: number) {
    return db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('canvas-card-migration'))`);
      await lockBackgrounds(tx, userId);
      const source = await checked(tx, userId, id, revision);
      const current = read(source);
      const images = await resolveBackgrounds(
        tx,
        userId,
        current.document.pages,
        source.images,
        'clear',
      );
      const [row] = await tx
        .insert(canvas)
        .values({
          userId,
          title: current.title.slice(0, 132) + ' (copy)',
          document: { ...source.document, pages: current.document.pages.map(copyPage) },
          ...retainedBackgrounds(source, current.document.pages),
        })
        .returning();
      return read({ ...row, images });
    });
  },
  async delete(userId: string, id: string, revision: number) {
    return db.transaction(async tx => {
      await checked(tx, userId, id, revision);
      await tx.delete(canvas).where(and(owned(userId, id), eq(canvas.revision, revision)));
      return { id };
    });
  },
};
