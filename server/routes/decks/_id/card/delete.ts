import { Hono } from 'hono';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { zValidator } from '@hono/zod-validator';
import { zDeckCardDeleteRequest } from '../../../../../types/ZDeckCard.ts';
import { zDeckParam } from '../../../../../types/DeckVersion.ts';
import { writeDeckCard } from '../../../../lib/decks/writeDeckCard.ts';

export const deckIdCardDeleteRoute = new Hono<AuthExtension>().delete(
  '/',
  zValidator('param', zDeckParam),
  zValidator('json', zDeckCardDeleteRequest),
  async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);
    const body = c.req.valid('json');
    return c.json(
      await writeDeckCard(
        c.req.valid('param').id,
        user.id,
        body.expectedUpdatedAt,
        { cardId: body.cardId, board: body.board, quantity: 0 },
        'set',
      ),
      200,
    );
  },
);
