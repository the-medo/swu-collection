import { stableKey } from './positions.ts';
import { advanceSummary, gameSummary, summaryObservation, summarizeBoard } from './summary.ts';
import { leaveTeam, teamMessage, teamSettings } from './team/service.ts';
import { deckMessage } from './decks/service.ts';
import { cleanupKey, outbox, type Session } from './outbox.ts';
import { advanceRecording, observationSchema } from './session.ts';
import { matchView, panelView } from './panel.ts';
import {
  bookmarkLimit,
  noteSchema,
  maxRecordingBytes,
  reachedRoundTwo,
} from '../../shared/karabast/recording.ts';

declare const SWUBASE_ORIGIN: string;
declare const SWUBASE_FIREFOX: boolean;
const endpoint = SWUBASE_ORIGIN + '/api/karabast-recordings';
const storage = chrome.storage.session;
const options: RequestInit = { credentials: 'include', cache: 'no-store', redirect: 'error' };
const alarm = 'retry-completed-games';
async function schedule() {
  if (!(await chrome.alarms.get(alarm))) await chrome.alarms.create(alarm, { periodInMinutes: 1 });
}
async function persist(session: Session) {
  delete session.sessionOnly;
  try {
    await outbox.put(session);
  } catch {
    // A full disk must not prevent the immediate upload. Remove a superseded
    // entry where possible so an earlier edit cannot be replayed on restart.
    session.sessionOnly = true;
    await outbox.remove(session);
    return;
  }
  await schedule().catch(() => {});
}
async function settle(session: Session, manual = false) {
  if (manual && !session.sessionOnly) await outbox.put(session, false);
  else await outbox.remove(session);
  const remaining = await outbox.games(session.owner, true).catch(() => undefined);
  if (remaining?.length === 0) await chrome.alarms.clear(alarm);
}
function isKarabast(url?: string) {
  if (!url) return false;
  try {
    return ['https://karabast.net', 'https://www.karabast.net'].includes(new URL(url).origin);
  } catch {
    return false;
  }
}
export type CompanionUser = { id: string; name: string; displayName: string; image: string | null };
class AccessDenied extends Error {}
async function account(): Promise<CompanionUser | null> {
  const response = await fetch(endpoint + '/account', {
    ...options,
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 401) return null;
  if (response.status === 403) throw new AccessDenied();
  if (!response.ok) throw new Error();
  return (await response.json()).data;
}
// The tab badge remains visible when the player collapses Karabast chat.
async function recordingBadge(tabId: number, recording: boolean) {
  try {
    if (recording) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b6d5a5' });
    await chrome.action.setBadgeText({ tabId, text: recording ? 'REC' : '' });
  } catch {
    // The tab may have closed while its final frame was in the upload queue.
  }
}
async function status(message: string, id?: string) {
  await storage.set({ message, ...(id ? { last: id } : {}) });
}
const shortGameNotice = 'Game not saved. Recording requires round 2.';
async function skipUpload(key: string, session: Session) {
  if (key.startsWith('queued:')) await storage.remove(key);
  else await storage.set({ [key]: { ...session, pending: false } });
  await settle(session);
  await status(shortGameNotice);
}
function postSummary(session: Session) {
  return fetch(endpoint + '/result', {
    ...options,
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-Swubase-Account': session.owner },
    body: JSON.stringify(gameSummary(session.draft)),
  }).catch(() => new Response(null, { status: 503 }));
}

async function postReplay(session: Session) {
  const { awaitingBoard: _, cardMetrics: _totals, ...recording } = session.draft;
  const raw = new TextEncoder().encode(
    JSON.stringify({ ...recording, note: recording.note?.trim() }),
  );
  if (raw.length > maxRecordingBytes) return new Response(null, { status: 413 });
  // The committed outbox entry survives a lost response and browser restart.
  const compressed = await new Response(
    new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')),
  ).arrayBuffer();
  const useGzip = compressed.byteLength < raw.length;
  return fetch(endpoint, {
    ...options,
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      'X-Swubase-Account': session.owner,
      ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
    },
    body: useGzip ? compressed : raw,
  });
}

