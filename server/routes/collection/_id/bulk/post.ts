import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { zCollectionBulkInsertRequest } from '../../../../../types/ZCollectionCard.ts';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { changeBulkCollectionCards } from '../../../../lib/collections/bulkCollectionCards.ts';

export const collectionIdBulkPostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('param', z.object({ id: z.guid() })),
  zValidator('json', zCollectionBulkInsertRequest),
  async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);

    const data = await changeBulkCollectionCards(
      c.req.valid('param').id,
      user.id,
      c.req.valid('json'),
    );
    if (!data) return c.json({ message: 'List not found.' }, 404);
    return c.json({ data });
  },
);
