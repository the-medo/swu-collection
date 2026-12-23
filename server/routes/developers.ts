import { Hono } from 'hono';
import type { AuthExtension } from '../auth/auth.ts';
import { getDevelopmentDump } from '../lib/developmentDump.ts';

// Only the website's link discovery requires a session. Worktrees read the
// public manifest directly, even before a local SWUBase server exists.
export function createDevelopersRoute(loadDump = getDevelopmentDump) {
  return new Hono<AuthExtension>().get('/database', async c => {
    c.header('Cache-Control', 'private, no-store');
    if (!c.get('user')) return c.json({ message: 'Unauthorized' }, 401);
    try {
      return c.json({ data: await loadDump() });
    } catch {
      return c.json({ message: 'The development database is temporarily unavailable.' }, 503);
    }
  });
}

export const developersRoute = createDevelopersRoute();
