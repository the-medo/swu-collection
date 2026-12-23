import { eq, sql } from 'drizzle-orm';
import type { db } from '../../db';
import { gameResult as game } from '../../db/schema/game_result.ts';
import {
  karabastRecording as rec,
  recordingCard,
  recordingRound,
} from '../../db/schema/karabast_recording.ts';
import type { extractStatistics } from './statistics.ts';
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Use the reported round when available. Pre-0.10.1 browser results
// lack it, but a complete, calculated replay has one row per played round
// (none for setup). Missing rows on a partial replay prove nothing.
export const countsForStatistics = sql`case
  when ${game.otherData}->>'roundNumber' is not null
    then ${game.otherData}->>'roundNumber' not in ('0', '1')
  when ${game.otherData}->>'fromKarabastBrowser' = 'true'
    and ${rec.statsVersion} > 0 and ${rec.metadata}->>'partial' = 'false'
    then exists (
      select 1 from ${recordingRound}
      where ${recordingRound.resultId} = ${game.id} and ${recordingRound.round} >= 2
    )
  else true
end`;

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
