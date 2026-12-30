import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../creators/types.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import { karabastRecording, replayObject } from '../../db/schema/karabast_recording.ts';
import { decodePayload, type Archive } from './archive.ts';

export async function readOwnedRecording(
  db: Database,
  userId: string,
  id: string,
  withNotes: boolean,
  archive?: Archive,
) {
  const [row] = await db
    .select({
      note: withNotes
        ? sql<string | null>`${karabastRecording.metadata}->>'note'`
        : sql<null>`null`,
      payload: karabastRecording.payload,
      digest: karabastRecording.digest,
      objectId: replayObject.id,
    })
    .from(karabastRecording)
    .leftJoin(replayObject, eq(replayObject.resultId, karabastRecording.resultId))
    .innerJoin(gameResult, eq(karabastRecording.resultId, gameResult.id))
    .where(
      and(
        eq(gameResult.id, id),
        eq(gameResult.userId, userId),
        eq(gameResult.gameSource, 'karabast'),
      ),
    );
  if (!row) return null;
  const { replay } = await decodePayload(row, archive);
  if (replay.version === 2) {
    if (withNotes && row.note) replay.note = row.note;
    else if (!withNotes) delete replay.note;
  }
  return replay;
}
