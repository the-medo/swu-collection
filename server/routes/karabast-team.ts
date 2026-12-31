import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import type { AuthExtension } from '../auth/auth.ts';
import { db } from '../db';
import { team } from '../db/schema/team.ts';
import { teamMember } from '../db/schema/team_member.ts';
import { teamSync, teamSocketScope } from '../../shared/karabast/team.ts';
import {
  companionRoster,
  extensionOrigin,
  issueTeamTicket,
  limitTeam,
  onlineCount,
  syncTeam,
  teamMaintenance,
} from '../lib/karabast-recordings/teamRealtime.ts';

// Mounted inside the Companion access check. Both owners and members may play.
export const karabastTeamRoute = new Hono<AuthExtension>()
  .use('*', async (c, next) => {
    const id = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== id)
      return c.json({ message: 'Account changed.' }, 403);
    limitTeam(id);
    await next();
  })
  .get('/', async c => {
    const data = await db
      .select({ id: team.id, name: team.name })
      .from(teamMember)
      .innerJoin(team, eq(teamMember.teamId, team.id))
      .where(eq(teamMember.userId, c.get('user')!.id))
      .orderBy(teamMember.joinedAt, team.id);
    const owner = c.get('user')!.id;
    return c.json({
      maintenance: teamMaintenance(),
      data: data.map(t => ({ ...t, online: onlineCount(t.id, owner) })),
    });
  })
  .get('/:teamId/roster', zValidator('param', z.object({ teamId: z.guid() })), async c => {
    const data = await companionRoster(c.req.valid('param').teamId, c.get('user')!.id);
    return data ? c.json({ data }) : c.json({ message: 'Team unavailable.' }, 403);
  })
  .post('/socket', bodyLimit({ maxSize: 512 }), zValidator('json', teamSocketScope), async c => {
    const owner = c.get('user')!.id;
    const session = c.get('session');
    const origin = c.req.header('origin');
    if (!session) return c.json({ message: 'Unauthorized' }, 401);
    if (!extensionOrigin(origin)) return c.json({ message: 'Forbidden' }, 403);
    const scope = c.req.valid('json');
    const [member] = await db
      .select({ id: teamMember.teamId })
      .from(teamMember)
      .where(and(eq(teamMember.teamId, scope.teamId), eq(teamMember.userId, owner)));
    if (!member) return c.json({ message: 'Team unavailable.' }, 403);
    const ticket = issueTeamTicket({ ...scope, origin, owner, sessionId: session.id });
    return c.json({ ticket });
  })
  .post('/', bodyLimit({ maxSize: 2048 }), zValidator('json', teamSync), async c => {
    const owner = c.get('user')!.id,
      input = c.req.valid('json');
    const data = await syncTeam(input.teamId, { owner, input });
    if (!data) return c.json({ message: 'Team unavailable.' }, 403);
    return c.json({ data });
  });
