import { activePositions } from '../../shared/karabast/observations.ts';
import {
  type Frame,
  type Position,
  type RecordingV2,
  type Signals,
  type GameAction,
} from '../../shared/karabast/recording.ts';

// Chrome session storage may reorder object keys. Compare values in a stable
// order so a worker restart cannot turn a duplicate into an extra position.
export function stableKey(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(key => [key, v[key]]),
        )
      : v,
  );
}
function boardKey(f: Frame) {
  return stableKey([
    f.phase,
    f.active,
    f.initiative,
    f.claimed,
    f.p1,
    f.p2,
    [...f.cards].sort((a, b) => a.ref.localeCompare(b.ref)),
  ]);
}

function resourceChanges(previous: Frame, now: Frame): GameAction[] {
  const changes: GameAction[] = [];
  for (const actor of ['p1', 'p2'] as const) {
    const was = previous[actor],
      next = now[actor];
    const amount = was.ready - next.ready;
    if (amount <= 0 || was.resources !== next.resources) continue;
    const ready = new Set(
      previous.cards
        .filter(c => c.player === actor && c.zone === 'resources' && !c.exhausted && !c.token)
        .map(c => c.ref),
    );
    const refs = now.cards
      .filter(c => ready.has(c.ref) && c.zone === 'resources' && c.exhausted)
      .map(c => c.ref);
    changes.push({ type: 'resourcesExhausted', actor, amount, refs: refs.slice(0, 100) });
  }
  return changes;
}

export function recordPosition(
  frames: Position[],
  board: Frame,
  signals: Signals,
  now: string,
  terminal: boolean,
) {
  const last = frames.at(-1);
  const at = last && Date.parse(now) < Date.parse(last.at) ? last.at : now;
  const key = boardKey(board);
  const same = last && boardKey(last) === key;
  const messages = last?.totalMessages ?? 0;
  const animations = last?.totalAnimations ?? 0;
  const changedEpoch =
    last?.epoch !== undefined && signals.epoch !== undefined && signals.epoch > last.epoch;
  const rollback = signals.rollback;
  const newRollback =
    rollback &&
    (rollback.logIndex !== undefined ? rollback.logIndex >= messages : !same || !last?.undo);
  const actions = signals.actions.filter(a =>
    'seq' in a
      ? a.seq >= animations
      : 'logIndex' in a && a.logIndex !== undefined
        ? a.logIndex >= messages
        : !same || !last.actions.some(before => stableKey(before) === stableKey(a)),
  );
  let undo: Position['undo'];
  let round = signals.round ?? last?.round ?? null;
  let roundSource: Position['roundSource'] = signals.round
    ? 'karabast'
    : (last?.roundSource ?? 'unknown');
  if (changedEpoch || newRollback) {
    const description = newRollback ? rollback : { actor: null, kind: 'unknown' as const };
    const candidates = activePositions(frames).filter(
      f =>
        (!description.round || description.round === f.round) &&
        f.phase === board.phase &&
        boardKey(f) === key,
    );
    // Identical boards separated by action-only updates cannot establish
    // which effects survived. Preserve the replay and suppress estimates.
    const target = candidates.length === 1 ? candidates[0] : undefined;
    undo = { ...description, toSequence: target?.sequence ?? null };
    round = description.round ?? signals.round ?? target?.round ?? null;
    roundSource =
      description.round || signals.round ? 'karabast' : (target?.roundSource ?? 'unknown');
  } else {
    if (!signals.round && board.phase === 'action' && last?.phase === 'regroup' && round !== null) {
      round++;
      roundSource = 'phase';
    } else if (!round && board.phase === 'setup') {
      round = 1;
      roundSource = 'phase';
    }
    if (last && !same) actions.push(...resourceChanges(last, board));
  }
  const position: Position = {
    ...board,
    at,
    sequence: (last?.sequence ?? -1) + 1,
    round,
    roundSource,
    epoch: signals.epoch ?? last?.epoch,
    totalMessages:
      signals.totalMessages === undefined
        ? last?.totalMessages
        : Math.max(messages, signals.totalMessages),
    totalAnimations:
      signals.totalAnimations === undefined
        ? last?.totalAnimations
        : Math.max(animations, signals.totalAnimations),
    actions,
    undo,
  };
  const partial =
    !!signals.truncated ||
    undo?.toSequence === null ||
    (last?.totalMessages !== undefined && (signals.messageOffset ?? 0) > messages) ||
    (last?.totalAnimations !== undefined && (signals.animationOffset ?? 0) > animations);
  const changed =
    !same ||
    terminal ||
    !!undo ||
    actions.length > 0 ||
    last.round !== round ||
    last.roundSource !== roundSource;
  return { position, changed, partial };
}

// A late connection may see the decision without either hand. Avoid labeling
// a post-resource hand as the original or replacement.
export function openingHands(frames: Position[]): RecordingV2['mulligan'] {
  const result: RecordingV2['mulligan'] = { original: null, decision: null, replacement: null };
  for (const frame of frames) {
    for (const action of frame.actions) {
      if (action.type === 'mulligan' && action.actor === 'p1') result.decision = action.decision;
    }
    if (frame.phase !== 'setup' || frame.p1.resources) break;
    const hand = frame.cards.filter(c => c.zone === 'hand' && c.owner === 'p1').map(c => c.uid);
    if (hand.length === 0 || hand.length !== frame.p1.hand || hand.length > 100) continue;
    if (result.decision !== 'redraw') result.original ??= hand;
    else if (!result.original || hand.length === result.original.length) {
      result.replacement = hand;
    }
  }
  return result;
}
