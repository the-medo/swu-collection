import { Hono } from 'hono';
import { upgradeWebSocket } from 'hono/bun';
import type { AuthExtension } from '../../auth/auth.ts';
import { extensionOrigin, teamConnection } from '../../lib/karabast-recordings/teamRealtime.ts';

export const wsCompanionRoute = new Hono<AuthExtension>().get('/', c => {
  const origin = c.req.header('origin');
  if (!extensionOrigin(origin)) return c.json({ message: 'Forbidden' }, 403);
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket')
    return c.json({ message: 'WebSocket required.' }, 400);
  return upgradeWebSocket(c, teamConnection(origin));
});
