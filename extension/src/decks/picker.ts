import {
  addTournaments,
  initialFolder,
  layouts,
  organize,
  type Shelf,
  type Layout,
} from './model.ts';
import type {
  DeckChoice,
  CutBracket,
  DeckPage,
  DeckQuery,
  DeckListItem,
  TournamentLibrary,
  TopCut,
} from '../../../shared/karabast/decks.ts';
import css from './picker.css' with { type: 'text' };
import { attachKarabastUI, icon, button, el, art, flag, brand, cardImage } from './elements.ts';
import { bracketView } from './bracket.ts';

declare const SWUBASE_ORIGIN: string;
function folderHint() {
  const link = el('a', '', 'Set up folders on SWUBASE');
  link.href =
    (typeof SWUBASE_ORIGIN === 'undefined' ? location.origin : SWUBASE_ORIGIN) + '/decks/your';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return el('p', 'folder-hint', link, ' to organize your decks.');
}
function aspects(deck: DeckChoice) {
  const wrap = el('span', 'aspects');
  for (const name of deck.aspects) {
    const img = el('img');
    img.alt = name;
    img.title = name;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src =
      'https://images.swubase.com/icons/' + encodeURIComponent(name.toLowerCase()) + '.webp';
    wrap.append(img);
  }
  return wrap;
}
const identity = (d: DeckChoice) =>
  el(
    'span',
    'identity',
    el('strong', '', d.name + (d.versionNumber ? ' · v' + d.versionNumber : '')),
    el('span', 'byline', d.leader, ' · ', d.base),
  );
