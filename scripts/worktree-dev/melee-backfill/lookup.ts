import { parseHTML } from 'linkedom';
import { meleeProfileUrl, meleeUsernameSchema } from '../../../shared/lib/meleeConnection.ts';
import { decklistIdentity } from '../../../server/lib/melee/identity.ts';
import { parseMeleeProfile } from '../../../server/lib/melee/profile.ts';
import { eventId, isGuid, type Candidate } from './inventory.ts';

export const parserVersion = 1;
export const timeoutMs = 20_000;
export const minimumDelayMs = 1000;
export const maximumDelayMs = 1250;
export const averageDelayMs = (minimumDelayMs + maximumDelayMs) / 2;
const maxBytes = 2_000_000;

export type Task = Candidate & {
  state: 'pending' | 'verify';
  username: string | null;
  guid: string | null;
  sample: number;
  retries: number;
  due: number;
};

export type Result = { retryAt?: number } & (
  | { kind: 'success'; guid: string; username: string }
  | {
      kind:
        | 'unavailable'
        | 'unexpected'
        | 'blocked'
        | 'layout'
        | 'conflict'
        | 'throttled'
        | 'transient';
      reason: string;
    }
);

export type RequestPage = (url: string, init: RequestInit) => Promise<Response>;

export function retryAt(header: string | null, now: number) {
  if (!header) return;
  const value = header.trim();
  const at = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  if (!Number.isNaN(at) && at > now) return Math.min(at, 8640000000000000);
}

async function readBody(response: Response) {
  if (Number(response.headers.get('content-length')) > maxBytes) return;
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString('utf8');
      bytes += value.byteLength;
      if (bytes > maxBytes) return;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function parsePage(task: Task, html: string): Result {
  if (task.state === 'verify') {
    try {
      const profile = parseMeleeProfile(html, task.username!);
      return profile.meleeUserId === task.guid
        ? { kind: 'success', guid: profile.meleeUserId, username: profile.username }
        : { kind: 'conflict', reason: 'profile-mismatch' };
    } catch {
      return { kind: 'layout', reason: 'profile-unrecognized' };
    }
  }
  const { document } = parseHTML(html);
  const eventFields = document.querySelectorAll('input#tournament-id-field');
  // Historical data has no corresponding live standings to corroborate a missing event.
  if (eventFields.length !== 1 || !eventFields[0]?.getAttribute('value'))
    return { kind: 'layout', reason: 'missing-event-marker' };
  if (eventFields[0].getAttribute('value') !== task.event)
    return { kind: 'conflict', reason: 'event-mismatch' };
  const images = document.querySelectorAll('a[href] > img.decklist-profile-image');
  if (images.length > 1) return { kind: 'conflict', reason: 'multiple-authors' };
  const alt = images[0]?.getAttribute('alt')?.trim();
  const handle = images[0]?.parentElement
    ?.getAttribute('href')
    ?.match(/\/Profile\/Index\/([a-z0-9_-]+)\/?$/i)?.[1];
  if (alt && handle && alt.toLowerCase() !== handle.toLowerCase())
    return { kind: 'conflict', reason: 'author-mismatch' };
  const author = decklistIdentity(document, task.event);
  if (!author) return { kind: 'unexpected', reason: 'missing-author' };
  return { kind: 'success', guid: author.guid, username: author.username };
}

export async function lookup(task: Task, request: RequestPage, now: () => number): Promise<Result> {
  if (!eventId.test(task.event) || !isGuid(task.deck)) throw new Error('Invalid inventory key');
  const url =
    task.state === 'verify'
      ? meleeProfileUrl(meleeUsernameSchema.parse(task.username))
      : 'https://melee.gg/Decklist/View/' + task.deck;
  return requestDocument(
    request,
    now,
    url,
    'html',
    { Accept: 'text/html', 'User-Agent': 'SWUBase/1.0 (+https://swubase.com)' },
    html => parsePage(task, html),
  );
}

export type Failure = Exclude<Result, { kind: 'success' }>;
export async function requestDocument<T extends { kind: 'success' }>(
  request: RequestPage,
  now: () => number,
  url: string,
  format: 'html' | 'json',
  headers: Record<string, string>,
  parse: (text: string) => T | Failure,
  body?: URLSearchParams,
): Promise<(T & { retryAt?: number }) | Failure> {
  if (new URL(url).origin !== 'https://melee.gg') throw new Error('Invalid origin');
  let response: Response | undefined;
  let hint: number | undefined;
  try {
    response = await request(url, {
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
      method: body ? 'POST' : 'GET',
      headers,
      body,
    });
    const status = response.status;
    hint = retryAt(response.headers.get('retry-after'), now());
    const http = { reason: 'http-' + status, retryAt: hint };
    if (status === 429) return { kind: 'throttled', ...http };
    if (status === 401 || status === 403) return { kind: 'blocked', ...http };
    if (response.headers.get('cf-mitigated') === 'challenge')
      return { kind: 'blocked', reason: 'challenge', retryAt: hint };
    if (status >= 300 && status < 400) return { kind: 'layout', ...http };
    if (status === 404 || status === 410) return { kind: 'unavailable', ...http };
    if (status === 408 || status >= 500) return { kind: 'transient', ...http };
    if (status !== 200) return { kind: 'unexpected', ...http };
    const media = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (media !== 'text/html' && (format !== 'json' || media !== 'application/json'))
      return { kind: 'unexpected', reason: 'non-' + format, retryAt: hint };
    const text = await readBody(response);
    if (text === undefined)
      return { kind: 'unexpected', reason: 'oversize-or-empty', retryAt: hint };
    const challenge =
      media === 'text/html' &&
      /<title[^>]*>\s*(just a moment|access denied|sign in|log ?in|captcha)\b/i.test(text);
    const blocked: Failure = { kind: 'blocked', reason: 'challenge', retryAt: hint };
    if (format === 'json' && media !== 'application/json')
      return challenge ? blocked : { kind: 'layout', reason: 'non-json', retryAt: hint };
    try {
      const parsed = parse(text);
      if (challenge && parsed.kind === 'layout') return blocked;
      return { ...parsed, retryAt: hint };
    } catch {
      return challenge ? blocked : { kind: 'layout', reason: 'parse-failed', retryAt: hint };
    }
  } catch {
    return { kind: 'transient', reason: 'network', retryAt: hint };
  } finally {
    if (response && !response.bodyUsed) await response.body?.cancel().catch(() => {});
  }
}
