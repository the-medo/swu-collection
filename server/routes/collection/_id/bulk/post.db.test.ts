// COLLECTION_BULK_DB_TEST=1 bun --env-file=.env.worktree test server/routes/collection/_id/bulk
import { expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { db } from '../../../../db';
import { user } from '../../../../db/schema/auth-schema.ts';
import { collection } from '../../../../db/schema/collection.ts';
import { collectionCard } from '../../../../db/schema/collection_card.ts';
import { CollectionType, SwuRarity, SwuSet } from '../../../../../types/enums.ts';
import { collectionIdBulkPostRoute } from './post.ts';

const bulkTest = test.skipIf(process.env.COLLECTION_BULK_DB_TEST !== '1');
const allVariants = ['Standard', 'Standard FOIL', 'Hyperspace', 'Hyperspace FOIL'];

async function withList(run: (fixture: ReturnType<typeof setup>) => Promise<void>) {
  const database = new URL(process.env.DATABASE_URL!);
  if (database.hostname !== '127.0.0.1' || !database.pathname.startsWith('/swubase_'))
    throw new Error('Use an isolated worktree database.');

  const userId = crypto.randomUUID();
  const id = crypto.randomUUID();
  try {
    await db.insert(user).values({
      id: userId,
      name: 'Bulk test',
      displayName: userId,
      email: `${userId}@invalid.local`,
      emailVerified: false,
      currency: 'USD',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.insert(collection).values({
      id,
      userId,
      title: 'Bulk test',
      collectionType: CollectionType.WANTLIST,
      updatedAt: new Date('2000-01-01'),
    });
    await run(setup(id, userId));
  } finally {
    await db.delete(collectionCard).where(eq(collectionCard.collectionId, id));
    await db.delete(collection).where(eq(collection.id, id));
    await db.delete(user).where(eq(user.id, userId));
  }
}

function setup(id: string, userId: string) {
  const app = new Hono<AuthExtension>()
    .use('*', async (c, next) => {
      const viewer = c.req.header('test-user');
      c.set(
        'user',
        viewer ? ({ id: viewer } as NonNullable<AuthExtension['Variables']['user']>) : null,
      );
      await next();
    })
    .route('/collection/:id/bulk', collectionIdBulkPostRoute);
  const request = (overrides: object, viewer = userId, listId: string = id) =>
    app.request(`/collection/${listId}/bulk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'test-user': viewer },
      body: JSON.stringify({
        sets: ['ic27'],
        rarities: ['Legendary'],
        variants: allVariants,
        amount: 1,
        language: 'EN',
        condition: 1,
        note: '',
        ...overrides,
      }),
    });
  const change = async (overrides: object) => {
    const response = await request(overrides);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const rows = () => db.select().from(collectionCard).where(eq(collectionCard.collectionId, id));
  const updatedAt = async () =>
    (await db.select().from(collection).where(eq(collection.id, id)))[0].updatedAt;
  return { id, userId, request, change, rows, updatedAt };
}

bulkTest('bulk wantlist changes keep numbered Icons foil and nonfoil printings independent', () =>
  withList(async ({ change, rows }) => {
    const vader = async () =>
      (await rows())
        .filter(row => row.cardId === 'darth-vader--useless-to-resist')
        .map(row => [row.variantId, row.foil, row.amount])
        .sort();
    const standard = ['darth-vader--useless-to-resist-67-icons-2027-edition', false, 1];
    const hyperspace = ['darth-vader--useless-to-resist-256-icons-2027-edition', false, 1];
    const foil = ['darth-vader--useless-to-resist-434-icons-2027-edition', true, 1];
    await change({});
    expect(await vader()).toEqual([standard, hyperspace, foil].sort());
    await change({ variants: ['Hyperspace FOIL'], amount: -1 });
    expect(await vader()).toEqual([standard, hyperspace].sort());
    await change({ variants: ['Hyperspace FOIL'] });
    await change({ variants: ['Hyperspace'], amount: -1 });
    expect(await vader()).toEqual([standard, foil].sort());
  }),
);

bulkTest(
  'bulk updates preserve secondary quantities and other finishes, conditions and languages',
  () =>
    withList(async ({ id, change, rows }) => {
      const partial = { sets: ['sor'], variants: ['Standard FOIL'] };
      const variantId = 'darth-vader--commanding-the-first-legion-87-spark-of-rebellion';
      await change({ ...partial, amount: 2, note: 'keep' });
      await change({ ...partial, variants: ['Standard'] });
      await change({ ...partial, language: 'FR' });
      await change({ ...partial, condition: 2 });
      await db
        .update(collectionCard)
        .set({ amount2: 3 })
        .where(
          and(
            eq(collectionCard.collectionId, id),
            eq(collectionCard.variantId, variantId),
            eq(collectionCard.foil, true),
            eq(collectionCard.condition, 1),
            eq(collectionCard.language, 'EN'),
          ),
        );
      await change({ ...partial, amount: -3 });
      const vader = (await rows()).filter(row => row.variantId === variantId);
      expect(vader).toHaveLength(4);
      expect(vader.filter(row => row.amount === 1)).toHaveLength(3);
      expect(
        vader.find(row => row.foil && row.condition === 1 && row.language === 'EN'),
      ).toMatchObject({
        amount: 0,
        amount2: 3,
        note: 'keep',
      });
    }),
);

bulkTest('bulk quantity changes only replace an existing note when given text', () =>
  withList(async ({ change, rows }) => {
    const filters = { sets: ['jtl'], variants: ['Hyperspace FOIL'] };
    const vader = async () =>
      (await rows()).find(row => row.cardId === 'darth-vader--scourge-of-squadrons');
    await change({ ...filters, amount: 2, note: 'keep' });
    for (const note of ['', null, '   ']) {
      await change({ ...filters, amount: 1, note });
      expect(await vader()).toMatchObject({ amount: 3, note: 'keep' });
      await change({ ...filters, amount: -1, note });
      expect(await vader()).toMatchObject({ amount: 2, note: 'keep' });
    }

    await change({ ...filters, amount: 1, note: 'reserved' });
    expect(await vader()).toMatchObject({ amount: 3, note: 'reserved' });
    await change({ ...filters, amount: -1, note: 'available' });
    expect(await vader()).toMatchObject({ amount: 2, note: 'available' });
  }),
);

bulkTest('invalid, unowned and empty bulk requests leave the list untouched', () =>
  withList(async ({ request, userId, change, rows, updatedAt }) => {
    expect((await request({}, '')).status).toBe(401);
    expect((await request({}, crypto.randomUUID())).status).toBe(404);
    expect((await request({}, userId, crypto.randomUUID())).status).toBe(404);
    expect((await request({}, userId, 'bad-id')).status).toBe(400);
    expect((await request({ amount: 4 })).status).toBe(400);
    expect(await change({ variants: ['Standard FOIL'] })).toEqual({
      changed: 0,
      deleted: 0,
      amount: 1,
    });
    expect(await change({ amount: -1 })).toEqual({ changed: 0, deleted: 0, amount: -1 });
    expect(await rows()).toBeEmpty();
    expect(await updatedAt()).toEqual(new Date('2000-01-01'));
  }),
);

bulkTest(
  'all sets fit in one request and repeated choices apply each quantity once',
  () =>
    withList(async ({ change, rows, updatedAt }) => {
      const all = {
        sets: Object.values(SwuSet),
        rarities: Object.values(SwuRarity),
        variants: [...allVariants, 'Hyperspace FOIL'],
      };
      const { changed, deleted } = await change(all);
      expect(changed).toBeGreaterThan(8200);
      expect(deleted).toBe(0);
      expect(await updatedAt()).not.toEqual(new Date('2000-01-01'));
      const added = await rows();
      expect(added).toHaveLength(changed);
      expect(added.every(row => row.amount === 1)).toBe(true);
      expect(added.filter(row => row.cardId === 'darth-vader--scourge-of-squadrons')).toHaveLength(
        4,
      );
      expect(await change({ ...all, amount: 2 })).toEqual({ changed, deleted: 0, amount: 2 });
      expect(await change({ ...all, amount: -2 })).toEqual({ changed, deleted: 0, amount: -2 });
      expect((await rows()).every(row => row.amount === 1)).toBe(true);
      expect(await change({ ...all, amount: -1 })).toEqual({
        changed: 0,
        deleted: changed,
        amount: -1,
      });
      expect(await rows()).toBeEmpty();
    }),
  30000,
);
