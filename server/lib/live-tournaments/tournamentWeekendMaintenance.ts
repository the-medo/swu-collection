import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { addDays, format, isSaturday, isValid, parseISO } from 'date-fns';
import { db } from '../../db';
import { tournament as tournamentTable } from '../../db/schema/tournament.ts';
import {
  tournamentWeekend,
  tournamentWeekendTournament,
  tournamentWeekendTournamentStatusEnum,
} from '../../db/schema/tournament_weekend.ts';

export const zSaturdayDateMessage = 'Date must be a Saturday in YYYY-MM-DD format.';
const dateStringFormat = 'yyyy-MM-dd';

export function isSaturdayDateString(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isSaturday(parseISO(value));
}

function addDaysToDateString(value: string, days: number) {
  const date = parseISO(value);

  if (!isValid(date)) {
    throw new Error(`Invalid date string: ${value}`);
  }

  return format(addDays(date, days), dateStringFormat);
}

export function getTournamentWeekendWindow(saturdayDate: string) {
  return {
    startDate: saturdayDate,
    endDate: addDaysToDateString(saturdayDate, 1),
  };
}

export async function findOverlappingTournamentIds(saturdayDate: string) {
  const { startDate, endDate } = getTournamentWeekendWindow(saturdayDate);

  const rows = await db
    .select({ id: tournamentTable.id })
    .from(tournamentTable)
    .where(
      sql`${tournamentTable.date} <= ${endDate}::date
        AND (${tournamentTable.date} + (${tournamentTable.days} - 1)) >= ${startDate}::date`,
    );

  return rows.map(row => row.id);
}

export async function getLiveTournamentWeekend() {
  return (
    await db.select().from(tournamentWeekend).where(eq(tournamentWeekend.isLive, true)).limit(1)
  )[0];
}

export async function getTournamentWeekendTournamentReconciliation(
  weekendId: string,
  saturdayDate: string,
) {
  const expectedTournamentIds = await findOverlappingTournamentIds(saturdayDate);
  const existingRows = await db
    .select({ tournamentId: tournamentWeekendTournament.tournamentId })
    .from(tournamentWeekendTournament)
    .where(eq(tournamentWeekendTournament.tournamentWeekendId, weekendId));

  const expectedIds = new Set(expectedTournamentIds);
  const existingTournamentIds = existingRows.map(row => row.tournamentId);
  const existingIds = new Set(existingTournamentIds);

  const missingTournamentIds = expectedTournamentIds.filter(id => !existingIds.has(id));
  const extraneousTournamentIds = existingTournamentIds.filter(id => !expectedIds.has(id));

  return {
    weekendId,
    saturdayDate,
    expectedTournamentIds,
    existingTournamentIds,
    missingTournamentIds,
    extraneousTournamentIds,
    hasMismatch: missingTournamentIds.length > 0 || extraneousTournamentIds.length > 0,
  };
}

export async function getLiveTournamentWeekendReconciliation() {
  const weekend = await getLiveTournamentWeekend();
  if (!weekend) return null;

  const reconciliation = await getTournamentWeekendTournamentReconciliation(
    weekend.id,
    weekend.date,
  );

  return {
    weekend,
    reconciliation,
  };
}

export async function syncTournamentWeekendTournaments(weekendId: string, saturdayDate: string) {
  const tournamentIds = await findOverlappingTournamentIds(saturdayDate);

  const existingRows = await db
    .select({ tournamentId: tournamentWeekendTournament.tournamentId })
    .from(tournamentWeekendTournament)
    .where(eq(tournamentWeekendTournament.tournamentWeekendId, weekendId));

  const existingIds = new Set(existingRows.map(row => row.tournamentId));
  const nextIds = new Set(tournamentIds);

  const missingIds = tournamentIds.filter(id => !existingIds.has(id));
  const extraneousIds = existingRows.map(row => row.tournamentId).filter(id => !nextIds.has(id));

  if (missingIds.length > 0) {
    await db
      .insert(tournamentWeekendTournament)
      .values(
        missingIds.map(tournamentId => ({
          tournamentWeekendId: weekendId,
          tournamentId,
          status: 'unknown' as const,
        })),
      )
      .onConflictDoNothing();
  }

  if (extraneousIds.length > 0) {
    await db
      .delete(tournamentWeekendTournament)
      .where(
        and(
          eq(tournamentWeekendTournament.tournamentWeekendId, weekendId),
          inArray(tournamentWeekendTournament.tournamentId, extraneousIds),
        ),
      );
  }

  await recomputeTournamentWeekendCounters(weekendId);

  return {
    tournamentIds,
    inserted: missingIds.length,
    deleted: extraneousIds.length,
    total: tournamentIds.length,
  };
}

export async function recomputeTournamentWeekendCounters(weekendId: string) {
  const statuses = tournamentWeekendTournamentStatusEnum.enumValues;
  const counts = await db
    .select({
      status: tournamentWeekendTournament.status,
      count: count(),
    })
    .from(tournamentWeekendTournament)
    .where(eq(tournamentWeekendTournament.tournamentWeekendId, weekendId))
    .groupBy(tournamentWeekendTournament.status);

  const countMap = new Map(counts.map(row => [row.status, row.count]));

  await db
    .update(tournamentWeekend)
    .set({
      tournamentsUpcoming: countMap.get('upcoming') ?? 0,
      tournamentsRunning: countMap.get('running') ?? 0,
      tournamentsFinished: countMap.get('finished') ?? 0,
      tournamentsUnknown: countMap.get('unknown') ?? 0,
      updatedAt: sql`NOW()`,
    })
    .where(eq(tournamentWeekend.id, weekendId));

  return Object.fromEntries(statuses.map(status => [status, countMap.get(status) ?? 0]));
}
