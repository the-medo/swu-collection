import {
  activePositions,
  type Frame,
  type Position,
  type Replay,
  type Seat,
  type RecordedCard,
} from '../../../shared/karabast/recording.ts';
import type {
  ParticipantReview,
  PositionCards,
  Perspective,
  ReplayObservation,
  ReviewStep,
} from '../../../shared/types/replay-review.ts';
const side = (seat: Seat | null): Perspective | null =>
  !seat ? null : seat === 'p1' ? 'you' : 'opponent';
function supplies(frame: Frame, seat: Seat) {
  const base = frame.cards.find(c => c.kind === 'base' && c.player === seat);
  const { ready, resources, hand } = frame[seat];
  return { ready, resources, hand, baseDamage: base?.damage ?? null, baseHp: base?.hp ?? null };
}
function visible(card: RecordedCard) {
  return (
    !['hand', 'resources'].includes(card.zone) || (card.owner === 'p1' && card.player === 'p1')
  );
}

export function companionReview(replay: Replay, position?: number): ParticipantReview {
  const frames: (Frame | Position)[] =
    replay.version === 2 ? activePositions(replay.frames) : replay.frames;
  const indices = new Map<Frame, number>(replay.frames.map((f, i) => [f, i]));
  const marks = new Set(replay.version === 2 ? replay.bookmarks?.map(m => m.sequence) : []);
  const identify = (uid: string) => replay.cardIds[uid] ?? uid;
  const steps: ReviewStep[] = [];
  let cards: PositionCards | undefined;
  let inferredRound = 1;
  let eventBytes = 0,
    eventCount = 0,
    truncated = false;
  for (const [index, frame] of frames.entries()) {
    const prior = frames[index - 1],
      step = indices.get(frame)!;
    const detailed = 'actions' in frame ? frame : undefined;
    if (prior?.phase === 'regroup' && frame.phase === 'action') inferredRound++;
    const round = detailed
      ? detailed.round
      : frame.phase === 'setup'
        ? 0
        : replay.partial
          ? null
          : inferredRound;
    const events: ReplayObservation[] = [];
    const lookup = new Map(
      [...(prior?.cards ?? []), ...frame.cards]
        .filter(visible)
        .map(card => [card.ref, identify(card.uid)]),
    );
    const targets = (refs: string[]) =>
      refs.flatMap(ref => (lookup.has(ref) ? [lookup.get(ref)!] : []));
    if (!detailed?.undo) {
      for (const action of detailed?.actions ?? []) {
        const actor = 'actor' in action ? side(action.actor) : null;
        const observed = { actor, certainty: 'observed' as const };
        if ('source' in action)
          events.push({
            ...observed,
            kind: action.type,
            cardId: lookup.get(action.source),
            targets: targets(action.targets),
            paid: action.paid,
          });
        else if (action.type === 'mulligan')
          events.push({ ...observed, kind: 'mulligan', choice: action.decision });
        else if (action.type === 'resourcesExhausted')
          events.push({ ...observed, kind: 'exhausted', amount: action.amount });
        else if (action.type === 'damage')
          events.push({
            ...observed,
            kind: 'damage',
            amount: action.amount,
            cardId: action.sources.length === 1 ? lookup.get(action.sources[0]) : undefined,
            targets: targets([action.target]),
          });
        else if (action.type === 'defeat')
          events.push({ ...observed, kind: 'defeat', targets: targets([action.target]) });
      }
      if (
        frame.initiative &&
        (!prior || prior.initiative !== frame.initiative || (!prior.claimed && frame.claimed))
      )
        events.push({ actor: side(frame.initiative), kind: 'initiative', certainty: 'observed' });
      const before = new Set(
        prior?.cards.filter(c => c.zone === 'hand' && visible(c)).map(c => c.ref),
      );
      for (const c of frame.cards) {
        if (!before.has(c.ref) || !visible(c)) continue;
        if (c.zone === 'resources')
          events.push({
            kind: 'resource',
            actor: 'you',
            cardId: identify(c.uid),
            certainty: 'observed',
            amount: 1,
          });
        if (!detailed && ['ground', 'space'].includes(c.zone))
          events.push({
            kind: 'play',
            actor: 'you',
            cardId: identify(c.uid),
            certainty: 'inferred',
          });
      }
    }
    // Recorded actions may repeat many short references to the same long
    // card IDs. Bound the expanded observations before hashing or citing them.
    eventBytes += Buffer.byteLength(JSON.stringify(events));
    eventCount += events.length;
    if (eventBytes > 4 * 1024 * 1024 || eventCount > 10_000) {
      truncated = true;
      break;
    }
    if (position === step) {
      cards = { yourHand: [], yourResources: [], board: [] };
      for (const c of frame.cards.filter(visible)) {
        const cardId = identify(c.uid);
        if (c.zone === 'hand') cards.yourHand.push(cardId);
        else if (c.zone === 'resources') cards.yourResources.push(cardId);
        else if (c.zone !== 'discard')
          cards.board.push({
            cardId,
            zone: c.zone,
            controller: side(c.player)!,
            damage: c.damage ?? null,
            exhausted: c.exhausted ?? null,
          });
      }
    }
    steps.push({
      position: step,
      sequence: detailed?.sequence,
      phase: frame.phase,
      round,
      roundSource:
        round == null ? 'unknown' : detailed?.roundSource === 'karabast' ? 'observed' : 'inferred',
      you: supplies(frame, 'p1'),
      opponent: supplies(frame, 'p2'),
      initiative: side(frame.initiative),
      active: side(frame.active),
      claimed: frame.claimed,
      bookmark: !!detailed && marks.has(detailed.sequence),
      events,
    });
    if (position === step) break;
  }
  const limitations = [
    'Positions are zero-based in the original playback. Undone moves are skipped. Passes are not recorded. Resource exhaustion alone does not establish a cost.',
  ];
  if (truncated)
    limitations.push(
      'This recording exceeds the review limit. Counts cover only the returned positions. Use the watch link for the remainder.',
    );
  if (replay.partial)
    limitations.push(
      'Partial capture. Observations cover only the surviving recorded positions. Missing actions and totals are unknown.',
    );
  if (replay.version === 1)
    limitations.push(
      'Legacy v1. Rounds and plays are inferred from visible changes. Timing, sideboarding and detailed action logs are unavailable.',
    );
  if (replay.version === 2 && steps.length) {
    const first = steps[0].events;
    if (
      replay.mulligan.decision &&
      !steps.some(s => s.events.some(e => e.kind === 'mulligan' && e.actor === 'you'))
    )
      first.push({
        kind: 'mulligan',
        actor: 'you',
        choice: replay.mulligan.decision,
        certainty: 'observed',
      });
    if (replay.sideboarding) {
      for (const choice of ['in', 'out'] as const)
        for (const card of replay.sideboarding[choice])
          first.push({
            kind: 'sideboard',
            actor: 'you',
            choice,
            amount: card.count,
            cardId: identify(card.uid),
            certainty: 'observed',
          });
    } else limitations.push('No verified sideboard comparison for this game.');
  }
  return { steps, cards, limitations, truncated };
}
