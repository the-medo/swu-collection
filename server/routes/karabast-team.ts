import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AuthExtension } from '../auth/auth.ts';
import { db } from '../db';
import { team } from '../db/schema/team.ts';
import { teamMember } from '../db/schema/team_member.ts';
import { user } from '../db/schema/auth-schema.ts';
import { teamRooms } from '../lib/karabast-recordings/team.ts';
import { teamSync } from '../../shared/karabast/team.ts';
import { createIntegrationRateLimiter } from '../lib/integration-apps/rateLimit.ts';

const rooms = teamRooms();
setInterval(() => rooms.prune(Date.now()), 15000).unref();
const limit = createIntegrationRateLimiter();

// Mounted inside the Companion admin gate. Both owners and members may play.
export const karabastTeamRoute = new Hono<AuthExtension>()
  .use('*', async (c, next) => {
    const id = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== id)
      return c.json({ message: 'Account changed.' }, 403);
    limit(id);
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
    return c.json({ data: data.map(t => ({ ...t, online: rooms.online(t.id, owner) })) });
  })
  .post('/', bodyLimit({ maxSize: 2048 }), zValidator('json', teamSync), async c => {
    const owner = c.get('user')!.id,
      input = c.req.valid('json');
    // Scope the roster and every action to current membership in the same query.
    const mine = alias(teamMember, 'mine');
    const rows = await db
      .select({ team: team.name, id: user.id, name: user.displayName, image: user.image })
      .from(mine)
      .innerJoin(team, eq(team.id, mine.teamId))
      .innerJoin(teamMember, eq(teamMember.teamId, mine.teamId))
      .innerJoin(user, eq(user.id, teamMember.userId))
      .where(and(eq(mine.userId, owner), eq(mine.teamId, input.teamId)))
      .orderBy(user.displayName, user.id);
    const first = rows[0];
    if (!first) return c.json({ message: 'Team unavailable.' }, 403);
    const data = rooms.sync(
      { id: input.teamId, name: first.team },
      rows.map(({ id, name, image }) => ({ id, name: name || 'Player', image })),
      owner,
      input,
    );
    return c.json({ data });
  });
