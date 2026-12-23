import { expect, test } from 'bun:test';
import { availableUpdate, newerVersion } from '../src/updates.ts';

test('Chrome versions use up to four numeric components and ignore missing trailing zeros', () => {
  expect(newerVersion('0.10.0', '0.9.9')).toBe(true);
  expect(newerVersion('1.0.0.1', '1')).toBe(true);
  for (const candidate of [
    '1',
    '1.0.0.0',
    '0.99',
    '2.0-beta',
    '02',
    '65536',
    '2.',
    '2.1.1.2.3',
    42,
    null,
  ])
    expect(newerVersion(candidate, '1.0')).toBe(false);
  expect(newerVersion('1', '0.0')).toBe(false);
});

test('only unpacked builds check the release, cache per origin and dismiss per version', async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  const state: Record<string, unknown> = {};
  let installType = 'normal';
  let calls = 0;
  let release: unknown = { version: '0.16.0', bytes: 1000 };
  const real = globalThis.fetch;
  try {
    Object.defineProperty(globalThis, 'chrome', {
      configurable: true,
      value: {
        management: { getSelf: async () => ({ installType }) },
        runtime: { getManifest: () => ({ version: '0.15.0' }) },
        storage: {
          local: {
            get: async () => state,
            set: async (values: object) => Object.assign(state, values),
          },
        },
      },
    });
    globalThis.fetch = Object.assign(
      async (_url: unknown, options?: RequestInit) => {
        expect(options?.credentials).toBe('omit');
        expect(options?.redirect).toBe('error');
        calls++;
        if (!release) throw Error('offline');
        return Response.json({ data: release });
      },
      { preconnect: real.preconnect },
    ) as typeof fetch;
    const origin = 'https://swubase.com';
    expect(await availableUpdate(origin)).toBeUndefined();
    installType = 'unknown';
    expect(await availableUpdate(origin)).toBeUndefined();
    expect(calls).toBe(0);
    installType = 'development';
    const notice = await availableUpdate(origin);
    expect(notice?.version).toBe('0.16.0');
    await notice!.dismiss();
    expect(await availableUpdate(origin)).toBeUndefined();
    expect(calls).toBe(1);
    expect((await availableUpdate('http://localhost:5173'))?.version).toBe('0.16.0');
    const cache = state['release:' + origin] as { checkedAt: number };
    cache.checkedAt -= 6 * 3600 * 1000;
    for (const invalid of [
      { version: '1', bytes: 0 },
      { version: '1', bytes: -1 },
      { version: '1.2beta', bytes: 3 },
      {},
    ]) {
      release = invalid;
      expect(await availableUpdate(origin)).toBeUndefined();
    }
    release = null;
    await expect(availableUpdate(origin)).rejects.toThrow('offline');
    release = { version: '0.17.0', bytes: 1 };
    expect((await availableUpdate(origin))?.version).toBe('0.17.0');
  } finally {
    globalThis.fetch = real;
    if (old) Object.defineProperty(globalThis, 'chrome', old);
    else Reflect.deleteProperty(globalThis, 'chrome');
  }
});
