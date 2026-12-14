import { roundName } from '../../../shared/lib/tournamentBracket.ts';
import type { CutBracket, DeckChoice, TopCut } from '../../../shared/karabast/decks.ts';
import { art, button, el, flag, icon } from './elements.ts';

type Actions = {
  back: () => void;
  onReady: () => void;
  inspect: (e: MouseEvent, deck: DeckChoice) => void;
  load: (id: string) => Promise<CutBracket>;
};

export function bracketView(event: TopCut, decks: DeckChoice[], actions: Actions) {
  const title = el('h2', '', event.name);
  title.id = 'bracket-title';
  const heading = el(
    'div',
    'cut-title',
    ...flag(event.country),
    title,
    el('span', '', 'Top ' + event.size),
  );
  const top = el(
    'header',
    'cut-header',
    button('view', 'Back to decks', actions.back, icon('back'), el('span', '', 'Back to decks')),
    heading,
  );
  const standings = el('div', 'standings', el('h3', '', 'Final standings'));
  const board = el('div', 'cut-board');
  const content = el('div', 'cut-content', standings, board);
  const root = el('div', 'cut-view', top, content);
  root.dataset.size = String(event.size);
  const byId = new Map(decks.map(d => [d.id, d]));
  const byPlayer = new Map<string, DeckChoice | undefined>();
  for (const entry of event.entries) {
    // Match only the selected event's public, importable lists. Ambiguous names
    // can still be opened by placement without guessing which list played.
    if (entry.player)
      byPlayer.set(entry.player, byPlayer.has(entry.player) ? undefined : byId.get(entry.deckId));
  }
  function highlight(player?: string | null) {
    for (const node of root.querySelectorAll<HTMLElement>('[data-player]'))
      node.classList.toggle('highlight', !!player && node.dataset.player === player);
  }
  function playerButton(
    name: string | null,
    deck: DeckChoice | undefined,
    label: string,
    cls: string,
  ) {
    const player = name || 'Unknown player';
    const b = button(
      cls,
      player + ', ' + label + (deck ? '. View deck' : '. Deck unavailable'),
      e => {
        if (deck) actions.inspect(e, deck);
      },
    );
    b.disabled = !deck;
    b.title = deck ? [player, deck.leader, deck.base].join(' · ') : player + ' · Deck unavailable';
    if (deck) {
      b.dataset.deck = deck.id;
      b.append(art(deck));
    }
    b.append(el('span', 'player-name', player));
    if (name) b.dataset.player = name;
    b.onmouseenter = b.onfocus = () => highlight(name);
    b.onmouseleave = b.onblur = () => highlight();
    return b;
  }
  for (const entry of event.entries) {
    const deck = byId.get(entry.deckId);
    if (!deck) continue;
    const row = playerButton(entry.player, deck, 'place ' + entry.placement, 'standing');
    const rank = el('span', 'rank', '#' + entry.placement);
    rank.dataset.rank = String(entry.placement);
    row.prepend(rank);
    standings.append(row);
  }
  function draw(rounds: CutBracket) {
    const final = rounds.at(-1)?.[0];
    const winner = final?.winnerUsername ?? event.entries.find(e => e.placement === 1)?.player;
    if (winner)
      top.append(
        el('div', 'champion', icon('trophy'), el('span', '', 'Champion'), el('strong', '', winner)),
      );
    if (!rounds.some(round => round.length)) {
      board.replaceChildren(
        el(
          'div',
          'empty',
          icon('bracket'),
          el('strong', '', 'Match results unavailable'),
          'You can still choose a deck from the final standings.',
        ),
      );
      root.classList.add('no-rounds');
      return;
    }
    const width = 240,
      gap = 24,
      rowHeight = 128;
    const canvas = el('div', 'cut-canvas');
    canvas.style.gap = gap + 'px';
    const viewport = el('div', 'cut-scroll', canvas);
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute(
      'aria-label',
      'Elimination bracket, scroll horizontally for later rounds',
    );
    const links = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    links.setAttribute('aria-hidden', 'true');
    links.classList.add('cut-links');
    canvas.append(links);
    const jump = el('div', 'cut-jump');
    board.replaceChildren(
      el('p', 'cut-hint', icon('bracket'), 'Select a player to view their deck'),
      jump,
      viewport,
    );
    for (const [r, round] of rounds.entries()) {
      const label = roundName(r, rounds.length);
      const h = el('h3', '', label, el('small', '', String(r + 1).padStart(2, '0')));
      if (r === rounds.length - 1) h.prepend(icon('trophy'));
      const column = el('div', 'cut-round', h);
      column.style.width = width + 'px';
      canvas.append(column);
      jump.append(
        button(
          'jump-round',
          'Go to ' + label,
          () => {
            viewport.scrollLeft = column.offsetLeft;
            viewport.scrollTop = Math.max(0, (2 ** r * rowHeight - viewport.clientHeight) / 2);
          },
          label,
        ),
      );
      if (!round.length) column.append(el('p', 'missing-round', 'Round data unavailable'));
      for (const [m, match] of round.entries()) {
        const card = el('div', 'cut-match');
        const slot = el('div', 'cut-slot', card);
        slot.style.height = 2 ** r * rowHeight + 'px';
        column.append(slot);
        const winner = match.winnerUsername;
        for (const [player, score] of [
          [match.p1Username, match.gameWin],
          [match.p2Username, match.gameLose],
        ] as const) {
          const won = !!winner && player === winner;
          const row = playerButton(
            player,
            player ? byPlayer.get(player) : undefined,
            label +
              ', ' +
              score +
              (score === 1 ? ' game win' : ' game wins') +
              (won ? ', match winner' : ''),
            'cut-player' + (won ? ' won' : ''),
          );
          if (won) row.append(icon('check'));
          row.append(el('b', 'score', String(score)));
          card.append(row);
        }
        if (match.gameDraw)
          card.append(
            el(
              'div',
              'draws',
              match.gameDraw + (match.gameDraw === 1 ? ' drawn game' : ' drawn games'),
            ),
          );
        if (!winner) continue;
        const next = rounds[r + 1]?.findIndex(
          game => game.p1Username === winner || game.p2Username === winner,
        );
        if (next === undefined || next < 0) continue;
        const x = r * (width + gap) + width;
        const y = (m + 0.5) * 2 ** r * rowHeight;
        const toY = (next + 0.5) * 2 ** (r + 1) * rowHeight;
        const path = document.createElementNS(links.namespaceURI, 'path');
        path.setAttribute('d', `M${x} ${y}h${gap / 2}V${toY}h${gap / 2}`);
        path.setAttribute('data-player', winner);
        links.append(path);
      }
    }
  }
  async function load() {
    root.classList.remove('no-rounds');
    const status = el('div', 'empty', 'Loading match results…');
    status.setAttribute('role', 'status');
    board.replaceChildren(status);
    try {
      const rounds = await actions.load(event.id);
      if (root.isConnected) {
        draw(rounds);
        actions.onReady();
      }
    } catch {
      const retry = button('view', 'Retry bracket', () => void load(), 'Try again');
      board.replaceChildren(el('div', 'empty', 'Could not load match results.', retry));
      root.classList.add('no-rounds');
    }
  }
  void load();
  return root;
}
