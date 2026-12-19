import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { officialCardListAsset } from '../../lib/cards/officialCardList.ts';
import {
  buildCardListUpdateSection,
  getOfficialCardList,
  getOfficialCardListVersion,
} from '../../lib/cards/cardListProvider.ts';
import { officialCardsRoute } from './official.ts';

const json = JSON.stringify(getOfficialCardList());
const version = getOfficialCardListVersion();
const path = `/${officialCardListAsset.file}`;

describe('public official card catalog', () => {
  test('the version and fetch integrity identify exactly the normalized official JSON', () => {
    const digest = createHash('sha256').update(json).digest();
    expect(version).toBe(`sha256-${digest.toString('hex')}`);
    expect(officialCardListAsset.integrity).toBe(`sha256-${digest.toString('base64')}`);
    expect(officialCardListAsset.file).toBe(`${version}.json.gz`);
    expect(buildCardListUpdateSection(version, version, {})).toEqual({
      needsUpdate: false,
      lastUpdated: version,
    });
    for (const old of [undefined, '2099-01-01T00:00:00.000Z', 'sha256-older']) {
      expect(buildCardListUpdateSection(old, version, {}).needsUpdate).toBe(true);
    }
  });

  test('serves the same public bytes with and without gzip', async () => {
    for (const encoding of ['br, gzip', 'gzip;q=0', 'identity', undefined]) {
      const response = await officialCardsRoute.request(path, {
        headers: encoding ? { 'Accept-Encoding': encoding, Cookie: 'test=ignored' } : {},
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
      expect(response.headers.get('Content-Type')).toContain('application/json');
      expect(response.headers.get('Set-Cookie')).toBeNull();
      expect(response.headers.get('Vary')).toBe('Accept-Encoding');
      if (encoding === 'br, gzip') {
        expect(response.headers.get('Content-Encoding')).toBe('gzip');
        expect(gunzipSync(await response.arrayBuffer()).toString() === json).toBe(true);
      } else {
        expect(response.headers.has('Content-Encoding')).toBe(false);
        expect((await response.text()) === json).toBe(true);
      }
    }
  });

  test('never caches a different version or returns current bytes for a stale URL', async () => {
    for (const file of ['missing', `sha256-${'0'.repeat(64)}.json.gz`]) {
      const response = await officialCardsRoute.request(`/${file}`);
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });
});
