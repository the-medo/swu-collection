import { expect, spyOn, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import app from '../app.ts';
import { injectMetaTags, previewImage, thumbnail } from '../lib/utils/htmlTemplate.ts';
import * as catalog from '../lib/cards/cardListProvider.ts';
import { cardGroupService } from '../lib/card-groups/service.ts';

function readPreview(html: string) {
  const { document } = parseHTML(html);
  const one = (selector: string) => {
    const matches = document.head.querySelectorAll(selector);
    expect(matches).toHaveLength(1);
    return matches[0];
  };
  const meta = (key: string) =>
    one(`meta[${key.startsWith('og:') ? 'property' : 'name'}="${key}"]`).getAttribute('content');
  const title = one('title').textContent;
  const description = meta('description');
  const url = one('link[rel="canonical"]').getAttribute('href');
  const image = meta('og:image');
  expect(url).toStartWith('https://swubase.com/');
  expect(image).toStartWith('https://');
  expect(description).toBeTruthy();
  expect(meta('og:url')).toBe(url);
  expect(meta('og:title')).toBe(title);
  expect(meta('og:description')).toBe(description);
  expect(meta('og:site_name')).toBe('SWUBase');
  expect(meta('twitter:card')).toBe('summary_large_image');
  expect(meta('twitter:title')).toBe(title);
  expect(meta('twitter:description')).toBe(description);
  expect(meta('twitter:image')).toBe(image);
  expect(
    document.head.querySelector('meta[property="description"],meta[property="robots"]'),
  ).toBeNull();
  return { title, description, url, image, type: meta('og:type'), robots: meta('robots') };
}

test('replaces template defaults once and escapes dynamic text in title and attributes', () => {
  const template = `<html><head>
    <title lang='en'>Default</title><title>Old title</title>
    <meta property='description' content='default'>
    <meta content="don't keep" name='description'/><meta content="bad" PROPERTY="OG:TITLE">
    <meta name="twitter:image" content="old"><meta name="robots" content="noindex">
    <link href="/old" rel='canonical'><link rel="icon" href="/icon">
    <script>const text = '<meta name="description">';</script>
    </head><body><main>App</main></body></html>`;
  const hostile = `" $& </title><script>bad()</script> ' & <img src=x>`;
  const page = { path: '/meta?metaId=4&page=decks', title: hostile, description: hostile };
  const html = injectMetaTags(injectMetaTags(template, page), page);
  const { document } = parseHTML(html);
  expect(document.querySelectorAll('script')).toHaveLength(1);
  expect(document.querySelector('img')).toBeNull();
  expect(document.querySelector('link[rel=icon]')).toBeTruthy();
  expect(document.querySelector('main')?.textContent).toBe('App');
  expect(readPreview(html)).toMatchObject({
    title: hostile + ' | SWUBase',
    description: hostile,
    url: 'https://swubase.com' + page.path,
  });
  expect(html).toContain('metaId=4&amp;page=decks');
});

test('rejects credentials, non-HTTPS and signed URLs and uses the next safe image', () => {
  for (const unsafe of [
    'javascript:evil',
    'data:image/png;base64,abc',
    '//evil.invalid/x',
    'https://u:p@evil.invalid/',
    'http://example.org/',
    'https://127.0.0.1/image',
    'https://[::1]/image',
    'https://localhost/image',
    'https://example.org/?X-Amz-Signature=secret',
    'https://example.org/?api_key=secret',
  ]) {
    expect(previewImage(unsafe)).toBe(thumbnail('base-thumbnail'));
    expect(previewImage(unsafe, 'https://example.org/avatar.png#secret')).toBe(
      'https://example.org/avatar.png',
    );
  }
});

test.each([
  '/',
  '/about',
  '/developers',
  '/privacy',
  '/terms',
  '/support',
  '/companion',
  '/comparer',
  '/cards/search',
  '/cards/promos',
  '/artists',
  '/content',
  '/creators',
  '/teams',
  '/forum',
  '/battlefield-showcase',
  '/tools',
  '/tools/deck-format-converter',
  '/search',
  '/limited',
  '/limited/public',
  '/decks/public',
  '/collections/public',
  '/wantlists/public',
  '/tournaments/map',
  '/tournaments/featured',
  '/tournaments/all',
  '/tournaments/planetary-qualifiers',
])('%s has a single public preview in the initial response', async path => {
  const response = await app.request(
    'https://other.invalid' +
      path +
      (path === '/' ? '' : '/') +
      '?q=do-not-echo&utm_source=do-not-echo',
    { headers: { 'User-Agent': 'Twitterbot/1.0' } },
  );
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).not.toContain('do-not-echo');
  expect(readPreview(html)).toMatchObject({
    url: 'https://swubase.com' + path,
    robots: 'index, follow',
  });
});