async function upload(key: string, session: Session) {
  if (!reachedRoundTwo(session.draft)) return skipUpload(key, session);
  let response = session.resultsOnly
    ? await postSummary(session)
    : await postReplay(session).catch(() => new Response(null, { status: 503 }));
  // Don't lose a result to an unsupported position, upload size or replay
  // service outage. Authentication, conflicts and short games still fail closed.
  if (!session.resultsOnly && !session.resultId) {
    if (response.status === 400 || response.status === 413) {
      // If the summary endpoint itself is offline, leave automatic retry enabled.
      response = await postSummary(session);
      if (response.ok) session.resultsOnly = true;
    } else if (response.status >= 500 && !session.resultSaved) {
      const saved = await postSummary(session);
      if (saved.ok) {
        session.resultSaved = true;
        await persist(session);
        if (key.startsWith('tab:') || session.sessionOnly) await storage.set({ [key]: session });
      }
    }
  }
  if (response.status === 422) return skipUpload(key, { ...session, rejected: true });
  if (!response.ok) {
    // Malformed, conflicting or oversized uploads need manual intervention.
    if ([400, 409, 413].includes(response.status)) await settle(session, true);
    await status(
      response.status === 401 || response.status === 403
        ? 'Sign back in to the recording account to retry.'
        : 'Upload failed. Retry from the popup.',
    );
    return;
  }
  const { data } = await response.json();
  // The first complete game may have initialized the deck's version history.
  // Pin that exact version for score corrections and the next game of a Bo3.
  if (
    session.draft.selection &&
    data.selection?.deckId === session.draft.selection.deckId &&
    data.selection.deckVersionId
  )
    session.draft.selection.deckVersionId = data.selection.deckVersionId;
  if (!data.selection) session.draft.selection = null;
  if (key.startsWith('queued:')) await storage.remove(key);
  else await storage.set({ [key]: { ...session, pending: false, resultId: data.id } });
  await settle(session);
  if (session.resultsOnly) await status('Result saved · No replay.');
  else await status('Game and replay saved.', data.id);
}
// The worker serializes all changes to a game, including retries, note
// edits and later score corrections. Only read one queued recording at a time.
async function retryPending(owner: string, automatic = false) {
  const sessions = new Map<string, [string, Session]>();
  for (const [key, value] of Object.entries(await storage.get(null))) {
    const session = value as Session;
    if (
      (key.startsWith('queued:') || key.startsWith('tab:')) &&
      session?.pending &&
      session.owner === owner
    )
      sessions.set(session.draft.gameId, [key, session]);
  }
  const durable = await outbox.games(owner, automatic).catch(() => []);
  const ids = automatic ? durable : [...new Set([...durable, ...sessions.keys()])];
  // Rotate across games even if one repeatedly fails validation or delivery.
  if (automatic && ids.length > 1) {
    const { lastAttempt } = await storage.get('lastAttempt');
    const start = (ids.indexOf(String(lastAttempt)) + 1) % ids.length;
    ids.push(...ids.splice(0, start));
    await storage.set({ lastAttempt: ids[0] });
  }
  for (const gameId of ids) {
    const current = sessions.get(gameId);
    const session = current?.[1].sessionOnly
      ? current[1]
      : ((await outbox.get(owner, gameId).catch(() => undefined)) ?? current?.[1]);
    if (!session?.pending || session.owner !== owner || session.draft.gameId !== gameId) continue;
    const key = current?.[0] ?? 'queued:' + gameId;
    await upload(key, session);
    // Keep an automatic retry from blocking capture in other tabs for long.
    if (automatic) break;
  }
}
type LocalNote = { owner: string; gameId: string; note: string };

type Command = {
  type: string;
  raw?: string;
  owner?: string;
  id?: string;
  gameId?: string;
  sequence?: number;
  note?: string;
  verify?: boolean;
  resultsOnly?: boolean;
  mode?: 'results' | 'record';
};

