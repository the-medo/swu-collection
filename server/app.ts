import { isCanvasUrl } from '../shared/canvas/privacy.ts';
import { DeckEditError } from './lib/decks/deckEditing.ts';
import { creatorHubRoute } from './routes/creator-hub.ts';
import { followsRoute } from './routes/follows.ts';
import { APIError } from 'better-auth/api';
import { ProfanityError } from './lib/moderation/content.ts';
import { battlefieldsRoute } from './routes/battlefields.ts';
import { canvasesRoute } from './routes/canvases.ts';
import { battlefieldPresetsRoute } from './routes/battlefield-presets.ts';
import { Hono } from 'hono';
import { developersRoute } from './routes/developers.ts';
import { discussionsRoute } from './routes/discussions.ts';
import { requestLogger } from './lib/ws/requestLogger.ts';
import { messagesRoute } from './routes/messages.ts';
import { notificationsRoute } from './routes/notifications.ts';
import { cors } from 'hono/cors';
import { collectionRoute } from './routes/collection.ts';
import { deckRoute } from './routes/deck.ts';
import { deckFoldersRoute } from './routes/deck-folders.ts';
import { crossfireRoute } from './routes/crossfire.ts';
import { serveStatic, upgradeWebSocket, websocket } from 'hono/bun';
import { mimes } from 'hono/utils/mime';
import { authRoute } from './routes/auth.ts';
import { auth, type AuthExtension } from './auth/auth.ts';
import { mcpResourceUrl } from './auth/auth.ts';
import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider';
import { mcpRoute } from './routes/mcp.ts';
import { cardsRoute } from './routes/cards.ts';
import { cardGroupsRoute } from './routes/card-groups/index.ts';
import { artistsRoute } from './routes/artists.ts';
import { worldRoute } from './routes/world.ts';
import { postsRoute } from './routes/posts.ts';
import { userRoute } from './routes/user.ts';
import { userReportsRoute } from './routes/user-reports.ts';
import { userFilesRoute } from './routes/user-files.ts';
import { userAlbumsRoute } from './routes/user-albums.ts';
import { imageGalleryRoute } from './routes/image-gallery.ts';
import { userSettingsRoute } from './routes/user-settings.ts';
import { userTournamentSavesRoute } from './routes/user-tournament-saves.ts';
import { userCalendarRoute } from './routes/user-calendar.ts';
import { userTournamentAttachmentsRoute } from './routes/user-tournament-attachments.ts';
import { userCalendarSubscriptionRoute } from './routes/user-calendar-subscription.ts';
import { calendarFeedRoute } from './routes/calendar-feed.ts';
import { isCalendarFeedRequest } from './lib/calendar-subscription/token.ts';
import { tournamentRoute } from './routes/tournament.ts';
import { tournamentGroupsRoute } from './routes/tournament-groups.ts';
import { entitiesRoute } from './routes/entity.ts';
import { metaRoute } from './routes/meta.ts';
import { cardStatsRoute } from './routes/card-stats.ts';
import { setRoute } from './routes/set.ts';
import { db } from './db';
import { adminRoute } from './routes/admin.ts';
import { shopRoute } from './routes/shop.ts';
import { supportRoute } from './routes/support.ts';
import { cardPricesRoute } from './routes/card-prices.ts';
import { cardPoolsRoute } from './routes/card-pools.ts';
import { dailySnapshotRoute } from './routes/daily-snapshot.ts';
import { integrationRoute } from './routes/integration.ts';
import { extensionRoute } from './routes/extension.ts';
import { karabastRecordingsRoute } from './routes/karabast-recordings.ts';
import { gameResultRoute } from './routes/game-results.ts';
import { teamsRoute } from './routes/teams.ts';
import { userSetupRoute } from './routes/user-setup.ts';
import { wsRoute } from './routes/ws.ts';
import { applicationConfigurationRoute } from './routes/application-configuration.ts';
import { tournamentWeekendsRoute } from './routes/tournament-weekends.ts';
import { playerWatchRoute } from './routes/player-watch.ts';
import { searchRoute } from './routes/search.ts';
import { tournamentMatchupFiltersRoute } from './routes/tournament-matchup-filters.ts';
import { matchRouteAndFetchMetaTags } from './lib/utils/routeMatcher';
import { injectMetaTags } from './lib/utils/htmlTemplate';
import { isMcpGuidePath, renderMcpGuidePage } from './lib/utils/mcpGuidePage.ts';
import { timeout } from 'hono/timeout';
import fs from 'fs';
import path from 'path';
import * as Sentry from '@sentry/bun';
import { isSensitiveAuthUrl } from '../shared/auth.ts';
import { integrationAppsRoute } from './routes/integration-apps.ts';

