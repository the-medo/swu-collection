import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AuthExtension } from '../auth/auth.ts';
import { CanvasError, canvasService } from '../lib/canvases/service.ts';
import { backgroundUrls } from '../lib/canvases/backgrounds.ts';
import { db } from '../db';
import {
  activeShare,
  publishShare,
  publishSlides,
  revokeShare,
  sharedImage,
  refreshShare,
} from '../lib/canvases/sharing.ts';
import {
  draftSchema,
  revisionSchema,
  saveCanvasSchema,
  canvasRequestLimit,
  canvasSlideLimit,
  canvasFilters,
} from '../../shared/types/canvas.ts';

const access = z.strictObject({ token: z.uuid() });
const publish = z.strictObject({
  scope: z.enum(['page', 'everything']),
  revision: z.coerce.number().int().nonnegative(),
  mode: z.enum(['fixed', 'live']).optional(),
  pageId: z.uuid().optional(),
});
const file = z.union([
  z.literal('grain'),
  z
    .string()
    .max(512)
    .regex(/^[a-zA-Z0-9_-]+\.(?:png|webp|jpe?g)$/i),
]);
const params = z.strictObject({ id: z.uuid() });
const createSchema = z
  .strictObject({
    draft: draftSchema.optional(),
    source: params.extend(revisionSchema.shape).optional(),
  })
  .refine(data => !data.source || data.draft);
const pagination = z
  .strictObject({
    ...canvasFilters.shape,
    createdAt: z.iso.datetime().optional(),
    id: z.uuid().optional(),
  })
  .refine(q => !!q.createdAt === !!q.id);

// A reverse proxy can keep the upload connection alive after a browser aborts.
// Scope explicit cancellation to the owner, canvas and one in-flight request.
const publishing = new Map<string, AbortController>();
function publishKey(owner: string, id: string, attempt: string) {
  return JSON.stringify([owner, id.toLowerCase(), attempt]);
}

