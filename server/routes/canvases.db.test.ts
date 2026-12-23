import { test, expect, spyOn } from 'bun:test';
import { Hono } from 'hono';
import sharp from 'sharp';
import { eq, sql } from 'drizzle-orm';
import type { AuthExtension } from '../auth/auth.ts';
import { canvas, canvasShare, canvasShareSlide, canvasVersion } from '../db/schema/canvas.ts';
import { db } from '../db';
import { user } from '../db/schema/auth-schema.ts';
import { canvasesRoute } from './canvases.ts';
import { createUserFileService } from '../lib/user-files/service.ts';
import { userFileStorage } from '../db/schema/user_file.ts';
import { createUserFilesRoute } from './user-files.ts';
import { canvasService } from '../lib/canvases/service.ts';
import { migrateCanvasCards } from '../lib/canvases/migration.ts';
import { getMergedCardList } from '../lib/cards/cardListProvider.ts';
import { blankCanvas } from '../../shared/types/canvas.ts';
import { newCard, newLabel } from '../../shared/canvas/editing.ts';
import { copyPage } from '../../shared/canvas/copy.ts';
import { previewCard } from '../db/schema/preview_card.ts';
import { createPreviewCardPayloadTemplate } from '../lib/cards/previewCardPayload.ts';
import { buildPreviewVariantIdMap } from '../lib/cards/previewCardMigration.ts';

