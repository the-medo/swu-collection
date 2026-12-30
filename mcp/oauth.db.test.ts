import { operationMac } from './owner/client.ts';
import { previewCard } from '../server/db/schema/preview_card.ts';
import { canvas } from '../server/db/schema/canvas.ts';
import { createPreviewCardPayloadTemplate } from '../server/lib/cards/previewCardPayload.ts';
import { newCard } from '../shared/canvas/editing.ts';
import { PDFDocument } from 'pdf-lib';
import { toolSuccess } from './tools/results.ts';
import { createCanvasTools } from './canvases.ts';
import { blankCanvas } from '../shared/types/canvas.ts';
import { afterAll, beforeAll, expect, test, spyOn } from 'bun:test';
import postgres from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import { deck } from '../server/db/schema/deck.ts';
import { deckCard } from '../server/db/schema/deck_card.ts';
import { deckInformation } from '../server/db/schema/deck_information.ts';
import { cardPools, cardPoolCards } from '../server/db/schema/card_pool.ts';
import { cardPoolDeckCards } from '../server/db/schema/card_pool_deck.ts';
import { deckListInput } from './decks.ts';
import { deckFolder, deckFolderDeck, deckFolderShare } from '../server/db/schema/deck_folder.ts';
import { team } from '../server/db/schema/team.ts';
import { teamMember } from '../server/db/schema/team_member.ts';
import { serializeSignedCookie } from 'better-call';
import { Hono } from 'hono';
import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpApp } from './app.ts';
import { createMcpRepository } from './database.ts';
import {
  MCP_AUTH_SCOPES,
  MCP_DECK_SCOPE,
  MCP_DEFAULT_SCOPES,
  MCP_RESOURCE_SCOPES,
  MCP_SCOPE,
} from '../shared/mcp/config.ts';
import type { McpToolName } from './tools/registry.ts';
import { readFile } from 'node:fs/promises';

// Public tool names are a compatibility contract, independent of registration.
const articleToolNames = [
  'get_article_workspace',
  'get_article_authoring_guide',
  'list_articles',
  'get_article',
  'create_article',
  'update_article',
  'edit_article_blocks',
  'list_article_revisions',
  'compare_article_revisions',
  'restore_article_revision',
  'validate_article',
  'publish_article',
  'unpublish_article',
  'preview_article_transfer',
  'transfer_personal_articles',
  'search_article_assets',
  'list_article_templates',
  'get_article_template_meta',
  'prepare_article_template',
  'list_article_tournaments',
  'list_article_images',
  'upload_article_image',
] as const satisfies readonly McpToolName[];

const enabled = process.env.SWUBASE_MCP_DB_TEST === '1';
if (enabled) {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_')) {
    throw new Error('MCP integration tests require an isolated worktree database.');
  }
}

let sql: ReturnType<typeof postgres>;
let database: PostgresJsDatabase;
let authServer: ReturnType<typeof Bun.serve>;
let mcpServer: ReturnType<typeof Bun.serve>;
let issuer: string;
let resource: string;
let cookie: string;
let token: string;
let clientId: string;
let requestedScopes = MCP_SCOPE;
let signingAuth: typeof import('../server/auth/auth.ts').auth;
const userId = `mcp-test-${crypto.randomUUID()}`;
const sessionId = crypto.randomUUID();
const authoredDeckIds: string[] = [];
const foreignUserId = `mcp-foreign-${crypto.randomUUID()}`;
const deckIds = {
  linkShared: crypto.randomUUID(),
  teamShared: crypto.randomUUID(),
  own: crypto.randomUUID(),
  limited: crypto.randomUUID(),
  literal: crypto.randomUUID(),
  huge: crypto.randomUUID(),
  private: crypto.randomUUID(),
  public: crypto.randomUUID(),
  unlisted: crypto.randomUUID(),
};
const folderIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
const teamId = crypto.randomUUID();
const poolIds = [crypto.randomUUID(), crypto.randomUUID()];
const leader = 'qui-gon-jinn--student-of-the-living-force';
const base = 'echo-base';
const oldEnv: Record<string, string | undefined> = {};

async function authRequest(path: string, options: RequestInit = {}) {
  const response = await fetch(`${issuer}${path}`, { ...options, redirect: 'manual' });
  return response;
}
function sessionHeaders() {
  return { Cookie: cookie, Origin: new URL(issuer).origin, 'Content-Type': 'application/json' };
}
async function tokenRequest(body: Record<string, string>) {
  return authRequest('/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
}
async function authorizationQuery(
  withSession: boolean,
  resources = [resource],
  scope = requestedScopes,
) {
  const verifier =
    crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  const challenge = Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  ).toString('base64url');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: 'http://127.0.0.1:8391/callback',
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'fixture-state',
  });
  for (const value of resources) query.append('resource', value);
  const response = await authRequest(`/oauth2/authorize?${query}`, {
    headers: withSession ? { Cookie: cookie } : undefined,
  });
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get('Location')!, issuer);
  return { location, verifier };
}

beforeAll(async () => {
  if (!enabled) return;
  sql = postgres(process.env.DATABASE_URL!, { max: 4 });
  database = drizzle({ client: sql });
  let authFetch: (request: Request) => Response | Promise<Response>;
  let mcpFetch: (request: Request) => Response | Promise<Response>;
  authServer = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: request => authFetch(request) });
  mcpServer = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: request => mcpFetch(request) });
  issuer = `${authServer.url.origin}/api/auth`;
  resource = `${mcpServer.url.origin}/mcp`;
  for (const [key, value] of Object.entries({
    BETTER_AUTH_URL: authServer.url.origin,
    MCP_RESOURCE_URL: resource,
    MCP_OPERATIONS_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    BETTER_AUTH_COOKIE_PREFIX: userId,
  })) {
    oldEnv[key] = process.env[key];
    process.env[key] = value;
  }
  const { auth } = await import('../server/auth/auth.ts');
  signingAuth = auth;
  const { mcpRoute } = await import('../server/routes/mcp.ts');
  const context = await auth.$context;
  const backend = new Hono();
  backend.get('/.well-known/oauth-authorization-server/api/auth', c =>
    oauthProviderAuthServerMetadata(auth)(c.req.raw),
  );
  backend.use('/api/mcp/*', async (c, next) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set('user' as never, current?.user as never);
    return next();
  });
  backend.route('/api/mcp', mcpRoute);
  backend.all('/api/auth/*', c => auth.handler(c.req.raw));
  authFetch = request => backend.fetch(request);
  const mcpApp = createMcpApp(
    { resource, issuer, allowedOrigins: new Set([mcpServer.url.origin, authServer.url.origin]) },
    createMcpRepository(database, resource, 60),
  );
  mcpFetch = request => mcpApp.fetch(request);
  await sql`insert into "user" (id, name, display_name, email, email_verified, currency, role, created_at, updated_at)
    values (${userId}, ${userId}, ${userId}, ${`${userId}@invalid.local`}, false, 'USD', 'user', now(), now())`;
  const sessionToken = crypto.randomUUID();
  await sql`insert into session (id, user_id, token, expires_at, created_at, updated_at)
    values (${sessionId}, ${userId}, ${sessionToken}, now() + interval '1 day', now(), now())`;
  cookie = (
    await serializeSignedCookie(context.authCookies.sessionToken.name, sessionToken, context.secret)
  ).split(';')[0]!;
  const registration = await authRequest('/oauth2/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'SWUBASE test agent',
      scope: MCP_DEFAULT_SCOPES.join(' '),
      redirect_uris: ['http://127.0.0.1:8391/callback'],
      token_endpoint_auth_method: 'none',
      application_type: 'native',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  const registered = await registration.json();
  if (!registration.ok)
    throw new Error(
      `Registration failed: ${registered.error ?? registered.code}: ${registered.error_description ?? registered.message}`,
    );
  expect(registration.status).toBe(201);
  expect(registered.scope.split(' ')).toEqual([...MCP_AUTH_SCOPES]);
  clientId = registered.client_id;
  await sql`insert into "user" (id, name, display_name, email, email_verified, currency, role, created_at, updated_at)
    values (${foreignUserId}, 'Other owner', ${foreignUserId}, ${`${foreignUserId}@invalid.local`}, false, 'USD', 'user', now(), now())`;
  await database.insert(cardPools).values(poolIds.map(id => ({ id, userId, set: 'twi' })));
  await database.insert(deck).values([
    {
      id: deckIds.own,
      userId,
      format: 1,
      name: 'Qui-Gon MCP fixture',
      public: 0,
      leaderCardId1: leader,
      baseCardId: base,
      description: 'My deck plan',
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: deckIds.limited,
      userId,
      format: 3,
      name: 'Limited MCP fixture',
      public: 0,
      leaderCardId1: 'preview-selected-leader',
      baseCardId: base,
      cardPoolId: poolIds[0],
      updatedAt: new Date('2025-01-01T00:00:00Z'),
    },
    {
      id: deckIds.literal,
      userId,
      format: 1,
      name: '%_literal MCP fixture',
      public: 0,
      leaderCardId2: leader,
      baseCardId: base,
      updatedAt: new Date('2024-01-01T00:00:00Z'),
    },
    {
      id: deckIds.huge,
      userId,
      format: 1,
      name: 'Oversized MCP fixture',
      public: 0,
      updatedAt: new Date('2023-01-01T00:00:00Z'),
    },
    ...(['linkShared', 'teamShared'] as const).map(key => ({
      id: deckIds[key],
      userId: foreignUserId,
      format: 1,
      name: 'Shared private MCP fixture',
      public: 0,
    })),
    ...(['private', 'public', 'unlisted'] as const).map((visibility, i) => ({
      id: deckIds[visibility],
      userId: foreignUserId,
      format: 1,
      name: `Foreign ${visibility} MCP fixture`,
      public: i,
    })),
  ]);
  await database.insert(team).values({ id: teamId, name: 'MCP sharing fixture' });
  await database.insert(teamMember).values([
    { teamId, userId: foreignUserId, role: 'owner' },
    { teamId, userId },
  ]);
  await database.insert(deckFolder).values([
    { id: folderIds[0], userId: foreignUserId, name: 'Link share' },
    { id: folderIds[1], userId: foreignUserId, name: 'Team share' },
  ]);
  await database.insert(deckFolder).values({
    id: folderIds[2],
    userId: foreignUserId,
    name: 'Inherited link share',
    parentId: folderIds[0],
  });
  await database.insert(deckFolderShare).values([
    { folderId: folderIds[0]!, userId: foreignUserId, audience: 'link' },
    { folderId: folderIds[1]!, userId: foreignUserId, audience: 'team', teamId },
  ]);
  await database.insert(deckFolderDeck).values([
    { deckId: deckIds.linkShared, folderId: folderIds[2]! },
    { deckId: deckIds.teamShared, folderId: folderIds[1]! },
  ]);
  await database.insert(deckCard).values([
    {
      deckId: deckIds.own,
      cardId: 'coruscant-guard',
      board: 1,
      quantity: 3,
      note: 'PRIVATE CARD NOTE',
    },
    { deckId: deckIds.own, cardId: 'agent-kallus--seeking-the-rebels', board: 2, quantity: 1 },
    {
      deckId: deckIds.own,
      cardId: 'preview-card-not-in-official-catalog',
      board: 3,
      quantity: 2,
    },
    { deckId: deckIds.own, cardId: 'zero-count-card', board: 1, quantity: 0 },
    ...Array.from({ length: 501 }, (_, i) => ({
      deckId: deckIds.huge,
      cardId: `overflow-${i}`,
      board: 1,
      quantity: 1,
    })),
  ]);
  const poolCards = [
    'coruscant-guard',
    'coruscant-guard',
    'agent-kallus--seeking-the-rebels',
    'agent-kallus--seeking-the-rebels',
    'preview-selected-leader',
    base,
    'preview-unit-not-in-official-catalog',
    leader,
    'preview-unselected-base',
  ];
  await database
    .insert(cardPoolCards)
    .values([
      ...poolCards.map((cardId, i) => ({ cardPoolId: poolIds[0]!, cardPoolNumber: i + 1, cardId })),
      { cardPoolId: poolIds[1]!, cardPoolNumber: 1, cardId: 'another-pool-private-card' },
    ]);
  await database.insert(cardPoolDeckCards).values(
    poolCards.map((_, i) => ({
      deckId: deckIds.limited,
      cardPoolNumber: i + 1,
      location:
        i === 2 || i === 8 ? ('pool' as const) : i === 3 ? ('trash' as const) : ('deck' as const),
    })),
  );
}, 20_000);

