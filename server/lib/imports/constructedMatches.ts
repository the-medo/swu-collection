import type { TournamentMatchInsert } from '../../db/schema/tournament_match.ts';
import type { TournamentDeck } from '../../db/schema/tournament_deck.ts';
import type { ParsedStanding } from './tournamentImportLib.ts';

// Melee's deck view returns decklist GUIDs. Round pairings return numeric entrant IDs.
// Neither source can safely use a shared display name as a dictionary key.
export function matchDeckIndex(
  standings: Pick<ParsedStanding, 'entrant' | 'tournamentDeck'>[],
  existing: TournamentDeck[] = [],
  entrantByDeck?: Map<string, number>,
) {
  const byEntrant = new Map<number, string | null>();
  const byGuid = new Map<string, string | null>();
  const byLabel = new Map<string, string | null>();
  const legacyDecks = new Set<string>();
  const add = (deck: TournamentDeck, entrantId?: number | null) => {
    const guid = deck.meleeDecklistGuid?.toLowerCase();
    if (guid) byGuid.set(guid, byGuid.has(guid) ? null : deck.deckId);
    if (entrantId) byEntrant.set(entrantId, byEntrant.has(entrantId) ? null : deck.deckId);
    if (deck.meleePlayerUsername)
      byLabel.set(
        deck.meleePlayerUsername,
        byLabel.has(deck.meleePlayerUsername) ? null : deck.deckId,
      );
  };
  for (const { entrant, tournamentDeck } of standings) add(tournamentDeck, entrant.entrantId);
  // Cut or forced-round standings can omit a previously imported opponent.
  const currentDecks = new Set(standings.map(s => s.tournamentDeck.deckId));
  const currentEntrants = new Set(byEntrant.keys());
  for (const deck of existing) {
    const entrantId = entrantByDeck?.get(deck.deckId);
    if (currentDecks.has(deck.deckId) || (entrantId && currentEntrants.has(entrantId))) continue;
    add(deck, entrantId);
    if (!entrantId) legacyDecks.add(deck.deckId);
  }
  return {
    roundDeck: (id: number | undefined, label: string) => {
      if (id && byEntrant.has(id)) return byEntrant.get(id) ?? null;
      const candidate = byLabel.get(label);
      // An unknown ID can only fall back to a unique, previously unlinked deck.
      return candidate && (!id || legacyDecks.has(candidate)) ? candidate : null;
    },
    opponentDeck: (guid: string | null | undefined, label: string | null | undefined) => {
      const key = guid?.toLowerCase();
      if (key && byGuid.has(key)) return byGuid.get(key) ?? null;
      return label ? (byLabel.get(label) ?? null) : null;
    },
  };
}

export function linkDeckMatches(
  index: ReturnType<typeof matchDeckIndex>,
  byDeck: Map<string, TournamentMatchInsert[]>,
) {
  const matches: TournamentMatchInsert[] = [];
  const seen = new Set<string>();
  const paired = new Set<string>();
  for (const [deckId, rows] of byDeck) {
    for (const row of rows) {
      const opponentId = index.opponentDeck(row.p2DeckId, row.p2Username);
      const key = JSON.stringify([row.round, ...[deckId, opponentId ?? row.p2Username].sort()]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (opponentId) {
        paired.add(JSON.stringify([row.round, deckId]));
        paired.add(JSON.stringify([row.round, opponentId]));
      }
      matches.push({
        ...row,
        p1DeckId: deckId,
        p2DeckId: opponentId,
        p2Points: opponentId
          ? (byDeck.get(opponentId)?.find(m => m.round === row.round)?.p1Points ?? null)
          : null,
      });
    }
  }
  // One side may lack a usable opponent GUID and have an ambiguous label.
  // A complete mirrored pairing for this deck and round supersedes that row.
  return matches.filter(
    m => m.p2DeckId || m.isBye || !paired.has(JSON.stringify([m.round, m.p1DeckId])),
  );
}

export function roundMatchPoints(rows: TournamentMatchInsert[]) {
  const points = new Map<string, number>();
  const seen = new Set<string>();
  const matches: TournamentMatchInsert[] = [];
  for (const row of rows.sort((a, b) => a.round - b.round)) {
    const { p1DeckId, p2DeckId } = row;
    const key = JSON.stringify([
      row.round,
      ...[p1DeckId ?? row.p1Username, p2DeckId ?? row.p2Username].sort(),
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (p1DeckId) {
      row.p1Points = points.get(p1DeckId) ?? 0;
      points.set(p1DeckId, row.p1Points + row.result);
    }
    if (p2DeckId) {
      row.p2Points = points.get(p2DeckId) ?? 0;
      points.set(p2DeckId, row.p2Points + (row.result === 1 ? 1 : 3 - row.result));
    }
    matches.push(row);
  }
  return matches;
}
