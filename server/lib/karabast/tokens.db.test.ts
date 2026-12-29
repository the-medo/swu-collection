// KARABAST_DB_TEST=1 bun --env-file=.env --env-file=.env.worktree test server/lib/karabast/tokens.db.test.ts
import { expect, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AuthExtension } from '../../auth/auth.ts';
import { db } from '../../db';
import { user } from '../../db/schema/auth-schema.ts';
import { gameResult } from '../../db/schema/game_result.ts';
import { integrationGameData, userIntegration } from '../../db/schema/integration.ts';
import { integrationRoute } from '../../routes/integration.ts';
import { encrypt } from '../utils/tokenUtils.ts';

const enabled = process.env.KARABAST_DB_TEST === '1';
const credentials = {
  integration: 'karabast',
  client_id: process.env.KARABAST_CLIENT_ID,
  client_secret: process.env.KARABAST_CLIENT_SECRET,
};
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    url.hostname !== '127.0.0.1' ||
    !url.pathname.startsWith('/swubase_') ||
    process.env.ENVIRONMENT !== 'local'
  )
    throw Error('Karabast tests require an isolated local worktree database.');
  if (!credentials.client_id || !credentials.client_secret || !process.env.TOKEN_ENCRYPTION_KEY)
    throw Error('Karabast tests require development credentials.');
}

function fixture() {
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();
  const lobbyId = crypto.randomUUID();
  const as = (id?: string) =>
    new Hono<AuthExtension>()
      .use('*', async (c, next) => {
        c.set('user', id ? ({ id } as NonNullable<AuthExtension['Variables']['user']>) : null);
        await next();
      })
      .route('/', integrationRoute);
  const post = (path: string, data: object, id?: string) =>
    as(id).request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

  const seat = (id: string, accessToken: string) => ({
    data: { id, accessToken, isWinner: false },
  });
  function player(userId: string) {
    const external_user_id = crypto.randomUUID();
    const approve = (id: string) =>
      post(
        '/link-create',
        {
          clientId: credentials.client_id,
          externalUserId: external_user_id,
          scopes: [],
          integration: 'karabast',
        },
        id,
      );
    const create = async () => {
      const response = await approve(userId);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      return (await response.json()).linkToken;
    };
    const confirm = (link_token: string) =>
      post('/link-confirm', { ...credentials, external_user_id, link_token });
    return {
      externalUserId: external_user_id,
      approve,
      create,
      confirm,
      async connect() {
        const response = await confirm(await create());
        expect(response.status).toBe(200);
        return response.json();
      },
      refresh: (refresh_token: string) =>
        post('/refresh-token', { ...credentials, external_user_id, refresh_token }),
      unlink: () => post('/unlink', { ...credentials, external_user_id }),
      seat: (accessToken: string) => seat(external_user_id, accessToken),
      update: (values: Partial<typeof userIntegration.$inferInsert>) =>
        db.update(userIntegration).set(values).where(eq(userIntegration.userId, userId)),
    };
  }
  const submit = (...players: ReturnType<typeof seat>[]) =>
    post('/karabast/game-result', {
      ...credentials,
      data: {
        gameId: crypto.randomUUID(),
        lobbyId,
        startedAt: '',
        finishedAt: '',
        roundNumber: 3,
        sequenceNumber: 1,
        format: 'premier',
        players,
      },
    });
  const connection = (id?: string, method = 'GET', csrf = true) =>
    as(id).request('/karabast/connection', {
      method,
      headers: csrf ? { 'X-Requested-With': 'swubase' } : {},
    });
  return { owner, other, lobbyId, player, submit, connection };
}

