import { and, eq, isNull } from 'drizzle-orm';
import { deck } from '../../db/schema/deck.ts';
import { deckVersion } from '../../db/schema/deck_version.ts';
import type { Database } from '../creators/types.ts';
import {
  latestVersions,
  liveState,
  savedState,
  sealVersion,
  changeVersionNote,
} from '../decks/deckHistory.ts';
import { assertDeckTextAllowed, assertTextAllowed } from '../moderation/content.ts';
import { mutation } from '../../../mcp/articles/receipts.ts';
import { articleCatalog } from '../../../mcp/articles/catalog.ts';
import { verifyPreview } from '../../../mcp/data.ts';
import { saveVersionTool, editNoteTool } from '../../../mcp/deck-analysis.ts';
import { snapshot, planDeckEdit, persistDeckEdit } from '../../../mcp/deck-writing.ts';
import { deckRevision } from '../../../mcp/decks.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import { bindOperation } from './operations.ts';

async function owned(tx: Database, userId: string, id: string, lock = false) {
  const query = tx
    .select()
    .from(deck)
    .where(and(eq(deck.id, id), eq(deck.userId, userId), isNull(deck.cardPoolId)));
  const [parent] = lock ? await query.for('update') : await query;
  if (!parent) throw new ToolFailure('Normal parent deck not found or unavailable.', 404);
  return parent;
}

export function deckOperations(db: Database) {
  return [
    bindOperation(saveVersionTool, async (input, { actor, websiteOrigin }) => {
      const { requestId, previewId, ...proposal } = input;
      const { deckId, changeNote, edits } = proposal;
      const result = await mutation(
        db,
        actor,
        saveVersionTool.name,
        requestId,
        input,
        async tx => {
          const parent = await owned(tx, actor.userId, deckId, true);
          const { open, last } = await latestVersions(tx, deckId);
          const before = await snapshot(tx, actor.userId, deckId);
          if (
            parent.updatedAt.toISOString() !== input.expectedUpdatedAt ||
            deckRevision(before) !== input.expectedRevision ||
            (open?.id ?? null) !== input.expectedVersionId
          )
            throw new ToolFailure(
              'Deck or version history changed. Review a new preview before saving.',
              409,
            );
          if (previewId) verifyPreview('deck-edit', actor, proposal, previewId);
          if (edits && !previewId) throw new ToolFailure('Preview the changes before saving.', 409);
          let current: Parameters<typeof deckRevision>[0] = before;
          if (edits) {
            const catalog = await articleCatalog(tx)();
            const plan = planDeckEdit(before, edits, catalog);
            current = await persistDeckEdit(tx, actor, plan, catalog);
          }
          assertTextAllowed(changeNote, 'changeNote', 'Version note');
          assertDeckTextAllowed(current.deck);
          const saved = await sealVersion(
            tx,
            current.deck,
            await liveState(tx, current.deck),
            actor.userId,
            changeNote || null,
            open,
            last ? await savedState(tx, last) : undefined,
          );
          const [next] = await tx
            .select({ id: deckVersion.id, number: deckVersion.number })
            .from(deckVersion)
            .where(and(eq(deckVersion.deckId, deckId), isNull(deckVersion.savedAt)));
          if (!next) throw new ToolFailure('Could not reserve the next version.', 503);
          return {
            deckId,
            revision: deckRevision(current),
            updatedAt: current.deck.updatedAt.toISOString(),
            savedVersionId: saved.id,
            number: saved.number,
            openVersionId: next.id,
            openNumber: next.number,
          };
        },
        async tx => {
          await owned(tx, actor.userId, deckId);
        },
      );
      return {
        ...result,
        url: websiteOrigin + '/decks/' + result.savedVersionId,
        openUrl: websiteOrigin + '/decks/' + result.openVersionId,
      };
    }),
    bindOperation(editNoteTool, async (input, { actor, websiteOrigin }) => {
      const { deckId, versionId } = input;
      const result = await mutation(
        db,
        actor,
        editNoteTool.name,
        input.requestId,
        input,
        async tx => {
          await owned(tx, actor.userId, deckId, true);
          await changeVersionNote(tx, deckId, versionId, input);
          return { deckId, versionId };
        },
        async tx => {
          await owned(tx, actor.userId, deckId);
        },
      );
      return { ...result, url: websiteOrigin + '/decks/' + versionId };
    }),
  ];
}
