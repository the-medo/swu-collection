import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { unlink } from 'node:fs/promises';
import app from '../app.ts';
import * as routeMatcher from '../lib/utils/routeMatcher.ts';
import { calendarSubscriptionService } from '../lib/calendar-subscription/service.ts';

afterEach(() => mock.restore());

for (const method of ['GET', 'HEAD']) {
  test.each([
    '/__swubase_audit_nonexistent_20261223.sql',
    '/__swubase_audit_nonexistent_20261223.zip',
    '/archive/db.sqlite',
    '/backup.BAK?download=1',
    '/dump%2Esql',
    '/decks/missing.sql.gz',
    '/users/missing.sql',
    '/users/missing.dump',
    '/users/a.b',
    '/users/a.b/calendar',
    '/users/a.b/tournaments',
    '/cards/detail/card.name',
    '/cards/detail/missing.png',
    '/artists/missing.js',
    '/artists/missing.sql',
    '/assets/missing.js',
    '/assets/missing.css?v=1.2',
    '/assets/missing',
    '/assets',
    '/favicon-missing.ico',
  ])(`${method} %s returns a file miss without rendering the app`, async path => {
    const meta = spyOn(routeMatcher, 'matchRouteAndFetchMetaTags').mockResolvedValue(null);
    const response = await app.request(path, { method, headers: { Accept: 'text/html' } });
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toContain('text/plain');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toBe(method === 'HEAD' ? '' : 'Not Found');
    expect(meta).not.toHaveBeenCalled();
  });

  test.each(['/api', '/api/unknown', '/api/unknown.json'])(
    `${method} %s stays in the API`,
    async path => {
      const response = await app.request(path, { method });
      expect(response.status).toBe(404);
      expect(response.headers.get('Content-Type')).toContain('application/json');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      if (method === 'HEAD') expect(await response.text()).toBe('');
      else expect(await response.json()).toEqual({ message: 'Not Found' });
    },
  );

  test.each([
    '/decks/10000000-0000-4000-8000-000000000001',
    '/cards/detail/332nd-stalwart?cardVariantId=one.two',
    '/tournaments/10000000-0000-4000-8000-000000000002/decks',
    '/artists/a.b.%20smith',
    '/users/abc123',
    '/users/abc123/calendar',
    '/users/abc123/tournaments',
  ])(`${method} %s keeps the app shell when metadata is unavailable`, async path => {
    spyOn(routeMatcher, 'matchRouteAndFetchMetaTags').mockResolvedValue(null);
    const response = await app.request(path, { method });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    if (method === 'HEAD') expect(await response.text()).toBe('');
    else expect(await response.text()).toContain('id="root"');
  });

  test(`${method} preserves a registered calendar download`, async () => {
    const body = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
    spyOn(calendarSubscriptionService, 'feed').mockResolvedValue(body);
    const response = await app.request('/api/calendar/fixture.ics', { method });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/calendar');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe(method === 'HEAD' ? '' : body);
  });
}

test.each([
  ['js', 'text/javascript'],
  ['zip', 'application/zip'],
])('real .%s files in the production build take precedence', async (extension, type) => {
  const path = `/assets/${crypto.randomUUID()}.${extension}`;
  const file = `frontend/dist${path}`;
  const contents = 'static fixture';
  await Bun.write(file, contents);
  try {
    for (const method of ['GET', 'HEAD']) {
      const response = await app.request(path, { method });
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toContain(type);
      expect(response.headers.get('Cache-Control')).toBeNull();
      expect(await response.text()).toBe(method === 'HEAD' ? '' : contents);
    }
  } finally {
    await unlink(file);
  }
});

test('card detail still receives server-rendered metadata', async () => {
  const response = await app.request('/cards/detail/332nd-stalwart');
  expect(await response.text()).toContain('<title>332nd Stalwart | SWUBase</title>');
});