// Firefox partitions the embedded panel's cookies. Fetch just the totals
// from the background page, independently of the capture and upload queue.
SWUBASE_FIREFOX &&
  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender;
    if (
      port.name !== 'panel-tracker' ||
      sender?.url?.split('?')[0] !== chrome.runtime.getURL('game.html') ||
      !sender.tab?.id ||
      sender.frameId === 0 ||
      !isKarabast(sender.tab.url)
    )
      return port.disconnect();
    const controller = new AbortController();
    port.onDisconnect.addListener(() => controller.abort());
    async function totals(message: { owner: string; query: string }) {
      const { owner } = await chrome.storage.local.get('owner');
      if (typeof owner !== 'string' || owner !== message.owner) return;
      const params = new URLSearchParams(message.query);
      const response = await fetch(endpoint + '/tracker?' + params, {
        ...options,
        headers: { 'X-Swubase-Account': owner },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
      });
      if (response.ok) return response.json();
    }
    function load(message: { owner: string; query: string }) {
      port.onMessage.removeListener(load);
      void totals(message)
        .then(result => port.postMessage(result ?? null))
        .catch(() => port.disconnect());
    }
    port.onMessage.addListener(load);
  });

async function panel(message: Command, tabId: number, owner: unknown) {
  const key = 'tab:' + tabId;
  const noteKey = 'note:' + tabId;
  // Keep the live editor small. Rewriting the whole recording on every
  // keystroke can move several MiB and notify both frames on every input.
  if (message.type === 'panel-note') {
    const value = noteSchema.safeParse(message.note);
    if (!value.success || !owner || message.owner !== owner) return;
    const local = await storage.get([noteKey, 'paused:' + tabId]);
    const entry = local[noteKey] as LocalNote | undefined;
    if (local['paused:' + tabId] || (await chrome.storage.local.get('resultsOnly')).resultsOnly)
      return;
    if (entry && entry.owner === owner && entry.gameId === message.gameId) {
      await storage.set({ [noteKey]: { ...entry, note: value.data } });
      return { saved: true, local: true };
    }
  }
  const stored = await storage.get([key, noteKey, 'paused:' + tabId]);
  const session = stored[key] as Session | undefined;
  if (!owner) return { tabId, state: 'Off' };
  if (stored['paused:' + tabId]) return { tabId, state: 'Paused' };
  if (!session || session.owner !== owner) return { tabId, state: 'Waiting' };
  if (message.type === 'match-view') return matchView(session.draft);
  const localNote = message.type === 'panel-note' && !session.resultId;
  if (
    (message.verify || (message.type !== 'panel-read' && !localNote)) &&
    (await account().catch(() => null))?.id !== owner
  )
    return { tabId, state: 'Paused' };
  const { draft } = session;
  if (message.type === 'panel-read') {
    const view = panelView(
      session.owner,
      draft,
      session.resultId,
      session.pending,
      session.resultsOnly,
      session.resultSaved,
    );
    const local = stored[noteKey] as LocalNote | undefined;
    if (local && local.owner === owner && local.gameId === draft.gameId) view.note = local.note;
    return { tabId, view };
  }
  if (session.resultsOnly || message.gameId !== draft.gameId) return;
  if (message.type === 'panel-bookmark') {
    const frame = draft.frames.find(f => f.sequence === message.sequence);
    const marks = draft.bookmarks ?? [];
    if (
      !frame ||
      draft.outcome ||
      marks.length >= bookmarkLimit ||
      marks.some(m => m.sequence === frame.sequence)
    )
      return;
    draft.bookmarks = [
      ...marks,
      { sequence: frame.sequence, label: frame.round ? 'Round ' + frame.round : 'Opening' },
    ];
  } else if (message.type === 'panel-note') {
    const note = message.note!;
    if (session.resultId) {
      const response = await fetch(endpoint + '/' + session.resultId + '/note', {
        ...options,
        method: 'PUT',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', 'X-Swubase-Account': session.owner },
        body: JSON.stringify({ note: note.trim() }),
      });
      if (!response.ok) return;
    }
    draft.note = note;
    if (session.pending) await persist(session);
  } else return;
  await storage.set({ [key]: session });
  return { saved: true };
}

