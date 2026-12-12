import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { requireAdmin } from '../../../../auth/requireAdmin.ts';
import { previewWeekendMeleeIds } from '../../../../lib/live-tournaments/weekendMeleeIds.ts';

export const previewWeekendMeleeIdsRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('param', z.object({ id: z.guid() })),
  async c => {
    const admin = await requireAdmin(c);
    if (admin.response) return admin.response;
    const data = await previewWeekendMeleeIds(c.req.valid('param').id);
    if (data === undefined) return c.json({ data: null }, 202);
    if (!data) return c.json({ message: 'Tournament weekend not found.' }, 404);
    return c.json({ data });
  },
);
