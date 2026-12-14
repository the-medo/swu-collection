import {
  PROTOCOL_VERSION,
  type GameView,
  type VisibleCard,
  type VisibleEvent,
} from '../../../../../play/view/types.ts';
import type { Replay, Frame, Seat, Position } from '../../../../../shared/karabast/recording.ts';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';

export function rounds(frames: (Frame | Position)[]) {
  let round = 1;
  return frames.map((frame, i) => {
    if ('round' in frame && frame.round !== null) round = frame.round;
    else if (frame.phase === 'action' && frames[i - 1]?.phase === 'regroup') round++;
    return round;
  });
}

// Derived observations never create executable commands or private engine data.
export function karabastView(replay: Replay, index: number, catalog: CardList): GameView {
  const frame = replay.frames[index];
  const cards: VisibleCard[] = frame.cards.map(c => {
    const cardId = replay.cardIds[c.uid];
    const data = catalog[cardId];
    const deployedAs = c.leader && (c.kind === 'unit' || c.kind === 'upgrade') ? c.kind : null;
    return {
      id: c.ref,
      owner: c.owner,
      controller: c.player,
      zone: c.zone,
      exhausted: !!c.exhausted,
      damage: c.damage ?? 0,
      deployedAs,
      attachedTo: c.attachedTo ?? null,
      capturedBy: c.capturedBy ?? null,
      abilityUses: {},
      limitedActions: [],
      face: {
        cardId,
        name: data?.name ?? 'Unknown card',
        side: deployedAs ? 'back' : 'front',
        printedKind: c.leader ? 'leader' : c.kind,
        kind: c.kind,
        token: !!c.token,
        traits: data?.traits ?? [],
        leaderUnit: deployedAs === 'unit',
        sentinel: c.sentinel,
        power: c.power ?? data?.power ?? null,
        hp: c.hp ?? data?.hp ?? null,
      },
    };
  });
  const seats: Seat[] = ['p1', 'p2'];
  for (const seat of seats) {
    const { ready, resources } = frame[seat];
    const visible = cards.filter(
      c => c.controller === seat && c.zone === 'resources' && c.face?.kind !== 'player-token',
    );
    for (let i = visible.length; i < resources; i++) {
      cards.push({
        id: `hidden:${seat}:${i}`,
        owner: seat,
        controller: seat,
        zone: 'resources',
        face: null,
        exhausted: i >= ready,
        damage: 0,
        deployedAs: null,
        attachedTo: null,
        capturedBy: null,
        abilityUses: {},
        limitedActions: [],
      });
    }
  }
  const numbers = rounds(replay.frames);
  const events: VisibleEvent[] = [];
  // Bound the activity rail to recent observations. Link only this position's
  // visible copies, so older events cannot point through a hidden zone.
  for (let i = Math.max(0, index - 30); i <= index; i++) {
    const step = replay.frames[i],
      prior = replay.frames[i - 1];
    if (step.phase !== prior?.phase)
      events.push({
        id: 'phase' + i,
        type: step.phase,
        mode: 'round ' + numbers[i],
        actor: null,
        amount: null,
        cards: [],
      });
    const described = new Set<string>();
    if ('actions' in step) {
      const lookup = new Map([...(prior?.cards ?? []), ...step.cards].map(c => [c.ref, c]));
      if (step.undo)
        events.push({
          id: 'undo' + i,
          type: 'undo',
          actor: step.undo.actor,
          amount: null,
          cards: [],
          mode:
            step.undo.toSequence === null
              ? 'unknown position'
              : 'position ' + (step.undo.toSequence + 1),
        });
      for (const [j, action] of step.actions.entries()) {
        const refs =
          'source' in action
            ? [action.source, ...action.targets]
            : action.type === 'damage'
              ? [...action.sources, action.target]
              : action.type === 'defeat'
                ? [action.target]
                : action.type === 'resourcesExhausted'
                  ? action.refs
                  : [];
        if (action.type === 'play') described.add(action.source);
        if (action.type === 'damage' || action.type === 'defeat') described.add(action.target);
        events.push({
          id: 'action' + i + '-' + j,
          type:
            action.type === 'mulligan'
              ? action.decision === 'keep'
                ? 'kept hand'
                : 'mulligan'
              : action.type === 'resourcesExhausted'
                ? 'resources exhausted'
                : action.type,
          actor: 'actor' in action ? action.actor : null,
          amount: 'amount' in action ? action.amount : null,
          mode: 'paid' in action && action.paid !== undefined ? 'paid ' + action.paid : undefined,
          cards: refs.flatMap(ref => {
            const c = lookup.get(ref);
            if (!c) return [];
            const cardId = replay.cardIds[c.uid];
            return [
              {
                cardId,
                name: catalog[cardId]?.name ?? 'Unknown card',
                currentCardId: i === index && cards.some(card => card.id === ref) ? ref : null,
              },
            ];
          }),
        });
      }
      if (step.undo) continue;
    }
    if (!prior) continue;
    const before = new Map(prior.cards.map(c => [c.ref, c]));
    for (const c of step.cards) {
      const was = before.get(c.ref);
      const delta = (c.damage ?? 0) - (was?.damage ?? 0);
      const moved = was?.zone !== c.zone;
      if ((!moved && !delta) || described.has(c.ref)) continue;
      const cardId = replay.cardIds[c.uid];
      events.push({
        id: i + ':' + c.ref,
        type: moved ? 'moved to ' + c.zone : delta > 0 ? 'damage' : 'healed',
        actor: c.player,
        amount: moved ? null : Math.abs(delta),
        cards: [
          {
            cardId,
            name: catalog[cardId]?.name ?? 'Unknown card',
            currentCardId: i === index ? c.ref : null,
          },
        ],
      });
    }
  }
  return {
    protocolVersion: PROTOCOL_VERSION,
    gameId: replay.gameId,
    epoch: replay.gameId,
    revision: index,
    phase: frame.phase,
    round: numbers[index],
    activePlayer: frame.active ?? '',
    initiative: { holder: frame.initiative ?? '', claimed: frame.claimed },
    players: seats.map(id => ({ id, deckCount: frame[id].deck, handCount: frame[id].hand })),
    cards,
    events: events.slice(-100),
    scheduled: [],
    decision: null,
    privateDeckTop: null,
    result: null,
  };
}
