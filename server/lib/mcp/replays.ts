import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../creators/types.ts';
import { gameResult as game } from '../../db/schema/game_result.ts';
import { karabastRecording as rec, replayObject } from '../../db/schema/karabast_recording.ts';
import { readOwnedRecording } from '../karabast-recordings/read.ts';
import { companionReview } from '../karabast-recordings/participantReview.ts';
import { nativeReviewLimit } from '../../../shared/types/replay-review.ts';
import { RecordingUnavailable, type Archive } from '../karabast-recordings/archive.ts';
import type { NativeSummary, ParticipantReplays } from '../crossfire/participantReplays.ts';
import { AdmissionError } from '../crossfire/lobbies.ts';
import { ConnectionError } from '../crossfire/connections.ts';
import { ReplayError } from '../../../play/history/cache.ts';
import type {
  ParticipantReview,
  ReplayObservation,
  ReviewStep,
} from '../../../shared/types/replay-review.ts';
import type { ToolContext } from '../../../mcp/tools/definition.ts';
import { ToolFailure } from '../../../mcp/tools/results.ts';
import { pager, pageRows, readSnapshot } from '../../../mcp/data.ts';
import { inputHash } from '../../../mcp/articles/receipts.ts';
import {
  analyzeReplayTool,
  listReplaysTool,
  timelineTool,
  type ReplayFilters,
} from '../../../mcp/owner/replays.ts';
import { gameConditions, played, resultFields, outcome, practice } from './gameRecords.ts';
import type { ReplayIndicator } from './statistics.ts';
import { bindOperation } from './operations.ts';

type Native = Pick<ParticipantReplays, 'list' | 'review'>;
type Dependencies = { native: () => Native | undefined; archive?: Archive };
const unavailable = () => new ToolFailure('Replay not available to this connection.', 404);
const principal = (ctx: ToolContext) => ({
  userId: ctx.actor.userId,
  sessionId: ctx.grant?.sid ?? '',
});
const tooMany = () =>
  new ToolFailure('Too many recordings. Choose a narrower date range or deck.', 413);
async function nativeRows(
  deps: Dependencies,
  ctx: ToolContext,
  f: Parameters<Native['list']>[1],
  required: boolean,
) {
  if (ctx.grant) {
    const service = deps.native();
    if (service)
      try {
        return await service.list(principal(ctx), f);
      } catch (e) {
        if (e instanceof ReplayError && e.code === 'capacity') throw tooMany();
        if (!(e instanceof AdmissionError)) throw e;
      }
  }
  if (required) throw unavailable();
  return [];
}
async function companionRows(
  db: Database,
  ctx: ToolContext,
  filters: Partial<ReplayFilters>,
  ids?: string[],
) {
  const rows = await db
    .select({
      ...resultFields,
      version: sql<string | null>`${rec.metadata}->>'version'`,
      stored: sql<boolean>`${rec.payload} is not null or (${rec.digest} is not null and ${replayObject.id} is not null)`,
      digest: rec.digest,
    })
    .from(game)
    .innerJoin(rec, eq(game.id, rec.resultId))
    .leftJoin(replayObject, eq(replayObject.resultId, game.id))
    .where(
      and(
        eq(game.userId, ctx.actor.userId),
        eq(game.gameSource, 'karabast'),
        ids ? inArray(game.id, ids) : undefined,
        gameConditions(filters),
      ),
    )
    .orderBy(desc(played), game.id)
    .limit(2001);
  if (rows.length > 2000) throw tooMany();
  return rows.filter(r => filters.includePractice || !practice(r));
}
type Companion = Awaited<ReturnType<typeof companionRows>>[number];