function localTest(name: string, run: (f: ReturnType<typeof fixture>) => Promise<void>) {
  test.skipIf(!enabled)(name, async () => {
    const f = fixture();
    const ids = [f.owner, f.other];
    await db.insert(user).values(
      ids.map(id => ({
        id,
        name: id,
        displayName: id,
        email: id + '@invalid.local',
        emailVerified: false,
        currency: 'USD',
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
    try {
      await run(f);
    } finally {
      await db.delete(integrationGameData).where(eq(integrationGameData.lobbyId, f.lobbyId));
      await db.delete(user).where(inArray(user.id, ids));
    }
  });
}

localTest(
  'one confirmation and one refresh win concurrent use, renewing for 365 days',
  async ({ owner, player, submit }) => {
    const p = player(owner);
    const checkExpiry = async () => {
      const [row] = await db
        .select()
        .from(userIntegration)
        .where(eq(userIntegration.userId, owner));
      expect(row.accessTokenExpiresAt!.getTime() - row.updatedAt.getTime()).toBe(3600_000);
      expect(row.refreshTokenExpiresAt!.getTime() - row.updatedAt.getTime()).toBe(365 * 86400_000);
    };
    const code = await p.create();
    const confirmations = await Promise.all([p.confirm(code), p.confirm(code)]);
    expect(confirmations.map(r => r.status).sort()).toEqual([200, 400]);
    expect(confirmations.every(r => r.headers.get('Cache-Control') === 'no-store')).toBe(true);
    const first = await confirmations.find(r => r.ok)!.json();
    expect(first.expires_in).toBe(3600);
    await checkExpiry();

    // An existing grant nearing its old expiration can still renew.
    await p.update({ refreshTokenExpiresAt: new Date(Date.now() + 60_000) });
    const renewals = await Promise.all([
      p.refresh(first.refresh_token),
      p.refresh(first.refresh_token),
    ]);
    expect(renewals.map(r => r.status).sort()).toEqual([200, 400]);
    expect(renewals.every(r => r.headers.get('Cache-Control') === 'no-store')).toBe(true);
    const second = await renewals.find(r => r.ok)!.json();
    await checkExpiry();
    expect((await p.refresh(first.refresh_token)).status).toBe(400);
    expect((await submit(p.seat(first.access_token))).status).toBe(401);
    expect((await submit(p.seat(second.access_token))).status).toBe(200);
    expect((await p.refresh(second.refresh_token)).status).toBe(200);
  },
);

localTest(
  'an expired or revoked grant cannot renew or import, while a valid opponent still can',
  async ({ owner, other, player, submit, connection, lobbyId }) => {
    const p = player(owner);
    const opponent = player(other);
    const first = await p.connect();
    const second = await opponent.connect();
    await p.update({ accessTokenExpiresAt: new Date(0) });
    expect((await submit(p.seat(first.access_token))).status).toBe(401);
    expect((await (await connection(owner)).json()).data.connected).toBe(true);
    const renewed = await (await p.refresh(first.refresh_token)).json();
    for (const invalid of [
      { refreshTokenExpiresAt: new Date(0) },
      { refreshTokenExpiresAt: null },
      { refreshTokenExpiresAt: new Date(Date.now() + 60_000), revokedAt: new Date() },
    ]) {
      await p.update(invalid);
      expect((await p.refresh(renewed.refresh_token)).status).toBe(400);
      expect((await submit(p.seat(renewed.access_token))).status).toBe(401);
      expect((await (await connection(owner)).json()).data).toEqual({
        connected: false,
        needsReconnect: true,
      });
    }
    expect(
      (await submit(p.seat(renewed.access_token), opponent.seat(second.access_token))).status,
    ).toBe(200);
    const incoming = await db
      .select()
      .from(integrationGameData)
      .where(eq(integrationGameData.lobbyId, lobbyId));
    expect(incoming.length).toBe(1);
    expect(incoming[0].userId1).toBeNull();
    expect(incoming[0].userId2).toBe(other);
    expect(JSON.stringify(incoming).includes('accessToken')).toBe(false);
    const results = await db
      .select({ userId: gameResult.userId })
      .from(gameResult)
      .where(eq(gameResult.gameId, incoming[0].gameId));
    expect(results).toEqual([{ userId: other }]);
  },
);

localTest(
  'relink invalidates the previous grant immediately and pending approvals expire',
  async ({ owner, player, submit }) => {
    const p = player(owner);
    const first = await p.connect();
    const code = await p.create();
    expect((await p.refresh(first.refresh_token)).status).toBe(400);
    expect((await submit(p.seat(first.access_token))).status).toBe(401);
    await p.update({ updatedAt: new Date(Date.now() - 11 * 60_000) });
    expect((await p.confirm(code)).status).toBe(400);
    const replacement = await p.create();
    await p.update({ revokedAt: new Date() });
    expect((await p.confirm(replacement)).status).toBe(400);
    const fresh = await p.connect();
    expect((await p.unlink()).status).toBe(200);
    expect((await p.refresh(fresh.refresh_token)).status).toBe(400);
    expect((await submit(p.seat(fresh.access_token))).status).toBe(401);
  },
);

localTest(
  'only the owner can disconnect from settings and prior results survive',
  async ({ owner, other, player, connection, submit }) => {
    const p = player(owner);
    const first = await p.connect();
    expect((await submit(p.seat(first.access_token))).status).toBe(200);
    expect((await connection()).status).toBe(401);
    expect((await connection(undefined, 'DELETE')).status).toBe(401);
    expect((await connection(owner, 'DELETE', false)).status).toBe(403);
    expect((await connection(other, 'DELETE')).status).toBe(200);
    const response = await connection(owner);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toEqual({ data: { connected: true, needsReconnect: false } });
    expect((await connection(owner, 'DELETE')).status).toBe(200);
    expect((await (await connection(owner)).json()).data).toEqual({
      connected: false,
      needsReconnect: false,
    });
    expect((await p.refresh(first.refresh_token)).status).toBe(400);
    expect((await submit(p.seat(first.access_token))).status).toBe(401);
    expect(
      (await db.select({ id: gameResult.id }).from(gameResult).where(eq(gameResult.userId, owner)))
        .length,
    ).toBe(1);
    const pending = await p.create();
    expect((await connection(owner, 'DELETE')).status).toBe(200);
    expect((await p.confirm(pending)).status).toBe(400);
  },
);

localTest(
  'only expired, unfinished approvals release a reserved Karabast ID',
  async ({ owner, other, player }) => {
    const p = player(owner);
    const old = await p.create();
    expect((await p.approve(other)).status).toBe(409);
    await p.update({ updatedAt: new Date(Date.now() - 11 * 60_000) });
    const replacement = await p.approve(other);
    expect(replacement.status).toBe(200);
    expect((await p.confirm(old)).status).toBe(400);
    const confirmed = await p.confirm((await replacement.json()).linkToken);
    expect(confirmed.status).toBe(200);
    expect((await p.approve(owner)).status).toBe(409);
    expect((await p.refresh((await confirmed.json()).refresh_token)).status).toBe(200);
  },
);

localTest(
  'legacy Karabast credentials work without linkedAt and survive abandoned approval cleanup',
  async ({ owner, other, player, connection, submit }) => {
    const p = player(owner);
    const original = await p.connect();
    // Old reapproval left a link token alongside working credentials.
    await p.update({
      linkedAt: null,
      linkTokenEnc: encrypt(crypto.randomUUID()),
      updatedAt: new Date(Date.now() - 11 * 60_000),
    });
    expect((await p.approve(other)).status).toBe(409);
    expect((await (await connection(owner)).json()).data).toEqual({
      connected: true,
      needsReconnect: false,
    });
    expect((await submit(p.seat(original.access_token))).status).toBe(200);
    await p.update({ accessTokenExpiresAt: new Date(0) });
    expect((await submit(p.seat(original.access_token))).status).toBe(401);
    const refreshed = await p.refresh(original.refresh_token);
    expect(refreshed.status).toBe(200);
    expect((await p.refresh(original.refresh_token)).status).toBe(400);
    const next = await refreshed.json();
    expect((await submit(p.seat(next.access_token))).status).toBe(200);
    const [row] = await db
      .select({ linkedAt: userIntegration.linkedAt, pending: userIntegration.linkTokenEnc })
      .from(userIntegration)
      .where(eq(userIntegration.userId, owner));
    expect(row.linkedAt).toBeNull();
    expect(row.pending === null).toBe(true);
  },
);

localTest(
  'an expired legacy link stays reserved until the owner disconnects after an interrupted switch',
  async ({ owner, other, player, connection }) => {
    const previous = player(owner);
    const next = player(other);
    const original = await previous.connect();
    await previous.update({
      externalUserId: next.externalUserId,
      linkedAt: null,
      linkTokenEnc: encrypt(crypto.randomUUID()),
      updatedAt: new Date(Date.now() - 11 * 60_000),
    });
    expect((await previous.refresh(original.refresh_token)).status).toBe(400);
    expect((await next.approve(other)).status).toBe(409);
    await previous.update({ refreshTokenExpiresAt: new Date(0) });
    expect((await next.approve(other)).status).toBe(409);
    expect((await connection(owner, 'DELETE')).status).toBe(200);
    await next.connect();
  },
);

localTest(
  'legacy Karabast credentials cannot bypass revocation or expiry or reuse a leftover approval',
  async ({ owner, player, connection, submit }) => {
    const p = player(owner);
    const original = await p.connect();
    const leftover = crypto.randomUUID();
    await p.update({ linkedAt: null, linkTokenEnc: encrypt(leftover) });
    expect((await p.confirm(leftover)).status).toBe(400);
    for (const invalid of [
      { refreshTokenExpiresAt: new Date(0) },
      { refreshTokenExpiresAt: new Date(Date.now() + 60_000), revokedAt: new Date() },
    ]) {
      await p.update(invalid);
      expect((await p.refresh(original.refresh_token)).status).toBe(400);
      expect((await submit(p.seat(original.access_token))).status).toBe(401);
      expect((await (await connection(owner)).json()).data.connected).toBe(false);
    }
  },
);
