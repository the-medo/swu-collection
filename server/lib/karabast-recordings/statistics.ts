import {
  activePositions,
  type Frame,
  type Position,
  type Replay,
  type Seat,
} from '../../../shared/karabast/recording.ts';
import type { recordingCard, recordingRound } from '../../db/schema/karabast_recording.ts';
import { observedMetrics } from './results.ts';

// Independent of the recording wire format. Bump for any change to how the
// observations are interpreted, then run the bounded rebuild job.
export const calculationVersion = 1;
type CardRow = Omit<typeof recordingCard.$inferSelect, 'resultId'>;
type RoundRow = Omit<typeof recordingRound.$inferSelect, 'resultId'>;
function baseHp(frame: Frame, seat: Seat) {
  const base = frame.cards.find(c => c.kind === 'base' && c.player === seat);
  return base?.hp == null ? null : Math.max(0, base.hp - (base.damage ?? 0));
}

export function extractStatistics(replay: Replay, metrics = observedMetrics(replay)) {
  const cards = new Map<string, CardRow>(),
    rounds = new Map<number, RoundRow>();
  if (replay.partial) return { cards: [], rounds: [] };
  const detailed = replay.version === 2;
  const deck = detailed ? replay.deck : null;
  const swaps = detailed ? replay.sideboarding : null;
  function row(cardId: string) {
    let result = cards.get(cardId);
    if (!result) {
      const metric = metrics[cardId];
      result = {
        cardId,
        copies: deck ? 0 : null,
        sideboard: deck ? 0 : null,
        drawn: metric?.drawn ?? 0,
        played: metric?.played ?? 0,
        resourced: metric?.resourced ?? 0,
        attacks: detailed ? 0 : null,
        abilities: detailed ? 0 : null,
        damage: detailed ? 0 : null,
        paid: null,
        firstPlayed: null,
        boardedIn: swaps ? 0 : null,
        boardedOut: swaps ? 0 : null,
      };
      cards.set(cardId, result);
    }
    return result;
  }
  for (const id of Object.keys(metrics)) row(id);
  for (const [list, key] of [
    [deck?.main, 'copies'],
    [deck?.sideboard, 'sideboard'],
    [swaps?.in, 'boardedIn'],
    [swaps?.out, 'boardedOut'],
  ] as const) {
    for (const entry of list ?? []) {
      const card = row(replay.cardIds[entry.uid] ?? entry.uid);
      card[key] = (card[key] ?? 0) + entry.count;
    }
  }

  const frames: (Frame | Position)[] = detailed ? activePositions(replay.frames) : replay.frames;
  let inferredRound = 1;
  for (const [i, frame] of frames.entries()) {
    if (frame.phase === 'setup') continue;
    const previous = frames[i - 1],
      next = frames[i + 1];
    if (previous?.phase === 'regroup' && frame.phase === 'action') inferredRound++;
    const number = 'round' in frame ? frame.round : inferredRound;
    const before = new Map(previous?.cards.map(c => [c.ref, c]));
    const current = new Map(frame.cards.map(c => [c.ref, c]));
    const own = (ref: string) => {
      const c = current.get(ref) ?? before.get(ref);
      if (!c || c.owner !== 'p1' || c.token || c.kind === 'base') return;
      return row(replay.cardIds[c.uid] ?? c.uid);
    };
    let round: RoundRow | undefined;
    if (number !== null) {
      const prior = rounds.get(number);
      // A repeated snapshot after an undo represents the restored board.
      // Never charge the abandoned interval to the surviving action.
      const duration =
        'at' in frame && next && 'at' in next && !next.undo
          ? Date.parse(next.at) - Date.parse(frame.at)
          : 0;
      const elapsed = (prior?.durationMs ?? 0) + duration;
      round = {
        round: number,
        baseHp: baseHp(frame, 'p1'),
        opponentHp: baseHp(frame, 'p2'),
        hand: frame.p1.hand,
        resources: frame.p1.resources,
        ready: frame.p1.ready,
        actions: detailed ? (prior?.actions ?? 0) : null,
        opponentActions: detailed ? (prior?.opponentActions ?? 0) : null,
        durationMs:
          detailed && prior?.durationMs !== null && elapsed <= 2147483647 ? elapsed : null,
      };
      rounds.set(number, round);
    }
    if ('undo' in frame && frame.undo) continue;
    for (const card of frame.cards) {
      if (
        before.get(card.ref)?.zone !== 'hand' ||
        !(card.zone === 'space' || card.zone === 'ground' || card.attachedTo)
      )
        continue;
      const stats = own(card.ref);
      if (stats?.played) stats.firstPlayed ??= number;
    }
    if (!('actions' in frame)) continue;
    for (const action of frame.actions) {
      if (action.type === 'damage') {
        // A shared damage batch does not identify how much each source dealt.
        if (action.sources.length === 1) {
          const stats = own(action.sources[0]);
          if (stats) stats.damage = (stats.damage ?? 0) + action.amount;
        }
      } else if ('source' in action) {
        if (round) {
          const field = action.actor === 'p1' ? 'actions' : 'opponentActions';
          round[field] = (round[field] ?? 0) + 1;
        }
        if (action.actor !== 'p1') continue;
        const stats = own(action.source);
        if (!stats) continue;
        if (action.type === 'play') stats.firstPlayed ??= number;
        if (action.type === 'attack') stats.attacks = (stats.attacks ?? 0) + 1;
        if (action.type === 'ability') stats.abilities = (stats.abilities ?? 0) + 1;
        if (action.paid !== undefined) stats.paid = (stats.paid ?? 0) + action.paid;
      }
    }
  }
  return { cards: [...cards.values()], rounds: [...rounds.values()] };
}