async function receive(message: Command, sender: chrome.runtime.MessageSender, receivedAt: string) {
  let { owner, resultsOnly } = await chrome.storage.local.get(['owner', 'resultsOnly']);
  // A missing key is a fresh profile. An explicit null is an opt-out,
  // including profiles upgraded from the original off switch.
  if (message.type === 'capture-init' && sender.frameId === 0 && isKarabast(sender.url)) {
    if (owner === undefined) {
      const current = await account().catch(() => null);
      if (current) await chrome.storage.local.set({ owner: current.id, resultsOnly: false });
    }
    return;
  }
  if (
    message.type === 'board-left' &&
    sender.frameId === 0 &&
    sender.tab?.id &&
    isKarabast(sender.url)
  ) {
    await recordingBadge(sender.tab.id, false);
    return;
  }
  if (message.type === 'play-request' && sender.frameId === 0 && sender.url) {
    const url = new URL(sender.url);
    if (
      url.origin !== SWUBASE_ORIGIN ||
      !message.id ||
      !/^[a-f0-9-]{36}$/i.test(message.id) ||
      url.pathname.replace(/\/$/, '') !== '/decks/' + message.id ||
      !message.owner ||
      (await account())?.id !== message.owner
    )
      return;
    // Reserve the destination before navigating so concurrent launches cannot
    // pick up one another's deck. The URL carries no deck or account data.
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    if (!tab.id) return;
    await storage.set({
      ['launch:' + tab.id]: { id: message.id, owner: message.owner, expires: Date.now() + 60000 },
    });
    await chrome.tabs.update(tab.id, { url: 'https://karabast.net/', active: true });
    return { opened: true };
  }
  if (
    message.type === 'match-view' &&
    sender.frameId === 0 &&
    sender.tab?.id &&
    isKarabast(sender.url)
  ) {
    return panel(message, sender.tab.id, owner);
  }
  if (
    message.type?.startsWith('panel-') &&
    sender.url?.split('?')[0] === chrome.runtime.getURL('game.html') &&
    sender.tab?.id &&
    sender.frameId !== 0 &&
    isKarabast(sender.tab.url)
  )
    return panel(message, sender.tab.id, owner);
  if (sender.url === chrome.runtime.getURL('popup.html')) {
    if (message.type === 'disable' || message.type === 'discard') {
      // Check inside the serialized worker queue. A new game can start
      // between opening the popup and switching recording off.
      if (message.type === 'disable') {
        if (typeof owner === 'string') {
          const pending = await outbox.games(owner).catch(() => undefined);
          if (!pending || pending.length) return { confirm: true };
        }
        const games = Object.entries(await storage.get(null));
        if (
          games.some(
            ([key, value]) =>
              key.startsWith('queued:') ||
              (key.startsWith('tab:') &&
                ((value as Session).pending || !(value as Session).draft.outcome)),
          )
        )
          return { confirm: true };
      }
      // Stop capture and prevent retries even if IndexedDB is currently unavailable.
      if (typeof owner !== 'string') return;
      await chrome.storage.local.set({
        owner: message.resultsOnly ? owner : null,
        resultsOnly: !!message.resultsOnly,
        [cleanupKey(owner)]: 'all',
      });
      await chrome.alarms.clear(alarm).catch(() => {});
      for (const key of Object.keys(await storage.get(null))) {
        if (key.startsWith('tab:')) await recordingBadge(Number(key.slice(4)), false);
      }
      const reset = Object.keys(await storage.get(null)).filter(
        key =>
          !key.startsWith('team-tab:') &&
          !key.startsWith('selected:') &&
          !key.startsWith('launch:'),
      );
      if (reset.length) await storage.remove(reset);
      // A failed cleanup stays off until a deliberate retry. Never let a
      // switch to results-only mode revive an unsent private recording.
      try {
        await outbox.cleanup(owner);
      } catch {
        await chrome.storage.local.set({ owner: null });
      }
      return;
    }
    let user: CompanionUser | null;
    try {
      user = await account();
    } catch (error) {
      return {
        enabled: !!owner,
        resultsOnly: !!owner && !!resultsOnly,
        ...(error instanceof AccessDenied ? { denied: true } : { error: true }),
      };
    }
    if (user && owner === undefined && message.type === 'status') {
      owner = user.id;
      resultsOnly = false;
      await chrome.storage.local.set({ owner, resultsOnly });
    }
    if (
      message.type === 'enable' &&
      user &&
      user.id === message.owner &&
      (!owner || (owner === user.id && resultsOnly))
    ) {
      await outbox.cleanup(user.id);
      // A deck may already be loaded in a Karabast tab when recording is enabled.
      const current = await storage.get(null);
      const reset = owner
        ? []
        : Object.keys(current).filter(
            key =>
              !key.startsWith('team-tab:') &&
              ((!key.startsWith('selected:') && !key.startsWith('launch:')) ||
                (current[key] as { owner?: string })?.owner !== user.id),
          );
      if (reset.length) await storage.remove(reset);
      await chrome.storage.local.set({ owner: user.id, resultsOnly: !!message.resultsOnly });
      await status('Ready for your next game.');
      return;
    }
    if (message.type === 'retry' && user && owner === user.id) {
      await retryPending(user.id);
    }
    const stored = await storage.get(null);
    const { last, message: notice } = stored;
    const sessionOnly = Object.values(stored).some(value => {
      const session = value as Session | null;
      return session?.owner === owner && session?.pending && session.sessionOnly;
    });
    const pending =
      (typeof owner === 'string' && (await outbox.games(owner).catch(() => [])).length > 0) ||
      Object.entries(stored).some(
        ([key, value]) =>
          (key.startsWith('tab:') || key.startsWith('queued:')) &&
          (value as Session).owner === owner &&
          (value as Session).pending,
      );
    const connected = !!user && user.id === owner;
    const discardPending =
      !owner &&
      user &&
      !!(await chrome.storage.local.get(cleanupKey(user.id)))[cleanupKey(user.id)];
    return {
      user,
      enabled: !!owner,
      resultsOnly: !!owner && !!resultsOnly,
      discardPending,
      connected,
      last: connected ? last : null,
      notice: connected ? notice : null,
      pending: connected && pending,
      sessionOnly: connected && sessionOnly,
    };
  }
  if (
    typeof owner !== 'string' ||
    !owner ||
    message.type !== 'observation' ||
    !message.raw ||
    !sender.tab?.id ||
    !isKarabast(sender.url)
  )
    return;
  let observation: unknown;
  try {
    observation = JSON.parse(message.raw);
  } catch {
    // The page can emit unrelated or malformed events. Leave upload status alone.
    return;
  }
  if (message.mode !== (resultsOnly ? 'results' : 'record')) return;
  const parsed =
    observation &&
    typeof observation === 'object' &&
    'kind' in observation &&
    observation.kind === 'summary'
      ? summaryObservation.safeParse(observation)
      : observationSchema.safeParse(observation);
  if (!parsed.success || (resultsOnly && parsed.data.kind === 'board')) return;
  const key = 'tab:' + sender.tab.id;
  const pickerKey = 'selected:' + sender.tab.id;
  const pauseKey = 'paused:' + sender.tab.id;
  const noteKey = 'note:' + sender.tab.id;
  const stored = await storage.get([key, pickerKey, pauseKey, noteKey]);
  const session = stored[key] as Session | undefined;
  const selected = stored[pickerKey] as
    | (Parameters<typeof advanceRecording>[3] & { owner: string })
    | undefined;
  const prior = session?.owner === owner ? session : undefined;
  const pick = selected?.owner === owner ? selected : undefined;
  const incoming = parsed.data;
  const sameDraft =
    incoming.kind !== 'score' &&
    prior?.draft.gameId === incoming.gameId &&
    prior.draft.lobbyId === incoming.lobbyId;
  const onlyResult =
    incoming.kind === 'score'
      ? prior?.resultsOnly
      : resultsOnly || (sameDraft ? prior?.resultsOnly : incoming.kind === 'summary');
  // A results-only game stays that way through an undo or a settings change.
  // Keep observing rounds and corrections without retaining replay frames.
  const event = incoming.kind === 'board' && onlyResult ? summarizeBoard(incoming) : incoming;
  if (
    incoming.kind === 'summary' &&
    !resultsOnly &&
    (!incoming.outcome || (sameDraft && prior.draft.outcome === incoming.outcome))
  )
    return;
  const draft =
    event.kind === 'summary'
      ? advanceSummary(prior?.draft, event, receivedAt, pick, !!onlyResult)
      : advanceRecording(prior?.draft, event, receivedAt, pick);
  if (!draft || prior?.draft === draft) return;
  let checked = prior?.checked ?? 0;
  // A completed game already in progress is persisted before uploading, even
  // if the network went away. The endpoint also checks the pinned account.
  if (
    stored[pauseKey] ||
    !prior ||
    prior.draft.gameId !== draft.gameId ||
    (!draft.outcome && Date.now() - checked > 60000)
  ) {
    const verified = await account().catch(error => {
      // A transient API restart must not drop frames from an already verified
      // game. Explicit denial, another account and new games still fail closed.
      if (
        !(error instanceof AccessDenied) &&
        !stored[pauseKey] &&
        prior?.draft.gameId === draft.gameId
      )
        return { id: owner };
      return null;
    });
    if (verified?.id !== owner) {
      await recordingBadge(sender.tab.id, false);
      await storage.set({ [pauseKey]: true });
      await status('Recording paused. Sign in to the connected account.');
      return;
    }
    checked = Date.now();
  }
  // Drop intermediate frames only when a game exceeds the server's hard
  // limit. Preserve the final board and flag gaps instead of losing the result.
  if (stored[pauseKey] && prior?.draft.gameId === draft.gameId) {
    draft.partial = true;
    delete draft.awaitingBoard;
  }
  const marked = new Set(draft.bookmarks?.map(mark => mark.sequence));
  while (
    new TextEncoder().encode(JSON.stringify(draft)).length > maxRecordingBytes - 16384 &&
    draft.frames.length > 2
  ) {
    draft.partial = true;
    delete draft.awaitingBoard;
    let removable = 0;
    const frames = draft.frames.filter(
      (f, i) =>
        i === 0 || i === draft.frames.length - 1 || marked.has(f.sequence) || ++removable % 2 === 0,
    );
    if (frames.length === draft.frames.length) break;
    draft.frames = frames;
  }
  // A later score correction can fail even though the game is already saved.
  // Keep the private note target and replay link while retrying that update.
  // A server rejection is final for this finished game, including later
  // score-only updates. An undo that resumes play starts a fresh attempt.
  const sameGame = prior?.draft.gameId === draft.gameId;
  const rejected = sameGame && !!draft.outcome && !!prior.rejected;
  const next: Session = {
    owner,
    draft,
    checked,
    rejected,
    resultsOnly: !!onlyResult,
    resultSaved:
      sameGame &&
      prior.resultSaved &&
      prior.draft.outcome === draft.outcome &&
      stableKey(prior.draft.match) === stableKey(draft.match),
    pending: !!draft.outcome && !rejected && reachedRoundTwo(draft),
    resultId: sameGame ? prior.resultId : undefined,
  };
  // The worker serializes note edits, terminal positions and retries.
  // Move the note into the pending payload atomically before uploading.
  const local = stored[noteKey] as LocalNote | undefined;
  const same = local && local.owner === owner && local.gameId === draft.gameId;
  if (draft.outcome && same) draft.note = local.note;
  const noteUpdate: Record<string, LocalNote | null> =
    next.resultsOnly || draft.outcome || next.resultId
      ? { [noteKey]: null }
      : same
        ? {}
        : { [noteKey]: { owner, gameId: draft.gameId, note: draft.note ?? '' } };
  if (next.pending) await persist(next);
  else if (sameGame && prior.pending) await settle(prior); // Undo resumed play.
  if (!sameGame && prior?.pending && prior.sessionOnly)
    await storage.set({ ['queued:' + prior.draft.gameId]: prior });
  await storage.set({ ...noteUpdate, [key]: next, [pauseKey]: false });
  await recordingBadge(sender.tab.id, !draft.outcome && !next.resultsOnly);
  if (next.pending) await upload(key, next);
  else if (draft.outcome) await status(shortGameNotice);
  else if (prior?.draft.gameId !== draft.gameId)
    await status(next.resultsOnly ? 'Tracking result and card stats.' : 'Recording this game…');
}

