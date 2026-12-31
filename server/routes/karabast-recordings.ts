import { companionOverview } from '../lib/karabast-recordings/overview.ts';
import { karabastTeamRoute } from './karabast-team.ts';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createIntegrationRateLimiter } from '../lib/integration-apps/rateLimit.ts';
import { IntegrationAppError } from '../lib/integration-apps/errors.ts';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import {
  saveReplayNote,
  sessionTracker,
  trackerQuery,
} from '../lib/karabast-recordings/tracker.ts';
import {
  gameSummarySchema,
  maxRecordingBytes,
  recordingSchema,
  noteSchema,
  reachedRoundTwo,
} from '../../shared/karabast/recording.ts';
import type { AuthExtension } from '../auth/auth.ts';
import { deckStatistics, statisticsQuery } from '../lib/karabast-recordings/deckStatistics.ts';
import { decodeRecording } from '../lib/karabast-recordings/upload.ts';
import { saveGameSummary } from '../lib/karabast-recordings/summary.ts';
import { readRecording, saveRecording } from '../lib/karabast-recordings/store.ts';
import {
  exportCompanionDeck,
  listCompanionDecks,
  pageCompanionDecks,
  companionSelection,
  companionVersions,
  companionBracket,
  listCompanionTournaments,
} from '../lib/karabast-recordings/decks.ts';

