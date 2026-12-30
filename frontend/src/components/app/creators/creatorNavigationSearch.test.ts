import { expect, test } from 'bun:test';
import { creatorDirectorySearchSchema, creatorReturnToSchema } from './creatorNavigationSearch.ts';
import { creatorPageSearchSchema } from './creatorPageSearch.ts';
import { discoverySchema } from '../../../../../shared/creators/contracts.ts';

test('return destinations preserve public filters and nested directory context', () => {
  for (const path of [
    '/content?page=2&language=en&tags=medium%3Aarticle',
    '/creators?q=Resource%20Academy&page=2',
    '/creators/resource-academy/articles?language=fr&returnTo=%2Fcreators%3Fq%3DResource',
  ])
    expect(creatorReturnToSchema.parse(path)).toBe(path);
});

test('old profile chains collapse to the current tab and original results', () => {
  const results = '/content?page=2&language=en';
  let previous = results;
  for (let i = 0; i < 12; i++) {
    const tab = i % 2 ? '/videos' : '';
    previous = `/creators/searaptor${tab}?returnTo=${encodeURIComponent(previous)}`;
  }
  const current = '/creators/searaptor/videos?language=fr';
  expect(creatorPageSearchSchema.parse({ returnTo: previous }).returnTo).toBe(results);
  expect(creatorReturnToSchema.parse(`${current}&returnTo=${encodeURIComponent(previous)}`)).toBe(
    `${current}&returnTo=${encodeURIComponent(results)}`,
  );
});

test('profiles cannot point back to themselves and result pages end the return chain', () => {
  const profile = '/creators/searaptor';
  expect(creatorPageSearchSchema.parse({ returnTo: profile }).returnTo).toBeUndefined();
  for (const invalid of [profile, '//example.com', '/creator-studio', '/content/123']) {
    const nested = `${profile}?returnTo=${encodeURIComponent(invalid)}`;
    expect(creatorReturnToSchema.parse(nested)).toBe(profile);
    expect(creatorPageSearchSchema.parse({ returnTo: nested }).returnTo).toBeUndefined();
  }
  const directory = '/creators?q=Reader&returnTo=%2Fcontent&page=2';
  expect(creatorReturnToSchema.parse(directory)).toBe('/creators?q=Reader&page=2');
});

test('return destinations reject other origins, private routes and malformed values', () => {
  for (const value of [
    'https://example.com/',
    '//example.com/content',
    '/\\example.com/content',
    '/content/../../admin',
    '/creator-studio',
    '/creators/resource-academy/claim',
    '/content/123',
    '/creators/%2e%2e/admin',
    '/content\n',
    '/creators?q=' + 'x'.repeat(4000),
    {},
    ['content'],
    null,
  ])
    expect(creatorReturnToSchema.parse(value)).toBeUndefined();
});

test('directory URLs retain query text and recover from invalid filters', () => {
  expect(
    creatorDirectorySearchSchema.parse({ q: 'Resource ', page: '2', language: 'en' }),
  ).toMatchObject({ q: 'Resource ', page: 2, language: 'en' });
  expect(
    creatorDirectorySearchSchema.parse({ page: -1, q: {}, language: 'invalid language!' }),
  ).toMatchObject({ page: 1, q: undefined, language: undefined });
});

test('regional language links select the whole language throughout creator browsing', () => {
  for (const schema of [creatorDirectorySearchSchema, creatorPageSearchSchema, discoverySchema]) {
    expect(schema.parse({ language: 'en-CA' }).language).toBe('en');
    expect(schema.parse({ language: 'es-MX' }).language).toBe('es');
    expect(schema.parse({ language: 'pt-BR' }).language).toBe('pt');
  }
});
