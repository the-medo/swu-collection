import {
  activePositions,
  type Frame,
  type Position,
  type Recording,
  type Replay,
  type Seat,
} from '../../../shared/karabast/recording.ts';
import type { CardMetrics } from '../../../shared/types/cardMetrics.ts';
import type { KarabastCardIdResolver } from '../game-results/resolveKarabastCardId.ts';

export function resolveRecording(recording: Recording, resolve: KarabastCardIdResolver): Replay {
  const uids = new Set<string>(recording.version === 1 ? recording.deckUids : []);
  if (recording.version === 2 && recording.deck) {
    const { leader, secondLeader, base, main, sideboard } = recording.deck;
    for (const entry of [leader, secondLeader, base, ...main, ...sideboard])
      if (entry) uids.add(entry.uid);
  }
  for (const frame of recording.frames) for (const card of frame.cards) uids.add(card.uid);
  return {
    ...recording,
    cardIds: Object.fromEntries([...uids].map(uid => [uid, resolve(uid) ?? uid])),
  };
}

// Count only observed movement of the same copy. For example, a card leaving
// hand for discard could be a played event or a discard. Don't guess which.
export function observedMetrics(replay: Replay) {
  const metrics: CardMetrics = {};
  if (replay.partial) return metrics;
  // Include undrawn main-deck cards when the player received their deck list.
  const main = replay.version === 1 ? replay.deckUids : replay.deck?.main.map(c => c.uid);
  for (const uid of main ?? []) metrics[replay.cardIds[uid] ?? uid] = {};
  const frames: (Frame | Position)[] =
    replay.version === 2 ? activePositions(replay.frames) : replay.frames;
  // A play and its visible move can arrive in separate updates. Reconcile
  // per physical card rather than counting both observations.
  const plays = new Map<string, { uid: string; logged: number; moved: number }>();
  let previous: Frame | undefined;
  for (const frame of frames) {
    if ('undo' in frame && frame.undo) {
      previous = frame;
      continue;
    }
    if ('actions' in frame) {
      for (const action of frame.actions) {
        if (action.type !== 'play' || action.actor !== 'p1') continue;
        const card =
          frame.cards.find(c => c.ref === action.source) ??
          previous?.cards.find(c => c.ref === action.source);
        if (!card || card.owner !== 'p1' || card.token || card.leader) continue;
        const play = plays.get(card.ref) ?? { uid: card.uid, logged: 0, moved: 0 };
        play.logged++;
        plays.set(card.ref, play);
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
        const play = plays.get(card.ref) ?? { uid: card.uid, logged: 0, moved: 0 };
        play.moved++;
        plays.set(card.ref, play);
        continue;
      }
      const counts = (metrics[replay.cardIds[card.uid] ?? card.uid] ??= {});
      counts[field] = (counts[field] ?? 0) + 1;
    }
    previous = frame;
  }
  for (const { uid, moved, logged } of plays.values()) {
    const counts = (metrics[replay.cardIds[uid] ?? uid] ??= {});
    counts.played = (counts.played ?? 0) + Math.max(moved, logged);
  }
  return metrics;
}

export function browserResult(userId: string, replay: Replay, resolve: KarabastCardIdResolver) {
  const setup = replay.frames[0].cards;
  const identity = (owner: Seat, kind: 'leader' | 'base') =>
    resolve(
      setup.find(c => c.owner === owner && (c.kind === kind || (kind === 'leader' && c.leader)))
        ?.uid,
      kind === 'base',
    );
  const branch = replay.version === 2 ? activePositions(replay.frames) : replay.frames;
  const initiative = !replay.partial
    ? branch.find(f => f.phase === 'action' && !f.claimed)?.initiative
    : null;
  const decision = replay.version === 2 ? replay.mulligan.decision : null;
  return {
    userId,
    hasMulligan: decision ? decision === 'redraw' : null,
    hasInitiative: initiative ? initiative === 'p1' : null,
    gameSource: 'karabast',
    gameId: replay.gameId,
    format: replay.format,
    matchId: 'karabast-browser:' + replay.seriesId,
    gameNumber: replay.gameNumber,
    isWinner: replay.outcome === 'draw' ? null : replay.outcome === 'win',
    leaderCardId: identity('p1', 'leader'),
    baseCardKey: identity('p1', 'base'),
    opponentLeaderCardId: identity('p2', 'leader'),
    opponentBaseCardKey: identity('p2', 'base'),
    cardMetrics: observedMetrics(replay),
    otherData: {
      karabastLobbyId: replay.lobbyId,
      fromKarabastBrowser: true,
      roundNumber: replay.version === 2 ? (replay.frames.at(-1)?.round ?? undefined) : undefined,
      startedAt: replay.startedAt,
      finishedAt: replay.finishedAt,
    },
  };
}
