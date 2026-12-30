import { and, desc, eq, getTableColumns, isNotNull, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { deck, type Deck } from '../../db/schema/deck.ts';
import { user } from '../../db/schema/auth-schema.ts';
import {
  deckVersion as version,
  deckVersionCard,
  type DeckVersion,
} from '../../db/schema/deck_version.ts';
import { deckReadAccess } from './deckFolderAccess.ts';
import { deckError, editDeck, teamEditor, type DeckTransaction } from './deckEditing.ts';
import { currentCards, historyCards, savedCards } from './versionCards.ts';
import { compareStates, deltaRows, versionMetadata, type VersionState } from './versionState.ts';
import { assertDeckTextAllowed, assertTextAllowed } from '../moderation/content.ts';
import type { SaveVersion, UpdateVersionNote, VersionEntry } from '../../../types/DeckVersion.ts';

export async function liveState(tx: DeckTransaction, parent: Deck): Promise<VersionState> {
  return { metadata: versionMetadata(parent), cards: await currentCards(tx, parent.id) };
}

export async function latestVersions(tx: DeckTransaction, id: string) {
  const [open, last] = await tx
    .select()
    .from(version)
    .where(eq(version.deckId, id))
    .orderBy(desc(version.number))
    .limit(2);
  if (open && (open.savedAt || !last?.metadata)) throw new Error('Invalid deck history');
  return { open, last };
}

export async function savedState(tx: DeckTransaction, row: DeckVersion): Promise<VersionState> {
  if (!row.metadata) throw new Error('Missing saved deck metadata');
  return { metadata: row.metadata, cards: (await savedCards(tx, [row.id])).get(row.id)! };
}

// Caller holds the parent lock. A first save and automatic Karabast
// initialization share this transition, including the empty-deck case.
export async function sealVersion(
  tx: DeckTransaction,
  parent: Deck,
  state: VersionState,
  savedBy: string | null,
  changeNote: string | null,
  open?: DeckVersion,
  previous?: VersionState,
) {
  const diff = compareStates(previous, state);
  if (open && !diff.metadata.length && !diff.cards.length)
    deckError(409, 'There are no changes to save.');
  const fields = {
    metadata: state.metadata,
    savedAt: new Date(),
    savedBy,
    automatic: savedBy === null,
    changeNote,
  };
  const [saved] = open
    ? await tx
        .update(version)
        .set(fields)
        .where(and(eq(version.id, open.id), isNull(version.savedAt)))
        .returning()
    : await tx
        .insert(version)
        .values({ ...fields, deckId: parent.id, number: 1 })
        .returning();
  if (!saved) deckError(409, 'This version was already saved.');
  const rows = deltaRows(saved.id, diff);
  if (rows.length) await tx.insert(deckVersionCard).values(rows);
  await tx.insert(version).values({ deckId: parent.id, number: saved.number + 1 });
  return saved;
}

export function saveDeckVersion(id: string, userId: string, input: SaveVersion) {
  return editDeck(id, userId, input.expectedUpdatedAt, async (tx, parent) => {
    if (parent.cardPoolId) deckError(409, 'Card-pool decks do not support versions.');
    const { open, last } = await latestVersions(tx, id);
    if ((open?.id ?? null) !== input.expectedVersionId)
      deckError(409, 'Version history changed. Review it before saving.');
    assertTextAllowed(input.changeNote, 'changeNote', 'Version note');
    assertDeckTextAllowed(parent);
    return sealVersion(
      tx,
      parent,
      await liveState(tx, parent),
      userId,
      input.changeNote || null,
      open,
      last ? await savedState(tx, last) : undefined,
    );
  });
}

export function updateVersionNote(
  id: string,
  versionId: string,
  userId: string,
  input: UpdateVersionNote,
) {
  // The parent lock serializes editors. A note has its own conflict check,
  // independent of newer card edits and the original snapshot timestamp.
  return editDeck(id, userId, undefined, async (tx, parent) => {
    if (parent.cardPoolId) deckError(409, 'Card-pool decks do not support versions.');
    return changeVersionNote(tx, id, versionId, input);
  });
}

// The caller has locked and authorized the normal parent.
export async function changeVersionNote(
  tx: DeckTransaction,
  id: string,
  versionId: string,
  input: UpdateVersionNote,
) {
  const saved = and(eq(version.deckId, id), eq(version.id, versionId), isNotNull(version.savedAt));
  const [row] = await tx.select({ note: version.changeNote }).from(version).where(saved);
  if (!row) deckError(404, 'Saved version not found');
  if (row.note !== input.expectedChangeNote)
    deckError(409, 'Someone changed this note. Review their update before saving.');
  assertTextAllowed(input.changeNote, 'changeNote', 'Version note');
  const [updated] = await tx
    .update(version)
    .set({ changeNote: input.changeNote || null })
    .where(saved)
    .returning({ id: version.id, changeNote: version.changeNote });
  return updated;
}

async function readableParent(tx: DeckTransaction, id: string, viewerId?: string) {
  const [parent] = await tx
    .select({ ...getTableColumns(deck), teamEditor: teamEditor(viewerId) })
    .from(deck)
    .where(and(eq(deck.id, id), isNull(deck.cardPoolId), deckReadAccess(viewerId)));
  if (!parent) deckError(404, 'Deck not found');
  return parent;
}

const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

export function deckHistory(
  id: string,
  viewerId: string | undefined,
  limit: number,
  offset: number,
) {
  return db.transaction(async tx => {
    const parent = await readableParent(tx, id, viewerId);
    // Include the predecessor of the last entry on the page for comparison.
    const rows = await tx
      .select({
        version,
        displayName: user.displayName,
      })
      .from(version)
      .leftJoin(user, eq(version.savedBy, user.id))
      .where(eq(version.deckId, id))
      .orderBy(desc(version.number))
      .limit(limit + 1)
      .offset(offset);
    // Load the page and its predecessor together so all displayed comparisons
    // describe the same snapshot, including the live list.
    const cards = await historyCards(
      tx,
      rows.filter(r => r.version.savedAt).map(r => r.version.id),
    );
    const live = rows.length && !rows[0].version.savedAt ? await liveState(tx, parent) : null;
    const states = rows.map(({ version: v }) =>
      v.savedAt ? { metadata: v.metadata!, cards: cards.get(v.id)! } : live!,
    );
    const entries: VersionEntry[] = rows
      .slice(0, limit)
      .map(({ version: v, displayName }, index) => {
        const previous = states[index + 1];
        const diff = previous ? compareStates(previous, states[index]) : null;
        return {
          id: v.id,
          number: v.number,
          savedAt: v.savedAt?.toISOString() ?? null,
          savedBy: displayName,
          automatic: v.automatic,
          changeNote: v.changeNote,
          diff,
          cardChanges: diff?.cards.length ?? states[index].cards.length,
          metadataChanges: diff?.metadata.length ?? 0,
        };
      });
    return {
      entries,
      // Admin editing remains opt-in on the parent deck's admin edit screen.
      canEditNotes: parent.userId === viewerId || parent.teamEditor,
      hasMore: rows.length > limit,
      updatedAt: parent.updatedAt.toISOString(),
    };
  }, snapshot);
}

export function versionDiff(id: string, versionId: string, viewerId?: string) {
  return db.transaction(async tx => {
    const parent = await readableParent(tx, id, viewerId);
    const [target] = await tx
      .select()
      .from(version)
      .where(and(eq(version.deckId, id), eq(version.id, versionId)));
    if (!target) deckError(404, 'Version not found');
    const [previous] = await tx
      .select()
      .from(version)
      .where(and(eq(version.deckId, id), eq(version.number, target.number - 1)));
    return compareStates(
      previous ? await savedState(tx, previous) : undefined,
      target.savedAt ? await savedState(tx, target) : await liveState(tx, parent),
    );
  }, snapshot);
}
