import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { countsForStatistics } from './derived.ts';
import { gameResult as game } from '../../db/schema/game_result.ts';
import { karabastRecording as rec } from '../../db/schema/karabast_recording.ts';
import { invalidateGameResultSockets } from '../ws/gameResultsRealtime.ts';
import type { SessionTracker } from '../../../shared/karabast/tracker.ts';

export const trackerQuery = z
  .object({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    deckId: z.guid().optional(),
  })
  .refine(
    ({ start, end }) =>
      Date.parse(start) < Date.parse(end) && Date.parse(end) - Date.parse(start) <= 26 * 3600000,
  );

// A game counts once regardless of whether both the server integration and
// Companion reported it. The caller supplies local midnight boundaries for DST.
export async function sessionTracker(
  userId: string,
  { start, end, deckId }: z.infer<typeof trackerQuery>,
): Promise<SessionTracker> {
  const filter = and(
    eq(game.userId, userId),
    eq(game.gameSource, 'karabast'),
    eq(game.exclude, false),
    countsForStatistics,
    eq(game.statisticsScope, 'standard'),
  );
  const totals = {
    wins: sql<number>`count(*) filter (where ${game.isWinner} is true)::int`,
    losses: sql<number>`count(*) filter (where ${game.isWinner} is false)::int`,
    draws: sql<number>`count(*) filter (where ${game.isWinner} is null)::int`,
  };
  const time = sql`coalesce(${rec.playedAt}, ${game.createdAt} at time zone 'UTC')`;
  const [[today], deck] = await Promise.all([
    db
      .select(totals)
      .from(game)
      .leftJoin(rec, eq(game.id, rec.resultId))
      .where(and(filter, sql`${time} >= ${start}::timestamptz and ${time} < ${end}::timestamptz`)),
    deckId
      ? db
          .select(totals)
          .from(game)
          .leftJoin(rec, eq(game.id, rec.resultId))
          .where(and(filter, eq(game.deckId, deckId)))
      : [],
  ]);
  return { today, deck: deck[0] ?? null };
}

// Keep private notes off game_result.note, which can be included in team results.
export async function saveReplayNote(userId: string, id: string, note: string) {
  const saved = await db.transaction(async tx => {
    const owned = and(eq(game.id, id), eq(game.userId, userId), eq(game.gameSource, 'karabast'));
    const [row] = await tx.select({ id: game.id }).from(game).where(owned).for('update');
    if (!row) return false;
    const [updated] = await tx
      .update(rec)
      .set({
        metadata: sql`${rec.metadata} || jsonb_build_object('note', ${note}::text, 'hasNote', ${!!note}::boolean)`,
      })
      .where(and(eq(rec.resultId, id), sql`${rec.metadata}->>'version'='2'`))
      .returning({ id: rec.resultId });
    if (!updated) return false;
    await tx
      .update(game)
      .set({ updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'` })
      .where(owned);
    return true;
  });
  if (saved) invalidateGameResultSockets({ userId });
  return saved;
}
