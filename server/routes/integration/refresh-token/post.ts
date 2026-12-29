import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../../../auth/auth.ts';
import { validateCliendIdSecretCredentials } from '../../../lib/utils/tokenUtils.ts';
import { exchangeKarabastToken } from '../../../lib/karabast/tokens.ts';
import { isIntegrationType } from '../../../../shared/types/integration.ts';

const schema = z.object({
  integration: z.string(),
  client_id: z.string(),
  client_secret: z.string(),
  external_user_id: z.string(),
  refresh_token: z.string(),
});

export const refreshTokenPostRoute = new Hono<AuthExtension>().post(
  '/',
  zValidator('json', schema),
  async c => {
    c.header('Cache-Control', 'no-store');
    const {
      integration,
      client_id: clientId,
      client_secret: clientSecret,
      external_user_id: externalUserId,
      refresh_token: refreshToken,
    } = c.req.valid('json');

    if (!isIntegrationType(integration)) {
      return c.json({ error: 'Invalid integration type' }, 400);
    }

    if (!validateCliendIdSecretCredentials(integration, clientId, clientSecret)) {
      return c.json({ error: 'Invalid client credentials' }, 400);
    }

    const result = await exchangeKarabastToken(externalUserId, 'refresh', refreshToken);
    if ('error' in result) return c.json(result, 400);
    return c.json(result);
  },
);
