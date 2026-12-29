import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  meleeAppearance,
  meleeAppearanceDeck,
  meleeAppearanceMatch,
  meleeNameObservation,
  meleePlayer,
} from '../../db/schema/melee_identity.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentDeck } from '../../db/schema/tournament_deck.ts';
import type { Transaction } from '../creators/types.ts';
import { batchArray } from '../utils/batch.ts';
import type { AccountEvidence, Entrant } from './identity.ts';

export const captureEnabled = () =>
  process.env.MELEE_IDENTITY_CAPTURE === undefined
    ? process.env.ENVIRONMENT === 'local'
    : process.env.MELEE_IDENTITY_CAPTURE === '1';

type Entry = Entrant & {
  hasConflictingEntrant?: boolean;
  evidence?: AccountEvidence[];
  deck?: { id: string; guid: string | null; previousLabel?: string | null };
  match?: { id: string; side: 1 | 2 };
};

type Appearance = typeof meleeAppearance.$inferSelect;
type Observation = typeof meleeNameObservation.$inferInsert;
type DeckLink = typeof meleeAppearanceDeck.$inferInsert;

// Called only with parsed entries, never with a name-keyed player lookup. Batch writes keep
// the event lock short even when a Limited event has thousands of pairings.
export async function captureAppearances(
  tx: Transaction,
  event: { id: string; meleeId: string | null },
  entries: Entry[],
) {
  if (!event.meleeId || !captureEnabled()) return;
  const tournamentId = event.id;
  const meleeTournamentId = event.meleeId;
  const [current] = await tx
    .select({ meleeId: tournament.meleeId })
    .from(tournament)
    .where(eq(tournament.id, tournamentId))
    .for('update');
  if (current?.meleeId !== meleeTournamentId) throw new Error('Melee event changed during import');

  // A manual import can change the upstream tournament. Its entrant IDs have a different scope.
  await tx
    .delete(meleeAppearance)
    .where(
      and(
        eq(meleeAppearance.tournamentId, tournamentId),
        ne(meleeAppearance.meleeTournamentId, meleeTournamentId),
      ),
    );
  const savedAppearances = await tx
    .select({ appearance: meleeAppearance, guid: meleePlayer.meleeUserId })
    .from(meleeAppearance)
    .leftJoin(meleePlayer, eq(meleePlayer.id, meleeAppearance.playerId))
    .where(eq(meleeAppearance.tournamentId, tournamentId));
  const existing = savedAppearances.map(row => row.appearance);
  const priorGuids = new Map(savedAppearances.map(row => [row.appearance.id, row.guid]));
  const priorOwners = new Map(savedAppearances.map(row => [row.guid, row.appearance.id]));
  const byEntrant = new Map(existing.filter(a => a.entrantId !== null).map(a => [a.entrantId, a]));
  const byId = new Map(existing.map(a => [a.id, a]));
  const decks = entries.some(e => e.deck)
    ? await tx
        .select({
          id: tournamentDeck.deckId,
          guid: tournamentDeck.meleeDecklistGuid,
          link: meleeAppearanceDeck,
        })
        .from(tournamentDeck)
        .leftJoin(
          meleeAppearanceDeck,
          and(
            eq(meleeAppearanceDeck.tournamentId, tournamentDeck.tournamentId),
            eq(meleeAppearanceDeck.deckId, tournamentDeck.deckId),
          ),
        )
        .where(eq(tournamentDeck.tournamentId, tournamentId))
        .for('update', { of: tournamentDeck })
    : [];
  const byDeck = new Map(decks.map(d => [d.id, d]));
  const groups = new Map<string, { appearance: Appearance; rows: Entry[] }>();
  const deckLinks = new Map<string, DeckLink>();
  const matchLinks: (typeof meleeAppearanceMatch.$inferInsert)[] = [];
  const counts = { resolved: 0, noEvidence: 0, noKey: 0, stale: 0, conflict: 0 };
  const now = new Date();

  for (const entry of entries) {
    const { entrantId, deck, match } = entry;
    const saved = deck && byDeck.get(deck.id);
    if (deck && (!saved || saved.guid !== deck.guid)) {
      counts.stale++;
      continue;
    }
    const linked = saved?.link && byId.get(saved.link.appearanceId);
    const entrant = entrantId && byEntrant.get(entrantId);
    if (
      linked &&
      ((entrant && linked.id !== entrant.id) ||
        (entrantId && linked.entrantId && linked.entrantId !== entrantId) ||
        (saved?.link?.decklistGuid && saved.link.decklistGuid !== deck?.guid))
    ) {
      linked.conflicted = true;
      groups.set(linked.id, { appearance: linked, rows: [] });
      continue;
    }
    if (!entrantId && !deck?.guid) {
      counts.noKey++;
      continue;
    }
    const appearance: Appearance = linked ||
      entrant || {
        id: randomUUID(),
        tournamentId,
        meleeTournamentId,
        entrantId,
        playerId: null,
        originalLabel: deck?.previousLabel || entry.label,
        observedAt: now,
        conflicted: false,
      };
    if (entrantId) {
      appearance.entrantId = entrantId;
      byEntrant.set(entrantId, appearance);
    }
    const group = groups.get(appearance.id) ?? { appearance, rows: [] };
    group.rows.push(entry);
    groups.set(appearance.id, group);
    if (deck)
      deckLinks.set(deck.id, {
        tournamentId,
        deckId: deck.id,
        decklistGuid: deck.guid,
        appearanceId: appearance.id,
      });
    if (match)
      matchLinks.push({ matchId: match.id, side: match.side, appearanceId: appearance.id });
  }

  // Resolve only corroborated, unambiguous accounts. Never create an account from a nickname.
  const candidates = new Map<string, string>();
  const owners = new Map<string, Appearance>();
  for (const { appearance, rows } of groups.values()) {
    if (rows.some(row => row.hasConflictingEntrant)) appearance.conflicted = true;
    const evidence = rows.flatMap(r => r.evidence ?? []);
    const guids = new Set(evidence.map(e => e.guid));
    const guid = evidence[0]?.guid;
    if (!guid || appearance.conflicted) continue;
    const previous = priorGuids.get(appearance.id);
    const priorOwner = priorOwners.get(guid);
    // A previous event-scoped link can corroborate a rename. Without one,
    // a different author could be a wrong decklist or a shared profile image.
    if (
      guids.size > 1 ||
      (previous && previous !== guid) ||
      (priorOwner && priorOwner !== appearance.id) ||
      (!previous &&
        rows.some(
          r =>
            r.username &&
            r.evidence?.some(e => e.username.toLowerCase() !== r.username!.toLowerCase()),
        ))
    ) {
      appearance.conflicted = true;
      continue;
    }
    const owner = owners.get(guid);
    if (owner && owner.id !== appearance.id) {
      owner.conflicted = appearance.conflicted = true;
      continue;
    }
    owners.set(guid, appearance);
    candidates.set(appearance.id, guid);
  }
  const guids = [...owners.keys()].filter(guid => !owners.get(guid)!.conflicted).sort();
  const players = new Map<string, string>();
  if (guids.length) {
    await tx
      .insert(meleePlayer)
      .values(guids.map(meleeUserId => ({ meleeUserId })))
      .onConflictDoNothing();
    for (const player of await tx
      .select()
      .from(meleePlayer)
      .where(inArray(meleePlayer.meleeUserId, guids))) {
      players.set(player.meleeUserId, player.id);
    }
  }

  const observations = new Map<string, Observation>();
  const savedLabels = new Set<string>();
  for (const { appearance, rows } of groups.values()) {
    const playerId = players.get(candidates.get(appearance.id) ?? '');
    if (appearance.conflicted) {
      counts.conflict++;
      continue;
    }
    if (playerId) appearance.playerId = playerId;
    if (appearance.playerId) counts.resolved++;
    else counts.noEvidence++;
    const observe = (
      source: Observation['source'],
      username: string | null,
      displayName: string | null,
    ) => {
      if (!username && !displayName) return;
      const observation = { appearanceId: appearance.id, source, username, displayName };
      observations.set(JSON.stringify(observation), observation);
    };
    for (const entry of rows) {
      const previous = entry.deck?.previousLabel;
      if (entry.deck && previous) {
        if (previous !== entry.label) observe('previous', null, previous);
        savedLabels.add(entry.deck.id);
      }
      observe(entry.match ? 'pairing' : 'standing', entry.username, entry.label);
      for (const identity of entry.evidence ?? [])
        observe(identity.source, identity.username, null);
    }
  }

  const appearances = [...groups.values()].map(g => g.appearance);
  for (const batch of batchArray(appearances, 2000)) {
    await tx
      .insert(meleeAppearance)
      .values(batch)
      .onConflictDoUpdate({
        target: meleeAppearance.id,
        set: {
          playerId: sql`excluded.player_id`,
          entrantId: sql`excluded.entrant_id`,
          conflicted: sql`excluded.conflicted`,
        },
      });
  }
  for (const batch of batchArray([...deckLinks.values()], 2000)) {
    await tx
      .insert(meleeAppearanceDeck)
      .values(batch)
      .onConflictDoUpdate({
        target: [meleeAppearanceDeck.tournamentId, meleeAppearanceDeck.deckId],
        set: { decklistGuid: sql`excluded.decklist_guid` },
      });
  }
  for (const batch of batchArray(matchLinks, 3000))
    await tx.insert(meleeAppearanceMatch).values(batch);
  for (const batch of batchArray([...observations.values()], 2000)) {
    await tx
      .insert(meleeNameObservation)
      .values(batch)
      .onConflictDoUpdate({
        target: [
          meleeNameObservation.appearanceId,
          meleeNameObservation.source,
          meleeNameObservation.username,
          meleeNameObservation.displayName,
        ],
        set: { lastSeen: sql`greatest(${meleeNameObservation.lastSeen}, excluded.last_seen)` },
      });
  }
  console.info('Melee identity capture', { tournamentId, ...counts });
  return { ...counts, savedLabels };
}