test('keeps extension noindex and canonicalizes tournament directory and PQ links', async () => {
  const read = async (path: string) => readPreview(await (await app.request(path)).text());
  expect((await read('/extension')).robots).toBe('noindex, nofollow');
  expect((await read('/tournaments')).url).toBe('https://swubase.com/tournaments/featured');
  for (const week of ['all', 'wtw']) {
    const path = '/tournaments/planetary-qualifiers?weekId=' + week;
    expect((await read(path + '&utm_source=x')).url).toBe('https://swubase.com' + path);
  }
});

test('printing, set and published promo links use catalog images and normalized selections', async () => {
  const cards = spyOn(catalog, 'getMergedCardList').mockResolvedValue(
    catalog.getOfficialCardList(),
  );
  const id = crypto.randomUUID();
  const variant = '332nd-stalwart---4-twilight-of-the-republic';
  const group = spyOn(cardGroupService, 'getPublished').mockResolvedValue({
    id,
    title: 'Special cards',
    description: '',
    variantIds: ['missing', variant],
    published: true,
    sortOrder: 1,
    updatedAt: new Date().toISOString(),
  });
  const read = async (path: string) => readPreview(await (await app.request(path)).text());
  try {
    const card = '/cards/detail/332nd-stalwart';
    const selected = card + '?cardVariantId=' + variant;
    const image = 'https://images.swubase.com/cards/' + variant + '-front.webp';
    expect(await read(selected + '&cardComment=secret')).toMatchObject({
      image,
      url: 'https://swubase.com' + selected,
    });
    expect(await read(card + '/?cardVariantId=constructor')).toEqual(await read(card));
    const set = await read('/cards/sets/sor?csCategory=showcases&csVariant=bad');
    expect(set.title).toContain('Spark of Rebellion');
    expect(set.url).toBe(
      'https://swubase.com/cards/sets/sor?csCategory=leaders&csVariant=showcase',
    );
    expect(set.image).toContain('/cards/');
    expect(await read('/cards/groups/' + id + '?cgFinish=foil')).toMatchObject({
      image,
      title: 'Special cards | Foil Card Gallery | SWUBase',
    });
    expect((await read('/cards/promos?promoGroup=' + id)).image).toBe(image);
  } finally {
    cards.mockRestore();
    group.mockRestore();
  }
});

test.each([
  '/unknown',
  '/settings',
  '/settings/link/app',
  '/admin',
  '/messages',
  '/statistics/history',
  '/auth/reset-password',
  '/auth/verify',
  '/canvas/view',
  '/mcp/consent',
  '/crossfire/replay/example',
  '/creator-studio/articles',
  '/creators/test/claim',
  '/creators/test/other',
  '/decks/favorite',
  '/decks/your',
  '/decks/folder/example',
  '/decks/bad/edit',
  '/collections/your',
  '/collections/import',
  '/lists/your',
  '/wantlists/your',
  '/tournaments/calendar',
  '/tournaments/map/edit',
  '/teams/test/events',
  '/teams/test/statistics/decks',
  '/teams/test?teamTab=settings',
  '/users/test?userTab=transactions',
  '/users/test?userTab=reports',
  '/users/test/bad',
  '/users/test/decks',
  '/content/not-a-uuid',
  '/content?following=true',
  '/support?supportCheckout=success',
  '/forum/new',
  '/artists/%E0%A4%A',
  '/cards/sets/constructor',
  '/cards/detail/constructor',
  '/meta?metaId=4xyz',
  '/meta?page=constructor',
  '/tournaments/planetary-qualifiers?weekId=invalid',
])('%s keeps a neutral non-indexable shell', async path => {
  const response = await app.request(path + (path.includes('?') ? '&' : '?') + 'token=do-not-echo');
  expect(response.status).toBe(200);
  expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  const html = await response.text();
  expect(html).not.toContain('do-not-echo');
  const { document } = parseHTML(html);
  expect(document.title).toBe('SWUBase');
  expect(document.querySelector('meta[name=robots]')?.getAttribute('content')).toBe(
    'noindex, nofollow',
  );
  expect(
    document.querySelector('meta[property^="og:"],meta[name^="twitter:"],link[rel=canonical]'),
  ).toBeNull();
  expect(document.getElementById('root')).toBeTruthy();
});

test('a failed metadata lookup returns a non-indexable app shell without the error details', async () => {
  const failed = spyOn(cardGroupService, 'getPublished').mockRejectedValue(new Error('PRIVATE'));
  const logged = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await app.request('/cards/groups/' + crypto.randomUUID());
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    const html = await response.text();
    expect(html).toContain('id="root"');
    expect(html).not.toContain('PRIVATE');
    expect(html).not.toContain('og:title');
    expect(logged.mock.calls.flat().join(' ')).not.toContain('PRIVATE');
  } finally {
    failed.mockRestore();
    logged.mockRestore();
  }
});