Sentry.init({
  environment: process.env.ENVIRONMENT,
  dsn: process.env.SENTRY_BACKEND_DSN,
  tracesSampleRate: 1.0,
  ignoreTransactions: [/\/api\/calendar(?:\/|$)/, /\/api\/auth(?:\/|$)/, /\/mcp(?:\/|$)/],
  enableLogs: process.env.ENVIRONMENT !== 'local',
  beforeSendLog(log) {
    return isSensitiveAuthUrl(JSON.stringify(log)) ? null : log;
  },
  beforeBreadcrumb(breadcrumb) {
    const detail = JSON.stringify(breadcrumb);
    return isSensitiveAuthUrl(detail) || detail.includes('api.resend.com') ? null : breadcrumb;
  },
  beforeSend(event) {
    if (event.tags?.auth_redacted === true) {
      // Keep outage alerts without retaining request integrations, user context,
      // breadcrumbs or action URLs attached by the SDK.
      return {
        event_id: event.event_id,
        timestamp: event.timestamp,
        level: 'error',
        message: 'Authentication request failed.',
        tags: { area: 'authentication' },
        environment: process.env.ENVIRONMENT,
      };
    }
    if (isSensitiveAuthUrl(event.request?.url)) return null;
    // Keep game import error stacks while dropping the token-bearing request.
    if (event.request?.url?.includes('/api/integration/karabast/game-result')) {
      delete event.request;
      delete event.user;
      delete event.breadcrumbs;
      return event;
    }
    if (
      isCanvasUrl(event.request?.url) ||
      event.request?.url?.includes('/api/karabast-recordings') ||
      event.request?.url?.includes('/api/creator-hub') ||
      event.request?.url?.includes('/api/admin/creator-imports') ||
      isCalendarFeedRequest(event.request?.url) ||
      /\/(?:api\/auth|api\/mcp|mcp)(?:[/?#]|$)/.test(event.request?.url ?? '') ||
      /\/api\/(?:support|messages|(?:admin\/)?user-reports|(?:admin|integration)\/(?:patreon|stripe))(?:[/?#]|$)/.test(
        event.request?.url ?? '',
      )
    )
      return null;
    if (
      event.request?.url?.includes('/api/user-tournament-attachments') ||
      event.request?.url?.includes('/api/user-files') ||
      /\/api\/(?:deck\/[^/]+\/(?:article|comments)|discussions\/[^/]+\/comments)(?:[/?#]|$)/.test(
        event.request?.url ?? '',
      )
    ) {
      delete event.request.data;
    }
    return event;
  },
  beforeSendTransaction(event) {
    return isSensitiveAuthUrl(event.request?.url) ||
      event.request?.url?.includes('/api/integration/karabast/game-result') ||
      isCanvasUrl(event.request?.url) ||
      event.request?.url?.includes('/api/karabast-recordings') ||
      event.request?.url?.includes('/api/creator-hub') ||
      event.request?.url?.includes('/api/admin/creator-imports') ||
      isCalendarFeedRequest(event.request?.url) ||
      /\/(?:api\/auth|api\/mcp|mcp)(?:[/?#]|$)/.test(event.request?.url ?? '') ||
      /\/api\/(?:support|messages|(?:admin\/)?user-reports|(?:admin|integration)\/(?:patreon|stripe))(?:[/?#]|$)/.test(
        event.request?.url ?? '',
      )
      ? null
      : event;
  },
  integrations: [
    Sentry.honoIntegration(),
    Sentry.requestDataIntegration(),
    Sentry.httpIntegration(),
    Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] }),
  ],
});

const app = new Hono<AuthExtension>().onError((err, c) => {
  if (err instanceof ProfanityError || err instanceof DeckEditError) return err.getResponse();
  if (isSensitiveAuthUrl(c.req.path))
    return c.json({ message: 'Authentication request failed.' }, 500);
  Sentry.withScope(scope => {
    scope.setTransactionName((c.req as any).routePath || c.req.path);
    const user = c.get('user');
    if (user) scope.setUser({ id: user.id, email: user.email });
  });
  Sentry.captureException(err);
  return c.json({ message: 'Internal Server Error' }, 500);
});

// The old process must stay ready while Companion invitations are paused.
app.get('/api/health/ready', async c => {
  c.header('Cache-Control', 'no-store');
  try {
    await db.$client`select 1`;
    return c.json({ ready: true });
  } catch {
    return c.json({ ready: false }, 503);
  }
});

// Calendar clients authenticate with the secret URL. Mount before session and
// request logging middleware so tokens never enter the application access log.
app.route('/api/calendar', calendarFeedRoute);
// OAuth discovery must be reachable at the issuer's RFC 8414 well-known path.
app.get('/.well-known/oauth-authorization-server/api/auth', c =>
  mcpResourceUrl
    ? oauthProviderAuthServerMetadata(auth)(c.req.raw)
    : c.json({ message: 'MCP is not enabled.' }, 404),
);
app.use('/extension/*', async (c, next) => {
  await next();
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'private, no-store');
});
app.use('/auth/*', async (c, next) => {
  await next();
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'no-store');
});
app.use('/settings/link/app', async (c, next) => {
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "frame-ancestors 'none'");
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'no-store');
  await next();
});
app.use('/settings/link/app/*', async (c, next) => {
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "frame-ancestors 'none'");
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'no-store');
  await next();
});
app.use('/api/auth/*', async (c, next) => {
  await next();
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'no-store');
});
const logRequest = requestLogger();
app.use('*', async (c, next) => {
  if (
    /\/(?:api\/auth|api\/mcp|mcp)(?:\/|$)/.test(c.req.path) ||
    c.req.path.startsWith('/api/karabast-recordings') ||
    c.req.path.startsWith('/api/integration-apps') ||
    c.req.path.startsWith('/settings/link/app') ||
    /^\/(?:api\/)?search\/?$/.test(c.req.path) ||
    c.req.path.startsWith('/api/creator-hub') ||
    c.req.path.startsWith('/api/admin/creator-imports')
  )
    return next();
  return logRequest(c, next);
});
app.use('*', async (c, next) => {
  let session;
  try {
    session = await auth.api.getSession({ headers: c.req.raw.headers });
  } catch (error) {
    if (!(error instanceof APIError) || error.body?.code !== 'BANNED_USER') throw error;
    session = null;
  }

  if (!session) {
    c.set('user', null);
    c.set('session', null);
    return next();
  }

  if (session.user) {
    Sentry.setUser({
      id: session.user.id,
      email: session.user.email,
    });
  }

  c.set('user', session.user);
  c.set('session', session.session);
  return next();
});

