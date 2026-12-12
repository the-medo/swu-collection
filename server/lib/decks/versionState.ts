import {
  metadataFields,
  type VersionMetadata,
  type VersionCard,
  type VersionDiff,
} from '../../../types/DeckVersion.ts';

export interface VersionState {
  metadata: VersionMetadata;
  cards: VersionCard[];
}

export function versionMetadata({
  name,
  description,
  format,
  leaderCardId1,
  leaderCardId2,
  baseCardId,
}: VersionMetadata): VersionMetadata {
  return { name, description, format, leaderCardId1, leaderCardId2, baseCardId };
}

export function versionCards(
  rows: (Omit<VersionCard, 'note'> & { note?: string })[],
): VersionCard[] {
  return rows
    .filter(row => row.quantity > 0 && (row.board === 1 || row.board === 2))
    .map(({ cardId, board, quantity, note }) => ({ cardId, board, quantity, note: note ?? '' }))
    .sort((a, b) => a.board - b.board || a.cardId.localeCompare(b.cardId));
}

export const versionCardKey = (card: VersionCard) => card.board + ':' + card.cardId;

export function compareStates(
  previous: VersionState | undefined,
  current: VersionState,
): VersionDiff {
  const metadata = previous
    ? metadataFields
        .filter(field => previous.metadata[field] !== current.metadata[field])
        .map(field => ({
          field,
          before: previous.metadata[field],
          after: current.metadata[field],
        }))
    : [];
  const before = new Map(previous?.cards.map(card => [versionCardKey(card), card]));
  const after = new Map(current.cards.map(card => [versionCardKey(card), card]));
  const cards: VersionDiff['cards'] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id);
    const b = after.get(id);
    if (a?.quantity === b?.quantity && a?.note === b?.note) continue;
    const { board, cardId } = (b ?? a)!;
    cards.push({ board, cardId, before: a ?? null, after: b ?? null });
  }
  return { metadata, cards };
}

export function changesPlay(diff: VersionDiff) {
  return (
    diff.metadata.some(({ field }) => field !== 'name' && field !== 'description') ||
    diff.cards.some(({ before, after }) => before?.quantity !== after?.quantity)
  );
}

export function deltaRows(versionId: string, diff: VersionDiff) {
  return diff.cards.map(({ cardId, board, after }) => ({
    versionId,
    board,
    cardId,
    quantity: after?.quantity ?? 0,
    note: after?.note ?? '',
  }));
}
