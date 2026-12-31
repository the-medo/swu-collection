import {
  activePositions,
  bookmarkLimit,
  reachedRoundTwo,
} from '../../shared/karabast/recording.ts';
import type { Draft } from './session.ts';

export function panelView(
  owner: string,
  draft: Draft,
  resultId?: string,
  pending = !!draft.outcome && !resultId && reachedRoundTwo(draft),
  resultsOnly = false,
  resultSaved = false,
) {
  const last = draft.frames.at(-1)!;
  const marks = draft.bookmarks ?? [];
  const hp = (player: 'p1' | 'p2') => {
    const base = last.cards.find(card => card.kind === 'base' && card.player === player);
    return base?.hp == null ? null : Math.max(0, base.hp - (base.damage ?? 0));
  };
  return {
    owner,
    gameId: draft.gameId,
    sequence: last.sequence,
    startedAt: draft.startedAt,
    round: last.round,
    partial: draft.partial,
    note: draft.note ?? '',
    count: marks.length,
    full: marks.length >= bookmarkLimit,
    marked: marks.some(mark => mark.sequence === last.sequence),
    resultId,
    resultsOnly,
    resultSaved,
    pending,
    skipped: !!draft.outcome && !pending && !resultId,
    deckId: draft.selection?.deckId,
    summary: draft.outcome && {
      outcome: draft.outcome,
      match: draft.match,
      game: draft.gameNumber,
      seconds: Math.max(0, Math.round((Date.parse(last.at) - Date.parse(draft.startedAt)) / 1000)),
      you: hp('p1'),
      opponent: hp('p2'),
      resources: last.p1.resources,
      plays: activePositions(draft.frames).reduce(
        (n, frame) => n + frame.actions.filter(a => a.type === 'play' && a.actor === 'p1').length,
        0,
      ),
    },
  };
}
export type PanelView = ReturnType<typeof panelView>;

// Safe for the isolated content script. Never include a private note, deck,
// account, replay link or hand in the layout of the Karabast document.
export function matchView(draft: Draft) {
  const last = draft.frames.at(-1)!;
  const leader = (seat: 'p1' | 'p2') => {
    const find = (frame: typeof last) =>
      frame.cards.find(c => c.owner === seat && (c.kind === 'leader' || c.leader))?.uid;
    return find(draft.frames[0]) ?? find(last);
  };
  return {
    leaders: [leader('p1'), leader('p2')],
    outcome: draft.outcome,
    game: draft.gameNumber,
    match: draft.match,
    round: last.round,
    phase: last.phase,
  };
}
export type MatchView = ReturnType<typeof matchView>;
