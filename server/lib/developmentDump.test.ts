import { expect, test } from 'bun:test';
import { getDevelopmentDump } from './developmentDump.ts';

const origin = 'https://downloads.example.test';
const key = 'sanitized/latest.json';
const sha256 = 'a'.repeat(64);
const artifactUrl = `${origin}/sanitized/generations/swubase-clean-db-123-${sha256.slice(0, 16)}.dmp`;
const data = { artifactUrl, sha256, generatedAt: '2026-01-01T10:00:00Z', sizeBytes: 123 };
const valid = { ...data, formatVersion: 1, postgresMajor: '16', sourceBackupTimestamp: '123' };

test('only returns validated generation metadata with no account or storage authorization', async () => {
  const result = await getDevelopmentDump(origin + '/', '/' + key, async (url, options) => {
    expect(url.href).toBe(`${origin}/${key}`);
    expect(options.redirect).toBe('error');
    expect(options.headers).toBeUndefined();
    return Response.json(valid);
  });
  expect(result).toEqual({ ...data, manifestUrl: `${origin}/${key}` });
});

test('rejects unsafe configuration before making a request', async () => {
  for (const [base, path] of [
    ['http://example.test', key],
    ['https://user:pass@example.test', key],
    [origin, 'https://elsewhere.test/latest.json'],
  ]) {
    await expect(getDevelopmentDump(base, path, async () => Response.json(valid))).rejects.toThrow(
      'Invalid public sanitized manifest URL',
    );
  }
});

test('rejects incompatible manifests, mutable copies, other directories and other origins', async () => {
  for (const change of [
    { formatVersion: 2 },
    { postgresMajor: 15 },
    { sizeBytes: 0 },
    { sha256: 'bad' },
    { sha256: 'b'.repeat(64) },
    { artifactUrl: `${origin}/sanitized/swubase-clean-db.dmp` },
    { artifactUrl: artifactUrl.replace('sanitized', 'other') },
    { artifactUrl: artifactUrl.replace(origin, 'https://elsewhere.test') },
    { artifactUrl: artifactUrl + '?token=abc' },
  ]) {
    await expect(
      getDevelopmentDump(origin, key, async () => Response.json({ ...valid, ...change })),
    ).rejects.toThrow();
  }
  await expect(
    getDevelopmentDump(origin, key, async () => new Response(null, { status: 404 })),
  ).rejects.toThrow('HTTP 404');
});
