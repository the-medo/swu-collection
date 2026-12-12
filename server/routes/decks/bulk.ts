import { Hono } from 'hono';
import { z } from 'zod';
import { readDecks } from '../../lib/decks/deckReferences.ts';
import { zValidator } from '@hono/zod-validator';
import type { AuthExtension } from '../../auth/auth.ts';
import type { DeckData } from '../../../types/Deck.ts';
import type { DeckCard } from '../../../types/ZDeckCard.ts';

export interface DecksBulkResponse {
  decks: Record<string, DeckData | undefined>;
  cards: Record<string, DeckCard[]>;
}

// Define query parameters schema
const zBulkDecksQueryParams = z.object({
  ids: z
    .string()
    .transform(val => val.split(','))
    .pipe(z.array(z.guid().toLowerCase())) // Validate each ID as a UUID after splitting
    .refine(ids => ids.length > 0, {
      message: 'At least one deck ID must be provided',
    }),
});

export const decksBulkGetRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator('query', zBulkDecksQueryParams),
  async c => {
    const { ids } = c.req.valid('query');
    const user = c.get('user');

    c.header('Cache-Control', 'private, no-store');
    return c.json(await readDecks(ids, user?.id));
  },
);
