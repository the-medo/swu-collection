import { groupRows } from './groupRows.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { deckVersion as version, deckVersionCard as delta } from '../../db/schema/deck_version.ts';
import type { DeckTransaction } from './deckEditing.ts';

// A preview and its eventual official card may coexist and change in different
// versions. Replay only those two keys, merging their absolute quantities at
// each step, then emit the minimal delta for the combined card.
export async function migrateVersionCard(tx: DeckTransaction, from: string, to: string) {
  await tx.execute(sql`
    SELECT id FROM deck WHERE id IN (SELECT deck_id FROM deck_card WHERE card_id = ${from})
    OR leader_card_id_1 = ${from} OR leader_card_id_2 = ${from} OR base_card_id = ${from}
    OR id IN (
      SELECT v.deck_id FROM deck_version v
      JOIN deck_version_card c ON c.version_id = v.id
      WHERE c.card_id = ${from}
    )
    ORDER BY id FOR UPDATE
  `);
  for (const field of ['leaderCardId1', 'leaderCardId2', 'baseCardId']) {
    await tx
      .update(version)
      .set({
        metadata: sql`jsonb_set(${version.metadata}, ARRAY[${field}::text], to_jsonb(${to}::text))`,
      })
      .where(sql`${version.metadata}->>${field}::text = ${from}`);
  }
  const changedDecks = tx
    .select({ id: version.deckId })
    .from(version)
    .innerJoin(delta, eq(delta.versionId, version.id))
    .where(eq(delta.cardId, from));
  const rows = await tx
    .select({ deckId: version.deckId, delta })
    .from(version)
    .innerJoin(delta, eq(delta.versionId, version.id))
    .where(and(inArray(version.deckId, changedDecks), inArray(delta.cardId, [from, to])))
    .orderBy(version.deckId, delta.board, version.number);
  if (!rows.length) return;
  const replacements: (typeof delta.$inferInsert)[] = [];
  for (const group of Object.values(groupRows(rows, row => row.deckId + ':' + row.delta.board))) {
    let preview: typeof delta.$inferSelect | undefined;
    let official: typeof delta.$inferSelect | undefined;
    let quantity = 0;
    let note = '';
    for (const [index, { delta: row }] of group.entries()) {
      if (row.cardId === from) preview = row;
      else official = row;
      if (group[index + 1]?.delta.versionId === row.versionId) continue;
      const next = (preview?.quantity ?? 0) + (official?.quantity ?? 0);
      const nextNote =
        (official?.quantity && official.note) || (preview?.quantity && preview.note) || '';
      if (next === quantity && nextNote === note) continue;
      quantity = next;
      note = nextNote;
      replacements.push({ ...row, cardId: to, quantity, note });
    }
  }
  await tx
    .delete(delta)
    .where(
      and(
        inArray(delta.cardId, [from, to]),
        inArray(
          delta.versionId,
          tx.select({ id: version.id }).from(version).where(inArray(version.deckId, changedDecks)),
        ),
      ),
    );
  for (let i = 0; i < replacements.length; i += 1000)
    await tx.insert(delta).values(replacements.slice(i, i + 1000));
}
