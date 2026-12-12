import { and, eq, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { userHasAdminAccess } from '../utils/userHasAdminAccess.ts';
import { db } from '../../db';
import { deck, type Deck } from '../../db/schema/deck.ts';

export type DeckTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Folder shares only grant reads. Both memberships, the link and the author's
// per-team consent must still exist at the time of each collaborative write.
export function teamEditor(userId?: string, lock = false) {
  if (!userId) return sql<boolean>`false`;
  return sql<boolean>`${deck.public} > 0 AND ${deck.cardPoolId} IS NULL AND ${deck.userId} <> ${userId} AND EXISTS (
    SELECT 1 FROM team_deck d
    JOIN team_member owner ON owner.team_id = d.team_id AND owner.user_id = ${deck.userId}
    JOIN team_member editor ON editor.team_id = d.team_id AND editor.user_id = ${userId}
    WHERE d.deck_id = ${deck.id} AND d.owner_approved AND owner.allow_team_deck_edits
    ${lock ? sql`FOR SHARE` : sql` `}
  )`;
}

export class DeckEditError extends HTTPException {}

export function deckError(status: 403 | 404 | 409, message: string): never {
  throw new DeckEditError(status, { res: Response.json({ message }, { status }), message });
}

// Taking this lock before touching any cards also serializes saves and imports.
export async function editDeck<T>(
  id: string,
  userId: string,
  expectedUpdatedAt: string | undefined,
  write: (tx: DeckTransaction, parent: Deck, manager: boolean) => Promise<T>,
) {
  // Better Auth uses its own connection. Never wait for one while holding a
  // deck lock, as concurrent edits could exhaust the pool.
  const admin = await userHasAdminAccess(userId);
  return db.transaction(async tx => {
    const [parent] = await tx.select().from(deck).where(eq(deck.id, id)).for('update');
    if (!parent) deckError(404, 'Deck not found');
    const manager = parent.userId === userId || admin;
    if (!manager) {
      const [allowed] = await tx
        .select({ id: deck.id })
        .from(deck)
        .where(and(eq(deck.id, id), teamEditor(userId, true)));
      if (!allowed) deckError(404, 'Deck not found or editing permission lost');
    }
    if (expectedUpdatedAt && parent.updatedAt.toISOString() !== expectedUpdatedAt)
      deckError(
        409,
        'This deck has changed. Reload the deck and review the changes before trying again.',
      );
    return write(tx, parent, manager);
  });
}

// Timestamps round-trip through JS Dates. Two quick updates must still have distinct revisions.
export const nextDeckTimestamp = sql`greatest(clock_timestamp(), ${deck.updatedAt} + interval '1 millisecond')`;