type Shortcut = (deck: DeckChoice) => Promise<void>;
type Actions = {
  versions?: (id: string) => Promise<{ id: string; number: number }[]>;
  snapshot?: (id: string) => Promise<DeckChoice | undefined>;
  page: (query: DeckQuery) => Promise<DeckPage>;
  tournaments: () => Promise<TournamentLibrary>;
  bracket: (id: string) => Promise<CutBracket>;
  favorite: (id: string, value: boolean) => Promise<void>;
  list: (id: string) => Promise<DeckListItem[]>;
  lobby?: boolean;
  dismissAutoNotice?: () => void;
  privateBo3?: Shortcut;
  joinQueue?: Shortcut;
  apply: (deck: DeckChoice, automatic: boolean) => Promise<void>;
  layout: (layout: Layout) => void;
  native: () => void;
};
export function mountPicker(host: HTMLElement, shelf: Shelf, actions: Actions) {
  const shadow = attachKarabastUI(host, css);
  const box = el('div', 'picker');
  const inline = el('div', 'inline');
  const dialog = el('dialog');
  dialog.setAttribute('aria-labelledby', 'picker-title');
  let library = organize(shelf);
  const initial = shelf.pinned ?? shelf.decks.find(d => d.id === shelf.lastUsed);
  const folded = new Set<string>();
  const pending = new Set<string>();
  let event: TopCut | undefined,
    onTour = false,
    loading = false,
    failed = false;
  let layout = shelf.layout;
  let active = actions.lobby || !shelf.autoLoad ? undefined : initial,
    selected = initial,
    applied = false,
    dismissNotice = actions.dismissAutoNotice,
    busy = false,
    folder = 'all';
  let results: DeckChoice[] = [];
  const title = el('h2', '', 'Choose a deck');
  title.id = 'picker-title';
  const modes = el('div', 'modes');
  const close = button('icon', 'Close deck picker', () => dialog.close(), icon('x'));
  const mine = button('tab', 'My decks', () => switchPage(false), icon('all'), 'My decks');
  const tour = button('tab', 'Tournaments', () => switchPage(true), icon('trophy'), 'Tournaments');
  const heading = el('header', '', el('div', 'heading', brand(), title), modes, close);
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search decks, leaders or bases';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', 'Search decks');
  search.maxLength = 120;
  const format = el('select');
  format.setAttribute('aria-label', 'Format');
  format.add(new Option('All formats', ''));
  for (const f of shelf.formats) format.add(new Option(f, f));
  const folderSelect = el('select');
  folderSelect.setAttribute('aria-label', 'Deck folder');

  const filters = el(
    'div',
    'filters',
    el('div', 'tabs', mine, tour),
    el('label', 'search', icon('search'), search),
    el('label', 'select folders', icon('folder'), folderSelect, icon('down')),
    el('label', 'select formats', format, icon('down')),
  );
  const nav = el('nav');
  nav.setAttribute('aria-label', 'Deck folders');
  const list = el('div', 'list');
  const preview = el('div', 'spotlight-preview');
  const spotlight = el('aside', '', preview);
  const bracketButton = button(
    'bracket-button',
    'View bracket',
    openBracket,
    icon('bracket'),
    'Bracket',
  );
  const bracketStar = button(
    'view bracket-star',
    'Add to favorites',
    e => {
      if (selected) void favorite(e, selected);
    },
    icon('star'),
  );
  const count = el('div', 'count');
  count.setAttribute('aria-live', 'polite');
  const section = el('section', '', count, list);
  if (!shelf.folders.length) section.append(folderHint());
  const body = el('div', 'body', nav, section, spotlight);
  const alert = el('div', 'error');
  alert.setAttribute('role', 'alert');
  const summary = el('div', 'summary');
  const version = el('select', 'version');
  version.setAttribute('aria-label', 'Deck version');
  version.hidden = true;
  const histories = new Map<string, Promise<{ id: string; number: number }[]>>();
  let pinned = shelf.pinned;
  let loadingVersion = false;
  const effective = (deck?: DeckChoice) => (deck && pinned?.id === deck.id ? pinned : deck);
  version.onchange = async e => {
    if (!e.isTrusted || !selected || busy || !actions.snapshot) return;
    const id = selected.id,
      target = version.value;
    alert.textContent = '';
    if (!target) {
      pinned = undefined;
      updateSelection();
      return;
    }
    loadingVersion = true;
    version.disabled = use.disabled = view.disabled = true;
    try {
      const data = await actions.snapshot(target);
      if (!data || data.id !== id || data.versionId !== target) throw Error();
      if (selected?.id === id) pinned = data;
    } catch {
      alert.textContent = 'Could not load this version. Check your selection.';
    } finally {
      loadingVersion = version.disabled = false;
      updateSelection();
    }
  };
  function refreshVersions(deck?: DeckChoice) {
    version.hidden = true;
    if (!deck || !actions.versions || !dialog.open) return;
    const id = deck.id;
    if (!histories.has(id))
      histories.set(
        id,
        actions.versions(id).catch(() => []),
      );
    void histories.get(id)!.then(rows => {
      if (selected?.id !== id || !dialog.open || loadingVersion) return;
      const chosen = effective(selected);
      if (!rows.length && !chosen?.versionId) return;
      version.replaceChildren(new Option('Current', ''));
      for (const row of rows) version.add(new Option('v' + row.number, row.id));
      if (chosen?.versionId && !rows.some(row => row.id === chosen.versionId))
        version.add(new Option('v' + chosen.versionNumber, chosen.versionId));
      version.value = chosen?.versionId ?? '';
      version.hidden = false;
    });
  }
  const use = button(
    'primary',
    actions.lobby ? 'Import deck' : 'Select deck',
    e => void confirm(e, selected),
    actions.lobby ? 'Import deck' : 'Select deck',
    icon('arrow'),
  );
  const view = button(
    'view',
    'View deck list',
    e => void showList(e),
    icon('Library'),
    el('span', '', 'View list'),
  );
  const details = el('dialog', 'details');
  details.setAttribute('aria-label', 'Deck list');
  details.onkeydown = e => e.stopPropagation();
  const footer = el(
    'footer',
    '',
    summary,
    version,
    bracketStar,
    view,
    button('cancel', 'Cancel', () => dialog.close(), 'Cancel'),
    use,
  );
  const inlineError = el('div', 'error');
  inlineError.setAttribute('role', 'alert');
  const sharing = el(
    'div',
    'sharing',
    'Choosing a deck lets Karabast read its name, ID and cards, even if private. Your last choice will load automatically on future visits. Results and replays start on. Teams can replay games with your hand and resources for linked decks, including auto-added decks. Change recording settings in the Companion popup.',
  );
  if (!shelf.autoLoad) {
    sharing.id = 'picker-sharing';
    dialog.setAttribute('aria-describedby', sharing.id);
    dialog.append(sharing);
  }
  dialog.append(heading, filters, body, alert, footer);
  box.append(inline, inlineError, dialog, details);
  shadow.append(box);

  let bracket: HTMLElement | undefined;
  function openBracket() {
    if (!onTour || !event || bracket || busy) return;
    bracket = bracketView(event, shelf.decks, {
      load: actions.bracket,
      back: closeBracket,
      onReady: updateSelection,
      inspect: (e, deck) => {
        if (!e.isTrusted || busy) return;
        selected = deck;
        if (!results.includes(deck)) {
          search.value = '';
          render();
        } else updateSelection();
        void showList(e);
      },
    });
    dialog.classList.add('bracket-open');
    dialog.setAttribute('aria-labelledby', 'bracket-title');
    body.after(bracket);
    updateSelection();
    bracket.querySelector('button')?.focus({ preventScroll: true });
  }
  function closeBracket() {
    bracket?.remove();
    bracket = undefined;
    dialog.classList.remove('bracket-open');
    dialog.setAttribute('aria-labelledby', 'picker-title');
    if (dialog.open) {
      updateSelection();
      bracketButton.focus({ preventScroll: true });
      revealSelection();
    }
  }
  function paintInline() {
    const native = button(
      'native',
      'Use Karabast controls',
      () => {
        if (!busy) actions.native();
      },
      'Karabast controls',
    );
    const label = actions.lobby ? 'Lobby' : applied ? 'Ready' : active ? 'Loading…' : 'My decks';
    const choose = actions.lobby ? 'Change lobby deck' : 'Choose a SWUBASE deck';
    const trigger = button(
      'trigger',
      actions.lobby ? 'Change lobby deck' : active ? 'Change deck' : 'Choose a deck',
      () => open(),
      ...(active ? [art(active), identity(active)] : [icon('all'), el('strong', '', choose)]),
      icon('down'),
    );
    trigger.setAttribute('aria-haspopup', 'dialog');
    const badge = el(
      'span',
      'status',
      icon(actions.lobby ? 'all' : applied ? 'check' : 'recent'),
      label,
    );
    const line = el('div', 'line', trigger);
    if (active && applied && (actions.joinQueue || actions.privateBo3)) {
      const shortcuts = el('div', 'shortcuts');
      const add = (
        action: 'joinQueue' | 'privateBo3',
        name: string,
        title: string,
        symbol: 'swords' | 'lock',
        label = name,
      ) => {
        const run = actions[action];
        if (!run) return;
        const quick = button(
          action === 'joinQueue' ? 'quick queue' : 'quick',
          label,
          e => void launch(e, run, shortcuts),
          icon(symbol),
          name,
        );
        quick.title = title;
        shortcuts.append(quick);
      };
      add(
        'joinQueue',
        'Join queue',
        'Join Quick Match with this deck',
        'swords',
        'Join queue with selected deck',
      );
      add(
        'privateBo3',
        'Private Bo3',
        'Create a private best-of-three lobby with this deck',
        'lock',
      );
      line.append(shortcuts);
    }
    inline.replaceChildren(el('div', 'meta', brand(), badge, native), line);
    if (dismissNotice && active && !actions.lobby)
      inline.append(
        el(
          'div',
          'notice',
          'Karabast now loads your last SWUBASE deck automatically, including private lists.',
          button(
            'icon',
            'Dismiss automatic loading notice',
            e => {
              if (!e.isTrusted) return;
              dismissNotice?.();
              dismissNotice = undefined;
              inline.querySelector('.notice')?.remove();
              trigger.focus({ preventScroll: true });
            },
            icon('x'),
          ),
        ),
      );
  }
  async function launch(e: MouseEvent, run: Shortcut, shortcuts: HTMLElement) {
    const buttons = shortcuts.querySelectorAll('button');
    if (!e.isTrusted || busy || !active || !applied || shortcuts.querySelector(':disabled')) return;
    busy = true;
    const disable = (value: boolean) => buttons.forEach(b => (b.disabled = value));
    disable(true);
    inlineError.textContent = '';
    box.setAttribute('aria-busy', 'true');
    try {
      await run(active);
      // A native prompt or server response may still be pending.
      window.setTimeout(() => disable(false), 4000);
    } catch (error) {
      disable(false);
      inlineError.textContent =
        error instanceof Error ? error.message : 'Could not start the game.';
    } finally {
      busy = false;
      box.removeAttribute('aria-busy');
    }
  }
  function open(page?: string) {
    if (busy || dialog.open) return;
    alert.textContent = inlineError.textContent = '';
    histories.clear();
    pinned = active?.versionId ? active : !active ? shelf.pinned : undefined;
    const preferred = active ?? initial;
    selected = shelf.decks.find(d => d.id === preferred?.id) ?? preferred;
    folder = page === 'favorites' ? 'favorites' : initialFolder(shelf);
    switchPage(page === 'tournaments' || page === 'bracket');
    dialog.showModal();
    refreshVersions(selected);
    search.focus();
    search.scrollLeft = 0;
    revealSelection();
    if (page === 'bracket') openBracket();
  }
  function revealSelection() {
    list.querySelector('.row[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function switchPage(tournaments: boolean) {
    onTour = tournaments;
    format.value = search.value = '';
    box.dataset.page = onTour ? 'tournaments' : 'decks';
    mine.setAttribute('aria-pressed', String(!onTour));
    tour.setAttribute('aria-pressed', String(onTour));
    search.placeholder = onTour
      ? 'Search this cut by player, leader or base'
      : matchMedia('(max-width:520px)').matches
        ? 'Search decks'
        : 'Search decks, leaders or bases';
    if (onTour && !shelf.tournaments && !loading) void loadEvents();
    event ??= shelf.tournaments?.events[0];
    navigation();
    render();
    nav.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  async function loadEvents() {
    loading = true;
    failed = false;
    try {
      addTournaments(shelf, await actions.tournaments());
      library = organize(shelf);
      event = shelf.tournaments?.events[0];
    } catch {
      failed = true;
    } finally {
      loading = false;
      if (onTour && dialog.open) {
        navigation();
        render();
      }
    }
  }
  async function showList(e: MouseEvent) {
    const deck = effective(selected);
    if (!deck || !e.isTrusted || busy || loadingVersion) return;
    const closeList = button('icon', 'Close list', () => details.close(), icon('x'));
    const content = el('div', 'boards', 'Loading cards…');
    details.replaceChildren(el('header', '', art(deck), identity(deck), closeList), content);
    details.showModal();
    try {
      const items = await actions.list(deck.versionId ?? deck.id);
      content.replaceChildren();
      for (const board of [1, 2]) {
        const cards = items
          .filter(c => c.board === board)
          .sort((a, b) => a.name.localeCompare(b.name));
        const total = cards.reduce((sum, c) => sum + c.count, 0);
        content.append(
          el('h3', '', board === 1 ? 'Main deck' : 'Sideboard', el('span', '', String(total))),
        );
        if (!total) content.append(el('p', '', 'No cards'));
        const grid = el('div', 'cards');
        for (const c of cards) {
          const tile = el('div', 'card');
          tile.title = c.name;
          tile.append(c.image ? cardImage(c.image, c.name) : el('span', '', c.name));
          tile.append(el('b', '', '×' + c.count));
          grid.append(tile);
        }
        if (cards.length) content.append(grid);
      }
    } catch {
      content.textContent = 'Could not load this list. Close and try again.';
    }
  }
  async function confirm(e: MouseEvent | KeyboardEvent, deck?: DeckChoice) {
    const choice = effective(deck);
    if (!choice || !e.isTrusted || loadingVersion) return;
    await apply(choice, false);
  }
  async function apply(deck: DeckChoice, automatic: boolean) {
    if (busy) return;
    busy = true;
    alert.textContent = inlineError.textContent = '';
    box.setAttribute('aria-busy', 'true');
    use.disabled = true;
    try {
      await actions.apply(deck, automatic);
      active = selected = deck;
      applied = true;
      if (!automatic) {
        dismissNotice = undefined;
        sharing.remove();
        dialog.removeAttribute('aria-describedby');
      }
      shelf.lastUsed = deck.id;
      if (dialog.open) dialog.close();
      paintInline();
    } catch (error) {
      if (automatic) {
        active = undefined;
        paintInline();
      }
      (dialog.open ? alert : inlineError).textContent =
        error instanceof Error ? error.message : 'Could not load this deck. Try again.';
    } finally {
      busy = false;
      box.removeAttribute('aria-busy');
      use.disabled = !selected;
    }
  }
  function updateSelection() {
    const current = effective(selected);
    refreshVersions(selected);
    const showSpotlight = layout === 'Spotlight' && !bracket;
    // Keep the same buttons and focus when only the selected deck changes.
    const actionHost = showSpotlight ? spotlight : dialog;
    if (footer.parentElement !== actionHost) actionHost.append(footer);
    for (const node of dialog.querySelectorAll('button[data-deck]')) {
      node.setAttribute('aria-pressed', String((node as HTMLElement).dataset.deck === current?.id));
    }
    summary.replaceChildren();
    preview.replaceChildren();
    view.disabled = use.disabled = !current || busy || loadingVersion;
    bracketStar.disabled = !current || busy || pending.has(current.id);
    if (!current) return;
    if (bracket) {
      bracketStar.title =
        (current.favorite ? 'Remove from favorites' : 'Add to favorites') + ' · ' + current.name;
      bracketStar.setAttribute('aria-label', bracketStar.title);
      bracketStar.setAttribute('aria-pressed', String(current.favorite));
    }
    if (showSpotlight) {
      const location = library.menu.find(f => f.id === (current.folderId ?? 'unfiled'))?.path;
      preview.append(
        art(current),
        el(
          'div',
          'description',
          aspects(current),
          el('h3', '', current.name),
          el('p', '', current.leader),
          el('p', '', current.base),
          el(
            'div',
            'place',
            icon(onTour ? 'trophy' : 'folder'),
            onTour
              ? (event?.name ?? 'Tournament')
              : current.owned
                ? (location ?? 'No folder')
                : 'Shared deck',
          ),
        ),
      );
    } else {
      summary.append(
        art(current),
        el('div', 'identity', el('small', '', 'Selected deck'), el('strong', '', current.name)),
      );
    }
  }
  function navigation() {
    const scroll = nav.scrollTop;
    nav.replaceChildren();
    folderSelect.replaceChildren();
    const label = onTour ? 'Tournament' : 'Deck folder';
    nav.setAttribute('aria-label', label);
    folderSelect.setAttribute('aria-label', label);
    function add(id: string, title: string, choose: () => void, ...children: Node[]) {
      const b = button(
        'folder',
        title,
        () => {
          choose();
          render();
        },
        ...children,
      );
      b.title = title;
      b.dataset.folder = id;
      folderSelect.add(new Option(title, id));
      return b;
    }
    if (onTour) {
      const events = shelf.tournaments?.events ?? [];
      const meta = shelf.tournaments?.meta;
      nav.append(el('small', '', meta ? 'Premier · ' + meta : 'Premier'));
      const date = new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      });
      for (const t of events) {
        const subtitle = date.format(new Date(t.date)) + '  ·  ' + t.attendance + ' players';
        const b = add(
          t.id,
          t.name,
          () => {
            event = t;
            search.value = '';
          },
          el('div', 'event-title', ...flag(t.country), el('strong', '', t.name)),
          el('span', '', subtitle),
        );
        b.classList.add('event');
        folderSelect.options[folderSelect.options.length - 1]!.text = t.name + ' · ' + subtitle;
        nav.append(b);
      }
    } else {
      const parents = new Set(shelf.folders.map(f => f.parentId));
      for (const f of library.menu) {
        const { id, path, ancestors } = f;
        const group = id === 'recent' || id === 'all' || id === 'favorites';
        if (id === 'unfiled' && !f.count && shelf.folders.length) continue;
        const hasChildren = parents.has(id),
          expanded = !folded.has(id);
        const symbol =
          id === 'recent'
            ? 'recent'
            : id === 'favorites'
              ? 'star'
              : id === 'all' || id === 'unfiled'
                ? 'all'
                : hasChildren && expanded
                  ? 'open'
                  : 'folder';
        const b = add(
          id,
          path,
          () => {
            folder = id;
          },
          icon(symbol),
          el('span', '', f.name),
          el('b', '', String(f.count)),
        );
        if (group) {
          nav.append(b);
          continue;
        }
        if (!nav.querySelector('small')) nav.append(el('small', '', 'Folders'));
        if (ancestors.some(parent => folded.has(parent))) continue;
        const line = el('div', 'branch', b);
        line.style.setProperty('--level', String(Math.min(ancestors.length, 4)));
        if (hasChildren) {
          const toggle = button(
            'toggle',
            (expanded ? 'Collapse ' : 'Expand ') + path,
            () => {
              if (expanded) folded.add(id);
              else folded.delete(id);
              navigation();
              markFolder();
              nav
                .querySelector<HTMLButtonElement>('[data-toggle="' + id + '"]')
                ?.focus({ preventScroll: true });
            },
            icon('down'),
          );
          toggle.dataset.toggle = id;
          toggle.setAttribute('aria-expanded', String(expanded));
          line.prepend(toggle);
        }
        nav.append(line);
      }
      if (!shelf.folders.length) nav.append(folderHint());
    }
    nav.scrollTop = scroll;
  }
  function markFolder() {
    const id = onTour ? (event?.id ?? '') : folder;
    for (const b of nav.querySelectorAll<HTMLButtonElement>('button[data-folder]'))
      b.setAttribute('aria-pressed', String(b.dataset.folder === id));
    folderSelect.value = id;
  }
  async function favorite(e: MouseEvent, deck: DeckChoice) {
    if (!e.isTrusted || busy || pending.has(deck.id)) return;
    const target = e.currentTarget as HTMLButtonElement;
    const restoreFocus = shadow.activeElement === target;
    pending.add(deck.id);
    target.disabled = true;
    try {
      const value = !deck.favorite;
      await actions.favorite(deck.id, value);
      for (const d of [deck, ...shelf.decks, ...results]) if (d.id === deck.id) d.favorite = value;
      shelf.counts.favorites = Math.max(0, (shelf.counts.favorites ?? 0) + (value ? 1 : -1));
      if (page && folder === 'favorites') {
        // Removing a row shifts all later offsets. Restart in-flight requests.
        if (page.busy || value) page = undefined;
        else {
          results = results.filter(d => d.id !== deck.id);
          if (page.next !== null) page.next = results.length;
        }
      }
      library = organize(shelf);
      pending.delete(deck.id);
      if (!dialog.open) return;
      const scroll = list.scrollTop;
      if (!onTour) navigation();
      render();
      list.scrollTop = scroll;
      if (restoreFocus && !shadow.activeElement)
        (list.querySelector<HTMLButtonElement>('[data-star="' + deck.id + '"]') ?? search).focus({
          preventScroll: true,
        });
    } catch {
      pending.delete(deck.id);
      for (const b of list.querySelectorAll<HTMLButtonElement>('[data-star="' + deck.id + '"]'))
        b.disabled = false;
      updateSelection();
      alert.textContent = 'Could not save your favorite. Check your connection and try again.';
    }
  }
  function resultRow(deck: DeckChoice) {
    const entry = onTour ? event?.entries.find(e => e.deckId === deck.id) : undefined;
    const row = button('row', deck.name, () => {
      selected = deck;
      alert.textContent = '';
      updateSelection();
    });
    row.dataset.deck = deck.id;
    row.title = [deck.name, deck.leader, deck.base, deck.format].join(' · ');
    if (entry) {
      const place = el('span', 'rank', '#' + entry.placement);
      place.dataset.rank = String(entry.placement);
      row.append(place);
    }
    const info = entry
      ? el(
          'span',
          'identity',
          el('strong', '', deck.leader + ' · ' + deck.base),
          el('span', 'byline', (entry.player || 'Unknown player') + '  ·  ' + entry.record),
        )
      : identity(deck);
    row.append(art(deck), info, aspects(deck));
    if (!entry) row.append(el('span', 'format', deck.format));
    if (deck.id === shelf.lastUsed && !entry)
      row.append(el('span', 'last', icon('recent'), 'Last used'));
    row.append(el('span', 'tick', icon('check')));
    const action =
      (deck.favorite ? 'Remove from favorites' : 'Add to favorites') + ' · ' + deck.name;
    const star = button('star', action, e => void favorite(e, deck), icon('star'));
    star.title = action;
    star.dataset.star = deck.id;
    star.disabled = pending.has(deck.id);
    star.setAttribute('aria-pressed', String(deck.favorite));
    return el('div', 'result', row, star);
  }
  type PageState = {
    key: string;
    query: Omit<DeckQuery, 'offset'>;
    next: number | null;
    busy: boolean;
    failed: boolean;
    preferred?: string;
    enter?: KeyboardEvent;
  };
  let page: PageState | undefined;
  let delay: number | undefined;
  const more = button('more', 'Load more decks', () => void loadMore(), 'Load more');
  const observer = new IntersectionObserver(
    entries => {
      if (dialog.open && !page?.failed && entries.some(e => e.isIntersecting)) void loadMore();
    },
    { root: list, rootMargin: '0px 0px 160px' },
  );
  async function loadMore() {
    const current = page;
    if (!current || current.busy || current.next === null || !dialog.open) return;
    const offset = current.next;
    current.busy = true;
    current.failed = false;
    more.disabled = true;
    more.textContent = 'Loading decks…';
    try {
      const data = await actions.page({ ...current.query, offset });
      if (current !== page || !dialog.open) return;
      const seen = new Set(results.map(d => d.id));
      const start = results.length;
      results.push(...data.decks.filter(d => !seen.has(d.id)));
      current.next = data.nextOffset;
      current.busy = false;
      if (!offset) selected = results.find(d => d.id === current.preferred);
      render(false, start);
      if (current.enter && selected) void confirm(current.enter, selected);
    } catch {
      if (current !== page || !dialog.open) return;
      current.failed = true;
      current.busy = false;
      render(false, results.length);
    } finally {
      current.enter = undefined;
    }
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    window.clearTimeout(delay);
    observer.disconnect();
    if (bracket) closeBracket();
    page = undefined;
    list.replaceChildren();
    results = [];
  };
  function render(debounce = false, appendFrom?: number) {
    box.dataset.layout = layout;
    for (const b of modes.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.title === layout));
    alert.textContent = '';
    markFolder();
    observer.disconnect();
    if (onTour || folder === 'recent') {
      window.clearTimeout(delay);
      page = undefined;
      results =
        onTour && !event
          ? []
          : library.filter(folder, search.value, format.value, onTour ? event : undefined);
    } else {
      const query = {
        folder,
        search: search.value.trim(),
        format: format.value,
        lastUsed: shelf.lastUsed,
      };
      const key = JSON.stringify(query);
      if (page?.key !== key) {
        window.clearTimeout(delay);
        page = { key, query, next: 0, busy: false, failed: false, preferred: selected?.id };
        results = [];
        delay = window.setTimeout(() => void loadMore(), debounce ? 180 : 0);
      }
    }
    selected = results.find(d => d.id === selected?.id) ?? results[0];
    const current = library.menu.find(f => f.id === folder)!;
    const label = onTour ? (event?.name ?? 'Tournaments') : current.path;
    const number =
      page && page.next !== null
        ? search.value.trim() || format.value
          ? results.length + '+'
          : results.length + ' of ' + current.count
        : String(results.length);
    count.replaceChildren(
      ...(onTour && event ? flag(event.country) : []),
      el('strong', '', label),
      el(
        'span',
        '',
        onTour && event
          ? event.entries.length < event.size
            ? event.entries.length + ' of ' + event.size + ' lists'
            : 'Top ' + event.size
          : page?.next === 0
            ? page.failed
              ? 'Unable to load decks'
              : 'Loading…'
            : number + (number === '1' ? ' deck' : ' decks'),
      ),
    );
    if (onTour && shelf.tournaments?.meta)
      count.append(el('span', 'mobile-meta', shelf.tournaments.meta));
    if (onTour && event) count.append(bracketButton);
    if (!onTour && folder === 'recent') count.append(el('span', 'period', 'Last 30 days'));
    if (appendFrom) {
      more.before(...results.slice(appendFrom).map(resultRow));
      more.remove();
    } else list.replaceChildren(...results.map(resultRow));
    if (page && page.next !== null) {
      more.disabled = page.busy || (!page.failed && page.next === 0);
      more.textContent = page.failed
        ? 'Could not load decks · Try again'
        : more.disabled
          ? 'Loading decks…'
          : 'Load more';
      more.setAttribute('aria-label', page.failed ? 'Retry loading decks' : 'Load more decks');
      list.append(more);
      if (!more.disabled && !page.failed) observer.observe(more);
    } else if (!results.length) {
      let message = 'No matching decks';
      if (onTour && !event)
        message = loading
          ? 'Loading tournaments…'
          : failed
            ? 'Could not load tournaments'
            : 'No public top cuts in this meta yet';
      else if (!search.value && !format.value) {
        if (folder === 'favorites') message = 'Star a deck to save it here';
        else if (folder === 'recent') message = 'No linked Karabast games in the last 30 days';
        else if (folder === 'all') message = 'No decks yet';
        else message = 'This folder is empty';
      }
      const empty = el(
        'div',
        'empty',
        icon(onTour ? 'trophy' : folder === 'favorites' ? 'star' : 'folder'),
        el('strong', '', message),
      );
      if (onTour && failed)
        empty.append(button('cancel', 'Try again', () => switchPage(true), 'Try again'));
      else if (search.value || format.value)
        empty.append(
          button(
            'cancel',
            'Clear filters',
            () => {
              search.value = format.value = '';
              render();
              search.focus();
            },
            'Clear filters',
          ),
        );
      else if (!onTour && folder === 'all')
        empty.append(el('p', '', 'Create a deck in SWUBASE or choose a tournament list.'));
      list.append(empty);
    }
    if (!appendFrom) list.scrollTop = 0;
    updateSelection();
    if (appendFrom === 0 && selected && page?.preferred === selected.id) revealSelection();
  }
  for (const mode of layouts) {
    const b = button(
      'mode',
      mode,
      () => {
        layout = mode;
        render();
        paintInline();
        actions.layout(mode);
      },
      icon(mode),
      el('span', '', mode),
    );
    b.title = mode;
    modes.append(b);
  }
  search.oninput = () => render(true);
  format.onchange = () => render();
  folderSelect.onchange = () => {
    if (onTour) {
      event = shelf.tournaments?.events.find(t => t.id === folderSelect.value);
      search.value = '';
    } else folder = folderSelect.value;
    render();
  };
  dialog.oncancel = e => {
    if (busy || bracket) e.preventDefault();
    if (bracket && !busy) closeBracket();
  };
  dialog.onclick = e => {
    if (!busy && e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close();
    }
  };
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (busy) {
      e.preventDefault();
      return;
    }
    if (e.target !== search && !(e.target instanceof HTMLElement && e.target.matches('.row')))
      return;
    if (e.key === 'Enter' && e.target === search && !e.isComposing) {
      e.preventDefault();
      if (page && page.next === 0 && !page.failed) {
        // Enter may precede the debounced search response. Never confirm the old row.
        page.enter = e;
        window.clearTimeout(delay);
        void loadMore();
      } else void confirm(e, selected);
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !selected) return;
    e.preventDefault();
    const i = Math.max(
      0,
      Math.min(results.length - 1, results.indexOf(selected) + (e.key === 'ArrowDown' ? 1 : -1)),
    );
    selected = results[i];
    updateSelection();
    const row = list.children[i]!.querySelector<HTMLButtonElement>('.row')!;
    row.scrollIntoView({ block: 'nearest' });
    if (e.target !== search) row.focus({ preventScroll: true });
  };
  box.dataset.layout = layout;
  paintInline();
  return {
    open,
    preselect: () =>
      initial && shelf.autoLoad && !actions.lobby ? apply(initial, true) : undefined,
    close: () => {
      details.close();
      dialog.close();
    },
    ready: () => applied,
    current: () => (applied && !busy ? active : undefined),
    showing: () => dialog.open,
  };
}
