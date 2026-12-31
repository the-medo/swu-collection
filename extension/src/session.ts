import { z } from 'zod';
import { recordPosition, openingHands, stableKey } from './positions.ts';
import { matchesExport, swaps, type DeckExport } from '../../shared/karabast/composition.ts';
import {
  compositionSchema,
  signalsSchema,
  type RecordingV2,
  type GameSummary,
  activePositions,
  frameSchema,
  matchSchema,
  maxFrames,
  outcomeSchema,
  type Recording,
} from '../../shared/karabast/recording.ts';

const score = z.strictObject({
  kind: z.literal('score'),
  lobbyId: z.uuid(),
  gameNumber: z.int().min(1).max(100),
  match: matchSchema,
});
export const observationSchema = z.discriminatedUnion('kind', [
  score,
  score.extend({
    kind: z.literal('board'),
    gameId: z.uuid(),
    format: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    frame: frameSchema,
    deck: compositionSchema.nullable().catch(null),
    signals: signalsSchema,
    outcome: outcomeSchema.nullable(),
  }),
]);
export type Draft = Omit<RecordingV2, 'outcome' | 'finishedAt'> & {
  outcome: Recording['outcome'] | null;
  finishedAt: string | null;
  cardMetrics?: GameSummary['cardMetrics'];
  // The lobby supplied an outcome while the actual final board was delayed.
  awaitingBoard?: true;
};

// Only a previously complete draft can have this flag. Replace the
// synthetic ending and run all normal gap checks on the real update.
function beforeLobbyFallback(draft: Draft): Draft {
  if (!draft.awaitingBoard) return draft;
  const { awaitingBoard: _, ...original } = draft;
  return {
    ...original,
    partial: false,
    frames: original.frames.slice(0, -1),
    outcome: null,
    finishedAt: null,
  };
}

export function advanceRecording(
  previous: Draft | undefined,
  event: z.infer<typeof observationSchema>,
  now: string,
  selected?: { deck: DeckExport; selection: NonNullable<RecordingV2['selection']> },
): Draft | undefined {
  const prior = previous?.lobbyId === event.lobbyId ? previous : undefined;
  if (event.kind === 'score') {
    if (!prior?.outcome || event.match.bestOf !== 3) return previous;
    const conversion = prior.match.bestOf === 1 && event.gameNumber === 2;
    const betweenGames =
      event.gameNumber === prior.gameNumber + 1 &&
      event.match.status !== 'in-progress' &&
      event.match.reason !== 'score';
    if (
      !conversion &&
      (prior.match.bestOf !== 3 || (event.gameNumber !== prior.gameNumber && !betweenGames))
    )
      return previous;
    if (prior.match.status === 'complete' && !conversion && event.match.status === 'in-progress')
      return previous;
    if (stableKey(prior.match) === stableKey(event.match)) return previous;
    return { ...prior, match: event.match };
  }
  const continued = prior?.gameId === event.gameId;
  const sameSeries =
    prior &&
    event.match.bestOf === 3 &&
    event.gameNumber > 1 &&
    event.gameNumber === prior.gameNumber + 1;
  const sideboarding = !continued && sameSeries ? swaps(prior.deck, event.deck) : null;
  const selection =
    sideboarding && prior?.selection
      ? prior.selection
      : !continued &&
          selected &&
          event.deck &&
          matchesExport(event.deck, selected.deck, event.match.bestOf === 3 && event.gameNumber > 1)
        ? selected.selection
        : null;
  const current: Draft = continued
    ? beforeLobbyFallback(prior)
    : {
        version: 2,
        gameId: event.gameId,
        lobbyId: event.lobbyId,
        format: event.format,
        deck: event.deck,
        selection,
        sideboarding,
        mulligan: { original: null, decision: null, replacement: null },
        seriesId: sameSeries ? prior.seriesId : event.gameId,
        gameNumber: event.gameNumber,
        match: event.match,
        startedAt: now,
        finishedAt: null,
        outcome: null,
        partial: event.frame.phase !== 'setup' || event.frame.p1.resources > 0,
        frames: [],
      };
  const { outcome } = event;
  const last = current.frames.at(-1);
  const { changed, position, partial } = recordPosition(
    current.frames,
    event.frame,
    event.signals,
    now,
    !!outcome && !current.outcome,
  );
  const full = changed && current.frames.length >= maxFrames;
  const cursorChanged =
    last &&
    (position.totalMessages !== last.totalMessages ||
      position.totalAnimations !== last.totalAnimations ||
      position.epoch !== last.epoch);
  // Keep the frame a bookmark refers to even after reaching the cap.
  const drop = full
    ? current.frames.findLastIndex(f => !current.bookmarks?.some(b => b.sequence === f.sequence))
    : -1;
  const frames = changed
    ? [...(full ? current.frames.filter((_, i) => i !== drop) : current.frames), position]
    : cursorChanged
      ? [
          ...current.frames.slice(0, -1),
          {
            ...last,
            totalMessages: position.totalMessages,
            totalAnimations: position.totalAnimations,
            epoch: position.epoch,
          },
        ]
      : current.frames;
  const match: Recording['match'] =
    outcome && event.match.bestOf === 1
      ? {
          bestOf: 1,
          status: 'complete',
          outcome,
          reason: 'score',
          wins: Number(outcome === 'win'),
          losses: Number(outcome === 'loss'),
        }
      : event.match;
  if (
    !changed &&
    !cursorChanged &&
    !partial &&
    outcome === current.outcome &&
    stableKey(match) === stableKey(current.match)
  )
    return current;
  return {
    ...current,
    frames,
    match,
    partial: current.partial || full || partial,
    mulligan:
      changed && (position.phase === 'setup' || last?.phase === 'setup' || position.undo)
        ? openingHands(activePositions(frames))
        : current.mulligan,
    outcome,
    finishedAt: outcome ? (changed ? position.at : (current.finishedAt ?? position.at)) : null,
  };
}
