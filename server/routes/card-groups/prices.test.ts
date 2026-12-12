import { expect, test } from 'bun:test';
import { createCardGroupsRouter } from './router.ts';

const id = '10000000-0000-4000-8000-000000000001';
const group = {
  id,
  title: 'Prize Wall',
  description: '',
  published: true,
  sortOrder: 0,
  updatedAt: new Date().toISOString(),
  variantIds: ['printing'],
};
test('group price route validates parameters and gates histories on current publication', async () => {
  let published = true;
  let reads = 0;
  const route = createCardGroupsRouter(
    {
      list: () => {
        throw new Error('Price requests must not list groups');
      },
      feed: async () => ({ data: [], nextCursor: null }),
      getPublished: async value => (value === id && published ? group : undefined),
    },
    async (batch, query) => {
      reads++;
      return {
        batchId: batch.id,
        name: batch.name,
        sourceType: query.sourceType,
        currency: query.sourceType === 'cardmarket' ? 'EUR' : 'USD',
        startDay: '2026-01-01',
        endDay: '2026-01-01',
        points: [],
      };
    },
  );
  for (const [query, finish, currency] of [
    ['', 'nonfoil', 'EUR'],
    ['?finish=foil&sourceType=tcgplayer&days=1', 'foil', 'USD'],
  ]) {
    const response = await route.request(`/${id}/prices${query}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.json()).data).toMatchObject({
      batchId: `group:${id}:${finish}`,
      currency,
    });
  }
  for (const path of [
    '/bad/prices',
    `/${id}/prices?finish=standard`,
    `/${id}/prices?days=94`,
    `/${id}/prices?days=0`,
    `/${id}/prices?sourceType=swubase`,
  ])
    expect((await route.request(path)).status).toBe(400);
  published = false;
  expect((await route.request(`/${id}/prices`)).status).toBe(404);
  expect(reads).toBe(2);
});
