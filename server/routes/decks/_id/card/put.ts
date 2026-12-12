import { Hono } from 'hono';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { zValidator } from '@hono/zod-validator';
import { zDeckCardUpdateRequest } from '../../../../../types/ZDeckCard.ts';
import { zDeckParam } from '../../../../../types/DeckVersion.ts';
import { writeDeckCard } from '../../../../lib/decks/writeDeckCard.ts';

export const deckIdCardPutRoute = new Hono<AuthExtension>().put(
  '/',
  zValidator('param', zDeckParam),
  zValidator('json', zDeckCardUpdateRequest),
  async c => {
    const user = c.get('user');
    if (!user) return c.json({ message: 'Unauthorized' }, 401);
    const body = c.req.valid('json');
    return c.json(
      await writeDeckCard(
        c.req.valid('param').id,
        user.id,
        body.expectedUpdatedAt,
        { cardId: body.id.cardId, board: body.id.board, ...body.data },
        'set',
      ),
      201,
    );
  },
);