test.if(process.env.SWUBASE_CANVAS_DB_TEST === '1')(
  'owner guards, pagination, atomic saves, duplicate and migration',
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/swubase_'))
      throw Error('Requires isolated database');
    const id = 'canvas-' + crypto.randomUUID();
    const viewer = (owner: string | null) =>
      new Hono<AuthExtension>()
        .use('*', async (c, next) => {
          c.set(
            'user',
            owner ? ({ id: owner } as NonNullable<AuthExtension['Variables']['user']>) : null,
          );
          await next();
        })
        .route('/', canvasesRoute);
    const request = (owner: string | null, path: string, method = 'GET', body?: unknown) =>
      viewer(owner).request(path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'swubase' },
        body: JSON.stringify(body),
      });
    await db.insert(user).values({
      id,
      email: id + '@invalid.local',
      emailVerified: true,
      name: id,
      displayName: id,
      currency: 'USD',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    try {
      expect((await request(null, '/')).status).toBe(401);
      expect((await viewer(id).request('/', { method: 'POST' })).status).toBe(403);
      expect((await request(id, '/', 'POST', { owner: id })).status).toBe(400);
      expect((await request(id, '/', 'POST', { title: 'x'.repeat(501000) })).status).toBe(413);
      const missing = blankCanvas();
      const missingPage = missing.document.pages[0];
      missingPage.objects.push(newCard(missingPage, 'does-not-exist', 'invalid', {}));
      expect((await request(id, '/', 'POST', { draft: missing })).status).toBe(400);
      const badSecond = blankCanvas();
      badSecond.document.pages.push(missingPage);
      expect((await request(id, '/', 'POST', { draft: badSecond })).status).toBe(400);
      const deck = blankCanvas();
      deck.document.type = 'presentation';
      deck.document.pages.push(copyPage(deck.document.pages[0]));
      const slideRecord = await canvasService.create(id, deck);
      const frame = await sharp({
        create: { width: 1920, height: 1080, channels: 3, background: 'blue' },
      })
        .jpeg()
        .toBuffer();
      const publishSlides = async (
        owner: string,
        revision: number,
        token?: string,
        count = 2,
        baseRevision?: number,
        attempt?: string,
      ) => {
        const form = new FormData();
        for (let i = 0; i < count; i++)
          form.append(
            'slide',
            new File(baseRevision != null && i === 0 ? [] : [new Uint8Array(frame)], 'slide.jpeg', {
              type: 'image/jpeg',
            }),
          );
        if (token) form.append('token', token);
        if (baseRevision != null) form.append('baseRevision', String(baseRevision));
        return viewer(owner).request(
          '/' +
            slideRecord.id +
            '/presentation?mode=live&revision=' +
            revision +
            (attempt ? '&attempt=' + attempt : ''),
          { method: 'POST', headers: { 'X-Requested-With': 'swubase' }, body: form },
        );
      };
      expect((await publishSlides('someone-else', 0)).status).toBe(404);
      expect((await publishSlides(id, 0, undefined, 1)).status).toBe(400);
      const attempt = crypto.randomUUID();
      const pathToPublish = '/' + slideRecord.id + '/presentation';
      const cancel = (owner: string | null, key: string = attempt) =>
        request(owner, pathToPublish, 'DELETE', { attempt: key });
      expect((await cancel(null)).status).toBe(401);
      expect((await cancel(id, 'bad-id')).status).toBe(400);
      expect((await viewer(id).request(pathToPublish, { method: 'DELETE' })).status).toBe(403);
      expect(
        (
          await viewer(id).request(pathToPublish + '?mode=live&revision=0', {
            method: 'POST',
            headers: {
              'X-Requested-With': 'swubase',
              'Content-Type': 'multipart/form-data; boundary=broken',
            },
            body: 'incomplete',
          })
        ).status,
      ).toBe(400);
      // Hold the final write so the in-flight request can be cancelled deterministically.
      let pending: Promise<Response>;
      await db.transaction(async tx => {
        await tx
          .select({ id: canvas.id })
          .from(canvas)
          .where(eq(canvas.id, slideRecord.id))
          .for('update');
        pending = publishSlides(id, 0, undefined, 2, undefined, attempt);
        await Bun.sleep(0);
        expect(await (await cancel('someone-else')).json()).toEqual({ data: { found: false } });
        expect(await (await cancel(id, crypto.randomUUID())).json()).toEqual({
          data: { found: false },
        });
        expect((await publishSlides(id, 0, undefined, 2, undefined, attempt)).status).toBe(409);
        expect(await (await cancel(id)).json()).toEqual({ data: { found: true } });
      });
      expect((await pending!).status).toBe(409);
      expect(await (await cancel(id)).json()).toEqual({ data: { found: false } });
      expect(await (await request(id, '/' + slideRecord.id + '/share')).json()).toEqual({
        data: null,
      });
      const createdSlides = await publishSlides(id, 0);
      expect(createdSlides.status).toBe(201);
      const slideshow = (await createdSlides.json()).data;
      expect(slideshow.slideCount).toBe(2);
      const liveTiles = (await (await request(id, '/?type=presentation&sharing=live')).json()).data
        .items;
      expect(liveTiles).toMatchObject([
        { id: slideRecord.id, sharing: 'live', presentation: true },
      ]);
      expect(JSON.stringify(liveTiles)).not.toContain(slideshow.token);
      expect((await canvasService.list(id, undefined, { type: 'classic' })).items).toHaveLength(0);
      const readSlide = () =>
        request(null, '/shared', 'POST', { token: slideshow.token, position: 1 });
      const publicSlide = await readSlide();
      expect(publicSlide.headers.get('X-Canvas-Slides')).toBe('2');
      expect(publicSlide.headers.get('Content-Type')).toBe('image/webp');
      expect((await publishSlides(id, 0, slideshow.token)).status).toBe(409);
      await canvasService.save(id, slideRecord.id, { ...deck, revision: 0 });
      // Fill the budget using another link's non-cover slides, then verify rollback.
      const full = await canvasService.create(id, deck);
      const [large] = await db
        .insert(canvasShare)
        .values({
          canvasId: full.id,
          scope: 'presentation',
          slideCount: 26,
          image: Buffer.from('cover'),
        })
        .returning({ token: canvasShare.token });
      await db.execute(sql`insert into canvas_share_slide (token,position,image)
        select ${large.token}, n, repeat('x',4194304)::bytea from generate_series(1,25) n`);
      expect((await publishSlides(id, 1, slideshow.token, 2, 0)).status).toBe(413);
      expect((await readSlide()).headers.get('X-Canvas-Revision')).toBe('0');
      await canvasService.delete(id, full.id, 0);
      expect(
        await db.select().from(canvasShareSlide).where(eq(canvasShareSlide.token, large.token)),
      ).toHaveLength(0);
      expect((await publishSlides(id, 1, slideshow.token, 2, 7)).status).toBe(409);
      expect((await publishSlides(id, 1, slideshow.token, 2, 0)).status).toBe(201);
      expect((await readSlide()).headers.get('X-Canvas-Revision')).toBe('1');
      await canvasService.save(id, slideRecord.id, {
        ...deck,
        revision: 1,
        document: { ...deck.document, type: 'classic' },
      });
      expect((await readSlide()).status).toBe(404);
      const versions = '/' + slideRecord.id + '/versions';
      const recover = '/' + slideRecord.id + '/recover';
      expect((await request('other', versions)).status).toBe(404);
      expect((await request('other', recover, 'POST', { revision: 0 })).status).toBe(404);
      expect((await request(id, recover, 'POST', { revision: 2 })).status).toBe(404);
      const history = (await (await request(id, versions)).json()).data;
      expect(history).toMatchObject([{ revision: 1 }, { revision: 0 }]);
      expect(history[0].document).toBeUndefined();
      expect(
        (await (await request(id, recover, 'POST', { revision: 0 })).json()).data.draft,
      ).toEqual(deck);
      for (let revision = 2; revision < 27; revision++)
        await canvasService.save(id, slideRecord.id, {
          ...deck,
          revision,
          title: 'Flight 50%_Plan',
        });
      const retained = await canvasService.versions(id, slideRecord.id);
      expect(retained).toHaveLength(25);
      expect(retained[24].revision).toBe(2);
      expect((await request(id, recover, 'POST', { revision: 1 })).status).toBe(404);
      expect(
        (await canvasService.list(id, undefined, { search: '%_plan', sharing: 'private' })).items,
      ).toHaveLength(1);
      expect((await canvasService.list(id, undefined, { search: '%Plan' })).items).toHaveLength(0);
      await canvasService.delete(id, slideRecord.id, 27);
      expect(
        await db.select().from(canvasVersion).where(eq(canvasVersion.canvasId, slideRecord.id)),
      ).toHaveLength(0);
      const saved = await canvasService.create(id);
      const path = '/' + saved.id;
      const link = path + '/share';
      const png = await sharp({
        create: { width: 1920, height: 1080, channels: 3, background: 'red' },
      })
        .png()
        .toBuffer();
      const publish = (owner: string | null, body: Uint8Array = png, revision = 0) =>
        viewer(owner).request(link + '?scope=page&revision=' + revision, {
          method: 'PUT',
          headers: { 'X-Requested-With': 'swubase', 'Content-Type': 'image/png' },
          body: new Uint8Array(body),
        });
      expect((await publish(null)).status).toBe(401);
      expect((await publish('other')).status).toBe(404);
      expect((await publish(id, new Uint8Array([0]))).status).toBe(400);
      expect((await publish(id, png, 42)).status).toBe(409);
      const published = await publish(id);
      expect(published.status).toBe(201);
      const { data: share } = await published.json();
      expect(share.scope).toBe('page');
      expect(share.liveRevision).toBeNull();
      expect((await canvasService.list(id, undefined, { sharing: 'fixed' })).items[0].id).toBe(
        saved.id,
      );
      expect(share.image).toBeUndefined();
      expect((await publish(id)).status).toBe(409);
      expect((await request('other', link)).status).toBe(404);
      expect((await request(id, link)).status).toBe(200);
      const token = { token: share.token };
      const image = await request(null, '/shared', 'POST', token);
      expect(image.headers.get('cache-control')).toContain('no-store');
      expect(image.headers.get('content-type')).toBe('image/webp');
      expect(await sharp(Buffer.from(await image.arrayBuffer())).metadata()).toMatchObject({
        width: 1920,
        height: 1080,
      });
      expect((await request('other', link, 'DELETE', token)).status).toBe(404);
      expect((await request(id, link, 'DELETE', token)).status).toBe(200);
      expect((await request(null, '/shared', 'POST', token)).status).toBe(404);
      const replacement = (await (await publish(id)).json()).data;
      expect(replacement.token).not.toBe(share.token);
      expect((await request(null, '/shared', 'POST', token)).status).toBe(404);
      expect((await request(null, '/assets/malicious.svg')).status).toBe(400);
      expect((await request(id, path)).headers.get('Cache-Control')).toContain('no-store');
      for (const [suffix, method, body] of [
        ['', 'GET', undefined],
        ['/duplicate', 'POST', { revision: 0 }],
        ['', 'PATCH', { ...blankCanvas(), revision: 0 }],
        ['', 'DELETE', { revision: 0 }],
      ] as const) {
        expect((await request('other', path + suffix, method, body)).status).toBe(404);
      }
      expect((await canvasService.list('other')).items).toHaveLength(0);
      const writes = await Promise.all(
        ['One', 'Two'].map(title =>
          request(id, path, 'PATCH', { ...blankCanvas(), title, revision: 0 }),
        ),
      );
      expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
      const fixed = await request(null, '/shared', 'POST', { token: replacement.token });
      expect(fixed.headers.get('X-Canvas-Revision')).toBeNull();
      expect(fixed.status).toBe(200);
      expect((await request(id, path, 'DELETE', { revision: 0 })).status).toBe(409);
      const duplicate = await canvasService.duplicate(id, saved.id, 1);
      expect(duplicate.document.pages[0].id).not.toBe(saved.document.pages[0].id);
      for (let i = 0; i < 11; i++) await canvasService.create(id);
      const first = await canvasService.list(id);
      expect(first.items).toHaveLength(12);
      expect((await canvasService.list(id, first.next!)).items.map(item => item.id)).toEqual([
        saved.id,
      ]);
      const draft = blankCanvas(),
        page = draft.document.pages[0],
        catalog = await getMergedCardList();
      const card = Object.values(catalog).find(
        c => c && !c.preview && Object.keys(c.variants).length > 1,
      )!;
      const [one, two] = Object.keys(card.variants);
      const placement = newCard(page, card.cardId, one, catalog);
      page.objects.push(placement);
      const secondPage = copyPage(page);
      draft.document.pages.push(secondPage);
      await canvasService.save(id, saved.id, { ...draft, revision: 1 });
      const slidesCopy = await canvasService.duplicate(id, saved.id, 2);
      expect(slidesCopy.document.pages).toHaveLength(2);
      expect(slidesCopy.document.pages[1].objects[1].id).not.toBe(secondPage.objects[1].id);
      expect(slidesCopy.document.pages[1].objects[1]).toMatchObject({ variantId: one });
      expect(
        (await canvasService.list(id)).items.find(t => t.id === slidesCopy.id)?.preview?.id,
      ).toBe(slidesCopy.document.pages[0].id);
      // Roll the test migration back so other development rows cannot change.
      await expect(
        db.transaction(async tx => {
          await migrateCanvasCards(tx, card.cardId, card.cardId, { [one]: two });
          const [row] = await tx.select().from(canvas).where(eq(canvas.id, saved.id));
          expect(row.revision).toBe(3);
          expect(row.document.pages[0].objects[1]).toMatchObject({
            id: placement.id,
            variantId: two,
          });
          expect(row.document.pages[1].objects[1]).toMatchObject({
            id: secondPage.objects[1].id,
            variantId: two,
          });
          throw Error('rollback fixture');
        }),
      ).rejects.toThrow('rollback fixture');
      expect((await request(id, path, 'DELETE', { revision: 2 })).status).toBe(200);
      expect((await request(null, '/shared', 'POST', { token: replacement.token })).status).toBe(
        404,
      );
      expect((await request(id, path)).status).toBe(404);
      const show = blankCanvas();
      show.document.type = 'presentation';
      const slide = copyPage(show.document.pages[0]);
      show.document.pages.push(slide);
      const objects = new Map<string, Uint8Array>();
      let storageFailure = false;
      const files = createUserFileService({
        available: () => true,
        publicUrl: key => 'https://images.swubase.com/' + key,
        async put(key, bytes) {
          objects.set(key, bytes);
        },
        async remove(key) {
          if (storageFailure) throw Error('test failure');
          objects.delete(key);
        },
      });
      const photo = new File([new Uint8Array(png)], 'picture.png', { type: 'image/png' });
      const upload = await files.create(id, photo);
      const pic = upload.id;
      const total = upload.byteSize + upload.thumbnailByteSize;
      await db
        .update(userFileStorage)
        .set({ quotaBytes: total })
        .where(eq(userFileStorage.userId, id));
      await expect(files.create(id, photo)).rejects.toMatchObject({ status: 409 });
      expect((await request(null, '/backgrounds/' + pic)).status).toBe(401);
      expect((await request('other', '/backgrounds/' + pic)).status).toBe(404);
      const bytes = new Uint8Array(objects.get(`user-files/${id}/${pic}.webp`)!);
      const fetchBackground = spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'image/webp' } }))
        .mockResolvedValueOnce(
          new Response('unavailable', { headers: { 'Content-Type': 'text/html' } }),
        );
      try {
        const exported = await request(id, '/backgrounds/' + pic);
        expect(fetchBackground).toHaveBeenCalledWith(
          upload.url,
          expect.objectContaining({ redirect: 'error' }),
        );
        expect(exported.status).toBe(200);
        expect(exported.headers.get('Content-Type')).toBe('image/webp');
        expect(new Uint8Array(await exported.arrayBuffer())).toEqual(bytes);
        expect((await request(id, '/backgrounds/' + pic)).status).toBe(404);
      } finally {
        fetchBackground.mockRestore();
      }
      slide.background = { ...slide.background, grain: false, imageId: crypto.randomUUID() };
      expect((await request(id, '/', 'POST', { draft: show })).status).toBe(400);
      slide.background.imageId = pic;
      expect(
        (
          await request(id, '/', 'POST', {
            draft: {
              ...show,
              document: { ...show.document, images: { [pic]: 'data:image/webp;base64,SGVsbG8=' } },
            },
          })
        ).status,
      ).toBe(400);
      const created = await request(id, '/', 'POST', { draft: show });
      expect(created.status).toBe(201);
      const presentation = (await created.json()).data;
      const duplicateShow = await canvasService.duplicate(id, presentation.id, 0);
      expect(duplicateShow.document.images?.[pic]).toBe(upload.url);
      expect(duplicateShow.document.type).toBe('presentation');
      const { images: _, ...layout } = duplicateShow.document;
      const fast = { title: show.title, revision: 0, document: layout };
      const otherImage = structuredClone(fast);
      otherImage.document.pages[1].background.imageId = crypto.randomUUID();
      expect((await request(id, '/' + duplicateShow.id, 'PATCH', otherImage)).status).toBe(400);
      layout.pages[0].background.imageId = pic;
      const quickSave = await request(id, '/' + duplicateShow.id, 'PATCH', fast);
      expect(quickSave.status).toBe(200);
      expect((await quickSave.json()).data.document.images).toBeUndefined();
      expect((await canvasService.get(id, duplicateShow.id)).document.images?.[pic]).toBe(
        upload.url,
      );
      const cover = (await canvasService.list(id)).items.find(t => t.id === duplicateShow.id);
      expect(cover?.images?.[pic]).toBe(upload.thumbnailUrl);
      const [stored] = await db.select().from(canvas).where(eq(canvas.id, duplicateShow.id));
      expect(stored.images).toBeNull();
      expect(stored.thumbnails).toBeNull();
      expect(JSON.stringify(stored.document)).not.toContain(upload.url);
      expect((await files.list(id, 0)).usedBytes).toBe(total);
      expect(objects.size).toBe(2);
      const fileApi = new Hono<AuthExtension>()
        .use('*', async (c, next) => {
          c.set('user', { id } as NonNullable<AuthExtension['Variables']['user']>);
          await next();
        })
        .route('/', createUserFilesRoute(files));
      const usage = async () =>
        (await (await fileApi.request('/' + pic + '/usage/canvases')).json()).data;
      const firstUsage = await usage();
      expect(firstUsage).toMatchObject({ count: 2, slides: 3 });
      await expect(files.canvasUsage('other', pic)).rejects.toMatchObject({ status: 404 });
      await expect(files.remove(id, pic)).rejects.toMatchObject({ status: 409 });
      expect(objects.size).toBe(2);
      const livePath = '/' + presentation.id + '/share';
      const sendImage = (owner: string | null, method: string, query: string, key?: string) =>
        viewer(owner).request(livePath + '?' + query, {
          method,
          headers: {
            'X-Requested-With': 'swubase',
            'Content-Type': 'image/png',
            ...(key ? { 'X-Canvas-Link': key } : {}),
          },
          body: new Uint8Array(png),
        });
      const createLive = 'scope=page&mode=live&revision=0';
      expect((await sendImage(id, 'PUT', createLive)).status).toBe(400);
      expect(
        (await sendImage(id, 'PUT', createLive + '&pageId=' + crypto.randomUUID())).status,
      ).toBe(400);
      const liveResponse = await sendImage(id, 'PUT', createLive + '&pageId=' + slide.id);
      expect(liveResponse.status).toBe(201);
      const live = (await liveResponse.json()).data;
      expect(live.liveRevision).toBe(0);
      const readLive = (revision?: number) =>
        request(null, '/shared', 'POST', { token: live.token, revision });
      expect((await readLive()).headers.get('X-Canvas-Revision')).toBe('0');
      expect((await readLive(0)).status).toBe(204);
      expect(
        (
          await request(id, '/' + presentation.id, 'PATCH', {
            ...show,
            revision: 0,
            title: 'Update',
          })
        ).status,
      ).toBe(200);
      const refresh = (owner: string | null, revision: number, key = live.token) =>
        sendImage(owner, 'PATCH', 'revision=' + revision, key);
      expect((await refresh(null, 1)).status).toBe(401);
      expect((await refresh('other', 1)).status).toBe(404);
      expect((await refresh(id, 1, crypto.randomUUID())).status).toBe(404);
      expect((await refresh(id, 0)).status).toBe(409);
      expect((await refresh(id, 1)).status).toBe(200);
      expect((await refresh(id, 1)).status).toBe(409);
      const newer = await readLive(0);
      expect(newer.status).toBe(200);
      expect(newer.headers.get('X-Canvas-Revision')).toBe('1');
      expect(newer.headers.get('content-type')).toBe('image/webp');
      await canvasService.save(id, presentation.id, {
        ...show,
        revision: 1,
        document: { ...show.document, type: 'classic' },
      });
      expect((await readLive()).status).toBe(404);
      expect((await refresh(id, 2)).status).toBe(404);
      // An Everything link survives the transition back to classic, even though a slide is hidden.
      const entire = await sendImage(id, 'PUT', 'scope=everything&mode=live&revision=2');
      expect(entire.status).toBe(201);
      const entireLink = (await entire.json()).data;
      await canvasService.save(id, presentation.id, { ...show, revision: 2 });
      await canvasService.save(id, presentation.id, {
        ...show,
        revision: 3,
        document: { ...show.document, type: 'classic' },
      });
      expect((await refresh(id, 5, entireLink.token)).status).toBe(409);
      expect((await refresh(id, 3, entireLink.token)).status).toBe(200);
      expect((await refresh(id, 4, entireLink.token)).status).toBe(200);
      expect((await refresh(id, 3, entireLink.token)).status).toBe(409);
      expect((await refresh(id, 4)).status).toBe(404);
      // A stale confirmation cannot silently remove newly edited backgrounds.
      await expect(files.remove(id, pic, firstUsage.confirmation)).rejects.toMatchObject({
        status: 409,
      });
      const latestUsage = await usage();
      expect(latestUsage).toMatchObject({ count: 2, slides: 3 });
      storageFailure = true;
      await expect(files.remove(id, pic, latestUsage.confirmation)).rejects.toThrow('test failure');
      expect((await usage()).confirmation).toBe(latestUsage.confirmation);
      storageFailure = false;
      const removal = await fileApi.request('/' + pic, {
        method: 'DELETE',
        headers: {
          'X-Requested-With': 'swubase',
          'X-Canvas-Confirmation': latestUsage.confirmation,
        },
      });
      expect(removal.status).toBe(200);
      expect(objects.size).toBe(0);
      expect((await files.list(id, 0)).usedBytes).toBe(0);
      const [cleared] = await db.select().from(canvas).where(eq(canvas.id, duplicateShow.id));
      expect(cleared.revision).toBe(2);
      expect(cleared.document.pages.every(p => !p.background.imageId)).toBe(true);
      const [hidden] = await db.select().from(canvas).where(eq(canvas.id, presentation.id));
      expect(hidden.document.pages[1].background).toEqual({ grain: true, aspects: [] });
      expect(hidden.document.pages[1].id).toBe(slide.id);
      expect((await request(id, '/' + duplicateShow.id, 'PATCH', fast)).status).toBe(409);
      const recovery = await request(id, '/', 'POST', {
        source: { id: duplicateShow.id, revision: 1 },
        draft: {
          title: 'Unsaved edits',
          document: { ...layout, pages: layout.pages.map(copyPage) },
        },
      });
      expect(recovery.status).toBe(201);
      const [recovered] = await db
        .select()
        .from(canvas)
        .where(eq(canvas.id, (await recovery.json()).data.id));
      expect(recovered.title).toBe('Unsaved edits');
      expect(recovered.document.pages).toHaveLength(2);
      expect(recovered.document.pages.every(p => !p.background.imageId)).toBe(true);
      expect(recovered.document.pages[1].background.grain).toBe(true);
      await canvasService.delete(id, duplicateShow.id, cleared.revision);
      const orphanCopy = await canvasService.create(
        id,
        { title: fast.title, document: layout },
        {
          id: duplicateShow.id,
          revision: 1,
        },
      );
      expect(orphanCopy.document.pages.every(p => !p.background.imageId)).toBe(true);
      // Simulate a missing file between the two read queries and a legacy
      // embedded image that must stay private until its last use is removed.
      const legacy = blankCanvas();
      const oldId = crypto.randomUUID();
      legacy.document.pages[0].background = { imageId: oldId, grain: false, aspects: [] };
      await db.update(canvas).set({ document: legacy.document }).where(eq(canvas.id, recovered.id));
      const fallback = await canvasService.get(id, recovered.id);
      expect(fallback.document.pages[0].background).toEqual({ grain: true, aspects: [] });
      const embedded = {
        [oldId]: 'data:image/webp;base64,' + Buffer.from(bytes).toString('base64'),
      };
      await db
        .update(canvas)
        .set({ images: embedded, thumbnails: embedded })
        .where(eq(canvas.id, recovered.id));
      const oldSave = await request(id, '/' + recovered.id, 'PATCH', {
        ...legacy,
        reuseImages: true,
        revision: 0,
      });
      expect(oldSave.status).toBe(200);
      expect((await canvasService.get(id, recovered.id)).document.images).toEqual(embedded);
      await canvasService.save(id, recovered.id, { ...blankCanvas(), revision: 1 });
      const [pruned] = await db.select().from(canvas).where(eq(canvas.id, recovered.id));
      expect(pruned.images).toBeNull();
      expect(pruned.thumbnails).toBeNull();
      expect((await files.list(id, 0)).usedBytes).toBe(0);
      const note = newLabel(page, 'note');
      note.text = 'Private note omitted from preview';
      page.objects.push(note);
      const withNote = await canvasService.create(id, draft);
      expect(JSON.stringify(await canvasService.list(id))).not.toContain(note.text);
      await db
        .update(canvas)
        .set({
          document: { ...draft.document, schemaVersion: 2 } as unknown as typeof draft.document,
        })
        .where(eq(canvas.id, withNote.id));
      expect(
        (await canvasService.list(id)).items.find(item => item.id === withNote.id)?.preview,
      ).toBeNull();
      expect(
        (await request(id, '/' + withNote.id, 'PATCH', { ...draft, revision: 0 })).status,
      ).toBe(409);
      expect((await request(id, '/' + withNote.id, 'DELETE', { revision: 0 })).status).toBe(200);
      const old = await canvasService.create(id);
      await db.update(canvas).set({ document: missing.document }).where(eq(canvas.id, old.id));
      const oldCard = missingPage.objects[1];
      missingPage.objects.push({ ...oldCard, id: crypto.randomUUID() });
      expect((await request(id, '/' + old.id, 'PATCH', { ...missing, revision: 0 })).status).toBe(
        200,
      );
      const copy = {
        draft: {
          title: 'Recovered',
          document: { schemaVersion: 1, pages: [copyPage(missingPage)] },
        },
        source: { id: old.id, revision: 0 },
      };
      expect((await request('other', '/', 'POST', copy)).status).toBe(400);
      expect((await request(id, '/', 'POST', copy)).status).toBe(201);
      const previewId = 'canvas-preview-' + crypto.randomUUID();
      const payload = { ...createPreviewCardPayloadTemplate(), cardId: previewId };
      const oldVariant = Object.keys(payload.variants)[0];
      const variants = buildPreviewVariantIdMap(payload, card);
      const original = await canvasService.create(id);
      const stale = blankCanvas();
      const before = blankCanvas().document.pages[0];
      stale.document.pages.push(before);
      before.objects.push(newCard(before, previewId, oldVariant, {}));
      try {
        await db.transaction(async tx => {
          await tx.insert(previewCard).values({
            cardId: previewId,
            payload,
            status: 'migrated',
            officialCardId: card.cardId,
          });
          await tx
            .update(canvas)
            .set({ document: stale.document })
            .where(eq(canvas.id, original.id));
          await migrateCanvasCards(tx, previewId, card.cardId, variants);
        });
        expect((await canvasService.get(id, original.id)).revision).toBe(1);
        const recovered = await canvasService.create(
          id,
          {
            title: 'Local changes',
            document: { schemaVersion: 1, pages: stale.document.pages.map(copyPage) },
          },
          original,
        );
        expect(recovered.document.pages[1].objects[1]).toMatchObject({
          cardId: card.cardId,
          variantId: variants[oldVariant],
        });
      } finally {
        await db.delete(previewCard).where(eq(previewCard.cardId, previewId));
      }
    } finally {
      await db.delete(user).where(eq(user.id, id));
    }
  },
  20000,
);
