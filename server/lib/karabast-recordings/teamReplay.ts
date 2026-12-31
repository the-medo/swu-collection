import type { Replay } from '../../../shared/karabast/recording.ts';

// Teammates watch the same positions as the recording player, including the
// player's hand and resources. Keep annotations and unplayed deck lists out
// of the response, including card lookups that only occur in those lists.
export function teamReplay(replay: Replay): Replay {
  const cardIds: Replay['cardIds'] = {};
  for (const frame of replay.frames) {
    for (const { uid } of frame.cards) cardIds[uid] = replay.cardIds[uid];
  }
  if (replay.version === 1) {
    const { deckUids: _, ...game } = replay;
    return { ...game, cardIds };
  }
  const { note: _note, bookmarks: _bookmarks, ...game } = replay;
  return { ...game, selection: null, deck: null, sideboarding: null, cardIds };
}