app.use('*', async (c, next) => {
  await next();
  if (c.res.status >= 500) {
    if (isSensitiveAuthUrl(c.req.path))
      Sentry.captureEvent({
        level: 'error',
        message: 'Authentication request failed.',
        tags: { auth_redacted: true },
      });
    else Sentry.captureMessage(`${c.res.status}: ${c.req.method} ${c.req.path} `, 'error');
  }
});

// Block common sensitive files pattern
app.use('*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const blockedPatterns = [
    /\/\.env(\.[a-zA-Z0-9]+)?$/, // .env files
    /\/\.git\/.*/, // Git configs
    /\/\.aws\/.*/, // AWS credentials
    /\/config\.(json|ya?ml|py)$/, // Config files
    /\/(config|secrets)\/.*\.(json|ya?ml)$/, // Config directories
    /\/phpinfo$/, // PHP info
    /\/(wp-content|wp-admin)\/.*/, // WordPress paths
  ];

  if (blockedPatterns.some(pattern => pattern.test(path))) {
    return c.text('Not Found', 404);
  }
  return next();
});

app.use('/api/admin/special-actions/update-deck-information', timeout(180000));
app.use('/api/tournament/:id/export-to-blob', timeout(180000));
app.use('/api/tournament/:id/screenshots', timeout(300000));
app.use('/api/tournament/:id/discord-results', timeout(300000));
app.use(
  '/api/deck/:id/json',
  cors({
    origin: ['https://karabast.net', 'https://www.karabast.net', 'http://localhost:3000'],
    allowMethods: ['GET'],
  }),
);