export const canvasesRoute = new Hono<AuthExtension>()
  .onError((error, c) => {
    if (error.name === 'BodyLimitError') return c.json({ message: 'Canvas is too large.' }, 413);
    if (error instanceof CanvasError) return c.json({ message: error.message }, error.status);
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ message: 'Invalid canvas request.' }, 400);
    throw error;
  })
  .use(async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('Vary', 'Cookie');
    await next();
  })

  // A fixed origin and flat file names only. The image CDN does not always
  // allow cross-origin fetches for rasterizing the SVG in the browser.
  .get('/assets/:file', zValidator('param', z.object({ file })), async c => {
    const { file } = c.req.valid('param');
    const path =
      file === 'grain' ? 'thumbnails/empty-deck-background-2800x2100.png' : 'cards/' + file;
    const asset = await fetch('https://images.swubase.com/' + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    const mime = asset?.headers.get('Content-Type')?.split(';')[0];
    if (
      !asset?.ok ||
      !asset.body ||
      !mime ||
      !['image/png', 'image/webp', 'image/jpeg'].includes(mime)
    )
      return c.json({ message: 'Image unavailable.' }, 404);
    return c.body(asset.body, 200, {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
  })
  // The fragment of the shared URL stays out of access logs and referrers.
  .post(
    '/shared',
    bodyLimit({ maxSize: 256 }),
    zValidator(
      'json',
      access.extend({
        position: z
          .int()
          .min(0)
          .max(canvasSlideLimit - 1)
          .optional(),
        revision: z.int().nonnegative().max(2147483647).optional(),
      }),
    ),
    async c => {
      const { token, revision, position } = c.req.valid('json');
      const result = await sharedImage(token, revision, position);
      if (result.slideCount) c.header('X-Canvas-Slides', String(result.slideCount));
      if (result.revision !== null) c.header('X-Canvas-Revision', String(result.revision));
      if (!result.image) return c.body(null, 204);
      return c.body(new Uint8Array(result.image), 200, {
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
      });
    },
  )
  .use(async (c, next) => {
    if (!c.get('user')) return c.json({ message: 'Unauthorized' }, 401);
    if (c.req.method !== 'GET' && c.req.header('X-Requested-With') !== 'swubase')
      return c.json({ message: 'Invalid request origin.' }, 403);
    await next();
  })

  // The public image host need not support CORS for PNG export. Resolve only
  // an owned file's stored object key, never a client-supplied URL.
  .get('/backgrounds/:id', zValidator('param', params), async c => {
    const id = c.req.valid('param').id.toLowerCase();
    const urls: Record<string, string> = await backgroundUrls(db, c.get('user')!.id, [id]);
    if (!urls[id]) throw new CanvasError(404, 'Background unavailable.');
    const asset = await fetch(urls[id], {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (
      !asset?.ok ||
      !asset.body ||
      asset.headers.get('Content-Type')?.split(';')[0] !== 'image/webp'
    )
      throw new CanvasError(404, 'Background unavailable.');
    return c.body(asset.body, 200, {
      'Content-Type': 'image/webp',
      'X-Content-Type-Options': 'nosniff',
    });
  })
  .delete(
    '/:id/presentation',
    bodyLimit({ maxSize: 256 }),
    zValidator('param', params),
    zValidator('json', z.strictObject({ attempt: z.uuid() })),
    c => {
      const key = publishKey(
        c.get('user')!.id,
        c.req.valid('param').id,
        c.req.valid('json').attempt,
      );
      const job = publishing.get(key);
      job?.abort();
      return c.json({ data: { found: !!job } });
    },
  )
  .post(
    '/:id/presentation',
    bodyLimit({ maxSize: 64_000_000 }),
    zValidator('param', params),
    zValidator(
      'query',
      publish.pick({ revision: true, mode: true }).extend({ attempt: z.uuid().optional() }),
    ),
    async c => {
      if (!c.req.header('Content-Type')?.startsWith('multipart/form-data;'))
        return c.json({ message: 'Expected slides.' }, 415);
      const { revision, mode, attempt } = c.req.valid('query');
      const owner = c.get('user')!.id;
      const id = c.req.valid('param').id;
      const key = attempt && publishKey(owner, id, attempt);
      const controller = new AbortController();
      if (key) {
        if (publishing.has(key)) return c.json({ message: 'Already publishing.' }, 409);
        publishing.set(key, controller);
      }
      try {
        const signal = AbortSignal.any([controller.signal, c.req.raw.signal]);
        const form = await c.req.formData().catch(error => {
          if (signal.aborted) throw new CanvasError(409, 'Publishing cancelled.');
          if (error?.name === 'BodyLimitError') throw error;
          throw new CanvasError(400, 'The slide upload was incomplete.');
        });
        const input = z
          .object({
            slides: z.array(z.instanceof(File)).min(1).max(canvasSlideLimit),
            token: z.uuid().nullable(),
            baseRevision: z.coerce.number().int().nonnegative().nullable(),
          })
          .safeParse({
            slides: form.getAll('slide'),
            token: form.get('token'),
            baseRevision: form.get('baseRevision'),
          });
        if (!input.success) return c.json({ message: 'Invalid slides.' }, 400);
        const data = await publishSlides(
          owner,
          id,
          revision,
          mode === 'live',
          input.data.slides,
          input.data.token ?? undefined,
          input.data.baseRevision ?? undefined,
          signal,
        );
        return c.json({ data }, 201);
      } finally {
        if (key) publishing.delete(key);
      }
    },
  )
  .get('/:id/share', zValidator('param', params), async c =>
    c.json({ data: await activeShare(c.get('user')!.id, c.req.valid('param').id) }),
  )
  .put(
    '/:id/share',
    bodyLimit({ maxSize: 18_000_000 }),
    zValidator('param', params),
    zValidator('query', publish),
    async c => {
      if (c.req.header('Content-Type') !== 'image/png')
        return c.json({ message: 'Expected a PNG image.' }, 415);
      const { scope, revision, mode, pageId } = c.req.valid('query');
      const data = await publishShare(
        c.get('user')!.id,
        c.req.valid('param').id,
        revision,
        scope,
        await c.req.arrayBuffer(),
        mode === 'live',
        pageId,
      );
      return c.json({ data }, 201);
    },
  )
  .patch(
    '/:id/share',
    bodyLimit({ maxSize: 18_000_000 }),
    zValidator('param', params),
    zValidator('query', publish.pick({ revision: true })),
    zValidator(
      'header',
      z.object({ 'x-canvas-link': z.uuid(), 'content-type': z.literal('image/png') }),
    ),
    async c => {
      const data = await refreshShare(
        c.get('user')!.id,
        c.req.valid('param').id,
        c.req.valid('header')['x-canvas-link'],
        c.req.valid('query').revision,
        await c.req.arrayBuffer(),
      );
      return c.json({ data });
    },
  )
  .delete(
    '/:id/share',
    bodyLimit({ maxSize: 256 }),
    zValidator('param', params),
    zValidator('json', access),
    async c => {
      await revokeShare(c.get('user')!.id, c.req.valid('param').id, c.req.valid('json').token);
      return c.json({ data: null });
    },
  )
  .use(
    bodyLimit({
      maxSize: canvasRequestLimit,
      onError: c => c.json({ message: 'Canvas is too large.' }, 413),
    }),
  )
  .use(async (c, next) => {
    if (c.req.method !== 'GET') {
      if (!/^application\/json(?:;|$)/.test(c.req.header('Content-Type') ?? ''))
        return c.json({ message: 'Expected a JSON request.' }, 415);
      // Cache the bounded stream before the JSON validator can turn a size error into a parse error.
      if (!c.req.header('Content-Length') || c.req.header('Transfer-Encoding')) {
        try {
          await c.req.text();
        } catch (error) {
          if (error instanceof Error && error.name === 'BodyLimitError')
            return c.json({ message: 'Canvas is too large.' }, 413);
          throw error;
        }
      }
    }
    await next();
  })
  .get('/', zValidator('query', pagination), async c => {
    const { createdAt, id, ...filters } = c.req.valid('query');
    return c.json({
      data: await canvasService.list(
        c.get('user')!.id,
        createdAt && id ? { createdAt, id } : undefined,
        filters,
      ),
    });
  })
  .post('/', zValidator('json', createSchema), async c => {
    const { draft, source } = c.req.valid('json');
    return c.json({ data: await canvasService.create(c.get('user')!.id, draft, source) }, 201);
  })
  .get('/:id/versions', zValidator('param', params), async c =>
    c.json({ data: await canvasService.versions(c.get('user')!.id, c.req.valid('param').id) }),
  )
  .post(
    '/:id/recover',
    zValidator('param', params),
    zValidator('json', z.union([revisionSchema, draftSchema])),
    async c => {
      const source = c.req.valid('json');
      return c.json({
        data: await canvasService.recover(
          c.get('user')!.id,
          c.req.valid('param').id,
          'revision' in source ? source.revision : source,
        ),
      });
    },
  )
  .get('/:id', zValidator('param', params), async c =>
    c.json({ data: await canvasService.get(c.get('user')!.id, c.req.valid('param').id) }),
  )
  .patch('/:id', zValidator('param', params), zValidator('json', saveCanvasSchema), async c =>
    c.json({
      data: await canvasService.save(
        c.get('user')!.id,
        c.req.valid('param').id,
        c.req.valid('json'),
      ),
    }),
  )
  .post(
    '/:id/duplicate',
    zValidator('param', params),
    zValidator('json', revisionSchema),
    async c =>
      c.json(
        {
          data: await canvasService.duplicate(
            c.get('user')!.id,
            c.req.valid('param').id,
            c.req.valid('json').revision,
          ),
        },
        201,
      ),
  )
  .delete('/:id', zValidator('param', params), zValidator('json', revisionSchema), async c =>
    c.json({
      data: await canvasService.delete(
        c.get('user')!.id,
        c.req.valid('param').id,
        c.req.valid('json').revision,
      ),
    }),
  );
