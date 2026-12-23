import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import type { AuthExtension } from '../auth/auth.ts';
import { createDevelopersRoute } from './developers.ts';

const snapshot = {
  manifestUrl: 'https://example.test/manifest.json',
  artifactUrl: 'https://example.test/generations/test.dmp',
  sha256: 'a'.repeat(64),
  generatedAt: '2026-12-01T00:00:00Z',
  sizeBytes: 12,
};

function signedIn(load: () => Promise<typeof snapshot>) {
  return new Hono<AuthExtension>()
    .use('*', async (c, next) => {
      c.set('user', { id: 'ordinary-user' } as AuthExtension['Variables']['user']);
      return next();
    })
    .route('/', createDevelopersRoute(load));
}

test('anonymous page visitors receive no links and trigger no upstream lookup', async () => {
  let requests = 0;
  const response = await createDevelopersRoute(async () => {
    requests++;
    return snapshot;
  }).request('/database');
  expect(response.status).toBe(401);
  expect(requests).toBe(0);
});

test('any signed-in user can see the public links without opting in', async () => {
  const response = await signedIn(async () => snapshot).request('/database');
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(await response.json()).toEqual({ data: snapshot });
});

test('an unavailable manifest produces a retryable error without upstream details', async () => {
  const response = await signedIn(async () => {
    throw new Error('upstream details');
  }).request('/database');
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('upstream details');
});
