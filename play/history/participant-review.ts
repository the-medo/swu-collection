import type { GameView, VisibleEvent } from '../view/types.ts';
import { nativeReviewLimit } from '../../shared/types/replay-review.ts';
import { Projector } from '../projection/projector.ts';
import { ReplayError, type HistoryCache } from './cache.ts';
import type {
  ParticipantReview,
  PositionCards,
  Perspective,
  ReplayObservation,
  ReviewStep,
} from '../../shared/types/replay-review.ts';

export type ReviewRequest = { seat: 'p1' | 'p2'; bookmarks: string[]; position?: number };
const side = (seat: string, id: string | null): Perspective | null =>
  !id ? null : id === seat ? 'you' : 'opponent';

function supplies(view: GameView, seat: string) {
  const player = view.players.find(p => p.id === seat);
  if (!player) throw new ReplayError('position');
  const resources = view.cards.filter(c => c.controller === seat && c.zone === 'resources');
  const base = view.cards.find(c => c.controller === seat && c.face?.kind === 'base');
  return {
    hand: player.handCount,
    resources: resources.length,
    ready: resources.filter(c => !c.exhausted).length,
    baseDamage: base?.damage ?? null,
    baseHp: base?.face?.hp ?? null,
  };
}

export function visibleCards(view: GameView, seat: string): PositionCards {
  const snapshot: PositionCards = { yourHand: [], yourResources: [], board: [] };
  for (const card of view.cards) {
    if (!card.face) continue;
    if (card.zone === 'hand' || card.zone === 'resources') {
      if (card.owner === seat && card.controller === seat)
        (card.zone === 'hand' ? snapshot.yourHand : snapshot.yourResources).push(card.face.cardId);
      continue;
    }
    if (['ground', 'space', 'captured', 'base'].includes(card.zone))
      snapshot.board.push({
        cardId: card.face.cardId,
        zone: card.zone,
        controller: side(seat, card.controller)!,
        damage: card.damage,
        exhausted: card.exhausted,
      });
  }
  return snapshot;
}

function actions(events: VisibleEvent[], seat: string, prior: ReviewStep): ReplayObservation[] {
  const items: ReplayObservation[] = [];
  for (const e of events) {
    const actor = side(seat, e.actor);
    const base = { actor, certainty: 'observed' as const };
    const [cardId, ...targets] = e.cards.map(c => c.cardId);
    switch (e.type) {
      case 'passed':
        items.push({ ...base, kind: 'pass', readyBefore: actor ? prior[actor].ready : undefined });
        break;
      case 'attacked':
        items.push({ ...base, kind: 'attack', cardId, targets });
        break;
      case 'ability-used':
        items.push({ ...base, kind: 'ability', cardId });
        break;
      case 'played':
        items.push({ ...base, kind: 'play', cardId, paid: e.amount ?? undefined });
        break;
      case 'initiative':
        items.push({ ...base, kind: 'initiative' });
        break;
      case 'mulligan':
        items.push({ ...base, kind: 'mulligan', choice: e.amount ? 'redraw' : 'keep' });
        break;
      case 'resourced':
      case 'drawn': {
        // The public count and the private identities share a public order.
        // Never label a public effect source as the card drawn or resourced.
        const paired = events.filter(
          x => x.type === e.type && x.order === e.order && x.actor === e.actor,
        );
        if (e !== paired[0]) break;
        const own =
          actor === 'you' && paired.length > 1
            ? paired[paired.length - 1]!.cards.map(c => c.cardId)
            : undefined;
        items.push({
          ...base,
          kind: e.type === 'drawn' ? 'draw' : 'resource',
          amount: e.amount ?? own?.length,
          targets: own,
        });
        break;
      }
    }
  }
  return items;
}

/** Runs in the private replay worker. Only the terminal branch is sought and
 * only the participant projection is inspected. Even mutual reveal never
 * enables opposing hands here. The caller must revalidate the seat after IPC. */
export async function participantReview(
  cache: Pick<HistoryCache, 'seek'>,
  gameId: string,
  request: ReviewRequest,
): Promise<ParticipantReview> {
  const { seat, position } = request;
  const other = seat === 'p1' ? 'p2' : 'p1';
  const projector = new Projector(gameId, {
    role: 'player',
    playerId: seat,
    showRevealedHands: false,
  });
  const bookmarks = new Set(request.bookmarks);
  const steps: ReviewStep[] = [];
  let truncated = false;
  let current = await cache.seek(gameId, { kind: 'start' });
  if (current.meta.live) throw new ReplayError('position');
  let cards: PositionCards | undefined,
    seen = 0,
    paymentStart: number | undefined;
  const start = Date.now();
  for (let index = 0; ; index++) {
    if (Date.now() - start > 7500) throw new ReplayError('capacity');
    const { state, meta } = current;
    const view = projector.project(state);
    const events = view.events.slice(seen);
    seen = view.events.length;
    const step: ReviewStep = {
      position: index,
      round: view.round,
      roundSource: 'observed',
      phase: view.phase,
      active: side(seat, view.activePlayer),
      initiative: side(seat, view.initiative.holder),
      claimed: view.initiative.claimed,
      you: supplies(view, seat),
      opponent: supplies(view, other),
      bookmark: bookmarks.has(meta.position),
      // A bookmark continuation starts with the source game's existing log.
      events: index ? actions(events, seat, steps[steps.length - 1]!) : [],
    };
    if (state.playPayment) paymentStart ??= index;
    if (events.some(e => e.type === 'play-cancelled')) {
      for (let i = paymentStart ?? index; i < index; i++) steps[i]!.events = [];
      step.events = [];
    }
    if (!state.playPayment) paymentStart = undefined;
    steps.push(step);
    if (position === index) {
      cards = visibleCards(view, seat);
      break;
    }
    if (meta.atEnd) {
      if (!view.result) throw new ReplayError('position');
      break;
    }
    if (steps.length >= nativeReviewLimit) {
      truncated = true;
      break;
    }
    current = await cache.seek(gameId, { kind: 'step', offset: 1 }, meta);
  }
  return {
    steps,
    cards,
    truncated,
    limitations: [
      ...(truncated
        ? [
            `Only the first ${nativeReviewLimit} positions were reviewed. Use the watch link for the remainder. Counts cover only this part of the game.`,
          ]
        : []),
      'Positions count steps from the start of the surviving branch. Open the watch link and use the position number.',
      'Only visible committed actions are summarized. Sideboard choices between games are unavailable.',
    ],
  };
}
