import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type {
  WeekendMeleeAssignments,
  WeekendMeleePreview,
} from '../../../types/TournamentMeleeIds.ts';
import { db } from '../../db';
import { tournament } from '../../db/schema/tournament.ts';
import {
  tournamentWeekend,
  tournamentWeekendTournament as member,
} from '../../db/schema/tournament_weekend.ts';
import {
  clearLiveTournamentHomeCache,
  createLiveWeekendReplacePatchEvent,
} from './liveTournamentHomeCache.ts';
import { getWeekendListings } from './weekendListings.ts';
import { matchWeekendListings } from './weekendMeleeMatching.ts';

export async function previewWeekendMeleeIds(
  weekendId: string,
): Promise<WeekendMeleePreview | null | undefined> {
  const [weekend] = await db
    .select()
    .from(tournamentWeekend)
    .where(eq(tournamentWeekend.id, weekendId));
  if (!weekend) return null;
  const members = await db
    .select({ tournament })
    .from(member)
    .innerJoin(tournament, eq(tournament.id, member.tournamentId))
    .where(eq(member.tournamentWeekendId, weekendId))
    .orderBy(asc(tournament.date), asc(tournament.name));
  const pending = members.map(row => row.tournament).filter(t => !t.meleeId && !t.imported);
  const lookup = pending.length
    ? await getWeekendListings(weekend.date)
    : { listings: [], checked: 0, warning: null };
  if (!lookup) return undefined;
  const { listings, warning } = lookup;
  const existing = listings.length
    ? await db
        .select({ meleeId: tournament.meleeId })
        .from(tournament)
        .where(
          inArray(
            tournament.meleeId,
            listings.map(row => row.meleeId),
          ),
        )
    : [];
  const taken = new Set(existing.map(row => row.meleeId));
  const available = listings.filter(row => !taken.has(row.meleeId));
  return {
    date: weekend.date,
    checked: lookup.checked,
    rows: matchWeekendListings(pending, available),
    listings: available,
    skipped: members.length - pending.length,
    warning,
  };
}

export async function applyWeekendMeleeIds(weekendId: string, input: WeekendMeleeAssignments) {
  const ids = input.assignments.map(row => row.tournamentId);
  const result = await db.transaction(async tx => {
    // Melee ID has a non-unique index. Serialize bulk checks across weekends.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('weekend-melee-ids'))`);
    const [weekend] = await tx
      .select()
      .from(tournamentWeekend)
      .where(eq(tournamentWeekend.id, weekendId))
      .for('share');
    if (!weekend) return { status: 404 as const, message: 'Tournament weekend not found.' };
    const locked = await tx
      .select({ tournament })
      .from(member)
      .innerJoin(tournament, eq(tournament.id, member.tournamentId))
      .where(and(eq(member.tournamentWeekendId, weekendId), inArray(member.tournamentId, ids)))
      .orderBy(asc(tournament.id))
      .for('update');
    const changed = input.assignments.some(row => {
      const current = locked.find(entry => entry.tournament.id === row.tournamentId)?.tournament;
      return (
        !current ||
        current.meleeId ||
        current.imported ||
        current.updatedAt.toISOString() !== row.updatedAt
      );
    });
    if (changed || weekend.date !== input.date) {
      return {
        status: 409 as const,
        message: 'The weekend or a tournament changed. Run the lookup again.',
      };
    }
    const [taken] = await tx
      .select({ id: tournament.id })
      .from(tournament)
      .where(
        inArray(
          tournament.meleeId,
          input.assignments.map(row => row.meleeId),
        ),
      )
      .limit(1);
    if (taken)
      return {
        status: 409 as const,
        message: 'A selected Melee ID is already assigned. Run the lookup again.',
      };
    const cases = input.assignments.map(
      row => sql`WHEN ${row.tournamentId}::uuid THEN ${row.meleeId}::text`,
    );
    await tx
      .update(tournament)
      .set({
        meleeId: sql`CASE ${tournament.id} ${sql.join(cases, sql` `)} END`,
        updatedAt: sql`NOW()`,
      })
      .where(inArray(tournament.id, ids));
    const affected = await tx
      .selectDistinct({ id: member.tournamentWeekendId })
      .from(member)
      .where(inArray(member.tournamentId, ids));
    return { status: 200 as const, affected };
  });
  if (result.status !== 200) return result;
  for (const weekend of result.affected) {
    try {
      await createLiveWeekendReplacePatchEvent(weekend.id);
    } catch (error) {
      clearLiveTournamentHomeCache(weekend.id);
      console.error('Failed to publish weekend Melee ID changes', error);
    }
  }
  return { status: 200 as const, tournamentIds: ids };
}
