import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { requireAdmin } from '../../../../auth/requireAdmin.ts';
import { applyWeekendMeleeIds } from '../../../../lib/live-tournaments/weekendMeleeIds.ts';
import { zWeekendMeleeAssignments } from '../../../../../types/TournamentMeleeIds.ts';

export const applyWeekendMeleeIdsRoute = new Hono<AuthExtension>().patch(
  '/',
  zValidator('param', z.object({ id: z.guid() })),
  zValidator('json', zWeekendMeleeAssignments),
  async c => {
    const admin = await requireAdmin(c);
    if (admin.response) return admin.response;
    const result = await applyWeekendMeleeIds(c.req.valid('param').id, c.req.valid('json'));
    if (result.status !== 200) return c.json({ message: result.message }, result.status);
    return c.json({ data: { tournamentIds: result.tournamentIds } });
  },
);
