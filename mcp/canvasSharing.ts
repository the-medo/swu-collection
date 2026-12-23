import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { canvasShare, canvasShareSlide } from '../server/db/schema/canvas.ts';
import { checkShareStorage } from '../server/lib/canvases/shareStorage.ts';
import type { Database } from '../server/lib/creators/types.ts';
import { MCP_CANVAS_PUBLISH_SCOPE, MCP_CANVAS_READ_SCOPE } from '../shared/mcp/config.ts';
import { revisionSchema } from '../shared/types/canvas.ts';
import { inputHash, mutation, readMutationReceipt } from './articles/receipts.ts';
import { articleCatalog } from './articles/catalog.ts';
import { defineTool, readOnly, write } from './tools/definition.ts';
import { ToolFailure } from './tools/results.ts';
import { assertOwner, imagesFor, load, lockDependencies } from './canvasStore.ts';
import { renderCanvas, renderPages } from './canvasRender.ts';

export const shareId = z.string().regex(/^[a-f0-9]{64}$/);
export const target = {
  scope: z.enum(['page', 'everything', 'presentation']),
  pageId: z.uuid().optional(),
};
export const writeFields = {
  canvasId: z.uuid(),
  expectedRevision: revisionSchema.shape.revision,
  requestId: z.uuid(),
};
const publish = [MCP_CANVAS_READ_SCOPE, MCP_CANVAS_PUBLISH_SCOPE] as const;
export async function activeLink(db: Database, userId: string, id: string) {
  const [row] = await db
    .select({
      scope: canvasShare.scope,
      liveRevision: canvasShare.liveRevision,
      pageId: canvasShare.pageId,
      slideCount: canvasShare.slideCount,
      createdAt: canvasShare.createdAt,
      token: sql<string>`public.mcp_canvas_link_token(${userId},${id})`,
    })
    .from(canvasShare)
    .where(eq(canvasShare.canvasId, id));
  if (!row?.token) return null;
  return {
    ...row,
    shareId: inputHash(row.token),
    mode: row.liveRevision === null ? ('fixed' as const) : ('live' as const),
  };
}
type Link = NonNullable<Awaited<ReturnType<typeof activeLink>>>;
export function info(link: Link | null, origin?: string) {
  if (!link) return null;
  const { token, ...metadata } = link;
  return { ...metadata, ...(origin ? { url: origin + '/canvas/view#' + token } : {}) };
}
export function checkLive(
  link: Link | null,
  input: { publishLive?: boolean; expectedShareId?: string },
) {
  if (link?.mode === 'live') {
    if (!input.publishLive || input.expectedShareId !== link.shareId)
      throw new ToolFailure(
        'Review the live link in get_canvas. Confirm publishLive and expectedShareId to update its public image.',
        409,
      );
    return link;
  }
  if (input.publishLive || input.expectedShareId)
    throw new ToolFailure('The live link has changed. Read the canvas again.', 409);
  return null;
}
// The caller holds the parent row lock. Web revocation can race the read,
// so a missing deletion must never resurrect the old token.
async function remove(tx: Database, id: string) {
  const [removed] = await tx
    .delete(canvasShare)
    .where(eq(canvasShare.canvasId, id))
    .returning({ id: canvasShare.canvasId });
  if (!removed) throw new ToolFailure('The link has changed.', 409);
}
type Publication = Pick<Link, 'scope' | 'pageId' | 'token' | 'mode'> & { createdAt?: Date };
export async function storeLink(
  tx: Database,
  userId: string,
  id: string,
  revision: number,
  link: Publication,
  frames: Buffer[],
) {
  if (link.createdAt) await remove(tx, id);
  await tx.insert(canvasShare).values({
    canvasId: id,
    token: link.token,
    createdAt: link.createdAt,
    scope: link.scope,
    pageId: link.pageId,
    liveRevision: link.mode === 'live' ? revision : null,
    slideCount: link.scope === 'presentation' ? frames.length : null,
    image: frames[0],
  });
  if (frames.length > 1)
    await tx
      .insert(canvasShareSlide)
      .values(frames.slice(1).map((image, i) => ({ image, token: link.token, position: i + 1 })));
  await checkShareStorage(tx, userId);
}
export function sharingTools(database: Database) {
  return [
    defineTool({
      name: 'get_canvas_share',
      description:
        'Get the current read-only link for your canvas. Treat its URL as private. Anyone with the URL can view it.',
      scopes: publish,
      annotations: readOnly,
      inputSchema: z.object({ canvasId: z.uuid() }),
      execute: async ({ canvasId }, { actor, websiteOrigin }) => {
        await assertOwner(database, actor.userId, canvasId);
        return { share: info(await activeLink(database, actor.userId, canvasId), websiteOrigin) };
      },
      count: r => Number(!!r.share),
    }),
    defineTool({
      name: 'create_canvas_share',
      description:
        'Create one view-only link using saved pixels. Choose fixed snapshot or live updates, page (defaults to first), everything including off-page content, or presentation. Revoke any existing link first.',
      scopes: publish,
      annotations: { ...write, openWorldHint: true, destructiveHint: false },
      inputSchema: z.object({ ...writeFields, ...target, mode: z.enum(['fixed', 'live']) }),
      execute: async (input, { actor, websiteOrigin }) => {
        const { canvasId: id, expectedRevision: rev, requestId } = input;
        const { userId } = actor;
        const name = 'create_canvas_share';
        const replay = (db: Database) => assertOwner(db, userId, id);
        type Receipt = { canvasId: string; shareId: string; revision: number };
        let receipt = await readMutationReceipt<Receipt>(
          database,
          actor,
          name,
          requestId,
          input,
          replay,
        );
        if (!receipt) {
          const current = await load(database, userId, id, rev);
          if (await activeLink(database, userId, id))
            throw new ToolFailure('Revoke the existing link first.', 409);
          const { output, pageIds } = await renderCanvas(
            current.draft,
            input,
            await articleCatalog(database)(),
            await imagesFor(database, userId, renderPages(current.draft, input)),
            'webp',
          );
          receipt = await mutation<Receipt>(
            database,
            actor,
            name,
            requestId,
            input,
            async tx => {
              await lockDependencies(tx, userId);
              await load(tx, userId, id, rev, true);
              if (await activeLink(tx, userId, id))
                throw new ToolFailure('Revoke the existing link first.', 409);
              const token = crypto.randomUUID();
              await storeLink(
                tx,
                userId,
                id,
                rev,
                { ...input, token, pageId: input.scope === 'page' ? pageIds[0] : null },
                output,
              );
              return { canvasId: id, revision: rev, shareId: inputHash(token) };
            },
            replay,
          );
        }
        // Receipts never store or replay a token for a replaced link.
        const current = await activeLink(database, userId, id);
        return {
          ...receipt,
          share: current?.shareId === receipt.shareId ? info(current, websiteOrigin) : null,
        };
      },
      count: r => Number(!!r.share),
    }),
    defineTool({
      name: 'revoke_canvas_share',
      description:
        'Revoke the specific fixed or live link by shareId from get_canvas_share. The canvas remains private and editable.',
      scopes: publish,
      annotations: { ...write, openWorldHint: true },
      inputSchema: z.object({
        canvasId: writeFields.canvasId,
        requestId: writeFields.requestId,
        shareId,
      }),
      execute: async (input, { actor }) =>
        mutation(
          database,
          actor,
          'revoke_canvas_share',
          input.requestId,
          input,
          async tx => {
            await assertOwner(tx, actor.userId, input.canvasId, true);
            const link = await activeLink(tx, actor.userId, input.canvasId);
            if (link?.shareId !== input.shareId)
              throw new ToolFailure('The link has changed.', 409);
            await remove(tx, input.canvasId);
            return { canvasId: input.canvasId, revoked: true };
          },
          db => assertOwner(db, actor.userId, input.canvasId),
        ),
      count: () => 1,
    }),
  ] as const;
}