function describe(row: Companion | NativeSummary, origin: string) {
  const companion = 'hasRecording' in row;
  const source = companion ? 'karabast' : 'crossfire';
  const id = companion ? row.id : row.lobbyId;
  const quality = companion
    ? !row.stored
      ? 'unavailable'
      : !['1', '2'].includes(row.version ?? '1')
        ? 'incompatible'
        : row.partial
          ? 'partial'
          : 'complete'
    : row.quality;
  const ready = quality === 'complete' || quality === 'partial';
  return {
    replayId: source + ':' + id,
    source,
    quality,
    practice: companion ? practice(row) : row.practice,
    recordingVersion: companion ? Number(row.version ?? '1') : undefined,
    outcome: companion ? outcome(row.isWinner) : row.outcome,
    playedAt: row.playedAt,
    deckId: row.deckId,
    versionId: row.versionId,
    leaderCardId: row.leaderCardId,
    opponentLeaderCardId: row.opponentLeaderCardId,
    watchUrl: ready
      ? origin + (companion ? '/crossfire/karabast/' : '/crossfire/replay/') + id
      : null,
    modes: ready
      ? [
          'positions',
          'rounds',
          'actions',
          ...(!companion || row.version === '2' ? ['bookmarks'] : []),
        ]
      : [],
  };
}
export function replayIndicators(deps: Dependencies): ReplayIndicator {
  return async (db, ctx, rows) => {
    const refs = new Map<string, object>();
    const ids = rows.filter(r => r.row.hasRecording).map(r => r.row.id);
    if (ids.length)
      for (const r of await companionRows(db, ctx, {}, ids))
        refs.set(r.id, describe(r, ctx.websiteOrigin));
    const native = new Map(
      rows
        .filter(r => r.row.source === 'crossfire')
        .map(r => [r.row.gameId.slice('crossfire:'.length), r.row.id]),
    );
    if (native.size)
      for (const r of await nativeRows(deps, ctx, { gameIds: [...native.keys()] }, false)) {
        const id = native.get(r.gameId);
        if (id) refs.set(id, describe(r, ctx.websiteOrigin));
      }
    return refs;
  };
}

async function load(
  db: Database,
  deps: Dependencies,
  ctx: ToolContext,
  replayId: string,
  position?: number,
) {
  const [source, id] = replayId.split(':');
  const row =
    source === 'crossfire'
      ? (await nativeRows(deps, ctx, { lobbyId: id, includePractice: true }, true))[0]
      : (await companionRows(db, ctx, { includePractice: true }, [id]))[0];
  if (!row) throw unavailable();
  const replay = describe(row, ctx.websiteOrigin);
  if (!replay.watchUrl) return { replay, review: null };
  try {
    let review: ParticipantReview;
    if ('hasRecording' in row) {
      const capture = await readOwnedRecording(db, ctx.actor.userId, row.id, false, deps.archive);
      if (!capture || capture.gameId !== row.gameId) throw unavailable();
      review = companionReview(capture, position);
      if (review.truncated && position !== undefined)
        throw new ToolFailure(
          'Position exceeds the review limit. Use the watch link returned by list_my_replays.',
          413,
        );
      const [current] = await companionRows(db, ctx, { includePractice: true }, [row.id]);
      if (!current || current.digest !== row.digest || current.gameId !== row.gameId)
        throw unavailable();
    } else {
      const service = deps.native();
      if (!service) throw unavailable();
      if (position !== undefined && position >= nativeReviewLimit)
        throw new ToolFailure(
          `This review covers the first ${nativeReviewLimit} positions. Use the watch link returned by list_my_replays for later positions.`,
          413,
        );
      review = await service.review(principal(ctx), row, position);
    }
    return { replay, review };
  } catch (error) {
    if (error instanceof ToolFailure) throw error;
    if (error instanceof AdmissionError || error instanceof ConnectionError) throw unavailable();
    if (error instanceof ReplayError && error.code === 'capacity')
      throw new ToolFailure('The replay worker is busy. Use the watch link or retry later.', 503);
    if (!(error instanceof RecordingUnavailable || error instanceof ReplayError)) throw error;
    const quality =
      error instanceof ReplayError && error.code === 'incompatible'
        ? 'incompatible'
        : 'unavailable';
    return { replay: { ...replay, quality, watchUrl: null, modes: [] }, review: null };
  }
}

