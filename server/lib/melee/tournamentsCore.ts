import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { Database } from '../creators/types.ts';
import { user } from '../../db/schema/auth-schema.ts';
import { meleeConnection } from '../../db/schema/melee_connection.ts';
import {
  userMeleeTournaments,
  userMeleeTournamentSync,
} from '../../db/schema/user_melee_tournaments.ts';
import { tournament } from '../../db/schema/tournament.ts';
import { tournamentType } from '../../db/schema/tournament_type.ts';
import { participantDecks } from './participantDecks.ts';
import { format } from '../../db/schema/format.ts';
import type {
  UserMeleeTournament,
  UserMeleeTournamentsResponse,
} from '../../../shared/types/UserMeleeTournaments.ts';
import { fetchMeleeResults } from './results.ts';
import { fetchMeleeProfile, MeleeConnectionError } from './profile.ts';
import {
  meleeAppearance,
  meleeNameObservation,
  meleePlayer,
} from '../../db/schema/melee_identity.ts';
import { summarizeTournaments, tournamentAchievements } from './tournamentStats.ts';
import { findTournamentDeck } from './tournamentDeck.ts';

const COOLDOWN_MS = 60_000;
const LEASE_MS = 120_000;

export function createMeleeTournamentService(
  database: Database,
  fetchResults = fetchMeleeResults,
  now = () => new Date(),
  lockOwner: (tx: Database, userId: string) => Promise<void> = async (tx, userId) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('update');
  },
  {
    fetchProfile = fetchMeleeProfile,
    readOnlyConnection = false,
  }: { fetchProfile?: typeof fetchMeleeProfile; readOnlyConnection?: boolean } = {},
) {
  async function verifiedProfile(connection: typeof meleeConnection.$inferSelect) {
    const check = async (username: string) => {
      try {
        const profile = await fetchProfile(username);
        if (profile.meleeUserId === connection.meleeUserId) return profile;
      } catch (error) {
        if (!(error instanceof MeleeConnectionError && error.status === 404)) throw error;
      }
    };
    const current = await check(connection.username);
    if (current) return current;
    // Only the main application can read historical handles and update the
    // verified connection. Do not retry on upstream timeouts or block pages.
    if (!readOnlyConnection) {
      const [recent] = await database
        .select({ username: meleeNameObservation.username })
        .from(meleePlayer)
        .innerJoin(meleeAppearance, eq(meleeAppearance.playerId, meleePlayer.id))
        .innerJoin(meleeNameObservation, eq(meleeNameObservation.appearanceId, meleeAppearance.id))
        .where(
          and(
            eq(meleePlayer.meleeUserId, connection.meleeUserId),
            eq(meleeAppearance.conflicted, false),
            inArray(meleeNameObservation.source, ['decklist', 'details']),
            ne(meleeNameObservation.username, connection.username),
          ),
        )
        .orderBy(desc(meleeNameObservation.lastSeen))
        .limit(1);
      if (recent?.username) {
        const confirmed = await check(recent.username);
        if (confirmed) return confirmed;
      }
    }
    throw new MeleeConnectionError(
      'Could not confirm your Melee username. Your saved results have been kept. Check your connection on SWUBase.',
      409,
    );
  }

  async function matchingTournaments(meleeIds: number[]) {
    const matches = meleeIds.length
      ? await database
          .select({ tournament, typeName: tournamentType.name, formatName: format.name })
          .from(tournament)
          .innerJoin(tournamentType, eq(tournament.type, tournamentType.id))
          .innerJoin(format, eq(tournament.format, format.id))
          .where(inArray(tournament.meleeId, meleeIds.map(String)))
      : [];
    // An ambiguous catalog match must not award duplicate achievements or the wrong deck.
    const grouped = new Map<string, typeof matches>();
    for (const match of matches) {
      const key = match.tournament.meleeId!;
      grouped.set(key, [...(grouped.get(key) ?? []), match]);
    }
    return new Map(
      [...grouped].filter(([, rows]) => rows.length === 1).map(([id, rows]) => [id, rows[0]!]),
    );
  }

  async function get(userId: string): Promise<UserMeleeTournamentsResponse> {
    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.id, userId));
    if (!owner) throw new MeleeConnectionError('User not found.', 404);
    const [connection] = await database
      .select()
      .from(meleeConnection)
      .where(eq(meleeConnection.userId, userId));
    const [sync] = connection
      ? await database
          .select()
          .from(userMeleeTournamentSync)
          .where(eq(userMeleeTournamentSync.userId, userId))
      : [];
    const saved = connection
      ? await database
          .select()
          .from(userMeleeTournaments)
          .where(eq(userMeleeTournaments.userId, userId))
      : [];
    // Hide removed/ambiguous catalog entries, including unmatched rows saved by older versions.
    const matches = await matchingTournaments(saved.map(row => row.meleeId));
    const matchedRows = saved.filter(row => matches.has(String(row.meleeId)));
    const decks =
      connection && matchedRows.length
        ? await participantDecks(
            database,
            connection,
            matchedRows.map(row => ({
              id: matches.get(String(row.meleeId))!.tournament.id,
              placement: row.status === 4 ? row.meleePlacement : null,
            })),
          )
        : [];
    const tournaments: UserMeleeTournament[] = matchedRows
      .map(row => {
        const match = matches.get(String(row.meleeId))!;
        const local = match.tournament;
        const availableDecks = decks.filter(candidate => candidate.tournamentId === local.id);
        const completed = row.status === 4;
        const countryCode = local.location.trim().toUpperCase();
        return {
          meleeId: row.meleeId,
          tournamentId: local.id,
          name: local.name,
          countryCode: /^[A-Z]{2}$/.test(countryCode) ? countryCode : null,
          type: local.type,
          typeName: match.typeName,
          date: local.date.toISOString().slice(0, 10),
          formatId: local.format,
          format: match.formatName ?? row.format,
          attendance: local.attendance,
          placement: row.meleePlacement,
          record: row.record,
          completed,
          ...tournamentAchievements({
            type: local.type,
            days: local.days,
            dayTwoPlayerCount: local.dayTwoPlayerCount,
            placement: row.meleePlacement,
            completed,
          }),
          deck: findTournamentDeck(
            availableDecks,
            connection!.username,
            completed ? row.meleePlacement : null,
            connection!.meleeUserId,
          ),
          meleeDecklistId: row.decklistId,
          meleeDecklistName: row.decklistName,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.meleeId - a.meleeId);
    return {
      connected: !!connection,
      lastRefreshedAt: sync?.lastRefreshedAt?.toISOString() ?? null,
      nextRefreshAt: sync?.lastAttemptAt
        ? new Date(
            sync.lastAttemptAt.getTime() + (sync.refreshToken ? LEASE_MS : COOLDOWN_MS),
          ).toISOString()
        : null,
      tournaments,
      stats: summarizeTournaments(tournaments),
    };
  }

  return {
    get,
    async refresh(userId: string) {
      const token = randomUUID();
      const connection = await database.transaction(async tx => {
        // Same owner lock as Melee linking/disconnection. Never hold it during HTTP requests.
        await lockOwner(tx, userId);
        const [connection] = await tx
          .select()
          .from(meleeConnection)
          .where(eq(meleeConnection.userId, userId));
        if (!connection)
          throw new MeleeConnectionError(
            'Connect your Melee account in Settings before refreshing.',
            409,
          );
        const [previous] = await tx
          .select()
          .from(userMeleeTournamentSync)
          .where(eq(userMeleeTournamentSync.userId, userId));
        const attemptedAt = now();
        if (
          previous?.lastAttemptAt &&
          attemptedAt.getTime() - previous.lastAttemptAt.getTime() <
            (previous.refreshToken ? LEASE_MS : COOLDOWN_MS)
        ) {
          throw new MeleeConnectionError(
            'A refresh was recently requested. Please wait a minute and try again.',
            429,
          );
        }
        await tx
          .insert(userMeleeTournamentSync)
          .values({ userId, lastAttemptAt: attemptedAt, refreshToken: token })
          .onConflictDoUpdate({
            target: userMeleeTournamentSync.userId,
            set: { lastAttemptAt: attemptedAt, refreshToken: token },
          });
        return connection;
      });
      try {
        const profile = await verifiedProfile(connection);
        const results = await fetchResults(profile.username);
        const matches = await matchingTournaments(results.map(row => row.TournamentId));
        // Only SWUBASE catalog tournaments belong in profile history.
        const matchedResults = results.filter(row => matches.has(String(row.TournamentId)));
        await database.transaction(async tx => {
          await lockOwner(tx, userId);
          // Cascading deletion clears the claim on unlink; a reconnected account gets a new claim.
          const [claim] = await tx
            .select()
            .from(userMeleeTournamentSync)
            .where(
              and(
                eq(userMeleeTournamentSync.userId, userId),
                eq(userMeleeTournamentSync.refreshToken, token),
              ),
            );
          if (!claim)
            throw new MeleeConnectionError(
              'Your Melee connection changed during refresh. Please refresh again.',
              409,
            );
          const refreshedAt = now();
          if (
            !readOnlyConnection &&
            (profile.username !== connection.username ||
              profile.displayName !== connection.displayName)
          ) {
            await tx
              .update(meleeConnection)
              .set({ username: profile.username, displayName: profile.displayName })
              .where(
                and(
                  eq(meleeConnection.userId, userId),
                  eq(meleeConnection.meleeUserId, profile.meleeUserId),
                ),
              );
          }
          await tx.delete(userMeleeTournaments).where(eq(userMeleeTournaments.userId, userId));
          // Bound parameter counts for profiles with long histories.
          for (let offset = 0; offset < matchedResults.length; offset += 500) {
            await tx.insert(userMeleeTournaments).values(
              matchedResults.slice(offset, offset + 500).map(row => ({
                userId,
                meleeId: row.TournamentId,
                tournamentId: matches.get(String(row.TournamentId))!.tournament.id,
                meleePlacement: row.Rank && row.Rank > 0 ? row.Rank : null,
                name: row.TournamentName,
                date: new Date(row.TournamentStartDate),
                format: row.FormatDescription ?? row.Format,
                attendance: row.ParticipatingCount,
                record: row.Record === '-' ? null : row.Record,
                decklistId: row.DecklistId && row.DecklistId > 0 ? row.DecklistId : null,
                decklistName: row.DecklistName,
                status: row.TournamentStatus,
                refreshedAt,
              })),
            );
          }
          await tx
            .update(userMeleeTournamentSync)
            .set({ lastRefreshedAt: refreshedAt, refreshToken: null })
            .where(
              and(
                eq(userMeleeTournamentSync.userId, userId),
                eq(userMeleeTournamentSync.refreshToken, token),
              ),
            );
        });
      } catch (error) {
        await database
          .update(userMeleeTournamentSync)
          .set({ refreshToken: null })
          .where(
            and(
              eq(userMeleeTournamentSync.userId, userId),
              eq(userMeleeTournamentSync.refreshToken, token),
            ),
          );
        throw error;
      }
      return get(userId);
    },
  };
}
