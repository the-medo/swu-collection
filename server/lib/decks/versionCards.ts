import { groupRows } from './groupRows.ts';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { deckCard } from '../../db/schema/deck_card.ts';
import { deckVersion as version, deckVersionCard as delta } from '../../db/schema/deck_version.ts';
import type { DeckTransaction } from './deckEditing.ts';
import { versionCardKey, versionCards } from './versionState.ts';

export async function currentCards(tx: DeckTransaction, deckId: string) {
  return versionCards(await tx.select().from(deckCard).where(eq(deckCard.deckId, deckId)));
}

// For each requested snapshot, take the last assignment per board/card. A zero
// must participate in DISTINCT ON, otherwise removed cards would reappear.
export async function savedCards(
  tx: DeckTransaction,
  ids: string[],
  options?: { omitNotes: boolean },
) {
  if (!ids.length) return new Map<string, ReturnType<typeof versionCards>>();
  const target = alias(version, 'target');
  const rows = await tx
    .selectDistinctOn([target.id, delta.board, delta.cardId], {
      id: target.id,
      cardId: delta.cardId,
      board: delta.board,
      note: options?.omitNotes ? sql<string>`''` : delta.note,
      quantity: delta.quantity,
    })
    .from(target)
    .innerJoin(version, and(eq(version.deckId, target.deckId), lte(version.number, target.number)))
    .innerJoin(delta, eq(delta.versionId, version.id))
    .where(inArray(target.id, ids))
    .orderBy(target.id, delta.board, delta.cardId, desc(version.number));
  const groups = groupRows(rows, row => row.id);
  return new Map(ids.map(id => [id, versionCards(groups[id] ?? [])]));
}

// Contiguous saved versions, newest first. Only the oldest one needs a
// full history lookup. Replay the page's absolute assignments once in order.
export async function historyCards(
  tx: DeckTransaction,
  ids: string[],
  options?: { omitNotes: boolean },
) {
  const snapshots = await savedCards(tx, ids.slice(-1), options);
  if (ids.length < 2) return snapshots;
  const newer = ids.slice(0, -1).reverse();
  const assignments = await tx
    .select({
      versionId: delta.versionId,
      cardId: delta.cardId,
      board: delta.board,
      quantity: delta.quantity,
      note: options?.omitNotes ? sql<string>`''` : delta.note,
    })
    .from(delta)
    .where(inArray(delta.versionId, newer));
  const byVersion = groupRows(assignments, row => row.versionId);
  const oldest = snapshots.get(ids[ids.length - 1])!;
  const current = new Map(oldest.map(card => [versionCardKey(card), card]));
  for (const id of newer) {
    for (const card of byVersion[id] ?? []) {
      if (card.quantity === 0) current.delete(versionCardKey(card));
      else current.set(versionCardKey(card), card);
    }
    snapshots.set(id, versionCards([...current.values()]));
  }
  return snapshots;
}