// Only attribute a change in base damage to the affected base. Captures may
// omit intermediate effects and several sources can share one damage batch.
function withSwings(step: ReviewStep, prior?: ReviewStep) {
  const events = [...step.events];
  for (const seat of ['you', 'opponent'] as const) {
    const before = prior?.[seat].baseDamage,
      after = step[seat].baseDamage;
    if (before != null && after != null && before !== after)
      events.push({
        kind: before < after ? 'base damage' : 'base healing',
        actor: seat,
        amount: Math.abs(after - before),
        certainty: 'observed',
      });
  }
  return { ...step, events };
}
export function findingsFor(steps: ReviewStep[], replayId: string) {
  return steps.flatMap(s =>
    s.events.map((event: ReplayObservation, index) => ({
      citation: {
        replayId,
        round: s.round,
        roundSource: s.roundSource,
        position: s.position,
        sequence: s.sequence,
        event: index + 1,
      },
      ...event,
      review:
        event.kind === 'pass' && event.actor === 'you' && event.readyBefore
          ? 'Check whether the cards and ready resources at the previous position offered a useful alternative.'
          : event.kind === 'base damage' && event.amount! >= 5
            ? 'Review the preceding board and damage sources.'
            : undefined,
    })),
  );
}
export function replayOperations(db: Database, deps: Dependencies) {
  return [
    bindOperation(listReplaysTool, async ({ cursor, limit, ...filters }, ctx) => {
      const companion =
        filters.source === 'crossfire'
          ? []
          : await readSnapshot(db, tx => companionRows(tx, ctx, filters));
      const native =
        filters.source === 'karabast'
          ? []
          : await nativeRows(deps, ctx, filters, filters.source === 'crossfire');
      const items = [...companion, ...native]
        .map(row => describe(row, ctx.websiteOrigin))
        .filter(row => !filters.quality || filters.quality === row.quality)
        .sort(
          (a, b) => b.playedAt.localeCompare(a.playedAt) || a.replayId.localeCompare(b.replayId),
        );
      const page = pageRows(
        items,
        limit,
        pager(ctx.actor, ['replays', filters, inputHash(items)], cursor),
      );
      return { total: page.total, nextCursor: page.nextCursor, replays: page.items };
    }),
    bindOperation(timelineTool, async ({ replayId, position, round, mode, limit, cursor }, ctx) => {
      const { replay, review } = await load(db, deps, ctx, replayId, position);
      if (!review) return { replay, positions: [], nextCursor: null };
      const items = review.steps
        .map((s, i) => withSwings(s, review.steps[i - 1]))
        .filter(
          (s, i, all) =>
            (round == null || s.round === round) &&
            (position == null || s.position === position) &&
            (mode === 'positions' ||
              (mode === 'bookmarks' && s.bookmark) ||
              (mode === 'actions' && s.events.length) ||
              (mode === 'rounds' && (!i || s.round !== all[i - 1].round))),
        );
      if (position != null && !items.length)
        throw new ToolFailure('Position is unavailable on the surviving branch.', 404);
      const page = pageRows(
        items,
        limit,
        pager(ctx.actor, ['timeline', replayId, mode, round, inputHash(items)], cursor),
      );
      return {
        replay,
        limitations: review.limitations,
        truncated: review.truncated ?? false,
        total: page.total,
        nextCursor: page.nextCursor,
        positions: page.items,
        cards: review.cards,
      };
    }),
    bindOperation(analyzeReplayTool, async ({ replayId, round, limit, cursor }, ctx) => {
      const { replay, review } = await load(db, deps, ctx, replayId);
      if (!review) return { replay, findings: [], nextCursor: null };
      const steps = review.steps
        .map((s, i) => withSwings(s, review.steps[i - 1]))
        .filter(s => round == null || s.round === round);
      const findings = findingsFor(steps, replayId);
      const page = pageRows(
        findings,
        limit,
        pager(ctx.actor, ['findings', replayId, round, inputHash(findings)], cursor),
      );
      const observed = (side: 'you' | 'opponent') => {
        const events = findings.filter(f => f.actor === side && f.certainty === 'observed');
        const kinds = new Set(events.map(e => e.kind));
        return Object.fromEntries(
          [...kinds].map(kind => [kind, events.filter(e => e.kind === kind).length]),
        );
      };
      return {
        replay,
        limitations: review.limitations,
        truncated: review.truncated ?? false,
        positions: steps.length,
        interpretation:
          'Observed counts are event occurrences. Missing categories are unknown. Base damage and healing denote net changes on that side. Alternative plays are hypotheses.',
        observed: { you: observed('you'), opponent: observed('opponent') },
        total: page.total,
        nextCursor: page.nextCursor,
        findings: page.items,
      };
    }),
  ] as const;
}
