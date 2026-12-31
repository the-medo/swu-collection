import type { Frame, Position, RecordingV2, Recording } from './recording.ts';
import type { CardMetrics, CardMetric } from '../types/cardMetrics.ts';

// Keep the full history for playback. Only the surviving branch contributes
// to statistics. The undo position itself is a restore, never a new play.
export function activePositions(frames: Position[]) {
  const branch: Position[] = [];
  for (const frame of frames) {
    if (frame.undo) {
      while (
        branch.length &&
        (frame.undo.toSequence === null || branch.at(-1)!.sequence > frame.undo.toSequence)
      )
        branch.pop();
    }
    branch.push(frame);
  }
  return branch;
}

// Both capture modes count the same evidence. A logged play and a visible
// move can arrive in separate updates, so reconcile them per physical copy.
// A move from hand to discard alone does not establish a play.
export class CardCounter {
  private counts = new Map<string, CardMetric>();
  private plays = new Map<string, { uid: string; logged: number; moved: number }>();

  private play(ref: string, uid: string, source: 'moved' | 'logged') {
    const play = this.plays.get(ref) ?? { uid, moved: 0, logged: 0 };
    play[source]++;
    this.plays.set(ref, play);
  }

  observe(previous: Frame | undefined, frame: Frame | Position) {
    if ('undo' in frame && frame.undo) return;
    if ('actions' in frame) {
      for (const action of frame.actions) {
        if (action.type !== 'play' || action.actor !== 'p1') continue;
        const card =
          frame.cards.find(c => c.ref === action.source) ??
          previous?.cards.find(c => c.ref === action.source);
        if (!card || card.owner !== 'p1' || card.token || card.leader) continue;
        this.play(card.ref, card.uid, 'logged');
      }
    }
    const before = new Map(previous?.cards.map(card => [card.ref, card.zone]));
    const newcomers = frame.cards.filter(c => c.zone === 'hand' && !before.has(c.ref));
    const drawn = previous ? previous.p1.deck - frame.p1.deck : frame.p1.hand;
    for (const card of frame.cards) {
      if (card.owner !== 'p1' || card.token || card.leader || card.zone === 'base') continue;
      const from = before.get(card.ref);
      const field =
        from === 'hand' && card.zone === 'resources'
          ? 'resourced'
          : from === 'hand' &&
              (card.zone === 'ground' || card.zone === 'space' || !!card.attachedTo)
            ? 'played'
            : !from && card.zone === 'hand' && drawn === newcomers.length
              ? 'drawn'
              : null;
      if (!field) continue;
      if (field === 'played') {
        this.play(card.ref, card.uid, 'moved');
        continue;
      }
      const counts = this.counts.get(card.uid) ?? {};
      counts[field] = (counts[field] ?? 0) + 1;
      this.counts.set(card.uid, counts);
    }
  }

  totals(main: string[] = []): CardMetrics {
    // Include undrawn cards in the inclusion denominator for this game.
    const metrics = new Map<string, CardMetric>();
    for (const uid of main) metrics.set(uid, {});
    for (const [uid, counts] of this.counts) metrics.set(uid, { ...counts });
    for (const { uid, moved, logged } of this.plays.values()) {
      const counts = metrics.get(uid) ?? {};
      counts.played = (counts.played ?? 0) + Math.max(moved, logged);
      metrics.set(uid, counts);
    }
    return Object.fromEntries(metrics);
  }
}

export function recordingCounters(
  recording:
    | Extract<Recording, { version: 1 }>
    | Pick<RecordingV2, 'version' | 'deck' | 'frames' | 'partial'>,
): CardMetrics {
  if (recording.partial) return {};
  const main = recording.version === 1 ? recording.deckUids : recording.deck?.main.map(c => c.uid);
  const frames = recording.version === 2 ? activePositions(recording.frames) : recording.frames;
  const counter = new CardCounter();
  for (const [i, frame] of frames.entries()) counter.observe(frames[i - 1], frame);
  return counter.totals(main);
}
