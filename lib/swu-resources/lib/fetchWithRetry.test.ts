import { describe, expect, mock, test } from 'bun:test';
import { createOfficialRequest } from './fetchWithRetry.ts';

describe('fetchWithRetry', () => {
  test('retries three times with a five-second wait and returns a recovered response', async () => {
    const recoveredResponse = new Response('{}', { status: 200 });
    const fetchImplementation = mock(async () => {
      if (fetchImplementation.mock.calls.length < 4) {
        return new Response('', { status: 503 });
      }
      return recoveredResponse;
    });
    const wait = mock(async () => {});

    const response = await createOfficialRequest({ fetchImplementation, wait })(
      'https://example.test/card',
    );

    expect(await response.json()).toEqual({});
    expect(fetchImplementation).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledWith(5_000);
  });

  test('throws the final error after all retries are exhausted', async () => {
    const fetchImplementation = mock(async () => {
      throw new Error('connection reset');
    });
    const wait = mock(async () => {});

    await expect(
      createOfficialRequest({ fetchImplementation, wait })('https://example.test/card'),
    ).rejects.toThrow('connection reset');
    expect(fetchImplementation).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(3);
  });
});

test('serializes API, retries and image requests, even when submitted together', async () => {
  const events: string[] = [];
  let attempts = 0;
  const request = createOfficialRequest({
    wait: async ms => {
      events.push('wait ' + ms);
    },
    fetchImplementation: async url => {
      events.push(url);
      if (++attempts === 2)
        return new Response('', { status: 429, headers: { 'Retry-After': '8' } });
      return new Response('ok');
    },
  });
  await Promise.all(['list', 'detail', 'front', 'back'].map(request));
  expect(events).toEqual([
    'list',
    'wait 2000',
    'detail',
    'wait 8000',
    'detail',
    'wait 2000',
    'front',
    'wait 2000',
    'back',
  ]);
});

test('does not immediately retry permanent failures or let a rejection bypass the queue', async () => {
  const events: string[] = [];
  const request = createOfficialRequest({
    wait: async ms => {
      events.push(String(ms));
    },
    fetchImplementation: async url => {
      events.push(url);
      return new Response('missing', { status: 404 });
    },
  });
  const result = await Promise.allSettled(['first', 'second'].map(request));
  expect(result.every(r => r.status === 'rejected')).toBe(true);
  expect(events).toEqual(['first', '5000', 'second']);
});

test('redirects wait in the same queue and cannot downgrade to HTTP', async () => {
  const events: string[] = [];
  const request = createOfficialRequest({
    wait: async ms => {
      events.push(String(ms));
    },
    fetchImplementation: async url => {
      events.push(url);
      if (url.endsWith('/old'))
        return new Response(null, { status: 302, headers: { Location: '/new' } });
      if (url.endsWith('/bad')) return Response.redirect('http://example.test/unsafe');
      return new Response('ok');
    },
  });
  const result = await request('https://example.test/old');
  expect(await result.text()).toBe('ok');
  await expect(request('https://example.test/bad')).rejects.toThrow('redirects');
  expect(events).toEqual([
    'https://example.test/old',
    '2000',
    'https://example.test/new',
    '2000',
    'https://example.test/bad',
  ]);
});

test('date Retry-After is respected and a long pause stops the entire request queue', async () => {
  const waits: number[] = [];
  let calls = 0;
  const request = createOfficialRequest({
    wait: async ms => {
      waits.push(ms);
    },
    fetchImplementation: async () => {
      calls++;
      const retry = calls === 1 ? new Date(Date.now() + 30000).toUTCString() : '86400';
      return new Response(null, { status: 429, headers: { 'Retry-After': retry } });
    },
  });
  await expect(request('first')).rejects.toThrow('Stopping import');
  await expect(request('next')).rejects.toThrow('Stopping import');
  expect(calls).toBe(2);
  expect(waits).toHaveLength(1);
  expect(waits[0]).toBeGreaterThan(28000);
});