// Serialize frame updates and account changes across asynchronous storage and
// uploads. Browser-session storage survives page reloads and worker suspension.
let queue = Promise.resolve();
function recover() {
  queue = queue
    .then(async () => {
      const { owner } = await chrome.storage.local.get('owner');
      if (typeof owner !== 'string' || !(await outbox.games(owner, true)).length) {
        await chrome.alarms.clear(alarm);
        return;
      }
      await schedule();
      if ((await account())?.id === owner) await retryPending(owner, true);
    })
    .catch(() => {}); // Keep the recording and alarm while offline or signed out.
}
chrome.alarms.onAlarm.addListener(event => {
  if (event.name === alarm) recover();
});
chrome.runtime.onStartup.addListener(recover);
chrome.runtime.onInstalled.addListener(recover);
// Keep a single sync in flight per tab, even across a document reload.
// A recording upload in another tab must never block the invitation.
const teamTasks = new Map<number, Promise<void>>();
function teamTask(tab: number, run: () => Promise<unknown>) {
  const task = (teamTasks.get(tab) ?? Promise.resolve()).then(run);
  const tail = task.then(
    () => {},
    () => {},
  );
  teamTasks.set(tab, tail);
  void tail.then(() => {
    if (teamTasks.get(tab) === tail) teamTasks.delete(tab);
  });
  return task;
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === 'team-config') {
    if (!sender.tab?.id || sender.frameId !== 0 || !isKarabast(sender.url)) return false;
    void account()
      .then(async user =>
        user ? { owner: user.id, prefs: (await teamSettings(user.id))?.prefs } : { error: 401 },
      )
      .then(respond)
      .catch(error => respond({ error: error instanceof AccessDenied ? 403 : 503 }));
    return true;
  }
  if (message.type === 'team-sync' || message.type === 'team-leave') {
    if (!sender.tab?.id || sender.frameId !== 0 || !isKarabast(sender.url)) return false;
    const tab = sender.tab.id;
    const task = teamTask(tab, () =>
      message.type === 'team-leave' ? leaveTeam(tab) : teamMessage(message, tab),
    );
    void task.then(respond).catch(() => respond({ error: 503 }));
    return true;
  }
  if (message.type === 'decks' || message.type?.startsWith('deck-')) {
    if (sender.tab?.id && sender.frameId === 0 && isKarabast(sender.url)) {
      void deckMessage(message, sender.tab.id)
        .then(respond)
        .catch(() => respond({ error: 503 }));
      return true;
    }
    return false;
  }
  const receivedAt = new Date().toISOString();
  queue = queue.then(async () => {
    try {
      respond(await receive(message, sender, receivedAt));
    } catch {
      await status('Connection interrupted. Check SWUBASE and retry.').catch(() => {});
      respond({ error: true });
    }
  });
  return true;
});
chrome.tabs.onRemoved.addListener(id => {
  void teamTask(id, () => leaveTeam(id)).catch(() => {});
  queue = queue
    .then(async () => {
      const key = 'tab:' + id;
      const session = (await storage.get(key))[key] as Session | undefined;
      if (session?.pending && session.sessionOnly)
        await storage.set({ ['queued:' + session.draft.gameId]: session });
      await storage.remove([key, 'note:' + id, 'selected:' + id, 'launch:' + id, 'paused:' + id]);
    })
    .catch(() => {});
});
