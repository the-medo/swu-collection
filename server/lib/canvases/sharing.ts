import { checkShareStorage } from './shareStorage.ts';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { db } from '../../db';
import { canvas, canvasShare, canvasShareSlide } from '../../db/schema/canvas.ts';
import { CanvasError } from './service.ts';
import {
  pageWidth,
  canvasSlideLimit,
  isPresentation,
  pageHeight,
  visiblePages,
  canvasLayoutSchema,
} from '../../../shared/types/canvas.ts';
import type { ViewScope } from '../../../shared/canvas/view.ts';

const owned = (userId: string, id: string) => and(eq(canvas.userId, userId), eq(canvas.id, id));
const details = {
  token: canvasShare.token,
  scope: canvasShare.scope,
  slideCount: canvasShare.slideCount,
  liveRevision: canvasShare.liveRevision,
  pageId: canvasShare.pageId,
  createdAt: canvasShare.createdAt,
};

export async function activeShare(userId: string, id: string) {
  const [row] = await db
    .select({ share: details })
    .from(canvas)
    .leftJoin(canvasShare, eq(canvas.id, canvasShare.canvasId))
    .where(owned(userId, id));
  if (!row) throw new CanvasError(404, 'Canvas not found.');
  return row.share;
}

// Only store the rendered pixels. Discard metadata, hidden layers and all
// off-page source objects. Reject animations and oversized decoded images.
async function snapshot(body: ArrayBuffer, scope: ViewScope | 'presentation') {
  try {
    const bytes = Buffer.from(body);
    if (
      scope !== 'presentation' &&
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    )
      throw Error();
    const source = sharp(bytes, { limitInputPixels: 4_200_000 });
    const { format, width, height, pages } = await source.metadata();
    if (
      (scope === 'presentation' ? format !== 'jpeg' : format !== 'png') ||
      (pages ?? 1) !== 1 ||
      width > 4096 ||
      height > 4096 ||
      (scope !== 'everything' && (width !== pageWidth || height !== pageHeight))
    )
      throw Error();
    return await source.flatten().webp({ quality: 94 }).toBuffer();
  } catch {
    throw new CanvasError(400, 'Could not read the canvas image.');
  }
}

export async function publishShare(
  userId: string,
  id: string,
  revision: number,
  scope: ViewScope,
  body: ArrayBuffer,
  live = false,
  pageId?: string,
) {
  if ((live && scope === 'page' && !pageId) || (scope === 'everything' && pageId))
    throw new CanvasError(400, 'Choose a valid page to share.');
  if (await activeShare(userId, id)) throw new CanvasError(409, 'Remove the existing link first.');
  const image = await snapshot(body, scope);
  return db.transaction(async tx => {
    const [row] = await tx
      .select({ revision: canvas.revision, document: canvas.document })
      .from(canvas)
      .where(owned(userId, id))
      .for('update');
    if (!row) throw new CanvasError(404, 'Canvas not found.');
    if (row.revision !== revision)
      throw new CanvasError(409, 'Save the latest canvas before sharing.');
    if (pageId && !visiblePages(canvasLayoutSchema.parse(row.document)).some(p => p.id === pageId))
      throw new CanvasError(400, 'This slide is unavailable.');
    const [share] = await tx
      .insert(canvasShare)
      .values({ canvasId: id, scope, image, liveRevision: live ? revision : null, pageId })
      .onConflictDoNothing()
      .returning(details);
    if (!share) throw new CanvasError(409, 'Remove the existing link first.');
    await checkShareStorage(tx, userId);
    return share;
  });
}

export async function revokeShare(userId: string, id: string, token: string) {
  const [row] = await db
    .delete(canvasShare)
    .where(
      and(
        eq(canvasShare.canvasId, id),
        eq(canvasShare.token, token),
        eq(
          canvasShare.canvasId,
          db.select({ id: canvas.id }).from(canvas).where(owned(userId, id)),
        ),
      ),
    )
    .returning({ id: canvasShare.canvasId });
  if (!row) throw new CanvasError(404, 'Link not found.');
}

// Rendered pixels are the only public data, even for a live page. A late
// upload may never replace a newer revision or a newly issued link.
export async function refreshShare(
  userId: string,
  id: string,
  token: string,
  revision: number,
  body: ArrayBuffer,
) {
  const link = await activeShare(userId, id);
  if (!link || link.token !== token || link.liveRevision === null)
    throw new CanvasError(404, 'Live link not found.');
  if (link.scope === 'presentation') throw new CanvasError(400, 'Expected slides.');
  const image = await snapshot(body, link.scope);
  return db.transaction(async tx => {
    const [row] = await tx
      .select({ revision: canvas.revision })
      .from(canvas)
      .where(owned(userId, id))
      .for('update');
    // An upload may overlap another autosave. Accept only saved revisions
    // strictly newer than the published one, under the same live token.
    if (!row || row.revision < revision) throw new CanvasError(409, 'The canvas has changed.');
    const [updated] = await tx
      .update(canvasShare)
      .set({ image, liveRevision: revision })
      .where(
        and(
          eq(canvasShare.canvasId, id),
          eq(canvasShare.token, token),
          sql`${canvasShare.liveRevision} < ${revision}`,
        ),
      )
      .returning(details);
    if (!updated) throw new CanvasError(409, 'The link has changed.');
    await checkShareStorage(tx, userId);
    return updated;
  });
}

