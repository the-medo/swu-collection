import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { manageInitialMetadata } from './initialMetadata.ts';

test('client metadata takes over without duplicates and route changes retire only initial tags', async () => {
  const { document } = parseHTML(`<html><head>
    <title>Original</title><link rel="canonical" href="https://swubase.com/about">
    <meta property="og:title" content="Original"><meta name="twitter:title" content="Original">
    <meta name="description" content="Original"><meta name="robots" content="index, follow">
    <meta name="referrer" content="no-referrer">
    </head><body></body></html>`);
  const cleanup = manageInitialMetadata(document);
  const { head } = document;
  const title = document.createElement('title');
  title.textContent = 'Client';
  head.prepend(title);
  for (const name of ['robots', 'description']) {
    const tag = document.createElement('meta');
    tag.name = name;
    tag.content = name === 'robots' ? 'noindex' : 'New description';
    head.append(tag);
  }
  await Promise.resolve();
  expect(head.querySelectorAll('title')).toHaveLength(1);
  expect(head.querySelectorAll('meta[name=robots]')).toHaveLength(1);
  expect(head.querySelectorAll('meta[name=description]')).toHaveLength(1);
  expect(head.querySelector('link[rel=canonical]')).toBeTruthy();
  cleanup(true);
  expect(document.title).toBe('Client');
  expect(head.querySelector('meta[name=description]')?.getAttribute('content')).toBe(
    'New description',
  );
  expect(head.querySelector('meta[name=robots]')?.getAttribute('content')).toBe('noindex');
  expect(head.querySelector('meta[name=referrer]')).toBeTruthy();
  expect(
    head.querySelector('link[rel=canonical],meta[property^="og:"],meta[name^="twitter:"]'),
  ).toBeNull();
});

test('changing a selection retires the preview without clearing the route title or robots', () => {
  const { document } = parseHTML(`<html><head>
    <title>Artist</title><link rel="canonical" href="https://swubase.com/artists/artist">
    <meta property="og:image" content="https://example.org/painting.webp">
    <meta name="description" content="Painting"><meta name="robots" content="index, follow">
    </head><body></body></html>`);
  const cleanup = manageInitialMetadata(document);
  cleanup(false);
  expect(document.title).toBe('Artist');
  expect(document.head.querySelector('meta[name=robots]')).toBeTruthy();
  expect(
    document.head.querySelector('link[rel=canonical],meta[property^="og:"],meta[name=description]'),
  ).toBeNull();
  cleanup(true);
  expect(document.head.querySelector('meta[name=robots]')).toBeNull();
});
