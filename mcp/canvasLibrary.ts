import { z } from 'zod';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { canvas, canvasSnapshot } from '../server/db/schema/canvas.ts';
import { recoverMigratedCards } from '../server/lib/canvases/recoverPrintings.ts';
import {
  backgroundUrls,
  backgroundIds,
  clearBackgroundImage,
} from '../server/lib/canvases/backgrounds.ts';
import type { Database } from '../server/lib/creators/types.ts';
import {
  MCP_CANVAS_READ_SCOPE as READ,
  MCP_CANVAS_WRITE_SCOPE as WRITE,
} from '../shared/mcp/config.ts';
import { draftSchema, revisionSchema, type CanvasDraft } from '../shared/types/canvas.ts';
import { copyPage } from '../shared/canvas/copy.ts';
import { defineTool, readOnly, write } from './tools/definition.ts';
import { ToolFailure } from './tools/results.ts';
import { mutation, readMutationReceipt, type ArticleActor } from './articles/receipts.ts';
import { articleCatalog } from './articles/catalog.ts';
import {
  assertOwner,
  load,
  lockDependencies,
  validated,
  version,
  recoverVersion,
} from './canvasStore.ts';
import { refill, sourceScopes, syncDraft } from './canvasSync.ts';

const read = [READ] as const,
  save = [READ, WRITE] as const;
const requestId = z.uuid(),
  snapshotId = z.uuid();
const saved = { canvasId: z.uuid(), revision: revisionSchema.shape.revision, requestId };
const name = z.string().trim().min(1).max(100);
const snapshot = z.object({ ...saved, name });
const templateKey = (userId: string, id: string) =>
  and(
    eq(canvasSnapshot.userId, userId),
    eq(canvasSnapshot.id, id),
    isNull(canvasSnapshot.canvasId),
  );
