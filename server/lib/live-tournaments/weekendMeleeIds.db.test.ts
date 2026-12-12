import { expect, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { tournament } from '../../db/schema/tournament.ts';
import {
  tournamentWeekend,
  tournamentWeekendTournament,
} from '../../db/schema/tournament_weekend.ts';
import { getLiveTournamentHomeVersion } from './liveTournamentHomeCache.ts';
import { applyWeekendMeleeIds, previewWeekendMeleeIds } from './weekendMeleeIds.ts';

const databaseTest = test.skipIf(process.env.WEEKEND_MELEE_DB_TEST !== '1');

databaseTest(
  'assignments are atomic, scoped to members and protected across concurrent reviews',
  async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (target.hostname !== '127.0.0.1' || !target.pathname.startsWith('/swubase_')) {
      throw new Error('Tests require the isolated worktree database');
    }
    const originalUrl = process.env.TOURNAMENT_RESULTS_URL;
    delete process.env.TOURNAMENT_RESULTS_URL;
    const date = '2026-12-12';
    const weekendId = crypto.randomUUID();
    const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
    try {
      await db.insert(tournamentWeekend).values({ id: weekendId, name: 'Melee ID test', date });
      const rows = await db
        .insert(tournament)
        .values(
          ids.map((id, i) => ({
            id,
            userId: 'swubase',
            name: 'Fixture ' + i,
            type: 'pq',
            location: 'FR',
            continent: 'Europe',
            attendance: 0,
            format: 1,
            days: 1,
            date: new Date(date),
            meleeId: i === 2 ? '9999999911' : null,
            imported: i === 3,
          })),
        )
        .returning();
      await db
        .insert(tournamentWeekendTournament)
        .values(
          ids.slice(0, 4).map(tournamentId => ({ tournamentId, tournamentWeekendId: weekendId })),
        );
      const preview = await previewWeekendMeleeIds(weekendId);
      expect(preview?.skipped).toBe(2);
      expect(preview?.rows.length).toBe(2);
      const assignment = (i: number, meleeId: string) => ({
        tournamentId: ids[i],
        updatedAt: rows[i].updatedAt.toISOString(),
        meleeId,
      });
      const first = assignment(0, '9999999912');
      const before = getLiveTournamentHomeVersion(weekendId);
      for (const bad of [
        assignment(2, '9999999913'),
        assignment(3, '9999999913'),
        assignment(4, '9999999913'),
        assignment(1, '9999999911'),
        { ...assignment(1, '9999999913'), updatedAt: new Date(0).toISOString() },
      ]) {
        expect(
          (await applyWeekendMeleeIds(weekendId, { date, assignments: [first, bad] })).status,
        ).toBe(409);
      }
      expect(
        (await applyWeekendMeleeIds(weekendId, { date: '2026-12-19', assignments: [first] }))
          .status,
      ).toBe(409);
      expect(getLiveTournamentHomeVersion(weekendId)).toBe(before);
      const [unchanged] = await db.select().from(tournament).where(eq(tournament.id, ids[0]));
      expect(unchanged.meleeId).toBeNull();
      const competing = await Promise.all(
        [first, assignment(1, first.meleeId)].map(row =>
          applyWeekendMeleeIds(weekendId, { date, assignments: [row] }),
        ),
      );
      expect(competing.map(result => result.status).sort()).toEqual([200, 409]);
      expect(getLiveTournamentHomeVersion(weekendId)).toBe(before + 1);
      const next = await previewWeekendMeleeIds(weekendId);
      expect(next?.rows.length).toBe(1);
      const saved = await db.select().from(tournament).where(inArray(tournament.id, ids));
      expect(saved.filter(row => row.meleeId === first.meleeId)).toHaveLength(1);
      expect(saved.find(row => row.id === ids[2])?.meleeId).toBe('9999999911');
    } finally {
      if (originalUrl !== undefined) process.env.TOURNAMENT_RESULTS_URL = originalUrl;
      await db.delete(tournamentWeekend).where(eq(tournamentWeekend.id, weekendId));
      await db.delete(tournament).where(inArray(tournament.id, ids));
    }
  },
);