afterAll(async () => {
  if (!enabled) return;
  try {
    if (authoredDeckIds.length) {
      await database
        .delete(deckInformation)
        .where(inArray(deckInformation.deckId, authoredDeckIds));
      await database.delete(deckCard).where(inArray(deckCard.deckId, authoredDeckIds));
      await database.delete(deck).where(inArray(deck.id, authoredDeckIds));
    }
    await database.delete(deckFolder).where(inArray(deckFolder.id, folderIds));
    await database.delete(teamMember).where(eq(teamMember.teamId, teamId));
    await database.delete(team).where(eq(team.id, teamId));
    await database
      .delete(cardPoolDeckCards)
      .where(inArray(cardPoolDeckCards.deckId, Object.values(deckIds)));
    await database.delete(deckCard).where(inArray(deckCard.deckId, Object.values(deckIds)));
    await database.delete(deck).where(inArray(deck.id, Object.values(deckIds)));
    await database.delete(cardPoolCards).where(inArray(cardPoolCards.cardPoolId, poolIds));
    await database.delete(cardPools).where(inArray(cardPools.id, poolIds));
    await sql`delete from "user" where id = ${foreignUserId}`;
    if (clientId) await sql`delete from oauth_client where client_id = ${clientId}`;
    await sql`delete from "user" where id = ${userId}`;
    await sql`delete from oauth_resource where identifier = ${resource}`;
  } finally {
    await authServer?.stop(true);
    await mcpServer?.stop(true);
    await sql?.end();
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test.skipIf(!enabled)(
  'an older client can still request deck access but needs a new registration for new scopes',
  async () => {
    const oldRequest = [...MCP_DEFAULT_SCOPES, MCP_DECK_SCOPE].join(' ');
    const newRequest = oldRequest + ' decks:history';
    const previous = MCP_AUTH_SCOPES.filter(
      scope =>
        ![
          'tournaments:read',
          'decks:history',
          'collections:write',
          'prices:read',
          'games:read',
          'teams:stats:read',
          'replays:read',
        ].includes(scope),
    );
    try {
      await sql`update oauth_client set scopes = ${sql.array(previous)} where client_id = ${clientId}`;
      const current = await authorizationQuery(true, [resource], oldRequest);
      expect(current.location.pathname).toBe('/mcp/consent');
      const upgrade = await authorizationQuery(true, [resource], newRequest);
      expect(upgrade.location.searchParams.get('error')).toBe('invalid_scope');
      expect(upgrade.location.searchParams.has('code')).toBe(false);
    } finally {
      await sql`update oauth_client set scopes = ${sql.array([...MCP_AUTH_SCOPES])} where client_id = ${clientId}`;
    }
    const fresh = await authorizationQuery(true, [resource], newRequest);
    expect(fresh.location.pathname).toBe('/mcp/consent');
  },
);

test.skipIf(!enabled)(
  'OAuth login, card-only consent, deck permission upgrade, PKCE and refresh work with real auth',
  async () => {
    const metadata = await fetch(
      `${authServer.url.origin}/.well-known/oauth-authorization-server/api/auth`,
    );
    expect((await metadata.json()).issuer).toBe(issuer);
    const anonymous = await fetch(resource, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('WWW-Authenticate')).toContain(
      '/.well-known/oauth-protected-resource/mcp',
    );
    requestedScopes = anonymous.headers.get('WWW-Authenticate')!.match(/\bscope="([^"]+)"/)![1]!;
    expect(requestedScopes.split(' ')).toEqual([...MCP_DEFAULT_SCOPES]);
    const protectedMetadata = await fetch(
      `${mcpServer.url.origin}/.well-known/oauth-protected-resource/mcp`,
    );
    expect(await protectedMetadata.json()).toMatchObject({
      resource,
      authorization_servers: [issuer],
      scopes_supported: [...MCP_RESOURCE_SCOPES],
    });
    expect((await authorizationQuery(false)).location.pathname).toBe('/mcp/login');
    const missingResource = await authorizationQuery(true, []);
    expect(
      (
        await fetch(
          `${authServer.url.origin}/api/mcp/authorization?${new URLSearchParams({ oauth_query: missingResource.location.search.slice(1) })}`,
          { headers: sessionHeaders() },
        )
      ).status,
    ).toBe(400);
    const { location, verifier } = await authorizationQuery(true);
    expect(location.pathname).toBe('/mcp/consent');
    const contextUrl = `${authServer.url.origin}/api/mcp/authorization?${new URLSearchParams({ oauth_query: location.search.slice(1) })}`;
    expect((await fetch(contextUrl)).status).toBe(401);
    const details = await fetch(contextUrl, { headers: sessionHeaders() });
    expect(await details.json()).toMatchObject({
      data: {
        clientId,
        clientName: 'SWUBASE test agent',
        redirectTarget: 'Local application (127.0.0.1)',
      },
    });
    const forged = new URL(location);
    forged.searchParams.set('client_id', 'forged-client');
    expect(
      (
        await fetch(
          `${authServer.url.origin}/api/mcp/authorization?${new URLSearchParams({ oauth_query: forged.search.slice(1) })}`,
          { headers: sessionHeaders() },
        )
      ).status,
    ).toBe(400);
    const denied = await authRequest('/oauth2/consent', {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify({ accept: false, oauth_query: location.search.slice(1) }),
    });
    expect(new URL((await denied.json()).url).searchParams.get('error')).toBe('access_denied');
    const consent = await authRequest('/oauth2/consent', {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify({ accept: true, oauth_query: location.search.slice(1) }),
    });
    expect(consent.status).toBe(200);
    const redirect = new URL((await consent.json()).url);
    expect(redirect.origin).toBe('http://127.0.0.1:8391');
    expect(redirect.searchParams.get('state')).toBe('fixture-state');
    const code = redirect.searchParams.get('code')!;
    const exchange = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:8391/callback',
      code,
      code_verifier: verifier,
      resource,
    });
    expect(exchange.status).toBe(200);
    const tokens = await exchange.json();
    token = tokens.access_token;
    expect(tokens.refresh_token).toBeString();
    const refreshed = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tokens.refresh_token,
      resource,
    });
    if (!refreshed.ok) {
      const failure = await refreshed.json();
      throw new Error(`Refresh failed: ${failure.error}: ${failure.error_description}`);
    }
    expect(refreshed.status).toBe(200);
    token = (await refreshed.json()).access_token;
    const replay = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:8391/callback',
      code,
      code_verifier: verifier,
      resource,
    });
    expect(replay.status).toBe(400);
    const callDeck = (accessToken: string) =>
      fetch(resource, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_deck', arguments: { deckId: deckIds.own } },
        }),
      });
    const stepUp = await callDeck(token);
    expect(stepUp.status).toBe(403);
    expect(stepUp.headers.get('WWW-Authenticate')).toContain('insufficient_scope');
    requestedScopes = stepUp.headers.get('WWW-Authenticate')!.match(/\bscope="([^"]+)"/)![1]!;
    expect(requestedScopes.split(' ')).toEqual([...MCP_DEFAULT_SCOPES, MCP_DECK_SCOPE]);
    const upgraded = await authorizationQuery(true);
    expect(upgraded.location.pathname).toBe('/mcp/consent');
    const approved = await authRequest('/oauth2/consent', {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify({ accept: true, oauth_query: upgraded.location.search.slice(1) }),
    });
    expect(approved.status).toBe(200);
    const callback = new URL((await approved.json()).url);
    const upgradedExchange = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:8391/callback',
      code: callback.searchParams.get('code')!,
      code_verifier: upgraded.verifier,
      resource,
    });
    expect(upgradedExchange.status).toBe(200);
    const upgradedTokens = await upgradedExchange.json();
    expect(upgradedTokens.refresh_token).toBeString();
    const upgradedRefresh = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: upgradedTokens.refresh_token,
      resource,
    });
    expect(upgradedRefresh.status).toBe(200);
    token = (await upgradedRefresh.json()).access_token;
    expect((await callDeck(token)).status).toBe(200);
    await sql`delete from mcp_tool_usage where user_id = ${userId}`;
  },
);

