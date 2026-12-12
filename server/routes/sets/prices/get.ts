import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { SwuSet } from '../../../../types/enums.ts';
import { setBatchPriceQuery } from '../../../../types/SetBatchPrices.ts';
import { getSetBatchPriceHistory } from '../../../lib/card-prices/getSetBatchPriceHistory.ts';

export const setPricesRoute = new Hono().get(
  '/:set/prices',
  zValidator('param', z.object({ set: z.enum(SwuSet) })),
  zValidator('query', setBatchPriceQuery),
  async c =>
    c.json({ data: await getSetBatchPriceHistory(c.req.valid('param').set, c.req.valid('query')) }),
);