const limitUpload = createIntegrationRateLimiter();
export const karabastRecordingsRoute = new Hono<AuthExtension>()
  .onError((error, c) => {
    if (error instanceof IntegrationAppError && error.status === 429) {
      c.header('Retry-After', '60');
      return c.json({ message: 'Too many uploads.' }, 429);
    }
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ message: 'Invalid recording.' }, 400);
    // Database exceptions may embed the private recording as query parameters.
    return c.json({ message: 'Recording request failed.' }, 500);
  })
  .use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    // Authenticate before validation, decompression or any account lookup.
    if (!c.get('user')) return c.json({ message: 'Unauthorized' }, 401);
    await next();
  })
  .route('/teams', karabastTeamRoute)
  .get('/overview', async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    return c.json({ data: await companionOverview(owner) });
  })
  .get('/account', c => {
    const { id, name, displayName, image } = c.get('user')!;
    return c.json({ data: { id, name, displayName, image: image ?? null } });
  })
  .get('/tracker', zValidator('query', trackerQuery), async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    return c.json({ data: await sessionTracker(owner, c.req.valid('query')) });
  })
  .put(
    '/:id/note',
    bodyLimit({ maxSize: 16384 }),
    zValidator('param', z.object({ id: z.uuid() })),
    zValidator('json', z.strictObject({ note: noteSchema })),
    async c => {
      const owner = c.get('user')!.id;
      if (c.req.header('X-Swubase-Account') !== owner)
        return c.json({ message: 'Account changed.' }, 403);
      const saved = await saveReplayNote(owner, c.req.valid('param').id, c.req.valid('json').note);
      return saved ? c.json({ saved }) : c.json({ message: 'Replay unavailable.' }, 404);
    },
  )
  .get('/decks/:id/versions', zValidator('param', z.object({ id: z.guid() })), async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    return c.json({ data: await companionVersions(owner, c.req.valid('param').id) });
  })
  .get('/decks', async c => {
    const userId = c.get('user')!.id;
    return c.json({
      owner: userId,
      data: await listCompanionDecks(userId, c.req.query('paged') === '1'),
    });
  })
  .get(
    '/decks/page',
    zValidator(
      'query',
      z.object({
        folder: z.union([z.enum(['all', 'favorites', 'unfiled']), z.guid()]),
        search: z.string().trim().max(120).default(''),
        format: z.string().max(100).default(''),
        lastUsed: z.guid().optional(),
        offset: z.coerce.number().int().min(0).max(2147483647).default(0),
      }),
    ),
    async c => {
      const owner = c.get('user')!.id;
      if (c.req.header('X-Swubase-Account') !== owner)
        return c.json({ message: 'Account changed.' }, 403);
      return c.json({ data: await pageCompanionDecks(owner, c.req.valid('query')) });
    },
  )
  .get(
    '/decks/:id/statistics',
    zValidator('param', z.object({ id: z.guid() })),
    zValidator('query', statisticsQuery),
    async c => {
      return c.json({
        data: await deckStatistics(
          c.get('user')!.id,
          c.req.valid('param').id,
          c.req.valid('query'),
        ),
      });
    },
  )
  .get('/decks/:id/summary', zValidator('param', z.object({ id: z.guid() })), async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    const data = await companionSelection(owner, c.req.valid('param').id);
    return data ? c.json({ data }) : c.json({ message: 'Deck unavailable.' }, 404);
  })
  .get('/tournaments', async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    return c.json({ data: await listCompanionTournaments(owner) });
  })
  .get('/tournaments/:id/bracket', zValidator('param', z.object({ id: z.guid() })), async c => {
    if (c.req.header('X-Swubase-Account') !== c.get('user')!.id)
      return c.json({ message: 'Account changed.' }, 403);
    const data = await companionBracket(c.req.valid('param').id);
    return data ? c.json({ data }) : c.json({ message: 'Tournament unavailable.' }, 404);
  })
  .get('/decks/:id', zValidator('param', z.object({ id: z.guid() })), async c => {
    const owner = c.get('user')!.id;
    if (c.req.header('X-Swubase-Account') !== owner)
      return c.json({ message: 'Account changed.' }, 403);
    const data = await exportCompanionDeck(owner, c.req.valid('param').id);
    return data ? c.json(data) : c.json({ message: 'Deck unavailable.' }, 404);
  })
  .get(
    '/:id',
    zValidator('param', z.object({ id: z.uuid() })),
    zValidator('query', z.object({ teamId: z.uuid().optional() })),
    async c => {
      const data = await readRecording(
        c.get('user')!.id,
        c.req.valid('param').id,
        undefined,
        c.req.valid('query').teamId,
      );
      return data ? c.json({ data }) : c.json({ message: 'Recording unavailable.' }, 404);
    },
  )
  .post(
    '/result',
    bodyLimit({ maxSize: 128 * 1024, onError: c => c.json({ message: 'Result too large.' }, 413) }),
    async (c, next) => {
      const owner = c.get('user')!.id;
      if (c.req.header('X-Swubase-Account') !== owner)
        return c.json({ message: 'Account changed.' }, 403);
      limitUpload(owner);
      await next();
    },
    zValidator('json', gameSummarySchema, (result, c) => {
      if (!result.success) return c.json({ message: 'Invalid game result.' }, 400);
    }),
    async c => {
      const summary = c.req.valid('json');
      if (summary.roundNumber < 2) return c.json({ message: 'A game must reach round 2.' }, 422);
      const data = await saveGameSummary(c.get('user')!.id, summary);
      return data ? c.json({ data }) : c.json({ message: 'Conflicting game identity.' }, 409);
    },
  )
  .post(
    '/',
    async (c, next) => {
      // The extension supplies its pinned account as a guard against cookie
      // changes. Only the authenticated session determines ownership.
      if (c.req.header('X-Swubase-Account') !== c.get('user')!.id)
        return c.json({ message: 'Reconnect the recording account.' }, 403);
      limitUpload(c.get('user')!.id);
      await next();
    },
    bodyLimit({
      maxSize: maxRecordingBytes,
      onError: c => c.json({ message: 'Recording too large.' }, 413),
    }),
    decodeRecording,
    zValidator('json', recordingSchema, (result, c) => {
      if (!result.success) return c.json({ message: 'Invalid recording.' }, 400);
    }),
    async c => {
      const recording = c.req.valid('json');
      if (!reachedRoundTwo(recording))
        return c.json({ message: 'A recording must reach round 2.' }, 422);
      const data = await saveRecording(c.get('user')!.id, recording, c.get('recordingSizes'));
      return data ? c.json({ data }) : c.json({ message: 'Conflicting game identity.' }, 409);
    },
  );