test.skipIf(!enabled)(
  'both MCP protocol eras call all four tools and meter their actual result counts',
  async () => {
    for (const mode of ['legacy', 'auto'] as const) {
      const client = new Client(
        { name: 'integration-test', version: '1.0' },
        { versionNegotiation: { mode } },
      );
      const transport = new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      try {
        await client.connect(transport);
        expect((await client.listTools()).tools.map(tool => tool.name).sort()).toEqual(
          [
            'search_cards',
            'get_cards',
            'list_my_decks',
            'get_deck',
            'get_workspace_guide',
            'get_sync_manifest',
            'read_dataset_page',
            'search_tournament_decks',
            'get_tournament_results',
            'get_meta_breakdown',
            'get_matchup_stats',
            'get_card_popularity',
            'get_card_prices',
            'estimate_deck_cost',
            'list_deck_versions',
            'analyze_deck',
            'compare_decks',
            'preview_deck_edit',
            'save_deck_version',
            'update_deck_version_note',
            'get_collection',
            'resolve_card_printings',
            'create_collection',
            'update_collection',
            'preview_collection_edit',
            'preview_deck_wantlist',
            'apply_collection_edit',
            'get_multi_deck_missing_cards',
            'find_buildable_decks',
            'list_my_games',
            'get_my_game_stats',
            'get_my_deck_stats',
            'list_my_teams',
            'get_team_stats',
            'list_my_replays',
            'get_replay_timeline',
            'analyze_replay',
            'get_my_mcp_access',
            'get_my_mcp_usage',
            'list_my_card_pools',
            'get_card_pool',
            'list_my_collections',
            'get_card_ownership',
            'get_deck_missing_cards',
            'create_deck',
            'duplicate_deck',
            'update_deck',
            'update_deck_cards',
            'export_deck',
            'get_canvas_authoring_guide',
            'select_canvas_objects',
            'preview_canvas_sync',
            'sync_canvas',
            'name_canvas_version',
            'save_canvas_template',
            'list_canvas_templates',
            'prepare_canvas_template',
            'delete_canvas_snapshot',
            'fork_canvas',
            'list_my_canvases',
            'get_canvas',
            'prepare_canvas',
            'create_canvas',
            'preview_canvas_edit',
            'update_canvas',
            'preview_canvas',
            'export_canvas',
            'list_canvas_versions',
            'compare_canvas_versions',
            'restore_canvas_version',
            'list_canvas_backgrounds',
            'get_canvas_share',
            'create_canvas_share',
            'revoke_canvas_share',
            ...articleToolNames,
          ].sort(),
        );
        const result = await client.callTool({
          name: 'search_cards',
          arguments: { query: 'luke', limit: 2 },
        });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject({
          cards: expect.arrayContaining([expect.any(Object), expect.any(Object)]),
        });
        const filtered = await client.callTool({
          name: 'search_cards',
          arguments: {
            aspects: ['Command'],
            keywords: ['Ambush'],
            cardTypes: ['Unit'],
            cost: { max: 5 },
            limit: 2,
          },
        });
        expect(filtered.isError).not.toBe(true);
        expect(filtered.structuredContent).toMatchObject({
          cards: expect.arrayContaining([
            expect.objectContaining({ keywords: expect.arrayContaining(['Ambush']) }),
          ]),
        });
        const details = await client.callTool({
          name: 'get_cards',
          arguments: { cardIds: ['coruscant-guard', 'missing-preview'] },
        });
        expect(details.structuredContent).toMatchObject({
          cards: [expect.objectContaining({ cardId: 'coruscant-guard', text: expect.any(String) })],
          missingCardIds: ['missing-preview'],
        });
        const decks = await client.callTool({
          name: 'list_my_decks',
          arguments: { query: 'Qui-Gon', leaderCardId: leader, baseCardId: base, formatId: 1 },
        });
        expect(decks.structuredContent).toMatchObject({
          total: 1,
          decks: [
            expect.objectContaining({
              deckId: deckIds.own,
              visibility: 'private',
              leaders: [expect.objectContaining({ cardId: leader })],
            }),
          ],
        });
        const saved = await client.callTool({
          name: 'get_deck',
          arguments: { deckId: deckIds.own },
        });
        expect(saved.structuredContent).toMatchObject({
          deckId: deckIds.own,
          boards: {
            main: [expect.objectContaining({ cardId: 'coruscant-guard', quantity: 3 })],
            sideboard: [
              expect.objectContaining({ cardId: 'agent-kallus--seeking-the-rebels', quantity: 1 }),
            ],
            maybeboard: [
              expect.objectContaining({
                cardId: 'preview-card-not-in-official-catalog',
                quantity: 2,
                catalogAvailable: false,
              }),
            ],
          },
          missingCardIds: ['preview-card-not-in-official-catalog'],
        });
        expect(JSON.stringify(saved.structuredContent)).not.toContain('PRIVATE CARD NOTE');
        expect(JSON.stringify(saved.structuredContent)).not.toContain(userId);
        const invalid = await client.callTool({ name: 'search_cards', arguments: { query: ' ' } });
        expect(invalid.isError).toBe(true);
      } finally {
        await client.close();
      }
    }
    const usage = await sql`select * from mcp_tool_usage where user_id = ${userId}`;
    expect(usage).toHaveLength(10);
    for (const row of usage) {
      expect(row.client_id).toBe(clientId);
      expect(row.outcome).toBe('success');
      expect(row.result_count).toBe(row.tool === 'search_cards' ? 2 : 1);
      expect(row.duration_ms).toBeGreaterThanOrEqual(0);
    }
  },
);

test.skipIf(!enabled)(
  'deck tools enforce ownership, visibility, bounded results and card-pool identity',
  async () => {
    const client = new Client({ name: 'deck-test', version: '1.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    try {
      const first = await client.callTool({ name: 'list_my_decks', arguments: { limit: 1 } });
      expect(first.structuredContent).toMatchObject({
        total: 4,
        offset: 0,
        decks: [expect.objectContaining({ deckId: deckIds.own })],
      });
      const second = await client.callTool({
        name: 'list_my_decks',
        arguments: { limit: 1, offset: 1 },
      });
      expect(second.structuredContent).toMatchObject({
        total: 4,
        decks: [expect.objectContaining({ deckId: deckIds.limited })],
      });
      const literal = await client.callTool({
        name: 'list_my_decks',
        arguments: { query: '%_', leaderCardId: leader },
      });
      expect(literal.structuredContent).toMatchObject({
        total: 1,
        decks: [expect.objectContaining({ deckId: deckIds.literal })],
      });
      const spoof = await client.callTool({
        name: 'list_my_decks',
        arguments: { userId: foreignUserId },
      });
      expect(spoof.isError).toBe(true);
      const denied = await client.callTool({
        name: 'get_deck',
        arguments: { deckId: deckIds.private },
      });
      const absent = await client.callTool({
        name: 'get_deck',
        arguments: { deckId: crypto.randomUUID() },
      });
      expect(denied.isError).toBe(true);
      expect(denied).toEqual(absent);
      expect(absent.structuredContent).toMatchObject({
        code: 'not_found',
        status: 404,
        retryable: false,
      });
      for (const visibility of ['public', 'unlisted'] as const) {
        const allowed = await client.callTool({
          name: 'get_deck',
          arguments: { deckId: deckIds[visibility] },
        });
        expect(allowed.isError).not.toBe(true);
        expect(allowed.structuredContent).toMatchObject({
          deckId: deckIds[visibility],
          visibility,
        });
      }
      const limited = await client.callTool({
        name: 'get_deck',
        arguments: { deckId: deckIds.limited },
      });
      expect(limited.structuredContent).toMatchObject({
        kind: 'card_pool',
        boards: {
          main: [
            expect.objectContaining({ cardId: 'coruscant-guard', quantity: 2 }),
            expect.objectContaining({
              cardId: 'preview-unit-not-in-official-catalog',
              quantity: 1,
              catalogAvailable: false,
            }),
          ],
          sideboard: [
            expect.objectContaining({ cardId: 'agent-kallus--seeking-the-rebels', quantity: 2 }),
            expect.objectContaining({
              cardId: 'preview-unselected-base',
              quantity: 1,
              type: null,
              catalogAvailable: false,
            }),
          ],
          maybeboard: [],
        },
        missingCardIds: [
          'preview-selected-leader',
          'preview-unit-not-in-official-catalog',
          'preview-unselected-base',
        ],
      });
      expect(JSON.stringify(limited.structuredContent)).not.toContain('another-pool-private-card');
      const huge = await client.callTool({ name: 'get_deck', arguments: { deckId: deckIds.huge } });
      expect(huge.isError).toBe(true);
      expect(huge.structuredContent).toMatchObject({
        code: 'too_large',
        status: 413,
        retryable: false,
      });
      expect(huge.content).toMatchObject([
        { text: 'This deck exceeds the supported content limit.' },
      ]);
      const failures =
        await sql`select outcome, result_count from mcp_tool_usage where user_id = ${userId} and outcome = 'error'`;
      expect(failures).toHaveLength(3);
      expect(failures.every(row => row.result_count === 0)).toBe(true);
    } finally {
      await client.close();
    }
  },
);

test.skipIf(!enabled)(
  'deck folder link/team access and revocation match the main app without disclosing folder metadata',
  async () => {
    const repository = createMcpRepository(database, resource, 60);
    for (const id of [deckIds.linkShared, deckIds.teamShared]) {
      expect(await repository.getDeck(userId, id)).toMatchObject({ deck: { id, public: 0 } });
    }
    expect(await repository.getDeck(foreignUserId + '-outsider', deckIds.teamShared)).toBeNull();
    await database.delete(deckFolderShare).where(eq(deckFolderShare.folderId, folderIds[0]!));
    await database
      .delete(teamMember)
      .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)));
    try {
      expect(await repository.getDeck(userId, deckIds.linkShared)).toBeNull();
      expect(await repository.getDeck(userId, deckIds.teamShared)).toBeNull();
    } finally {
      await database
        .insert(deckFolderShare)
        .values({ folderId: folderIds[0]!, userId: foreignUserId, audience: 'link' });
      await database.insert(teamMember).values({ teamId, userId });
    }
  },
);

