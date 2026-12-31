import type { GameRecord, SessionTracker } from '../../shared/karabast/tracker.ts';
import { el } from './decks/elements.ts';
declare const SWUBASE_ORIGIN: string;
declare const SWUBASE_FIREFOX: boolean;

async function panelTotals(owner: string, params: URLSearchParams, signal?: AbortSignal) {
  const port = chrome.runtime.connect({ name: 'panel-tracker' });
  const deadline = AbortSignal.timeout(7000);
  const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const result = await new Promise(resolve => {
      port.onMessage.addListener(resolve);
      port.onDisconnect.addListener(() => resolve(null));
      cancel.addEventListener('abort', () => resolve(null), { once: true });
      cancel.throwIfAborted();
      port.postMessage({ owner, query: params.toString() });
    });
    return result ? Response.json(result) : Response.error();
  } finally {
    port.disconnect();
  }
}

export async function showTracker(
  container: HTMLElement,
  owner: string,
  deckId?: string,
  signal?: AbortSignal,
) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 1);
  const params = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
  if (deckId) params.set('deckId', deckId);
  // Firefox partitions the iframe's cookies by the top-level Karabast site.
  // Only the extension background page can use the SWUBase session here.
  const response =
    SWUBASE_FIREFOX && window !== top
      ? await panelTotals(owner, params, signal)
      : await fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/tracker?' + params, {
          credentials: 'include',
          cache: 'no-store',
          redirect: 'error',
          headers: { 'X-Swubase-Account': owner },
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(6000)])
            : AbortSignal.timeout(6000),
        });
  if (!response.ok) return;
  const { data }: { data: SessionTracker } = await response.json();
  if (signal?.aborted || !data?.today) return;
  function tally(label: string, r: GameRecord) {
    const games = r.wins + r.losses + r.draws;
    const item = el(
      'span',
      'tally',
      el('small', '', label),
      el(
        'strong',
        '',
        games
          ? r.wins + 'W · ' + r.losses + 'L' + (r.draws ? ' · ' + r.draws + 'D' : '')
          : 'No games',
      ),
    );
    if (games && container.classList.contains('tracker')) {
      const score = item.querySelector('strong')!;
      score.replaceChildren(
        el('span', 'won', r.wins + 'W'),
        ' · ',
        el('span', 'lost', r.losses + 'L'),
      );
      if (r.draws) score.append(' · ' + r.draws + 'D');
      const line = el('span', 'bar');
      for (const [result, n] of [
        ['won', r.wins],
        ['draw', r.draws],
        ['lost', r.losses],
      ] as const) {
        if (!n) continue;
        const segment = el('span', result);
        segment.style.flex = String(n);
        line.append(segment);
      }
      item.append(line);
    }
    item.title =
      games +
      ' Karabast games' +
      (games ? ' · ' + Math.round((r.wins / games) * 100) + '% wins' : '');
    return item;
  }
  container.replaceChildren(
    tally('Today', data.today),
    ...(data.deck ? [tally('This deck · all time', data.deck)] : []),
  );
  container.hidden = false;
}
