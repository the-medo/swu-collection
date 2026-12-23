import { delay } from './delay.ts';

const REQUEST_GAP_MS = 2_000;
const RETRY_DELAY_MS = 5_000;
const RETRIES = 3;
const MAX_WAIT_MS = 5 * 60_000;

export class ImportPausedError extends Error {}

type Options = {
  fetchImplementation?: (url: string) => Promise<Response>;
  wait?: (ms: number) => Promise<unknown>;
};

function retryDelay(value: string | null) {
  if (!value) return RETRY_DELAY_MS;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Math.max(RETRY_DELAY_MS, ms || 0);
}

// A single queue for the entire import, including CDN traffic. Finish reading each
// response before starting the gap, even if a future caller requests cards concurrently.
export function createOfficialRequest({
  fetchImplementation = url =>
    fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) }),
  wait = delay,
}: Options = {}) {
  let queue = Promise.resolve();
  let pause = 0;
  let stopped: ImportPausedError | undefined;

  async function request(url: string) {
    if (stopped) throw stopped;
    let redirects = 0;
    let attempt = 0;
    while (true) {
      if (pause) await wait(pause);
      pause = REQUEST_GAP_MS;
      let status = 0;
      try {
        const response = await fetchImplementation(url);
        status = response.status;
        if (!response.ok) {
          await response.body?.cancel();
          const retryAfter = response.headers.get('Retry-After');
          if (retryAfter) {
            pause = retryDelay(retryAfter);
            if (pause > MAX_WAIT_MS) {
              stopped = new ImportPausedError(
                `Stopping import. Server requested Retry-After: ${retryAfter}`,
              );
              throw stopped;
            }
          }
          // Automatic redirects would bypass the gap before the next request.
          if ([301, 302, 303, 307, 308].includes(status)) {
            const location = response.headers.get('Location');
            const next = location && new URL(location, url);
            if (!next || next.protocol !== 'https:' || ++redirects > 5) {
              throw new Error(`Invalid or excessive redirects fetching ${url}`);
            }
            url = next.href;
            continue;
          }
          pause = Math.max(pause, RETRY_DELAY_MS);
          throw new Error(`HTTP ${status} fetching ${url}`);
        }
        const body = await response.arrayBuffer();
        return new Response(body, { headers: response.headers });
      } catch (error) {
        if (
          stopped ||
          attempt === RETRIES ||
          (status >= 300 && status < 400) ||
          (status >= 400 && status < 500 && ![408, 429].includes(status))
        ) {
          throw error;
        }
        pause = Math.max(pause, RETRY_DELAY_MS);
        attempt++;
        console.error(
          `Request failed. Retrying in ${pause / 1000}s (${attempt}/${RETRIES}): ${url}`,
          error,
        );
      }
    }
  }

  return (url: string) => {
    const result = queue.then(() => request(url));
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  };
}

export const fetchWithRetry = createOfficialRequest();
export type OfficialRequest = typeof fetchWithRetry;
