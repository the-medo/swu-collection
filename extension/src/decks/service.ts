import type {
  DeckChoice,
  DeckQuery,
  DeckLibrary,
  TournamentLibrary,
} from '../../../shared/karabast/decks.ts';

import { deckInput, layouts, makeShelf, type Preferences } from './model.ts';
declare const SWUBASE_ORIGIN: string;
const url = SWUBASE_ORIGIN + '/api/karabast-recordings/decks';
const options: RequestInit = { credentials: 'include', cache: 'no-store', redirect: 'error' };

async function tournaments(owner: string): Promise<TournamentLibrary> {
  const response = await fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/tournaments', {
    ...options,
    signal: AbortSignal.timeout(10000),
    headers: { 'X-Swubase-Account': owner },
  });
  if (!response.ok) throw Error('Could not load tournaments.');
  return (await response.json()).data;
}

export async function deckMessage(
  message: {
    type: string;
    owner?: string;
    query?: DeckQuery;
    isFavorite?: boolean;
    id?: string;
    versionId?: string;
    layout?: Preferences['layout'];
  },
  tabId: number,
) {
  if (message.type === 'deck-account') {
    const response = await fetch(SWUBASE_ORIGIN + '/api/karabast-recordings/account', {
      ...options,
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? { owner: (await response.json()).data.id } : { error: response.status };
  }
  if (message.type === 'decks') {
    const response = await fetch(url + '?paged=1', {
      ...options,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { error: response.status };
    const { owner, data }: { owner: string; data: DeckLibrary } = await response.json();
    const key = 'picker:' + owner;
    const noticeKey = 'picker-notice:' + owner;
    const stored = await chrome.storage.local.get([key, noticeKey]);
    const prefs = stored[key] as Preferences | undefined;
    const launchKey = 'launch:' + tabId;
    const reservation = (await chrome.storage.session.get(launchKey))[launchKey] as
      | { owner: string; id: string; expires: number }
      | undefined;
    // A login detour can outlive a launch. Leave the picker available, but
    // require a deliberate selection instead of filling a different list.
    const launch =
      reservation && reservation.owner === owner && reservation.expires >= Date.now()
        ? reservation
        : undefined;
    if (reservation && !launch) await chrome.storage.session.remove(launchKey);
    const id = launch?.id ?? prefs?.versionId ?? prefs?.lastUsed ?? prefs?.recent?.[0];
    let choice = data.decks.find(d => d.id === id);
    if (id && /^[a-f0-9-]{36}$/i.test(id) && !choice) {
      const summary = await fetch(url + '/' + id + '/summary', {
        ...options,
        signal: AbortSignal.timeout(8000),
        headers: { 'X-Swubase-Account': owner },
      });
      if (summary.ok) {
        choice = (await summary.json()).data as DeckChoice;
        if (!data.decks.some(d => d.id === choice?.id)) {
          if (choice.versionId) {
            const parent = await fetch(url + '/' + choice.id + '/summary', {
              ...options,
              signal: AbortSignal.timeout(8000),
              headers: { 'X-Swubase-Account': owner },
            });
            if (!parent.ok) return { error: parent.status };
            data.decks.push((await parent.json()).data);
          } else data.decks.push(choice);
        }
      } else if (summary.status !== 404) return { error: summary.status };
    }
    if (launch && !choice) await chrome.storage.session.remove(launchKey);
    const shelf = makeShelf(
      data,
      launch && choice ? { ...prefs, lastUsed: choice.id, autoLoad: true } : prefs,
    );
    if (choice?.versionId && choice.id === shelf.lastUsed) shelf.pinned = choice;
    if ((reservation && (!launch || !choice)) || (!launch && prefs?.versionId && !shelf.pinned))
      shelf.autoLoad = false;
    return { owner, shelf, launched: !!launch, showAutoNotice: !stored[noticeKey] };
  }
  if (!message.owner) return;
  if (message.type === 'deck-page' && message.query) {
    const { folder, search, format, offset, lastUsed } = message.query;
    const params = new URLSearchParams({ folder, search, format, offset: String(offset) });
    if (lastUsed) params.set('lastUsed', lastUsed);
    const response = await fetch(url + '/page?' + params, {
      ...options,
      signal: AbortSignal.timeout(8000),
      headers: { 'X-Swubase-Account': message.owner },
    });
    return response.ok ? await response.json() : { error: response.status };
  }
  if (message.type === 'deck-notice-seen') {
    await chrome.storage.local.set({ ['picker-notice:' + message.owner]: true });
    return;
  }
  if (message.type === 'deck-tournaments') return { data: await tournaments(message.owner) };
  const key = 'picker:' + message.owner;
  const prefs = (await chrome.storage.local.get(key))[key] as Preferences | undefined;
  if (message.type === 'deck-layout' && message.layout && layouts.includes(message.layout)) {
    await chrome.storage.local.set({ [key]: { ...prefs, layout: message.layout } });
    return;
  }
  if (!message.id || !/^[a-f0-9-]{36}$/i.test(message.id)) return;
  if (message.type === 'deck-versions' || message.type === 'deck-summary') {
    const response = await fetch(
      url + '/' + message.id + (message.type === 'deck-versions' ? '/versions' : '/summary'),
      {
        ...options,
        signal: AbortSignal.timeout(8000),
        headers: { 'X-Swubase-Account': message.owner },
      },
    );
    return response.ok ? response.json() : { error: response.status };
  }
  if (message.type === 'deck-bracket') {
    const response = await fetch(
      SWUBASE_ORIGIN + '/api/karabast-recordings/tournaments/' + message.id + '/bracket',
      {
        ...options,
        signal: AbortSignal.timeout(10000),
        headers: { 'X-Swubase-Account': message.owner },
      },
    );
    return response.ok ? await response.json() : { error: response.status };
  }
  if (message.type === 'deck-favorite' && typeof message.isFavorite === 'boolean') {
    const response = await fetch(SWUBASE_ORIGIN + '/api/deck/' + message.id + '/favorite', {
      ...options,
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'X-Swubase-Account': message.owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isFavorite: message.isFavorite }),
    });
    return response.ok ? { saved: true } : { error: response.status };
  }
  if (message.type === 'deck-export' || message.type === 'deck-list') {
    const response = await fetch(url + '/' + message.id, {
      ...options,
      signal: AbortSignal.timeout(8000),
      headers: { 'X-Swubase-Account': message.owner },
    });
    if (!response.ok) return { error: response.status };
    const { data, list, deckId, deckVersionId, linkable } = await response.json();
    if (message.type === 'deck-list') return { list };
    if (!Array.isArray(data?.deck) || !Array.isArray(data.sideboard)) return { error: 422 };
    const cards = [
      data.leader,
      data.base,
      ...(data.secondleader ? [data.secondleader] : []),
      ...data.deck,
      ...data.sideboard,
    ];
    // Karabast only recognizes SWUBase stats for native deck links. Local
    // decks cannot be fetched by karabast.net and must stay on the JSON path.
    const input = deckInput(SWUBASE_ORIGIN, message.id, linkable, data);
    // Match the native JSON parser in forceteki-client/src/app/_utils/checkJson.ts.
    if (input.length > 5000) return { error: 413 };
    if (
      !data.deck.length ||
      cards.some(
        c =>
          !c || !/^[A-Z0-9]{3,4}_\d{1,3}$/.test(c.id) || !Number.isInteger(c.count) || c.count <= 0,
      )
    )
      return { error: 422 };
    // Keep the exact export for comparison against the actual lobby list.
    await chrome.storage.session.set({
      ['selected:' + tabId]: {
        owner: message.owner,
        selection: { deckId: deckId ?? message.id, deckVersionId: deckVersionId ?? null },
        deck: {
          leader: data.leader,
          base: data.base,
          secondleader: data.secondleader,
          deck: data.deck,
          sideboard: data.sideboard,
        },
      },
    });
    return { input };
  }
  if (message.type === 'deck-used') {
    await chrome.storage.session.remove('launch:' + tabId);
    await chrome.storage.local.set({
      [key]: {
        layout: prefs?.layout,
        lastUsed: message.id,
        versionId: message.versionId,
        autoLoad: true,
      },
    });
  }
}
