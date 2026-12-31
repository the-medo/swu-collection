import { availableUpdate } from './updates.ts';
import { showTeamSettings } from './team/settings.ts';
import { showTracker } from './tracker.ts';
import type { CompanionUser } from './worker.ts';
import type { DeckChoice } from '../../shared/karabast/decks.ts';
import type { Preferences } from './decks/model.ts';
import { art, brandMark, el, icon } from './decks/elements.ts';

declare const SWUBASE_ORIGIN: string;
declare const SWUBASE_FIREFOX: boolean;

type Status = {
  user?: CompanionUser | null;
  error?: boolean;
  denied?: boolean;
  enabled: boolean;
  resultsOnly?: boolean;
  connected?: boolean;
  pending?: boolean;
  sessionOnly?: boolean;
  discardPending?: boolean;
  last?: string;
  notice?: string;
};
const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const avatar = get('#avatar');
const account = get('#account');
const state = get('#state');
const action = get<HTMLButtonElement>('#action');
const results = get<HTMLButtonElement>('#results');
let discardToResults = false;
const connect = get<HTMLButtonElement>('#connect');
const retry = get<HTMLButtonElement>('#retry');
const latest = get<HTMLAnchorElement>('#latest');
const deck = get<HTMLAnchorElement>('#deck');
const confirmation = get('#confirm');
const cancel = get<HTMLButtonElement>('#cancel');
const discard = get<HTMLButtonElement>('#discard');
const signIn = SWUBASE_ORIGIN + '/auth/sign-in?returnTo=%2Fstatistics';
const link = (selector: string, path: string) => {
  const anchor = get<HTMLAnchorElement>(selector);
  anchor.href = SWUBASE_ORIGIN + path;
  return anchor;
};

link('#home', '/').prepend(brandMark());
get<HTMLAnchorElement>('#policy').href = chrome.runtime.getURL('guide.html#privacy');
get('.play').append(icon('external'));
link('#decks', '/decks/your').prepend(icon('all'));
link('#history', '/statistics/history').prepend(icon('recent'));
link('#stats', '/statistics/decks').prepend(icon('chart'));
deck.append(icon('external'));
latest.prepend(icon('replay'));
get('#result-icon').append(icon('chart'));
get('#indicator').append(icon('record'));
get('summary').prepend(icon('lock'));
get('summary').append(icon('down'));
get('#version').textContent = 'v' + chrome.runtime.getManifest().version;

function profile(user: CompanionUser | null | undefined, offline: boolean) {
  const handle = user?.displayName?.trim();
  const name = user?.name?.trim() || handle || 'Player';
  account.textContent = offline ? 'Connection lost' : user ? name : 'Welcome!';
  account.title = account.textContent;
  get('#handle').textContent = user ? (handle && handle !== name ? '@' + handle : 'Signed in') : '';
  avatar.classList.toggle('signed-in', !!user);
  avatar.hidden = !user && !offline;
  avatar.replaceChildren();
  if (offline) avatar.append(icon('offline'));
  if (!user) return;
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map(part => [...part][0])
    .join('');
  avatar.textContent = initials.toUpperCase();
  // SWUBASE uploads and the two supported social sign-in providers.
  if (!user.image || !URL.canParse(user.image)) return;
  const url = new URL(user.image);
  if (
    url.protocol !== 'https:' ||
    !/^(?:images\.swubase\.com|avatars\.githubusercontent\.com|lh\d+\.googleusercontent\.com)$/.test(
      url.hostname,
    )
  )
    return;
  const image = el('img');
  image.alt = '';
  image.referrerPolicy = 'no-referrer';
  image.onerror = () => image.remove();
  image.src = url.href;
  avatar.append(image);
}

let summary: AbortController | undefined;
async function showLastDeck(owner: string, signal: AbortSignal) {
  const key = 'picker:' + owner;
  const prefs = (await chrome.storage.local.get(key))[key] as Preferences | undefined;
  const parent = prefs?.lastUsed ?? prefs?.recent?.[0];
  const id = prefs?.versionId ?? parent;
  if (!signal.aborted) void showTracker(get('#tracker'), owner, parent, signal).catch(() => {});
  if (!id || !/^[a-f0-9-]{36}$/i.test(id) || signal.aborted) return;
  const response = await fetch(
    SWUBASE_ORIGIN + '/api/karabast-recordings/decks/' + id + '/summary',
    {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'X-Swubase-Account': owner },
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    },
  );
  if (!response.ok) return;
  const { data }: { data: DeckChoice } = await response.json();
  if (signal.aborted || data.id !== parent || (data.versionId ?? data.id) !== id) return;
  deck.href = SWUBASE_ORIGIN + '/decks/' + id;
  deck.title = data.name;
  get('#deckName').textContent =
    data.name + (data.versionNumber ? ' · v' + data.versionNumber : '');
  deck.prepend(art(data));
  deck.hidden = false;
}

