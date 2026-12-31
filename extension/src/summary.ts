import { z } from 'zod';
import { recordingCounters } from '../../shared/karabast/observations.ts';
import {
  summaryFields,
  cardTotalsSchema,
  gameSummarySchema,
  type GameSummary,
  type Frame,
  type RecordedCard,
  compositionSchema,
  frameSchema,
  outcomeSchema,
} from '../../shared/karabast/recording.ts';
import { advanceRecording, type Draft } from './session.ts';

export const summaryObservation = summaryFields
  .omit({
    startedAt: true,
    finishedAt: true,
    selection: true,
    seriesId: true,
    roundNumber: true,
  })
  .extend({
    kind: z.literal('summary'),
    cardMetrics: cardTotalsSchema.optional().catch(undefined),
    outcome: outcomeSchema.nullable(),
    deck: compositionSchema.nullable().catch(null),
    phase: frameSchema.shape.phase,
    round: gameSummarySchema.shape.roundNumber.optional(),
    lobbyFallback: z.boolean().optional(),
  });

type Summary = z.infer<typeof summaryObservation>;

// Reuse the same round, sideboard and series transitions as the recorder.
// Only the matchup and final totals are needed. No private zones or moves enter this path.
function matchup(event: Summary): Frame {
  const cards: RecordedCard[] = [];
  function add(player: 'p1' | 'p2', kind: 'leader' | 'base', uid: string | null) {
    if (uid) cards.push({ ref: player + kind, uid, kind, zone: 'base', player, owner: player });
  }
  add('p1', 'leader', event.leader);
  add('p1', 'base', event.base);
  add('p2', 'leader', event.opponentLeader);
  add('p2', 'base', event.opponentBase);
  const empty = { hand: 0, resources: 0, deck: 0, ready: 0 };
  return {
    cards,
    phase: event.phase,
    p1: empty,
    p2: empty,
    initiative: null,
    active: null,
    claimed: false,
  };
}

export function advanceSummary(
  prior: Draft | undefined,
  event: Summary,
  now: string,
  selected: Parameters<typeof advanceRecording>[3],
  resultsOnly: boolean,
) {
  const same = prior?.gameId === event.gameId && prior.lobbyId === event.lobbyId;
  if (event.lobbyFallback && (!same || prior.outcome)) return prior;
  if (!resultsOnly && (!event.outcome || (same && prior.outcome))) return prior;
  const last = same && !resultsOnly ? prior.frames.at(-1) : undefined;
  const draft = advanceRecording(
    prior,
    {
      ...event,
      kind: 'board',
      frame: last ? { ...last, phase: event.phase } : matchup(event),
      signals: { actions: [], round: event.round },
    },
    now,
    selected,
  );
  if (!draft) return prior;
  if (draft === prior) {
    // A real winning board can arrive after the lobby already settled the
    // same outcome. Upload its totals even when no matchup fields changed.
    if (same && event.outcome && event.cardMetrics && !prior.cardMetrics)
      return { ...prior, cardMetrics: event.cardMetrics };
    return prior;
  }
  // Rescue a winner using the last good board, never claim a complete replay.
  if (last) {
    if (event.lobbyFallback && !draft.partial) draft.awaitingBoard = true;
    return { ...draft, partial: true };
  }
  const invalidated = same && prior.outcome && event.outcome !== prior.outcome;
  const previous = same ? prior.cardMetrics : undefined;
  return {
    ...draft,
    partial: false,
    frames: draft.frames.slice(-1),
    cardMetrics: (event.outcome && event.cardMetrics) || (invalidated ? null : previous),
  };
}

function matchupIds(frame: Frame) {
  const find = (seat: 'p1' | 'p2', kind: 'leader' | 'base') =>
    frame.cards.find(c => c.owner === seat && (c.kind === kind || (kind === 'leader' && c.leader)))
      ?.uid;
  return {
    leader: find('p1', 'leader') ?? null,
    base: find('p1', 'base')!,
    opponentLeader: find('p2', 'leader') ?? null,
    opponentBase: find('p2', 'base')!,
  };
}

export function summarizeBoard(
  event: Extract<Parameters<typeof advanceRecording>[1], { kind: 'board' }>,
): Summary {
  const { frame, signals, ...identity } = event;
  return {
    ...identity,
    kind: 'summary',
    ...matchupIds(frame),
    phase: frame.phase,
    round: signals.rollback?.round ?? signals.round,
  };
}

export function gameSummary(draft: Draft): GameSummary {
  const {
    gameId,
    lobbyId,
    seriesId,
    gameNumber,
    format,
    startedAt,
    finishedAt,
    outcome,
    match,
    selection,
  } = draft;
  // A complete replay can also fall back to a summary when the upload fails.
  // A partial replay cannot verify counts from a previously uploaded ending.
  const metrics = draft.partial
    ? null
    : draft.frames.length > 1
      ? recordingCounters(draft)
      : draft.cardMetrics;
  const counters = cardTotalsSchema.nullish().safeParse(metrics);
  return gameSummarySchema.parse({
    cardMetrics: counters.success ? counters.data : undefined,
    gameId,
    lobbyId,
    seriesId,
    gameNumber,
    format,
    startedAt,
    finishedAt,
    outcome,
    match,
    selection,
    roundNumber: draft.frames.at(-1)?.round,
    ...matchupIds(draft.frames[0]),
    deck: selection ? draft.deck : null,
  });
}
