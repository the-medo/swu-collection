import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { AuthExtension } from '../auth/auth.ts';
import { searchQuery } from '../../shared/types/search.ts';
import { search } from '../lib/search/search.ts';

export const searchRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator('query', searchQuery),
  async c => {
    c.header('Cache-Control', 'no-store');
    const query = c.req.valid('query');
    try {
      return c.json({ data: await search(query) });
    } catch (error) {
      // Drizzle wraps PostgreSQL query cancellation in the cause.
      const pg = error as { code?: string; cause?: { code?: string } } | null;
      if (
        (pg?.cause?.code ?? pg?.code) === '57014' &&
        (query.cards || query.include || query.exclude)
      ) {
        return c.json(
          { message: 'Search took too long. Try fewer cards or narrow the tournament filters.' },
          503,
        );
      }
      throw error;
    }
  },
);
