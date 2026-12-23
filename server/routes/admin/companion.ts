import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../auth/auth.ts';
import { requireAdmin } from '../../auth/requireAdmin.ts';
import { recordingPeriods, recordingReport } from '../../lib/karabast-recordings/maintenance.ts';
import { changeMaintenance, companionStatus } from '../../lib/karabast-recordings/teamRealtime.ts';

const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start') }),
  z.strictObject({ type: z.literal('cancel'), deadline: z.int().positive() }),
]);

export const companionAdminRoute = new Hono<AuthExtension>()
  .use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const { response } = await requireAdmin(c);
    if (response) return response;
    if (c.req.header('X-Requested-With') !== 'swubase')
      return c.json({ message: 'Invalid request origin.' }, 403);
    await next();
  })
  .get(
    '/recordings',
    zValidator('query', z.strictObject({ period: z.enum(recordingPeriods).optional() })),
    async c => c.json({ data: await recordingReport(c.req.valid('query').period) }),
  )
  .get('/', c => c.json({ data: companionStatus() }))
  .post('/', bodyLimit({ maxSize: 512 }), zValidator('json', command), async c =>
    c.json({ data: await changeMaintenance(c.req.valid('json')) }),
  );
