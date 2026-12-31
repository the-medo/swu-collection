import { recordingCounters } from '../../../shared/karabast/observations.ts';
import {
  activePositions,
  type Recording,
  type Replay,
  type Seat,
} from '../../../shared/karabast/recording.ts';
import type { CardMetrics } from '../../../shared/types/cardMetrics.ts';
import type { GameResultOtherData } from '../../db/schema/game_result.ts';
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

// Multiple printings can resolve to one SWUBase card. Combine the counts
// within this report before choosing between Companion and Karabast.
export function resolveCompanionMetrics(totals: CardMetrics, resolve: (uid: string) => string) {
  const metrics: CardMetrics = {};
  for (const [uid, counts] of Object.entries(totals)) {
    const current = (metrics[resolve(uid)] ??= {});
    for (const field of ['drawn', 'played', 'resourced'] as const) {
      if (counts[field]) current[field] = (current[field] ?? 0) + counts[field];
    }
  }
  return metrics;
}

export function observedMetrics(replay: Replay) {
  return resolveCompanionMetrics(recordingCounters(replay), uid => replay.cardIds[uid] ?? uid);
}

// The caller holds the matching result locked. Native game metadata and
// native counters have independent ownership, including on later corrections.
export function companionCounters(
  prior: { manuallyEdited: boolean; cardMetrics: unknown },
  info: GameResultOtherData,
  totals: CardMetrics | null,
) {
  if (prior.manuallyEdited || (totals && !Object.keys(totals).length)) return;
  const cardMetrics = totals ?? {};
  if (info.fromKarabastBrowser) return { cardMetrics };
  if (!info.cardMetricsFromCompanion && Object.keys(prior.cardMetrics ?? {}).length) return;
  return {
    cardMetrics,
    otherData: { ...info, cardMetricsFromCompanion: totals ? true : undefined },
  };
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