function copy(draft: CanvasDraft, title: string) {
  return { title, document: { ...draft.document, pages: draft.document.pages.map(copyPage) } };
}
export function libraryTools(database: Database) {
  const cards = articleCatalog(database);
  function capture(actor: ArticleActor, input: z.infer<typeof snapshot>, template: boolean) {
    const { userId } = actor;
    const { canvasId, revision, name, requestId } = input;
    return mutation(
      database,
      actor,
      template ? 'save_canvas_template' : 'name_canvas_version',
      requestId,
      input,
      async tx => {
        const current = await load(tx, userId, canvasId, undefined, true);
        const draft = await version(tx, current, revision);
        const parent = template ? null : canvasId;
        const where = template
          ? and(eq(canvasSnapshot.userId, userId), isNull(canvasSnapshot.canvasId))
          : eq(canvasSnapshot.canvasId, canvasId);
        // Lock before counting templates across different source canvases.
        if (template)
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('canvas-templates'),hashtext(${userId}))`,
          );
        const prior = await tx
          .select({ id: canvasSnapshot.id, revision: canvasSnapshot.revision })
          .from(canvasSnapshot)
          .where(where);
        const existing = !template && prior.find(row => row.revision === revision);
        if (existing) {
          await tx
            .update(canvasSnapshot)
            .set({ name })
            .where(and(eq(canvasSnapshot.id, existing.id), eq(canvasSnapshot.userId, userId)));
          return { snapshotId: existing.id, revision, name };
        }
        if (prior.length >= (template ? 100 : 50))
          throw new ToolFailure('Remove a saved template or named revision to free space.', 413);
        const [row] = await tx
          .insert(canvasSnapshot)
          .values({ userId, canvasId: parent, revision, name, draft })
          .returning({ snapshotId: canvasSnapshot.id });
        return { ...row, revision, name };
      },
      async (db, result) => {
        const [row] = await db
          .select({ id: canvasSnapshot.id })
          .from(canvasSnapshot)
          .where(
            and(
              eq(canvasSnapshot.id, String(result.snapshotId)),
              eq(canvasSnapshot.userId, userId),
            ),
          );
        if (!row) throw new ToolFailure('Saved snapshot no longer available.', 404);
      },
    );
  }
  return [
    defineTool({
      name: 'name_canvas_version',
      description:
        'Save or rename a revision by number. Keeps it beyond the rolling 25 saves, until removed or its canvas is deleted. Up to 50 named versions per canvas.',
      scopes: save,
      annotations: write,
      inputSchema: snapshot,
      execute: (input, { actor }) => capture(actor, input, false),
      count: () => 1,
    }),
    defineTool({
      name: 'save_canvas_template',
      description:
        'Save an independent private template from a canvas revision. All pages, layout, groups, text, backgrounds and notes are included. Up to 100 templates.',
      scopes: save,
      annotations: { ...write, destructiveHint: false },
      inputSchema: snapshot,
      execute: (input, { actor }) => capture(actor, input, true),
      count: () => 1,
    }),
    defineTool({
      name: 'list_canvas_templates',
      description: 'List your reusable private templates by name and snapshotId.',
      scopes: read,
      annotations: readOnly,
      inputSchema: z.object({}),
      execute: async (_input, { actor }) => ({
        items: await database
          .select({
            snapshotId: canvasSnapshot.id,
            name: canvasSnapshot.name,
            createdAt: canvasSnapshot.createdAt,
          })
          .from(canvasSnapshot)
          .where(and(eq(canvasSnapshot.userId, actor.userId), isNull(canvasSnapshot.canvasId)))
          .orderBy(desc(canvasSnapshot.createdAt), desc(canvasSnapshot.id)),
      }),
      count: r => r.items.length,
    }),
    defineTool({
      name: 'prepare_canvas_template',
      description:
        'Prepare an unsaved private copy. Call with just snapshotId to inspect original slot IDs. Optionally replace text by original object or group ID, and refill an imported page or mapped groups from a deck or pool. Pass the new draft to preview_canvas and create_canvas.',
      scopes: read,
      annotations: readOnly,
      inputSchema: z.object({
        snapshotId,
        title: draftSchema.shape.title.optional(),
        source: refill.optional(),
        text: z
          .array(z.strictObject({ id: z.uuid(), text: z.string().max(1200) }))
          .max(300)
          .optional(),
      }),
      additionalScopes: i => sourceScopes(i.source),
      execute: async (input, { actor, websiteOrigin }) => {
        const [row] = await database
          .select({ draft: canvasSnapshot.draft })
          .from(canvasSnapshot)
          .where(templateKey(actor.userId, input.snapshotId));
        if (!row) throw new ToolFailure('Template not found.', 404);
        const catalog = await cards();
        const base = draftSchema.parse(row.draft);
        await recoverMigratedCards(database, base, catalog);
        const urls = await backgroundUrls(
          database,
          actor.userId,
          backgroundIds(base.document.pages),
        );
        const missingBackgrounds = [];
        for (const p of base.document.pages)
          if (p.background.imageId && !urls[p.background.imageId]) {
            missingBackgrounds.push(p.id);
            clearBackgroundImage(p);
          }
        const replacement = input.source
          ? await syncDraft(
              database,
              actor.userId,
              websiteOrigin,
              base,
              input.source,
              catalog,
              input.snapshotId,
              true,
            )
          : undefined;
        const draft = replacement?.draft ?? base;
        const omittedText: string[] = [];
        for (const { id, text } of input.text ?? []) {
          const item = draft.document.pages.flatMap(p => p.objects).find(o => o.id === id);
          if (item && 'text' in item) {
            if (item.locked) throw new ToolFailure('Template text is locked.');
            item.text = text;
            if (item.kind === 'headline') item.mode = 'custom';
          } else {
            const group = draft.document.pages.flatMap(p => p.groups).find(g => g.id === id);
            if (!group && base.document.pages.some(p => p.groups.some(g => g.id === id))) {
              omittedText.push(id);
              continue;
            }
            if (!group) throw new ToolFailure('Unknown template text or group ID.');
            group.header = text;
          }
        }
        const slots = base.document.pages.map(p => ({
          pageId: p.id,
          groups: p.groups.map(g => ({ id: g.id, header: g.header })),
          text: p.objects.filter(o => 'text' in o).map(o => ({ id: o.id, kind: o.kind })),
        }));
        return {
          draft: await validated(
            database,
            actor.userId,
            copy(
              draft,
              input.title ?? (replacement?.sourceTitle?.trim().slice(0, 140) || base.title),
            ),
            catalog,
          ),
          slots,
          omittedText,
          changes: replacement?.changes,
          missingBackgrounds,
        };
      },
      count: r => r.draft.document.pages.length,
    }),
    defineTool({
      name: 'delete_canvas_snapshot',
      description:
        'Permanently remove your saved template or unpin a named revision by snapshotId. An old revision outside recent history will be lost. Does not delete the canvas.',
      inputSchema: z.object({ snapshotId, requestId }),
      annotations: write,
      scopes: save,
      execute: (input, { actor }) =>
        mutation(
          database,
          actor,
          'delete_canvas_snapshot',
          input.requestId,
          input,
          async tx => {
            const [row] = await tx
              .delete(canvasSnapshot)
              .where(
                and(
                  eq(canvasSnapshot.userId, actor.userId),
                  eq(canvasSnapshot.id, input.snapshotId),
                ),
              )
              .returning({ snapshotId: canvasSnapshot.id });
            if (!row) throw new ToolFailure('Snapshot not found.', 404);
            return { ...row, deleted: true };
          },
          async () => {},
        ),
      count: () => 1,
    }),
    defineTool({
      name: 'fork_canvas',
      description:
        'Branch from a saved or named revision as a new private canvas with remapped IDs, groups and arrow anchors. Sharing links and history stay on the original.',
      scopes: save,
      annotations: { ...write, destructiveHint: false },
      inputSchema: z.object({ ...saved, title: draftSchema.shape.title.optional() }),
      execute: async (input, { actor, websiteOrigin }) => {
        type Fork = { canvasId: string; revision: number; missingBackgrounds: number };
        const replay = (db: Database, result: Record<string, unknown>) =>
          assertOwner(db, actor.userId, String(result.canvasId));
        const args = [database, actor, 'fork_canvas', input.requestId, input] as const;
        let data = await readMutationReceipt<Fork>(...args, replay);
        if (!data) {
          const catalog = await cards();
          data = await mutation<Fork>(
            ...args,
            async tx => {
              await lockDependencies(tx, actor.userId);
              const current = await load(tx, actor.userId, input.canvasId, undefined, true);
              const { draft, missingBackgrounds } = await recoverVersion(
                tx,
                actor.userId,
                current,
                input.revision,
                catalog,
              );
              const next = await validated(
                tx,
                actor.userId,
                copy(draft, input.title ?? ('Copy of ' + draft.title).slice(0, 140)),
                catalog,
              );
              const [saved] = await tx
                .insert(canvas)
                .values({ userId: actor.userId, ...next })
                .returning({ canvasId: canvas.id, revision: canvas.revision });
              return { ...saved, missingBackgrounds };
            },
            replay,
          );
        }
        return { ...data, url: websiteOrigin + '/canvas/' + data.canvasId };
      },
      count: () => 1,
    }),
  ] as const;
}
