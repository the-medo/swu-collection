import { getCardGroupBatch } from '../../../shared/lib/cardGroupBatches.ts';
import { groupBatchPriceQuery } from '../../../types/SetBatchPrices.ts';
import type { getBatchPriceHistory } from '../../lib/card-prices/getSetBatchPriceHistory.ts';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { CardGroupService } from '../../lib/card-groups/service.ts';
import { cardGroupFeedQuery } from '../../../types/CardGroup.ts';

export function createCardGroupsRouter(
  service: Pick<CardGroupService, 'list' | 'getPublished' | 'feed'>,
  readPrices: typeof getBatchPriceHistory,
) {
  return (
    new Hono()
      .use('*', async (c, next) => {
        c.header('Cache-Control', 'no-store');
        await next();
      })
      // Keep the existing list contract for clients; the promo page uses the paginated feed.
      .get('/', async c => c.json({ data: await service.list(true) }))
      .get('/feed', zValidator('query', cardGroupFeedQuery), async c =>
        c.json(await service.feed(c.req.valid('query').cursor)),
      )
      .get(
        '/:id/prices',
        zValidator('param', z.object({ id: z.uuid() })),
        zValidator('query', groupBatchPriceQuery),
        async c => {
          const group = await service.getPublished(c.req.valid('param').id);
          if (!group) return c.json({ message: 'Card group not found.' }, 404);
          const query = c.req.valid('query');
          return c.json({ data: await readPrices(getCardGroupBatch(group, query.finish), query) });
        },
      )
      .get('/:id', zValidator('param', z.object({ id: z.uuid() })), async c => {
        const row = await service.getPublished(c.req.valid('param').id);
        return row ? c.json({ data: row }) : c.json({ message: 'Card group not found.' }, 404);
      })
  );
}
