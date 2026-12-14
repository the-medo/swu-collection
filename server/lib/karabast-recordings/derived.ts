import { eq } from 'drizzle-orm';
import type { db } from '../../db';
import { recordingCard, recordingRound } from '../../db/schema/karabast_recording.ts';
import type { extractStatistics } from './statistics.ts';
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Both ingestion and recalculation hold the same recording row lock. Replace
// the previous generation as a unit so retries and score changes never add up.
export async function replaceStatistics(
  tx: Transaction,
  resultId: string,
  stats: ReturnType<typeof extractStatistics>,
) {
  await tx.delete(recordingCard).where(eq(recordingCard.resultId, resultId));
  await tx.delete(recordingRound).where(eq(recordingRound.resultId, resultId));
  for (let i = 0; i < stats.cards.length; i += 500)
    await tx
      .insert(recordingCard)
      .values(stats.cards.slice(i, i + 500).map(c => ({ ...c, resultId })));
  if (stats.rounds.length)
    await tx.insert(recordingRound).values(stats.rounds.map(r => ({ ...r, resultId })));
}
