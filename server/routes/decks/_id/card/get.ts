import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { zDeckParam } from '../../../../../types/DeckVersion.ts';
import { readDecks } from '../../../../lib/decks/deckReferences.ts';

export const deckIdCardGetRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator('param', zDeckParam),
  async c => {
    const { id } = c.req.valid('param');
    c.header('Cache-Control', 'private, no-store');
    const { decks, cards } = await readDecks([id], c.get('user')?.id);
    if (!decks[id]) return c.json({ message: 'Deck not found' }, 404);
    return c.json({ data: cards[id], updatedAt: decks[id].deck.updatedAt });
  },
);
