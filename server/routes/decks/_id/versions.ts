import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../auth/auth.ts';
import {
  deckHistory,
  saveDeckVersion,
  updateVersionNote,
  versionDiff,
} from '../../../lib/decks/deckHistory.ts';
import {
  zDeckParam,
  zSaveVersion,
  zUpdateVersionNote,
  zVersionParam,
} from '../../../../types/DeckVersion.ts';

export const versionsRoute = new Hono<AuthExtension>()
  .use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  })
  .get(
    '/',
    zValidator('param', zDeckParam),
    zValidator(
      'query',
      z.object({
        limit: z.coerce.number().int().min(1).max(50).default(10),
        offset: z.coerce.number().int().min(0).default(0),
      }),
    ),
    async c => {
      const { limit, offset } = c.req.valid('query');
      return c.json({
        data: await deckHistory(c.req.valid('param').id, c.get('user')?.id, limit, offset),
      });
    },
  )
  .post('/', zValidator('param', zDeckParam), zValidator('json', zSaveVersion), async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);
    const saved = await saveDeckVersion(c.req.valid('param').id, user.id, c.req.valid('json'));
    return c.json({ data: { id: saved.id, number: saved.number } }, 201);
  })
  .patch(
    '/:versionId/note',
    zValidator('param', zVersionParam),
    zValidator('json', zUpdateVersionNote),
    async c => {
      const user = c.get('user');
      if (!user) return c.json({ message: 'Unauthorized' }, 401);
      const { id, versionId } = c.req.valid('param');
      return c.json({ data: await updateVersionNote(id, versionId, user.id, c.req.valid('json')) });
    },
  )
  .get('/:versionId/diff', zValidator('param', zVersionParam), async c => {
    const { id, versionId } = c.req.valid('param');
    return c.json({ data: await versionDiff(id, versionId, c.get('user')?.id) });
  });