function render(status: Status) {
  const { user, enabled, connected, last, pending, error } = status;
  profile(user, !!error);
  get('nav').hidden = !user;
  get('#welcome').hidden = !!user && !error;
  get('#intro').textContent = status.denied
    ? 'This account doesn’t have access to Companion. Switch accounts on SWUBASE and reopen this popup.'
    : error
      ? 'Check your connection to SWUBASE and try again.'
      : enabled
        ? 'Sign back in to resume recording.'
        : 'Sign in to pick decks. Results and replays save by default. Karabast can read your chosen deck, even if private.';
  connect.textContent = status.denied ? 'Open SWUBASE' : error ? 'Try again' : 'Sign in to SWUBASE';
  connect.onclick = () =>
    error
      ? void refresh()
      : void chrome.tabs.create({ url: status.denied ? SWUBASE_ORIGIN : signIn });
  get('#recorder').hidden = action.hidden = !user && !enabled;
  const recording = enabled && !status.resultsOnly;
  results.setAttribute('aria-checked', String(enabled));
  results.onclick = () => void refresh(enabled ? 'disable' : 'enable', user?.id, !enabled);
  get('#recording-hint').textContent = recording
    ? 'Team replays show your hand and resources.'
    : 'Turn on to save replays and private notes.';
  state.textContent = !enabled
    ? status.discardPending
      ? 'Off · Pending local deletion. Try enabling again when storage is available to finish cleanup.'
      : 'Companion won’t save games. Linked Karabast stats are separate.'
    : error
      ? 'Couldn’t check recording status.'
      : !connected
        ? 'Recording paused. Sign in to the original account.'
        : pending
          ? status.sessionOnly
            ? SWUBASE_FIREFOX
              ? 'Local storage unavailable. Retry before closing Firefox.'
              : 'Local storage unavailable. Retry before closing Chrome.'
            : 'Upload pending. Your game is still in this browser.'
          : status.notice ||
            (recording ? 'Ready for your next game.' : 'Results and card stats · Replays off.');
  action.setAttribute('aria-checked', String(recording));
  action.title = recording ? 'Disable recording' : 'Enable recording';
  get('#recorder').classList.toggle('attention', !!pending || (enabled && !connected));
  action.onclick = () => void refresh(recording ? 'disable' : 'enable', user?.id, recording);
  retry.hidden = !connected || !pending;
  latest.hidden = !connected || !last;
  if (!latest.hidden)
    latest.href = SWUBASE_ORIGIN + '/crossfire/karabast/' + encodeURIComponent(last!);
  else latest.removeAttribute('href');
  get('#tracker').hidden = true;
  deck.hidden = true;
  deck.removeAttribute('href');
  deck.removeAttribute('title');
  deck.querySelector('.art')?.remove();
  get('#deckName').textContent = '';
  summary?.abort();
  void showTeamSettings(user?.id).catch(() => {});
  if (user) {
    summary = new AbortController();
    // Only the last confirmed deck, and only while it is still accessible.
    void showLastDeck(user.id, summary.signal).catch(() => {});
  }
}

async function refresh(type = 'status', owner?: string, resultsOnly = false) {
  const buttons = [action, results, connect, retry, discard];
  for (const button of buttons) button.disabled = true;
  confirmation.hidden = true;
  const unavailable = {
    error: true,
    enabled: results.getAttribute('aria-checked') === 'true',
    resultsOnly: action.getAttribute('aria-checked') === 'false',
  };
  try {
    if (type === 'enable' || type === 'disable' || type === 'discard') {
      const change = await chrome.runtime.sendMessage({ type, owner, resultsOnly });
      if (change?.confirm) {
        discardToResults = resultsOnly;
        confirmation.hidden = false;
        cancel.focus();
        return;
      }
    }
    const result: Status | undefined = await chrome.runtime.sendMessage({
      type: type === 'retry' ? 'retry' : 'status',
    });
    render(result?.enabled === undefined ? unavailable : result);
  } catch {
    render(unavailable);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
cancel.onclick = () => {
  confirmation.hidden = true;
  action.focus();
};
discard.onclick = () => void refresh('discard', undefined, discardToResults);
retry.onclick = () => void refresh('retry');
void refresh();

// Run independently so an offline release check never blocks recorder controls.
// Firefox installations never offer the Chrome download, even during testing.
void (SWUBASE_FIREFOX ? Promise.resolve(undefined) : availableUpdate(SWUBASE_ORIGIN))
  .then(update => {
    if (!update) return;
    const banner = get('#update');
    const dismiss = get<HTMLButtonElement>('#dismiss-update');
    link('#update-link', '/extension#update').append(icon('external'));
    get('#update-version').textContent = 'v' + update.version;
    dismiss.append(icon('x'));
    dismiss.onclick = () => {
      banner.hidden = true;
      void update.dismiss().catch(() => {});
    };
    banner.hidden = false;
  })
  .catch(() => {});