// Encode in sequence to bound decoded memory. Replace the entire set in
// one transaction so readers never see half of a new presentation.
export async function publishSlides(
  userId: string,
  id: string,
  revision: number,
  live: boolean,
  slides: File[],
  token?: string,
  baseRevision?: number,
  signal?: AbortSignal,
) {
  function checkCancelled() {
    if (signal?.aborted) throw new CanvasError(409, 'Publishing cancelled.');
  }
  checkCancelled();
  const link = await activeShare(userId, id);
  if (
    token
      ? link?.token !== token || link.scope !== 'presentation' || link.liveRevision === null
      : !!link
  )
    throw new CanvasError(409, 'The link has changed.');
  if (!slides.length || slides.length > canvasSlideLimit)
    throw new CanvasError(400, 'Invalid slide count.');
  const [before] = await db
    .select({ revision: canvas.revision })
    .from(canvas)
    .where(owned(userId, id));
  if (
    before?.revision !== revision ||
    (link?.liveRevision != null && link.liveRevision >= revision)
  )
    throw new CanvasError(409, 'Save the latest presentation before sharing.');
  // A zero-byte part can only reuse the same position in a verified live revision.
  const reuse = slides.some(f => !f.size);
  if (
    reuse &&
    (!token || baseRevision !== link?.liveRevision || link?.slideCount !== slides.length)
  )
    throw new CanvasError(409, 'Reload the latest presentation.');
  const images: (Buffer | undefined)[] = [];
  for (const slide of slides) {
    checkCancelled();
    images.push(slide.size ? await snapshot(await slide.arrayBuffer(), 'presentation') : undefined);
  }
  checkCancelled();
  return db.transaction(async tx => {
    const [row] = await tx
      .select({ revision: canvas.revision, document: canvas.document })
      .from(canvas)
      .where(owned(userId, id))
      .for('update');
    checkCancelled();
    if (!row || revision !== row.revision)
      throw new CanvasError(409, 'Save the latest presentation before sharing.');
    const doc = canvasLayoutSchema.parse(row.document);
    if (!isPresentation(doc) || doc.pages.length !== images.length)
      throw new CanvasError(400, 'Include every slide in the presentation.');
    const changes = {
      image: images[0],
      slideCount: images.length,
      liveRevision: live || token ? revision : null,
    };
    const [share] = token
      ? await tx
          .update(canvasShare)
          .set(changes)
          .where(
            and(
              eq(canvasShare.canvasId, id),
              eq(canvasShare.token, token),
              eq(canvasShare.scope, 'presentation'),
              reuse ? eq(canvasShare.liveRevision, baseRevision!) : undefined,
              sql`${canvasShare.liveRevision} < ${revision}`,
            ),
          )
          .returning(details)
      : await tx
          .insert(canvasShare)
          .values({ ...changes, image: images[0]!, canvasId: id, scope: 'presentation' })
          .onConflictDoNothing()
          .returning(details);
    if (!share) throw new CanvasError(409, 'The link has changed.');
    if (token && !reuse) await tx.delete(canvasShareSlide).where(eq(canvasShareSlide.token, token));
    const updated = images.flatMap((image, position) =>
      image && position ? [{ image, position, token: share.token }] : [],
    );
    if (updated.length)
      await tx
        .insert(canvasShareSlide)
        .values(updated)
        .onConflictDoUpdate({
          target: [canvasShareSlide.token, canvasShareSlide.position],
          set: { image: sql`excluded.image` },
        });
    await checkShareStorage(tx, userId);
    checkCancelled();
    return share;
  });
}

export async function sharedImage(token: string, knownRevision?: number, position = 0) {
  if (position) {
    const [slide] = await db
      .select({
        revision: canvasShare.liveRevision,
        slideCount: canvasShare.slideCount,
        image: canvasShareSlide.image,
      })
      .from(canvasShareSlide)
      .innerJoin(canvasShare, eq(canvasShare.token, canvasShareSlide.token))
      .where(and(eq(canvasShareSlide.token, token), eq(canvasShareSlide.position, position)));
    if (!slide) throw new CanvasError(404, 'Slide unavailable.');
    return slide;
  }
  const [row] = await db
    .select({
      revision: canvasShare.liveRevision,
      slideCount: canvasShare.slideCount,
      image:
        knownRevision === undefined
          ? canvasShare.image
          : sql<Buffer | null>`case when ${canvasShare.liveRevision} = ${knownRevision} then null else ${canvasShare.image} end`.mapWith(
              canvasShare.image,
            ),
    })
    .from(canvasShare)
    .where(eq(canvasShare.token, token));
  if (!row) throw new CanvasError(404, 'This canvas link is unavailable.');
  return row;
}