test.skipIf(!enabled)(
  'deck reads require both token scope and live consent while card-only clients keep working',
  async () => {
    const now = Math.floor(Date.now() / 1000);
    const cardsOnly = await signingAuth.api.signJWT({
      body: {
        payload: {
          sub: userId,
          sid: sessionId,
          azp: clientId,
          scope: MCP_SCOPE,
          iss: issuer,
          aud: resource,
          iat: now,
          exp: now + 300,
        },
      },
    });
    const call = (accessToken: string, name: string, args: Record<string, unknown>) =>
      fetch(resource, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
    const before =
      await sql`select count(*)::integer as calls from mcp_tool_usage where user_id = ${userId}`;
    for (const name of ['list_my_decks', 'get_deck']) {
      const denied = await call(
        cardsOnly.token,
        name,
        name === 'get_deck' ? { deckId: deckIds.own } : {},
      );
      expect(denied.status).toBe(403);
      expect(denied.headers.get('WWW-Authenticate')).toContain('insufficient_scope');
      expect(denied.headers.get('WWW-Authenticate')).toContain(MCP_DECK_SCOPE);
      expect(denied.headers.get('WWW-Authenticate')).toContain('offline_access');
    }
    const after =
      await sql`select count(*)::integer as calls from mcp_tool_usage where user_id = ${userId}`;
    expect(after[0]!.calls).toBe(before[0]!.calls);
    expect(
      (await call(cardsOnly.token, 'get_cards', { cardIds: ['coruscant-guard'] })).status,
    ).toBe(200);
    await sql`update oauth_consent set scopes = array['cards:read'] where user_id = ${userId} and client_id = ${clientId}`;
    try {
      expect((await call(token, 'get_deck', { deckId: deckIds.own })).status).toBe(403);
      expect((await call(token, 'search_cards', { query: 'luke' })).status).toBe(200);
    } finally {
      await sql`update oauth_consent set scopes = ${sql.array([...MCP_AUTH_SCOPES])} where user_id = ${userId} and client_id = ${clientId}`;
    }
  },
);

test.skipIf(!enabled)(
  'JWT tampering, foreign origins, restrictions, revocation and expired sessions deny access',
  async () => {
    const post = (accessToken: string, origin?: string) =>
      fetch(resource, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(origin ? { Origin: origin } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    expect((await post(token.slice(0, -8) + 'tampered')).status).toBe(401);
    expect((await post(token, 'https://untrusted.example')).status).toBe(403);
    const now = Math.floor(Date.now() / 1000);
    const valid = {
      sub: userId,
      sid: sessionId,
      azp: clientId,
      scope: MCP_SCOPE,
      iss: issuer,
      aud: resource,
      iat: now,
      exp: now + 300,
    };
    for (const changes of [
      { aud: 'https://other.example/mcp' },
      { iss: 'https://other.example/api/auth' },
      { exp: now - 10 },
      { sub: 'another-user' },
    ]) {
      const signed = await signingAuth.api.signJWT({ body: { payload: { ...valid, ...changes } } });
      expect((await post(signed.token)).status).toBe(401);
    }
    const missingScope = await signingAuth.api.signJWT({
      body: { payload: { ...valid, scope: 'offline_access' } },
    });
    const insufficient = await post(missingScope.token);
    expect(insufficient.status).toBe(403);
    expect(insufficient.headers.get('WWW-Authenticate')).toContain('insufficient_scope');
    await sql`update "user" set banned = true where id = ${userId}`;
    expect((await post(token)).status).toBe(403);
    await sql`update "user" set ban_expires = now() - interval '1 minute' where id = ${userId}`;
    expect((await post(token)).status).toBe(200);
    await sql`update "user" set ban_expires = now() + interval '1 minute' where id = ${userId}`;
    expect((await post(token)).status).toBe(403);
    await sql`update "user" set banned = false, ban_expires = null where id = ${userId}`;
    await sql`update oauth_client set disabled = true where client_id = ${clientId}`;
    expect((await post(token)).status).toBe(401);
    await sql`update oauth_client set disabled = false where client_id = ${clientId}`;
    await sql`update session set expires_at = now() - interval '1 minute' where id = ${sessionId}`;
    const reconnect = await post(token);
    expect(reconnect.status).toBe(401);
    expect(reconnect.headers.get('WWW-Authenticate')).toContain(
      `resource_metadata="${mcpServer.url.origin}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(reconnect.headers.get('WWW-Authenticate')).toContain(
      'scope="' + MCP_DEFAULT_SCOPES.join(' ') + '"',
    );
    expect(reconnect.headers.get('WWW-Authenticate')).toContain('error="invalid_token"');
    await sql`update session set expires_at = now() + interval '1 day' where id = ${sessionId}`;
    await sql`delete from oauth_consent where user_id = ${userId} and client_id = ${clientId}`;
    expect((await post(token)).status).toBe(401);
  },
);

test.skipIf(!enabled)(
  'usage admission enforces one per-user budget across concurrent clients',
  async () => {
    await sql`delete from mcp_tool_usage where user_id = ${userId}`;
    const repository = createMcpRepository(database, resource, 3);
    const admissions = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repository.admit({ userId, clientId: `client-${i}` }, i % 2 ? 'get_cards' : 'search_cards'),
      ),
    );
    expect(admissions.filter(Boolean)).toHaveLength(3);
    expect(
      (
        await sql`select count(*)::integer as calls from mcp_tool_usage where user_id = ${userId}`
      )[0]!.calls,
    ).toBe(3);
  },
);

test.skipIf(!enabled)(
  'the documented database grants allow metering and deny credential access',
  async () => {
    const role = `mcp_test_${crypto.randomUUID().replaceAll('-', '')}`;
    const runtimeSql = postgres(process.env.DATABASE_URL!, { max: 1 });
    let roleCreated = false;
    try {
      await sql`create role ${sql(role)} nologin`;
      roleCreated = true;
      const databaseName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
      const grants = (await readFile(new URL('./deploy/grants.sql', import.meta.url), 'utf8'))
        .replaceAll('swubase_mcp', role)
        .replace(':"DBNAME"', `"${databaseName.replaceAll('"', '""')}"`);
      await sql.unsafe(grants).simple();
      await sql`insert into oauth_consent (id, client_id, user_id, scopes, resources, created_at, updated_at)
      values (${role}, ${clientId}, ${userId}, array['cards:read'], array[${resource}], now() - interval '1 second', now())`;
      await runtimeSql`set role ${runtimeSql(role)}`;
      const repository = createMcpRepository(drizzle({ client: runtimeSql }), resource, 60);
      const now = Math.floor(Date.now() / 1000);
      expect(
        await repository.authorize({
          sub: userId,
          azp: clientId,
          sid: sessionId,
          scope: MCP_SCOPE,
          iat: now,
          exp: now + 300,
        }),
      ).toEqual({ userId, clientId, scopes: [MCP_SCOPE] });
      const canvasTools = createCanvasTools(repository.canvases!);
      const getCanvas = canvasTools.find(t => t.name === 'get_canvas')!;
      const prepareCanvas = canvasTools.find(t => t.name === 'prepare_canvas')!;
      const createCanvas = canvasTools.find(t => t.name === 'create_canvas')!;
      const previewCanvas = canvasTools.find(t => t.name === 'preview_canvas_edit')!;
      const updateCanvas = canvasTools.find(t => t.name === 'update_canvas')!;
      const ctx = {
        actor: { userId, clientId, scopes: [...MCP_RESOURCE_SCOPES] },
        websiteOrigin: 'https://example.invalid',
      };
      const draft = blankCanvas();
      const firstPage = draft.document.pages[0];
      const headline = firstPage.objects[0];
      headline.locked = true;
      firstPage.background.grain = false;
      const request = { requestId: crypto.randomUUID(), draft };
      const prepared = await prepareCanvas.execute(
        prepareCanvas.inputSchema.parse({ deckId: deckIds.own, template: 'sideboard' }),
        ctx,
      );
      expect(prepared.draft.document.pages[0].groups.map(g => g.header)).toEqual(['In', 'Out']);
      const roundTrip = createCanvas.inputSchema.parse({
        ...prepared,
        requestId: crypto.randomUUID(),
      });
      const source = await createCanvas.execute(roundTrip, ctx);
      expect(source.revision).toBe(0);
      const made = await createCanvas.execute(request, ctx);
      expect(await createCanvas.execute(request, ctx)).toEqual(made);
      expect(await getCanvas.execute({ canvasId: made.canvasId }, ctx)).toMatchObject({
        revision: 0,
      });
      await expect(
        getCanvas.execute(
          { canvasId: made.canvasId },
          { ...ctx, actor: { ...ctx.actor, userId: foreignUserId } },
        ),
      ).rejects.toMatchObject({ status: 404 });
      const patch = {
        canvasId: made.canvasId,
        expectedRevision: 0,
        requestId: crypto.randomUUID(),
        operations: [{ op: 'title' as const, title: 'Edited' }],
      };
      expect(await previewCanvas.execute(patch, ctx)).toMatchObject({ draft: { title: 'Edited' } });
      expect(await getCanvas.execute({ canvasId: made.canvasId }, ctx)).toMatchObject({
        revision: 0,
      });
      const edited = await updateCanvas.execute(patch, ctx);
      expect(edited.revision).toBe(1);
      expect(await updateCanvas.execute(patch, ctx)).toEqual(edited);
      expect(
        await sql`select revision from canvas_version where canvas_id = ${made.canvasId}`,
      ).toMatchObject([{ revision: 0 }]);
      await expect(
        runtimeSql`delete from canvas_version where false`.execute(),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        updateCanvas.execute({ ...patch, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        updateCanvas.execute(
          {
            ...patch,
            expectedRevision: 1,
            requestId: crypto.randomUUID(),
            operations: [...patch.operations, { op: 'removePage', pageId: crypto.randomUUID() }],
          },
          ctx,
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(await getCanvas.execute({ canvasId: made.canvasId }, ctx)).toMatchObject({
        revision: 1,
      });
      await expect(
        updateCanvas.execute(
          {
            ...patch,
            expectedRevision: 1,
            requestId: crypto.randomUUID(),
            operations: [
              {
                op: 'putObject',
                pageId: firstPage.id,
                object: { ...headline, locked: false },
              },
            ],
          },
          ctx,
        ),
      ).rejects.toThrow('Unlock');
      expect(await getCanvas.execute({ canvasId: made.canvasId }, ctx)).toMatchObject({
        revision: 1,
      });
      await expect(
        prepareCanvas.execute(prepareCanvas.inputSchema.parse({ deckId: deckIds.private }), ctx),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        (await prepareCanvas.execute(prepareCanvas.inputSchema.parse({ template: 'combo' }), ctx))
          .draft.title,
      ).toBe('Combo explanation');
      const share = canvasTools.find(t => t.name === 'create_canvas_share')!;
      const unshare = canvasTools.find(t => t.name === 'revoke_canvas_share')!;
      const sharing = canvasTools.find(t => t.name === 'get_canvas_share')!;
      const restore = canvasTools.find(t => t.name === 'restore_canvas_version')!;
      const versions = canvasTools.find(t => t.name === 'list_canvas_versions')!;
      const diff = canvasTools.find(t => t.name === 'compare_canvas_versions')!;
      const preview = canvasTools.find(t => t.name === 'preview_canvas')!;
      const download = canvasTools.find(t => t.name === 'export_canvas')!;
      const backgrounds = canvasTools.find(t => t.name === 'list_canvas_backgrounds')!;
      const own = { canvasId: made.canvasId };
      const foreign = { ...ctx, actor: { ...ctx.actor, userId: foreignUserId } };
      expect((await versions.execute(own, ctx)).items.map(item => item.revision)).toEqual([1, 0]);
      expect(await diff.execute({ ...own, fromRevision: 0 }, ctx)).toMatchObject({
        titleChanged: true,
        toRevision: 1,
      });
      expect((await getCanvas.execute({ ...own, revision: 0 }, ctx)).draft.title).toBe(draft.title);
      await expect(versions.execute(own, foreign)).rejects.toMatchObject({ status: 404 });
      const nameVersion = canvasTools.find(t => t.name === 'name_canvas_version')!;
      const fork = canvasTools.find(t => t.name === 'fork_canvas')!;
      const saveTemplate = canvasTools.find(t => t.name === 'save_canvas_template')!;
      const templates = canvasTools.find(t => t.name === 'list_canvas_templates')!;
      const applyTemplate = canvasTools.find(t => t.name === 'prepare_canvas_template')!;
      const removeSnapshot = canvasTools.find(t => t.name === 'delete_canvas_snapshot')!;
      const select = canvasTools.find(t => t.name === 'select_canvas_objects')!;
      const syncPreview = canvasTools.find(t => t.name === 'preview_canvas_sync')!;
      const sync = canvasTools.find(t => t.name === 'sync_canvas')!;
      const named = { ...own, revision: 0, requestId: crypto.randomUUID(), name: 'Before edits' };
      const savedVersion = await nameVersion.execute(named, ctx);
      expect(await nameVersion.execute(named, ctx)).toEqual(savedVersion);
      expect((await versions.execute(own, ctx)).items[1]).toMatchObject({ name: named.name });
      await expect(nameVersion.execute(named, foreign)).rejects.toMatchObject({ status: 404 });
      const comparison = toolSuccess(
        await diff.execute({ ...own, fromRevision: 0, visual: { scope: 'page' } }, ctx),
      );
      expect(comparison.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
      expect(comparison.structuredContent).toMatchObject({ review: [{ pageId: firstPage.id }] });
      const branch = await fork.execute(
        { ...own, revision: 0, requestId: crypto.randomUUID(), title: 'Private fork' },
        ctx,
      );
      const branched = await getCanvas.execute({ canvasId: branch.canvasId }, ctx);
      expect(branched.draft.document.pages[0].id).not.toBe(firstPage.id);
      expect(branched.share).toBeNull();
      const pinned = await nameVersion.execute(
        { ...named, canvasId: branch.canvasId, requestId: crypto.randomUUID() },
        ctx,
      );
      await sql`update canvas set revision=1 where id=${branch.canvasId}`;
      await sql`delete from canvas_version where canvas_id=${branch.canvasId}`;
      expect(
        (await getCanvas.execute({ canvasId: branch.canvasId, revision: 0 }, ctx)).draft.title,
      ).toBe('Private fork');
      await removeSnapshot.execute(
        { snapshotId: pinned.snapshotId, requestId: crypto.randomUUID() },
        ctx,
      );
      await expect(
        getCanvas.execute({ canvasId: branch.canvasId, revision: 0 }, ctx),
      ).rejects.toMatchObject({ status: 404 });
      const imported = await prepareCanvas.execute(
        prepareCanvas.inputSchema.parse({ deckId: deckIds.own }),
        ctx,
      );
      const importedPage = imported.draft.document.pages[0];
      const guard = importedPage.objects.find(
        o => o.kind === 'card' && o.cardId === 'coruscant-guard',
      );
      if (guard?.kind !== 'card') throw Error('Missing fixture');
      guard.x = 714;
      guard.amount = 1;
      const importedCanvas = await createCanvas.execute(
        { ...imported, requestId: crypto.randomUUID() },
        ctx,
      );
      const linked = {
        canvasId: importedCanvas.canvasId,
        expectedRevision: 0,
        source: { deckId: deckIds.own, pageId: importedPage.id },
      };
      const matches = await select.execute(
        { canvasId: linked.canvasId, select: { group: 'main deck', kind: 'card' } },
        ctx,
      );
      expect(matches.pages[0].ids).toEqual([guard.id]);
      expect(syncPreview.requiredScopes(linked)).toContain('decks:read');
      expect(
        syncPreview.requiredScopes({
          ...linked,
          source: { poolId: poolIds[0], pageId: firstPage.id },
        }),
      ).toContain('card-pools:read');
      const unlinked = {
        ...own,
        expectedRevision: 1,
        source: { deckId: deckIds.own, pageId: firstPage.id },
      };
      await expect(syncPreview.execute(unlinked, ctx)).rejects.toThrow(
        'Sync requires a page linked',
      );
      const mappedSource = {
        ...linked.source,
        slots: [{ groupId: importedPage.groups[0].id, section: importedPage.groups[0].header }],
      };
      expect(syncPreview.inputSchema.safeParse({ ...linked, source: mappedSource }).success).toBe(
        false,
      );
      const plan = await syncPreview.execute(linked, ctx);
      expect(plan.changes.counts).toEqual([
        { id: guard.id, cardId: guard.cardId, before: 1, after: 3 },
      ]);
      expect(plan.draft.document.pages[0].objects.find(o => o.id === guard.id)).toMatchObject({
        x: 714,
        amount: 3,
      });
      const accept = { ...linked, syncKey: plan.syncKey, requestId: crypto.randomUUID() };
      expect(sync.inputSchema.safeParse({ ...accept, source: mappedSource }).success).toBe(false);
      await expect(
        sync.execute({ ...unlinked, syncKey: plan.syncKey, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toThrow('Sync requires a page linked');
      try {
        await sql`update deck_card set quantity=2 where deck_id=${deckIds.own} and card_id='coruscant-guard'`;
        await expect(sync.execute(accept, ctx)).rejects.toMatchObject({ status: 409 });
      } finally {
        await sql`update deck_card set quantity=3 where deck_id=${deckIds.own} and card_id='coruscant-guard'`;
      }
      expect((await sync.execute(accept, ctx)).revision).toBe(1);
      expect((await sync.execute(accept, ctx)).revision).toBe(1);
      expect((await getCanvas.execute({ canvasId: linked.canvasId }, ctx)).draft).toEqual(
        plan.draft,
      );
      const template = await saveTemplate.execute(
        { ...named, requestId: crypto.randomUUID(), canvasId: linked.canvasId },
        ctx,
      );
      expect((await templates.execute({}, ctx)).items[0].snapshotId).toBe(template.snapshotId);
      expect((await templates.execute({}, foreign)).items).toHaveLength(0);
      const refill = {
        snapshotId: template.snapshotId,
        source: linked.source,
        text: [{ id: importedPage.objects[0].id, text: 'New heading' }],
      };
      await expect(applyTemplate.execute(refill, foreign)).rejects.toMatchObject({ status: 404 });
      const reused = await applyTemplate.execute(refill, ctx);
      expect(reused.draft.document.pages[0].objects[0]).toMatchObject({ text: 'New heading' });
      expect(
        reused.draft.document.pages[0].objects.find(
          o => o.kind === 'card' && o.cardId === guard.cardId,
        ),
      ).toMatchObject({ amount: 3, x: 714 });
      const replaced = await applyTemplate.execute(
        applyTemplate.inputSchema.parse({
          ...refill,
          source: { ...mappedSource, deckId: deckIds.literal },
          text: [{ id: importedPage.groups[1].id, text: 'Renamed main deck' }],
        }),
        ctx,
      );
      expect(replaced.omittedText).toEqual([importedPage.groups[1].id]);
      const refreshed = replaced.draft.document.pages[0];
      expect(replaced.changes?.removed.some(o => o.cardId === guard.cardId)).toBe(true);
      expect(refreshed.source?.id).toBe(deckIds.literal);
      expect(refreshed.objects.filter(o => o.kind === 'card').map(o => o.cardId)).toEqual([
        leader,
        base,
      ]);
      expect(refreshed.background).toEqual(importedPage.background);
      await removeSnapshot.execute(
        { snapshotId: template.snapshotId, requestId: crypto.randomUUID() },
        ctx,
      );
      await expect(applyTemplate.execute(refill, ctx)).rejects.toMatchObject({ status: 404 });
      const previewed = toolSuccess(await preview.execute({ ...own, scope: 'page' }, ctx));
      expect(previewed.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
      expect(previewed.structuredContent.size).toEqual({ width: 1280, height: 720 });
      const poor = blankCanvas();
      poor.document.pages[0].background = { grain: false, color: '#ffffff', aspects: [] };
      const review = await preview.execute({ draft: poor, scope: 'page' }, ctx);
      expect(review.pages[0].issues.some(i => i.code === 'contrast')).toBe(true);
      const sourcePage = prepared.draft.document.pages[0];
      const operation = {
        op: 'copyFromCanvas' as const,
        pageId: firstPage.id,
        ids: sourcePage.groups[0].members,
        sourcePageId: sourcePage.id,
        sourceCanvasId: source.canvasId,
        sourceRevision: 0,
      };
      const copying = { ...own, expectedRevision: 1, operations: [operation] };
      const copied = await previewCanvas.execute(copying, ctx);
      expect(copied.draft.document.pages[0].groups[0].members).toHaveLength(operation.ids.length);
      await expect(
        previewCanvas.execute(
          { ...copying, operations: [{ ...operation, sourceRevision: 1 }] },
          ctx,
        ),
      ).rejects.toMatchObject({ status: 409 });
      const foreignCanvas = await createCanvas.execute(
        { ...request, requestId: crypto.randomUUID() },
        foreign,
      );
      await expect(
        previewCanvas.execute(
          { ...copying, operations: [{ ...operation, sourceCanvasId: foreignCanvas.canvasId }] },
          ctx,
        ),
      ).rejects.toMatchObject({ status: 404 });
      const publishing = {
        ...own,
        expectedRevision: 1,
        scope: 'page' as const,
        mode: 'live' as const,
        requestId: crypto.randomUUID(),
      };
      expect(share.requiredScopes(publishing)).toContain('canvases:publish');
      await expect(share.execute(publishing, foreign)).rejects.toMatchObject({ status: 404 });
      const live = await share.execute(publishing, ctx);
      expect(await share.execute(publishing, ctx)).toEqual(live);
      expect(live.share?.url).toContain('/canvas/view#');
      expect((await sharing.execute(own, ctx)).share?.url).toEqual(live.share?.url);
      expect(JSON.stringify(await getCanvas.execute(own, ctx))).not.toContain('view#');
      expect(
        JSON.stringify(
          await sql`select result from mcp_mutation where request_id=${publishing.requestId}`,
        ),
      ).not.toContain(live.share!.url!.split('#')[1]);
      const [old] = await sql`select image from canvas_share where canvas_id=${made.canvasId}`;
      const unlocked = {
        ...own,
        expectedRevision: 1,
        requestId: crypto.randomUUID(),
        operations: [
          { op: 'unlock' as const, pageId: firstPage.id, ids: [headline.id] },
          {
            op: 'setText' as const,
            pageId: firstPage.id,
            ids: [headline.id],
            text: 'Visible change',
          },
        ],
      };
      await expect(updateCanvas.execute(unlocked, ctx)).rejects.toMatchObject({ status: 409 });
      const publish = { publishLive: true, expectedShareId: live.shareId };
      expect(updateCanvas.requiredScopes({ ...unlocked, ...publish })).toContain(
        'canvases:publish',
      );
      await expect(
        updateCanvas.execute({ ...unlocked, ...publish, expectedShareId: '0'.repeat(64) }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      const renderedEdit = toolSuccess(
        await previewCanvas.execute({ ...unlocked, render: { scope: 'page' } }, ctx),
      );
      expect(renderedEdit.content[1]?.type).toBe('image');
      const brokenImage = crypto.randomUUID();
      await sql`insert into user_file(id,user_id,file_name,image_key,thumbnail_key,original_byte_size,byte_size,thumbnail_byte_size,width,height) values(${brokenImage},${userId},'test.png','invalid','thumb',1,1,1,1920,1080)`;
      await expect(
        updateCanvas.execute(
          {
            ...unlocked,
            ...publish,
            operations: [
              {
                op: 'background',
                pageId: firstPage.id,
                allPages: true,
                background: { grain: false, aspects: [], imageId: brokenImage },
              },
            ],
          },
          ctx,
        ),
      ).rejects.toThrow('background is unavailable');
      expect((await getCanvas.execute(own, ctx)).revision).toBe(1);
      expect((await sharing.execute(own, ctx)).share?.liveRevision).toBe(1);
      const saved = await updateCanvas.execute({ ...unlocked, ...publish }, ctx);
      expect(saved).toMatchObject({ revision: 2, publishedLive: true });
      expect((await sharing.execute(own, ctx)).share).toMatchObject({
        url: live.share?.url,
        liveRevision: 2,
      });
      const [changed] = await sql`select image from canvas_share where canvas_id=${made.canvasId}`;
      expect(changed.image.equals(old.image)).toBe(false);
      const reset = {
        ...own,
        ...publish,
        expectedRevision: 2,
        requestId: crypto.randomUUID(),
        restoreRevision: 0,
      };
      expect((await restore.execute(reset, ctx)).revision).toBe(3);
      expect((await getCanvas.execute(own, ctx)).draft).toEqual(draft);
      const revoke = {
        ...own,
        shareId: live.shareId,
        requestId: crypto.randomUUID(),
      };
      expect((await unshare.execute(revoke, ctx)).revoked).toBe(true);
      expect((await unshare.execute(revoke, ctx)).revoked).toBe(true);
      expect((await sharing.execute(own, ctx)).share).toBeNull();
      const slides = {
        ...own,
        expectedRevision: 3,
        requestId: crypto.randomUUID(),
        operations: [
          { op: 'type' as const, type: 'presentation' as const },
          { op: 'duplicatePage' as const, pageId: firstPage.id },
        ],
      };
      const proposed = await previewCanvas.execute(slides, ctx);
      await updateCanvas.execute(slides, ctx);
      expect((await getCanvas.execute(own, ctx)).draft).toEqual(proposed.draft);
      const pdf = toolSuccess(
        await download.execute({ ...own, scope: 'presentation', format: 'pdf' }, ctx),
      ).content[1];
      if (pdf?.type !== 'resource') throw Error('Missing PDF');
      expect(
        (await PDFDocument.load(Buffer.from(pdf.resource.blob, 'base64'))).getPageCount(),
      ).toBe(2);
      const fixed = await share.execute(
        {
          ...publishing,
          expectedRevision: 4,
          scope: 'presentation',
          mode: 'fixed',
          requestId: crypto.randomUUID(),
        },
        ctx,
      );
      expect(fixed.share?.slideCount).toBe(2);
      expect((await share.execute(publishing, ctx)).share).toBeNull();
      await expect(
        unshare.execute({ ...revoke, requestId: crypto.randomUUID() }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      const imageId = crypto.randomUUID();
      await sql`insert into user_file(id,user_id,file_name,image_key,thumbnail_key,original_byte_size,byte_size,thumbnail_byte_size,width,height) values(${imageId},${userId},'test.png','test','thumb',1,1,1,1920,1080)`;
      expect(
        (await backgrounds.execute({ limit: 50, offset: 0 }, ctx)).items.some(
          item => item.imageId === imageId,
        ),
      ).toBe(true);
      const background = {
        ...own,
        expectedRevision: 4,
        requestId: crypto.randomUUID(),
        operations: [
          {
            op: 'background' as const,
            pageId: firstPage.id,
            allPages: true,
            background: { grain: false, aspects: [], imageId },
          },
        ],
      };
      expect(updateCanvas.requiredScopes(background)).toContain('images:read');
      await expect(
        updateCanvas.execute(
          {
            ...background,
            operations: [
              {
                ...background.operations[0],
                background: {
                  ...background.operations[0].background,
                  imageId: crypto.randomUUID(),
                },
              },
            ],
          },
          ctx,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await updateCanvas.execute(background, ctx);
      expect(
        (await getCanvas.execute(own, ctx)).draft.document.pages.every(
          page => page.background.imageId === imageId,
        ),
      ).toBe(true);
      expect((await sharing.execute(own, ctx)).share).toEqual(fixed.share);
      await unshare.execute(
        { ...revoke, requestId: crypto.randomUUID(), shareId: fixed.shareId },
        ctx,
      );
      // A revision can outlive both a preview printing and a background.
      const historic = blankCanvas();
      const oldPage = historic.document.pages[0];
      oldPage.background.imageId = crypto.randomUUID();
      const previewId = 'canvas-preview-' + crypto.randomUUID();
      const payload = { ...createPreviewCardPayloadTemplate(), cardId: previewId };
      const card = newCard(oldPage, previewId, Object.keys(payload.variants)[0], {});
      oldPage.objects.push(card);
      try {
        await database.insert(previewCard).values({
          cardId: previewId,
          status: 'migrated',
          officialCardId: 'ahsoka-tano--snips',
          payload,
        });
        const [historicRow] = await database
          .insert(canvas)
          .values({ userId, ...historic })
          .returning({ id: canvas.id });
        await database
          .update(canvas)
          .set({ document: blankCanvas().document, revision: 1 })
          .where(eq(canvas.id, historicRow.id));
        const recovered = await restore.execute(
          {
            canvasId: historicRow.id,
            expectedRevision: 1,
            restoreRevision: 0,
            requestId: crypto.randomUUID(),
          },
          ctx,
        );
        expect(recovered).toMatchObject({ revision: 2, missingBackgrounds: 1 });
        const restoredPage = (await getCanvas.execute({ canvasId: historicRow.id }, ctx)).draft
          .document.pages[0];
        expect(restoredPage.background.imageId).toBeUndefined();
        expect(restoredPage.objects[1]).toMatchObject({
          id: card.id,
          cardId: 'ahsoka-tano--snips',
        });
      } finally {
        await sql`delete from preview_card where card_id=${previewId}`;
      }
      await expect(runtimeSql`select image from canvas_share`.execute()).rejects.toMatchObject({
        code: '42501',
      });
      await expect(runtimeSql`select token from canvas_share`.execute()).rejects.toMatchObject({
        code: '42501',
      });
      const listed = await repository.listDecks(userId, deckListInput.parse({}));
      expect(listed.decks).toHaveLength(4);
      expect(await repository.getDeck(userId, deckIds.own)).toMatchObject({
        deck: { id: deckIds.own },
      });
      expect(await repository.getDeck(userId, deckIds.limited)).toMatchObject({
        deck: { id: deckIds.limited },
      });
      expect(await repository.getDeck(userId, deckIds.private)).toBeNull();
      expect(await repository.getDeck(userId, deckIds.linkShared)).toMatchObject({
        deck: { id: deckIds.linkShared },
      });
      expect(await repository.getDeck(userId, deckIds.teamShared)).toMatchObject({
        deck: { id: deckIds.teamShared },
      });
      await repository.health();
      const id = await repository.admit({ userId, clientId }, 'get_cards');
      expect(id).toBeString();
      await repository.finish(id!, 'success', 1, 2);
      for (const query of [
        'select token from session',
        'select email from "user"',
        'select client_secret from oauth_client',
        'select private_key from jwks',
        'select note from deck_card',
        'select name from deck_folder',
        'select role from team_member',
        "update deck set user_id = 'unauthorized' where false",
        'delete from deck where false',
        'select note from deck_version_card where false',
        'select note from game_result where false',
        'select payload from karabast_recording where false',
        'select * from play.journal_history where false',
        "update deck_card set note = 'unauthorized' where false",
        "update card_pool_deck_cards set location = 'trash' where false",
      ]) {
        await expect(runtimeSql.unsafe(query).execute()).rejects.toMatchObject({ code: '42501' });
      }
    } finally {
      await runtimeSql`reset role`;
      await runtimeSql.end();
      if (roleCreated) {
        await sql`drop owned by ${sql(role)}`;
        await sql`drop role ${sql(role)}`;
      }
    }
  },
  30000,
);

test.skipIf(!enabled)(
  'article protocol separates draft/publication consent and honors live revocation',
  async () => {
    await sql`update oauth_consent set scopes = ${sql.array([...MCP_AUTH_SCOPES])} where user_id = ${userId} and client_id = ${clientId}`;
    await sql`delete from mcp_tool_usage where user_id = ${userId}`;
    const signed = async (scopes: string[]) => {
      const now = Math.floor(Date.now() / 1000);
      return (
        await signingAuth.api.signJWT({
          body: {
            payload: {
              sub: userId,
              sid: sessionId,
              azp: clientId,
              scope: [MCP_SCOPE, ...scopes].join(' '),
              iss: issuer,
              aud: resource,
              iat: now,
              exp: now + 300,
            },
          },
        })
      ).token;
    };
    const rawCall = (accessToken: string, name: string, args: Record<string, unknown> = {}) =>
      fetch(resource, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
    const cards = await signed([]),
      writer = await signed(['articles:read', 'articles:write']),
      publisher = await signed(['articles:read', 'articles:publish']);
    for (const name of articleToolNames) {
      const denied = await rawCall(cards, name);
      expect(denied.status).toBe(403);
      expect(denied.headers.get('WWW-Authenticate')).toContain('offline_access');
    }
    for (const [name, args, scopes] of [
      [
        'prepare_article_template',
        { template: 'tournament-report', deckId: deckIds.own },
        ['melee:read', 'decks:read'],
      ],
      ['search_article_assets', { kind: 'deck', includeMine: true }, ['decks:read']],
    ] as const) {
      const denied = await rawCall(writer, name, args);
      expect(denied.status).toBe(403);
      for (const scope of scopes) expect(denied.headers.get('WWW-Authenticate')).toContain(scope);
    }
    const canvasReader = await signed(['canvases:read']);
    expect(
      (await rawCall(canvasReader, 'create_canvas_share')).headers.get('WWW-Authenticate'),
    ).toContain('canvases:publish');
    expect(
      (await rawCall(canvasReader, 'list_canvas_backgrounds')).headers.get('WWW-Authenticate'),
    ).toContain('images:read');
    expect((await rawCall(cards, 'list_my_canvases')).status).toBe(403);
    expect(
      (await rawCall(canvasReader, 'create_canvas')).headers.get('WWW-Authenticate'),
    ).toContain('canvases:write');
    expect(
      (await rawCall(canvasReader, 'prepare_canvas', { deckId: deckIds.own })).headers.get(
        'WWW-Authenticate',
      ),
    ).toContain('decks:read');
    expect(
      (await rawCall(canvasReader, 'prepare_canvas', { poolId: poolIds[0] })).headers.get(
        'WWW-Authenticate',
      ),
    ).toContain('card-pools:read');
    const canvasClient = new Client({ name: 'canvas-reader', version: '1.0' });
    await canvasClient.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${canvasReader}` } },
      }),
    );
    try {
      const draft = blankCanvas();
      draft.document.pages[0].background.grain = false;
      const preview = await canvasClient.callTool({ name: 'preview_canvas', arguments: { draft } });
      expect(preview).toMatchObject({
        content: [
          { type: 'text' },
          { type: 'image', mimeType: 'image/jpeg', data: expect.stringMatching(/^\/9j\//) },
        ],
      });
    } finally {
      await canvasClient.close();
    }
    const usageToken = await signed(['usage:read']);
    const deniedUsage = await rawCall(cards, 'get_my_mcp_usage');
    expect(deniedUsage.status).toBe(403);
    expect(deniedUsage.headers.get('WWW-Authenticate')).toContain('usage:read');
    const accessClient = new Client({ name: 'account-reader', version: '1.0' });
    await accessClient.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${usageToken}` } },
      }),
    );
    try {
      const access = await accessClient.callTool({ name: 'get_my_mcp_access', arguments: {} });
      expect(access.structuredContent).toMatchObject({
        clientId,
        permissions: expect.arrayContaining([
          { scope: 'usage:read', description: expect.any(String), granted: true },
          { scope: 'decks:write', description: expect.any(String), granted: false },
        ]),
        rateLimit: { sharedAcrossClients: true },
      });
      expect(
        (await accessClient.callTool({ name: 'get_my_mcp_usage', arguments: {} }))
          .structuredContent,
      ).toMatchObject({
        clients: 'current',
        totals: { calls: expect.any(Number), unfinishedCalls: 1 },
      });
      expect(
        (
          await accessClient.callTool({
            name: 'get_my_mcp_usage',
            arguments: { userId: foreignUserId },
          })
        ).isError,
      ).toBe(true);
    } finally {
      await accessClient.close();
    }
    expect((await rawCall(cards, 'get_my_mcp_access')).status).toBe(200);
    const poolToken = await signed(['card-pools:read']);
    for (const name of ['list_my_card_pools', 'get_card_pool']) {
      const denied = await rawCall(cards, name);
      expect(denied.status).toBe(403);
      expect(denied.headers.get('WWW-Authenticate')).toContain('card-pools:read');
    }
    expect((await rawCall(poolToken, 'list_my_card_pools')).status).toBe(200);
    const poolClient = new Client({ name: 'pool-reader', version: '1.0' });
    await poolClient.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${poolToken}` } },
      }),
    );
    try {
      expect(
        (await poolClient.callTool({ name: 'get_card_pool', arguments: { poolId: poolIds[0] } }))
          .structuredContent,
      ).toMatchObject({
        pool: { poolId: poolIds[0] },
        totalPhysicalCards: expect.any(Number),
        cards: expect.arrayContaining([
          expect.objectContaining({ cardPoolNumbers: expect.any(Array) }),
        ]),
      });
    } finally {
      await poolClient.close();
    }
    const collectionToken = await signed(['collections:read']);
    const collectionDenied = await rawCall(writer, 'list_my_collections');
    expect(collectionDenied.status).toBe(403);
    expect(collectionDenied.headers.get('WWW-Authenticate')).toContain('collections:read');
    expect((await rawCall(collectionToken, 'list_my_collections')).status).toBe(200);
    const deckDenied = await rawCall(collectionToken, 'get_deck_missing_cards', {
      deckId: deckIds.own,
    });
    expect(deckDenied.status).toBe(403);
    expect(deckDenied.headers.get('WWW-Authenticate')).toContain('decks:read');
    const deckWriter = await signed(['decks:read', 'decks:write']);
    const deckReader = await signed(['decks:read']);
    const deniedCreate = await rawCall(deckReader, 'create_deck', {});
    expect(deniedCreate.status).toBe(403);
    expect(deniedCreate.headers.get('WWW-Authenticate')).toContain('decks:write');
    const deckClient = new Client({ name: 'deck-author', version: '1.0' });
    await deckClient.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${deckWriter}` } },
      }),
    );
    try {
      const args = {
        requestId: crypto.randomUUID(),
        name: 'Protocol deck',
        formatId: 1,
        cards: [{ cardId: 'coruscant-guard', board: 'main', quantity: 2 }],
      };
      const made = await deckClient.callTool({ name: 'create_deck', arguments: args });
      expect(made.isError).not.toBe(true);
      const data = made.structuredContent as { deckId: string; revision: string };
      authoredDeckIds.push(data.deckId);
      expect(
        (await deckClient.callTool({ name: 'create_deck', arguments: args })).structuredContent,
      ).toEqual(made.structuredContent);
      const read = await deckClient.callTool({
        name: 'get_deck',
        arguments: { deckId: data.deckId },
      });
      expect(read.structuredContent).toMatchObject({
        revision: data.revision,
        visibility: 'private',
      });
      const edited = await deckClient.callTool({
        name: 'update_deck_cards',
        arguments: {
          requestId: crypto.randomUUID(),
          deckId: data.deckId,
          expectedRevision: data.revision,
          cards: [{ cardId: 'coruscant-guard', board: 'main', quantity: 3 }],
        },
      });
      expect(edited).toMatchObject({
        structuredContent: {
          changedCards: [{ cardId: 'coruscant-guard', board: 1, before: 2, after: 3 }],
        },
      });
      const exported = await deckClient.callTool({
        name: 'export_deck',
        arguments: { deckId: data.deckId },
      });
      expect(exported).toMatchObject({
        structuredContent: {
          maybeboardIncluded: true,
          data: { cards: [{ cardId: 'coruscant-guard', board: 'main', quantity: 3 }] },
        },
      });
      const spoofed = await deckClient.callTool({
        name: 'create_deck',
        arguments: { ...args, requestId: crypto.randomUUID(), userId: foreignUserId },
      });
      expect(spoofed.isError).toBe(true);
    } finally {
      await deckClient.close();
    }
    const client = new Client({ name: 'article-author', version: '1.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${writer}` } },
      }),
    );
    try {
      const guide = await client.callTool({ name: 'get_article_authoring_guide', arguments: {} });
      expect(guide.isError).not.toBe(true);
      expect(guide.structuredContent).toHaveProperty('widgetSchema');
      const prepared = await client.callTool({
        name: 'prepare_article_template',
        arguments: { template: 'deck-guide', blank: true },
      });
      expect(prepared.isError).not.toBe(true);
      const input = {
        requestId: crypto.randomUUID(),
        fields: {
          title: 'Protocol article',
          body: (prepared.structuredContent as Record<string, unknown>).body,
        },
      };
      const created = await client.callTool({ name: 'create_article', arguments: input });
      expect(created.isError).not.toBe(true);
      expect(
        (await client.callTool({ name: 'create_article', arguments: input })).structuredContent,
      ).toEqual(created.structuredContent);
      const saved = created.structuredContent as {
        id: string;
        revision: number;
        ownershipRevision: number;
      };
      const publication = {
        articleId: saved.id,
        expectedRevision: saved.revision,
        expectedOwnershipRevision: saved.ownershipRevision,
        requestId: crypto.randomUUID(),
      };
      const deniedPublish = await rawCall(writer, 'publish_article', publication);
      expect(deniedPublish.status).toBe(403);
      expect(deniedPublish.headers.get('WWW-Authenticate')).toContain('articles:publish');
      expect(deniedPublish.headers.get('WWW-Authenticate')).not.toContain('images:write');
      const publisherClient = new Client({ name: 'article-publisher', version: '1.0' });
      await publisherClient.connect(
        new StreamableHTTPClientTransport(new URL(resource), {
          requestInit: { headers: { Authorization: `Bearer ${publisher}` } },
        }),
      );
      try {
        expect(
          (await publisherClient.callTool({ name: 'publish_article', arguments: publication }))
            .structuredContent,
        ).toMatchObject({
          published: true,
          publicUrl: new URL(issuer).origin + '/content/' + saved.id,
        });
      } finally {
        await publisherClient.close();
      }
      expect(
        (
          await client.callTool({
            name: 'get_article',
            arguments: { articleId: saved.id, view: 'published' },
          })
        ).structuredContent,
      ).toMatchObject({
        document: { title: 'Protocol article' },
        editorUrl: expect.stringContaining(new URL(issuer).origin),
        publicUrl: new URL(issuer).origin + '/content/' + saved.id,
      });
      const missing = await client.callTool({
        name: 'get_article',
        arguments: { articleId: crypto.randomUUID() },
      });
      expect(missing).toMatchObject({
        isError: true,
        structuredContent: { code: 'not_found', status: 404, retryable: false },
      });
      const conflict = await client.callTool({
        name: 'update_article',
        arguments: {
          ...publication,
          requestId: crypto.randomUUID(),
          expectedRevision: saved.revision + 100,
          fields: { title: 'Stale update' },
        },
      });
      expect(conflict).toMatchObject({
        isError: true,
        structuredContent: { code: 'conflict', status: 409, retryable: false },
      });
      expect(
        (
          await client.callTool({
            name: 'create_article',
            arguments: { ...input, requestId: crypto.randomUUID(), userId: foreignUserId },
          })
        ).isError,
      ).toBe(true);
      await sql`update oauth_consent set scopes = array['cards:read', 'articles:read'] where user_id = ${userId} and client_id = ${clientId}`;
      expect(
        (
          await rawCall(writer, 'create_article', {
            requestId: crypto.randomUUID(),
            fields: { title: 'Revoked' },
          })
        ).status,
      ).toBe(403);
      expect((await rawCall(writer, 'get_article', { articleId: saved.id })).status).toBe(200);
      expect((await rawCall(collectionToken, 'list_my_collections')).status).toBe(403);
      expect((await rawCall(poolToken, 'list_my_card_pools')).status).toBe(403);
      expect((await rawCall(usageToken, 'get_my_mcp_usage')).status).toBe(403);
      expect((await rawCall(usageToken, 'get_my_mcp_access')).status).toBe(200);
      expect((await rawCall(deckWriter, 'create_deck', {})).status).toBe(403);
      const [usage] =
        await sql`select string_agg(tool, ',') as tools from mcp_tool_usage where user_id = ${userId}`;
      expect(usage!.tools).toContain('create_article');
      const [receipt] =
        await sql`select result::text from mcp_mutation where user_id = ${userId} and request_id = ${input.requestId}`;
      expect(receipt!.result).not.toContain('Protocol article');
    } finally {
      await client.close();
    }
  },
);

test.skipIf(!enabled)(
  'new permissions, both protocol eras, signed owner operations, client binding and immediate grant reduction',
  async () => {
    await sql`delete from mcp_tool_usage where user_id=${userId}`;
    const consent = async (scopes: string[]) =>
      sql`update oauth_consent set scopes=${sql.array(scopes)} where user_id=${userId} and client_id=${clientId}`;
    await consent([...MCP_AUTH_SCOPES]);
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      sub: userId,
      sid: sessionId,
      azp: clientId,
      scope: MCP_RESOURCE_SCOPES.join(' '),
      iat: now,
      exp: now + 300,
    };
    const sign = async (scope: string) =>
      (
        await signingAuth.api.signJWT({
          body: { payload: { ...claims, scope, iss: issuer, aud: resource } },
        })
      ).token;
    const full = await sign(claims.scope),
      cards = await sign('cards:read');
    const raw = (access: string, name: string, args: object = {}) =>
      fetch(resource, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + access,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
    const challenge = async (name: string, scope: string, args?: object) => {
      const denied = await raw(cards, name, args);
      expect(denied.status).toBe(403);
      expect(denied.headers.get('WWW-Authenticate')).toContain(scope);
    };
    await challenge('search_tournament_decks', 'tournaments:read');
    await challenge('create_collection', 'collections:write');
    await challenge('list_deck_versions', 'decks:history');
    await challenge('list_my_games', 'games:read');
    await challenge('list_my_teams', 'teams:stats:read');
    await challenge('list_my_replays', 'replays:read');
    await challenge('get_card_prices', 'prices:read');
    const batch = {
      selections: [
        { selection: { dataset: 'cards' } },
        { selection: { dataset: 'games', month: '2026-03' } },
      ],
    };
    await challenge('get_sync_manifest', 'games:read', batch);
    const requestId = crypto.randomUUID(),
      title = 'Synthetic MCP wantlist ' + requestId;
    try {
      for (const mode of ['legacy', 'auto'] as const) {
        const client = new Client(
          { name: 'expansion-test', version: '1.0' },
          { versionNegotiation: { mode } },
        );
        await client.connect(
          new StreamableHTTPClientTransport(new URL(resource), {
            requestInit: { headers: { Authorization: 'Bearer ' + full } },
          }),
        );
        try {
          const call = async (name: string, args: Record<string, unknown> = {}) => {
            const response = await client.callTool({ name, arguments: args });
            expect(response.isError, JSON.stringify(response.structuredContent)).toBeFalsy();
            return response.structuredContent;
          };
          expect(await call('get_workspace_guide')).toHaveProperty('instructions');
          expect(await call('get_sync_manifest', batch)).toMatchObject({
            entries: [{ status: 'changed' }, { status: 'removed' }],
          });
          expect(await call('get_my_game_stats')).toMatchObject({ games: { played: 0 } });
          expect(await call('list_my_teams')).toHaveProperty('teams');
          expect(await call('list_my_replays', { source: 'karabast' })).toMatchObject({ total: 0 });
          expect(await call('search_tournament_decks', { limit: 1 })).toBeTruthy();
          expect(
            await call('create_collection', { requestId, type: 'wantlist', title }),
          ).toHaveProperty('collectionId');
        } finally {
          await client.close();
        }
      }
      expect(
        await sql`select id from collection where user_id=${userId} and title=${title}`,
      ).toHaveLength(1);
      const envelope = {
        claims,
        expires: now + 30,
        audience: resource,
        operation: 'list_my_games',
        input: {},
      };
      const request = (payload: object, mac?: string, headers: Record<string, string> = {}) => {
        const body = JSON.stringify(payload);
        return fetch(authServer.url.origin + '/api/mcp/operations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-mcp-operation': mac ?? operationMac(process.env.MCP_OPERATIONS_SECRET!, body),
            ...headers,
          },
          body,
        });
      };
      expect((await request(envelope)).status).toBe(200);
      expect((await request(envelope, 'forged')).status).toBe(403);
      expect((await request({ ...envelope, expires: now - 1 })).status).toBe(403);
      expect((await request({ ...envelope, audience: issuer })).status).toBe(403);
      expect((await request({ ...envelope, claims: { ...claims, azp: 'different' } })).status).toBe(
        403,
      );
      expect((await request({ ...envelope, claims: { ...claims, sid: 'expired' } })).status).toBe(
        403,
      );
      expect((await request(envelope, undefined, { origin: authServer.url.origin })).status).toBe(
        403,
      );
      expect((await request({ ...envelope, input: { userId: foreignUserId } })).status).toBe(400);
      expect((await request({ ...envelope, operation: 'get_cards' })).status).toBe(403);

      // Exercise a real transaction after the envelope expires and a live scope
      // revocation between saving the receipt and committing the outer write.
      const { runOperation } = await import('../server/lib/mcp/operations.ts');
      const { collectionOperations } = await import('../server/lib/mcp/collectionEdits.ts');
      const key = process.env.MCP_OPERATIONS_SECRET!;
      const clock = spyOn(Date, 'now').mockReturnValue(now * 1000);
      try {
        const { statisticsOperations } = await import('../server/lib/mcp/statistics.ts');
        const slow = JSON.stringify({ ...envelope, expires: now + 1 });
        await expect(
          runOperation(
            database,
            resource,
            new URL(issuer).origin,
            key,
            tx => {
              const [list] = statisticsOperations(tx, resource);
              return [
                {
                  ...list,
                  async run(args, ctx) {
                    const value = await list.run(args, ctx);
                    clock.mockReturnValue((now + 2) * 1000);
                    return value;
                  },
                },
              ];
            },
            slow,
            operationMac(key, slow),
          ),
        ).rejects.toMatchObject({ status: 504 });
        for (const revoke of [false, true]) {
          clock.mockReturnValue(now * 1000);
          const input = { requestId: crypto.randomUUID(), title, type: 'wantlist' };
          const body = JSON.stringify({
            ...envelope,
            operation: 'create_collection',
            expires: now + 1,
            input,
          });
          const run = () =>
            runOperation(
              database,
              resource,
              new URL(issuer).origin,
              key,
              tx => {
                const [create] = collectionOperations(tx);
                return [
                  {
                    ...create,
                    async run(args, ctx) {
                      const value = await create.run(args, ctx);
                      if (revoke) await consent(['cards:read']);
                      clock.mockReturnValue((now + 2) * 1000);
                      return value;
                    },
                  },
                ];
              },
              body,
              operationMac(key, body),
            );
          if (revoke) await expect(run()).rejects.toMatchObject({ status: 403 });
          else expect(JSON.parse(await run())).toHaveProperty('collectionId');
          expect(
            await sql`select request_id from mcp_mutation where request_id=${input.requestId} and user_id=${userId}`,
          ).toHaveLength(revoke ? 0 : 1);
          expect(
            await sql`select id from collection where user_id=${userId} and title=${title}`,
          ).toHaveLength(2);
        }
      } finally {
        clock.mockRestore();
      }
      await consent(['cards:read']);
      expect((await request(envelope)).status).toBe(403);
      expect((await raw(full, 'list_my_games')).status).toBe(403);
      expect((await raw(full, 'create_collection')).status).toBe(403);
      expect((await raw(full, 'get_workspace_guide')).status).toBe(200);
    } finally {
      await sql`delete from collection where user_id=${userId} and title=${title}`;
      await consent([...MCP_AUTH_SCOPES]);
    }
  },
  30000,
);
