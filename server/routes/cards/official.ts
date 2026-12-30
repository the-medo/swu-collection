import { gzipSync } from 'node:zlib';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { parseAccept } from 'hono/utils/accept';
import { z } from 'zod';
import type { AuthExtension } from '../../auth/auth.ts';
import {
  officialCardListAsset,
  officialCardListJson,
  officialCardDescriptor,
} from '../../lib/cards/officialCardList.ts';

const compressed = new Uint8Array(gzipSync(officialCardListJson, { level: 9 }));
const params = z.object({ file: z.literal(officialCardListAsset.file) });

export const officialCardsRoute = new Hono<AuthExtension>()
  .get('/manifest.json', c => {
    c.header('Cache-Control', 'no-store');
    return c.json(officialCardDescriptor);
  })
  .get(
    '/:file',
    zValidator('param', params, (result, c) => {
      // An older bundle may request the previous version during a rolling deploy.
      if (!result.success) {
        c.header('Cache-Control', 'no-store');
        return c.json({ message: 'Unknown card catalog version' }, 404);
      }
    }),
    c => {
      const gzip = parseAccept(c.req.header('Accept-Encoding') ?? '').some(
        ({ type, q }) => type.toLowerCase() === 'gzip' && q > 0,
      );
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      c.header('Content-Type', 'application/json; charset=utf-8');
      c.header('Vary', 'Accept-Encoding');
      if (gzip) c.header('Content-Encoding', 'gzip');
      return c.body(gzip ? compressed : officialCardListJson);
    },
  );
