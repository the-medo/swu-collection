import { brand, button, el, icon } from './decks/elements.ts';
import { showTracker } from './tracker.ts';
import { gameNote } from './note.ts';
import type { PanelView } from './panel.ts';
declare const SWUBASE_ORIGIN: string;

function mount() {
  const mode = new URLSearchParams(location.search).get('mode');
  const dialog = mode !== 'chat';
  const root = document.querySelector('main')!;
  root.className = dialog ? 'dialog' : 'chat';
  let tabId: number | undefined;
  let current: PanelView | undefined;
  let trackerRequest: AbortController | undefined;
  let generation = 0;
  let needsVerification = true;
  let busy = false;
  const status = el('span', 'status');
  const metrics = el('span', 'metrics');
  const result = el('strong', 'outcome');
  const tracker = el('div', 'tracker');
  const replay = el('a', 'primary', icon('replay'), 'Watch replay');
  replay.target = '_blank';
  replay.rel = 'noopener noreferrer';
  const feedback = el('small', 'feedback');
  feedback.setAttribute('role', 'status');
  const note = gameNote(() => void read());
  const count = el('span', 'count');
  const markLabel = el('span');
  const mark = button(
    'primary',
    'Bookmark position',
    () => void bookmark(),
    icon('bookmark'),
    markLabel,
    count,
  );
  const actions = el('div', 'actions', mark, replay);
  const skipped = el('span', 'skipped', 'Only games reaching round 2 count.');
  const heading = el('div', 'row heading', brand(), ...(dialog ? [metrics] : []), status);
  root.append(
    heading,
    ...(dialog
      ? [result, el('div', 'summary', tracker, actions, skipped), note.editor]
      : [note.editor, actions]),
    feedback,
  );
  feedback.hidden = true;

  function timing() {
    if (!current || !dialog) return;
    const { summary, round, startedAt } = current;
    const seconds =
      summary?.seconds ?? Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
    const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    metrics.replaceChildren(
      icon('recent'),
      duration +
        (round
          ? ' · ' + (summary ? round + (round === 1 ? ' round' : ' rounds') : 'Round ' + round)
          : ''),
    );
  }
  if (mode === 'live') window.setInterval(timing, 1000);

  function render(view?: PanelView, state?: string) {
    const previous = current;
    const changed = previous?.gameId !== view?.gameId || previous?.owner !== view?.owner;
    if (changed) {
      feedback.hidden = true;
      replay.removeAttribute('href');
      trackerRequest?.abort();
      trackerRequest = undefined;
      tracker.replaceChildren();
    }
    current = view;
    note.render(view?.resultsOnly ? undefined : view);
    root.hidden = dialog && (!view || (mode === 'end') !== !!view.summary);
    actions.hidden = !view || view.resultsOnly || (!!view.summary && !view.resultId);
    skipped.hidden = !view?.skipped;
    status.className =
      'status' + (!view || view.skipped ? ' idle' : view.pending || view.partial ? ' pending' : '');
    if (!view) {
      status.textContent = state ?? 'Unavailable';
      return;
    }
    const { summary } = view;
    let label =
      (view.resultsOnly ? 'Results and card stats' : 'Recording') +
      (!dialog && view.round ? ' · R' + view.round : '');
    if (view.skipped) label = 'Not saved';
    else if (view.pending)
      label = view.resultSaved
        ? 'Result saved · Replay pending'
        : view.resultId
          ? 'Update pending'
          : 'Upload pending';
    else if (summary && view.resultsOnly) label = 'Result saved';
    else if (summary) label = 'Replay saved';
    status.textContent = label + (view.partial ? ' · Partial' : '');
    mark.hidden = !!summary;
    mark.disabled = busy || view.marked || view.full;
    mark.classList.toggle('marked', view.marked);
    mark.title = view.full
      ? 'Bookmark limit reached'
      : view.marked
        ? 'This position is already bookmarked'
        : 'Mark this position for replay';
    markLabel.textContent = view.marked
      ? 'Bookmarked'
      : view.full
        ? 'Limit reached'
        : 'Bookmark position';
    count.textContent = String(view.count);
    count.hidden = !view.count;
    replay.hidden = view.resultsOnly || !view.resultId;
    if (view.resultId && !view.resultsOnly)
      replay.href = SWUBASE_ORIGIN + '/crossfire/karabast/' + encodeURIComponent(view.resultId);
    if (!dialog || root.hidden) return;
    if (
      changed ||
      previous?.round !== view.round ||
      previous?.summary?.outcome !== summary?.outcome ||
      JSON.stringify(previous?.summary?.match) !== JSON.stringify(summary?.match) ||
      previous?.sequence !== view.sequence
    )
      size();
    timing();
    root.dataset.outcome =
      summary?.match.status === 'abandoned'
        ? 'draw'
        : (summary?.match.outcome ?? summary?.outcome ?? 'live');
    // The full layout displays the score in Karabast's header. Retain a
    // compact accessible summary for unknown or narrower host layouts.
    result.textContent = summary
      ? { win: 'Victory', loss: 'Defeat', draw: 'Draw' }[summary.outcome] +
        (summary.match.bestOf === 3
          ? ' · Game ' + summary.game + ' · Set ' + summary.match.wins + '–' + summary.match.losses
          : '')
      : 'In progress';
    if (
      !trackerRequest ||
      previous?.resultId !== view.resultId ||
      previous?.resultSaved !== view.resultSaved ||
      previous?.skipped !== view.skipped ||
      previous?.deckId !== view.deckId
    ) {
      trackerRequest?.abort();
      trackerRequest = new AbortController();
      tracker.textContent =
        summary && view.pending && !view.resultId && !view.resultSaved
          ? view.resultsOnly
            ? 'Result awaiting upload.'
            : 'Replay available after upload.'
          : 'Session totals unavailable';
      if (!summary || view.resultId || view.resultSaved || view.skipped)
        void showTracker(tracker, view.owner, view.deckId, trackerRequest.signal).catch(() => {});
    }
  }

  async function bookmark() {
    if (!current || busy) return;
    const { gameId, sequence } = current;
    busy = mark.disabled = true;
    const response = await chrome.runtime
      .sendMessage({ type: 'panel-bookmark', gameId, sequence })
      .catch(() => null);
    busy = false;
    if (current?.gameId === gameId) {
      feedback.hidden = !!response?.saved;
      feedback.textContent = 'Could not bookmark this position.';
    }
    void read();
  }
  async function read(verify = false) {
    const request = ++generation;
    needsVerification ||= verify;
    const reply = await chrome.runtime
      .sendMessage({ type: 'panel-read', verify: needsVerification })
      .catch(() => null);
    if (request !== generation) return;
    needsVerification = !reply?.view;
    tabId = reply?.tabId ?? tabId;
    render(reply?.view, reply?.state);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    const local = changes['note:' + tabId]?.newValue as
      | { owner: string; gameId: string; note: string }
      | undefined;
    if (
      area === 'session' &&
      current &&
      local &&
      local.owner === current.owner &&
      local.gameId === current.gameId
    ) {
      current.note = local.note;
      note.render(current);
    }
    if (
      (area === 'session' && (changes['tab:' + tabId] || changes['paused:' + tabId])) ||
      (area === 'local' && changes.owner)
    )
      void read();
  });
  window.addEventListener('focus', () => void read(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void read(true);
  });
  function size() {
    parent.postMessage(
      { type: 'swubase:height', height: root.getBoundingClientRect().height },
      location.ancestorOrigins[0],
    );
  }
  new ResizeObserver(size).observe(root);
  void read(true);
}
if (
  window !== top &&
  ['https://karabast.net', 'https://www.karabast.net'].includes(location.ancestorOrigins[0])
)
  mount();
