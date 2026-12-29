import { Hono } from 'hono';
import { and, eq, sql } from 'drizzle-orm';
import type { AuthExtension } from '../../../auth/auth.ts';
import { db } from '../../../db';
import { integration, userIntegration } from '../../../db/schema/integration.ts';
import { activeKarabastLink } from '../../../lib/karabast/tokens.ts';

function ownedLink(userId: string) {
  return and(
    eq(userIntegration.userId, userId),
    eq(
      userIntegration.integrationId,
      db.select({ id: integration.id }).from(integration).where(eq(integration.name, 'karabast')),
    ),
  );
}

export const karabastConnectionRoute = new Hono<AuthExtension>()
  .get('/', async c => {
    c.header('Cache-Control', 'private, no-store');
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const [link] = await db
      .select({ active: sql<boolean>`${activeKarabastLink}` })
      .from(userIntegration)
      .where(ownedLink(user.id));
    return c.json({ data: { connected: !!link?.active, needsReconnect: !!link && !link.active } });
  })
  .delete('/', async c => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    if (c.req.header('X-Requested-With') !== 'swubase')
      return c.json({ error: 'Invalid request origin.' }, 403);

    await db.delete(userIntegration).where(ownedLink(user.id));
    return c.json({ success: true });
  });
