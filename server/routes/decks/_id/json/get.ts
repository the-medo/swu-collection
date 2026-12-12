import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { AuthExtension } from '../../../../auth/auth.ts';
import { zDeckParam } from '../../../../../types/DeckVersion.ts';
import { readDecks } from '../../../../lib/decks/deckReferences.ts';
import { getMergedCardList } from '../../../../lib/cards/cardListProvider.ts';
import { createDeckJsonExport } from '../../../../lib/decks/deckExport.ts';
import { normalizeKarabastDeckId } from '../../../../lib/game-results/karabastGameData.ts';
import { z } from 'zod';

export const deckIdJsonGetRoute = new Hono<AuthExtension>().get(
  '/',
  zValidator(
    'param',
    zDeckParam.extend({ id: z.string().transform(normalizeKarabastDeckId).pipe(z.guid()) }),
  ),
  async c => {
    const { id } = c.req.valid('param');
    c.header('Cache-Control', 'private, no-store');
    const { decks, cards } = await readDecks([id], c.get('user')?.id);
    if (!decks[id]) return c.json({ message: 'Deck not found' }, 404);
    return c.json(
      createDeckJsonExport(decks[id].deck, cards[id], decks[id].user, await getMergedCardList()),
    );
  },
);