const apiRoutes = app
  .basePath('/api')
  .route('/auth', authRoute)
  .route('/mcp', mcpRoute)
  .route('/integration-apps', integrationAppsRoute)
  .route('/world', worldRoute)
  .route('/collection', collectionRoute)
  .route('/deck', deckRoute)
  .route('/developers', developersRoute)
  .route('/discussions', discussionsRoute)
  .route('/deck-folders', deckFoldersRoute)
  .route('/crossfire', crossfireRoute)
  .route('/cards', cardsRoute)
  .route('/artists', artistsRoute)
  .route('/creator-hub', creatorHubRoute)
  .route('/follows', followsRoute)
  .route('/card-groups', cardGroupsRoute)
  .route('/user', userRoute)
  .route('/battlefields', battlefieldsRoute)
  .route('/canvases', canvasesRoute)
  .route('/battlefield-presets', battlefieldPresetsRoute)
  .route('/user-reports', userReportsRoute)
  .route('/posts', postsRoute)
  .route('/user-settings', userSettingsRoute)
  .route('/user-files', userFilesRoute)
  .route('/user-albums', userAlbumsRoute)
  .route('/image-gallery', imageGalleryRoute)
  .route('/notifications', notificationsRoute)
  .route('/messages', messagesRoute)
  .route('/user-tournament-saves', userTournamentSavesRoute)
  .route('/user-calendar', userCalendarRoute)
  .route('/user-tournament-attachments', userTournamentAttachmentsRoute)
  .route('/user-calendar-subscription', userCalendarSubscriptionRoute)
  .route('/tournament', tournamentRoute)
  .route('/tournament-groups', tournamentGroupsRoute)
  .route('/entities', entitiesRoute)
  .route('/meta', metaRoute)
  .route('/card-stats', cardStatsRoute)
  .route('/set', setRoute)
  .route('/admin', adminRoute)
  .route('/shop', shopRoute)
  .route('/support', supportRoute)
  .route('/card-prices', cardPricesRoute)
  .route('/card-pools', cardPoolsRoute)
  .route('/daily-snapshot', dailySnapshotRoute)
  .route('/integration', integrationRoute)
  .route('/extension', extensionRoute)
  .route('/karabast-recordings', karabastRecordingsRoute)
  .route('/game-results', gameResultRoute)
  .route('/teams', teamsRoute)
  .route('/user-setup', userSetupRoute)
  .route('/application-configuration', applicationConfigurationRoute)
  .route('/tournament-weekends', tournamentWeekendsRoute)
  .route('/tournament-matchup-filters', tournamentMatchupFiltersRoute)
  .route('/player-watch', playerWatchRoute)
  .route('/search', searchRoute)
  .route('/ws', wsRoute);

// Read the index.html template once at startup
let indexHtml: string;
try {
  // Try to read from the production build directory first
  const indexHtmlPath = path.join(process.cwd(), 'frontend', 'dist', 'index.html');
  indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
} catch (error) {
  // If the file doesn't exist (in development), use the source index.html
  try {
    const devIndexHtmlPath = path.join(process.cwd(), 'frontend', 'index.html');
    indexHtml = fs.readFileSync(devIndexHtmlPath, 'utf-8');
    console.log('Using development index.html for SSR');
  } catch (fallbackError) {
    console.error('Could not find index.html in either dist or frontend directory', fallbackError);
    // Provide a minimal fallback HTML template
    indexHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>SWU Base</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`;
  }
}

// Keep unmatched API requests out of both static serving and the SPA.
app.all('/api/*', c => c.json({ message: 'Not Found' }, 404, { 'Cache-Control': 'no-store' }));

// Hono decodes escaped dots in req.path and excludes the query string.
app.get('*', async (c, next) => {
  if (c.req.path.includes('.') || /^\/assets(?:\/|$)/.test(c.req.path)) {
    return next();
  }

  const url = new URL(c.req.url);
  if (isMcpGuidePath(url.pathname)) return c.html(await renderMcpGuidePage(indexHtml));
  const metaTags = await matchRouteAndFetchMetaTags(url.pathname, url.searchParams);
  return c.html(metaTags ? await injectMetaTags(indexHtml, metaTags) : indexHtml);
});

// serveStatic calls next on a miss. Only the built files ship in production.
app.get('*', serveStatic({ root: './frontend/dist', mimes: { md: 'text/markdown' } }));
if (process.env.NODE_ENV !== 'production') {
  app.get('/src/*', serveStatic({ root: './frontend' }));
  app.get('/index.html', serveStatic({ root: './frontend' }));
}

// Artist keys preserve punctuation. After a static miss, allow initials in
// artist names while treating known asset and backup suffixes as files.
const backupExtensions = new Set(['sql', 'sqlite', 'sqlite3', 'db', 'bak', 'backup', 'dump']);

function isDottedArtistPage(pathname: string) {
  const page = pathname.toLowerCase().replace(/\/$/, '');
  if (!/^\/artists\/[^/]+$/.test(page)) return false;
  const extension = page.slice(page.lastIndexOf('.') + 1);
  return !Object.hasOwn(mimes, extension) && !backupExtensions.has(extension);
}

app.get('*', c => {
  if (isDottedArtistPage(c.req.path)) return c.html(indexHtml);
  return c.text('Not Found', 404, { 'Cache-Control': 'no-store' });
});

Sentry.setupHonoErrorHandler(app);

export default app;
// Main-app clients send only small subscription/heartbeat commands. Gameplay
// frames are handled by the separate Crossfire worker.
export const bunWebsocket = { ...websocket, maxPayloadLength: 4096 };
export type ApiRoutes = typeof apiRoutes;
