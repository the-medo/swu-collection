import { readOwnedRecording } from './read.ts';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Recording } from '../../../shared/karabast/recording.ts';
import { db } from '../../db';
import { karabastRecording, replayObject } from '../../db/schema/karabast_recording.ts';
import { gameResult, type GameResultOtherData } from '../../db/schema/game_result.ts';
import { createKarabastCardIdResolver } from '../game-results/resolveKarabastCardId.ts';
import { notifyGameResultUpserts } from '../game-results/upsertGameResults.ts';
import { getMergedCardList } from '../cards/cardListProvider.ts';
import { prepareSelection } from './selection.ts';
import { teamGameAccess } from '../game-results/teamGameAccess.ts';
import { teamReplay } from './teamReplay.ts';
import { browserResult, companionCounters, resolveRecording } from './results.ts';

import { decodePayload, digest, type Archive } from './archive.ts';
import { recordingTransaction } from './directUpload.ts';
import { extractStatistics, calculationVersion } from './statistics.ts';
import { replaceStatistics } from './derived.ts';
import type { UploadSizes } from './upload.ts';

export async function saveRecording(
  userId: string,
  recording: Recording,
  sizes: UploadSizes,
  getArchive?: () => Archive,
) {
  const resolve = await createKarabastCardIdResolver();
  const replay = resolveRecording(recording, resolve);
  const catalog = replay.version === 2 && replay.selection ? await getMergedCardList() : null;
  const { seriesId, gameNumber, partial, match } = recording;
  const metadata = {
    version: recording.version,
    seriesId,
    gameNumber,
    partial,
    match,
    bookmarkCount: replay.version === 2 ? (replay.bookmarks?.length ?? 0) : 0,
  };
  const { cardMetrics, ...fallback } = browserResult(userId, replay, resolve);
  const stats = extractStatistics(replay, cardMetrics);
  const result = await recordingTransaction(async (tx, upload) => {
    // Take the deck lock before the result lock, as in processKarabastGame.
    const finalize =
      replay.version === 2 && catalog ? await prepareSelection(tx, userId, replay, catalog) : null;
    // The existing unique key arbitrates races with the server integration.
    // The server can replace our provisional stats without touching the replay.
    await tx
      .insert(gameResult)
      .values({ ...fallback, cardMetrics })
      .onConflictDoNothing({
        target: [gameResult.userId, gameResult.gameId],
      });
    const [existing] = await tx
      .select()
      .from(gameResult)
      .where(and(eq(gameResult.userId, userId), eq(gameResult.gameId, recording.gameId)))
      .for('update');
    const info = existing?.otherData as GameResultOtherData | undefined;
    if (existing?.gameSource !== 'karabast' || info?.karabastLobbyId !== recording.lobbyId)
      return null;
    // All writers serialize on the result. Inspect the latest metadata after
    // acquiring that lock so a stale retry cannot downgrade a recording.
    const [prior] = await tx
      .select({
        metadata: karabastRecording.metadata,
        archived: sql<boolean>`${karabastRecording.payload} is null`,
        digest: karabastRecording.digest,
        note: sql<string | null>`${karabastRecording.metadata}->>'note'`,
      })
      .from(karabastRecording)
      .where(eq(karabastRecording.resultId, existing.id))
      .for('update');
    if (
      prior &&
      ((!prior.metadata.partial && partial) || (prior.metadata.version ?? 1) > recording.version)
    )
      return { id: existing.id, selection: null };
    const browserOwned = !!info.fromKarabastBrowser && !existing.manuallyEdited;
    const selection = finalize ? await finalize(browserOwned) : null;
    if (replay.version === 2) replay.selection = selection;
    // Keep the editable private note separate from the immutable, potentially
    // archived replay. A late score correction must not revert a post-game edit.
    const note = prior?.note ?? (replay.version === 2 ? replay.note : undefined);
    if (replay.version === 2) delete replay.note;
    const payload = await promisify(gzip)(JSON.stringify(replay));
    const sha = digest(payload);
    // Retrying a lost response must not replace an identical, verified object.
    const reuse = !!upload && prior?.archived && prior.digest === sha;
    const key = reuse ? undefined : await upload?.(payload, sha);
    const values = {
      metadata: { ...metadata, note, hasNote: !!note },
      payload: reuse || key ? null : payload,
      ...sizes,
      digest: sha,
      storedBytes: payload.length,
      positions: replay.frames.length,
      playedAt: new Date(replay.startedAt),
      statsVersion: calculationVersion,
      retryAt: key === null ? sql`now()` : null,
    };
    if (prior && !reuse)
      await tx
        .update(replayObject)
        .set({ resultId: null })
        .where(eq(replayObject.resultId, existing.id));
    await tx
      .insert(karabastRecording)
      .values({ resultId: existing.id, ...values })
      .onConflictDoUpdate({ target: karabastRecording.resultId, set: values });
    if (key) {
      const [linked] = await tx
        .update(replayObject)
        .set({ resultId: existing.id, retryAt: null })
        .where(and(eq(replayObject.id, key), isNull(replayObject.resultId)))
        .returning({ id: replayObject.id });
      if (!linked) throw Error('Replay upload reservation lost');
    }
    await replaceStatistics(tx, existing.id, stats);
    const [updated] = await tx
      .update(gameResult)
      .set({
        ...(browserOwned ? fallback : {}),
        // A partial correction cannot substantiate totals sent for an
        // earlier ending while the replay service was unavailable.
        ...companionCounters(existing, info, partial ? null : cardMetrics),
        ...((browserOwned || (!existing.deckId && !existing.manuallyEdited && selection)) &&
        replay.version === 2
          ? (selection ?? { deckId: null, deckVersionId: null })
          : {}),
        updatedAt: sql`clock_timestamp() AT TIME ZONE 'UTC'`,
      })
      .where(eq(gameResult.id, existing.id))
      .returning();
    return { id: updated.id, selection };
  }, getArchive);
  if (result) await notifyGameResultUpserts([{ userId, id: result.id }]);
  return result;
}

export async function readRecording(
  userId: string,
  id: string,
  archive?: Archive,
  teamId?: string,
) {
  if (!teamId) return readOwnedRecording(db, userId, id, true, archive);
  const [row] = await db
    .select({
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
        eq(gameResult.gameSource, 'karabast'),
        teamGameAccess(teamId, userId),
      ),
    );
  if (!row) return null;
  const { replay } = await decodePayload(row, archive);
  return teamReplay(replay);
}
