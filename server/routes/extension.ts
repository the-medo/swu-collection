import { Hono } from 'hono';
import { companionVersion } from '../../extension/version.ts';

// Only the fixed production package is downloadable. Keep the offline store kit
// and any other builds outside the website's static file roots.
const filename = `swubase-companion-${companionVersion}.zip`;
const release = () => Bun.file(`.swubase/chrome-store/${filename}`);

export const extensionRoute = new Hono()
  .use('*', async (c, next) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Cache-Control', 'no-store');
    await next();
  })
  .get('/', async c => {
    const file = release();
    const bytes = (await file.exists()) ? file.size : 0;
    return c.json({ data: { version: companionVersion, bytes } });
  })
  .get('/download', async c => {
    const file = release();
    if (!(await file.exists()) || !file.size)
      return c.json({ message: 'Download temporarily unavailable.' }, 503);
    c.header('Content-Type', 'application/zip');
    c.header('Content-Disposition', `attachment; filename="${filename}"`);
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(await file.arrayBuffer());
  });
