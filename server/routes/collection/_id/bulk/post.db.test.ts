// COLLECTION_BULK_DB_TEST=1 bun --env-file=.env.worktree test server/routes/collection/_id/bulk
import { expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { db } from '../../../../db';
import { user } from '../../../../db/schema/auth-schema.ts';
import { collection } from '../../../../db/schema/collection.ts';
import { collectionCard } from '../../../../db/schema/collection_card.ts';
import { CollectionType } from '../../../../../types/enums.ts';
import { collectionIdBulkPostRoute } from './post.ts';

test.skipIf(process.env.COLLECTION_BULK_DB_TEST !== '1')(
  'bulk wantlist changes keep numbered Icons foil and nonfoil printings independent',
  async () => {
    const database = new URL(process.env.DATABASE_URL!);
    if (database.hostname !== '127.0.0.1' || !database.pathname.startsWith('/swubase_'))
      throw new Error('Use an isolated worktree database.');

    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const app = new Hono<AuthExtension>()
      .use('*', async (c, next) => {
        c.set('user', { id: userId } as NonNullable<AuthExtension['Variables']['user']>);
        await next();
      })
      .route('/collection/:id/bulk', collectionIdBulkPostRoute);
    const change = async (variants: string[], amount: number) => {
      const response = await app.request(`/collection/${id}/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sets: ['ic27'],
          rarities: ['Legendary'],
          variants,
          amount,
          language: 'EN',
          condition: 1,
          note: '',
        }),
      });
      expect(response.status).toBe(200);
      const rows = await db
        .select()
        .from(collectionCard)
        .where(eq(collectionCard.collectionId, id));
      return rows
        .filter(row => row.cardId === 'darth-vader--useless-to-resist')
        .map(row => [row.variantId, row.foil, row.amount])
        .sort();
    };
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
        title: 'Icons',
        collectionType: CollectionType.WANTLIST,
      });
      const standard = ['darth-vader--useless-to-resist-67-icons-2027-edition', false, 1];
      const hyperspace = ['darth-vader--useless-to-resist-256-icons-2027-edition', false, 1];
      const foil = ['darth-vader--useless-to-resist-434-icons-2027-edition', true, 1];
      expect(await change(['Standard', 'Hyperspace', 'Hyperspace FOIL'], 1)).toEqual(
        [standard, hyperspace, foil].sort(),
      );
      expect(await change(['Hyperspace FOIL'], -1)).toEqual([standard, hyperspace].sort());
      expect(await change(['Hyperspace FOIL'], 1)).toEqual([standard, hyperspace, foil].sort());
      expect(await change(['Hyperspace'], -1)).toEqual([standard, foil].sort());
    } finally {
      await db.delete(collectionCard).where(eq(collectionCard.collectionId, id));
      await db.delete(collection).where(eq(collection.id, id));
      await db.delete(user).where(eq(user.id, userId));
    }
  },
);
