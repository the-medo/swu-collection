import { cardImage, el, icon } from './decks/elements.ts';
import type { MatchView } from './panel.ts';
import layout from './dialog.css' with { type: 'text' };

declare const SWUBASE_LEADERS: Record<string, { title: string; art?: string }>;
const leaders = SWUBASE_LEADERS;

function player(side: number, name: string, uid?: string) {
  const leader = uid && Object.hasOwn(leaders, uid) ? leaders[uid] : undefined;
  const portrait = el('div', 'swb-portrait');
  const initials = el('span', 'swb-initials', Array.from(name).slice(0, 2).join('').toUpperCase());
  if (leader?.art) {
    const img = cardImage(leader.art, '');
    img.loading = 'eager';
    img.onload = () => {
      if (img.naturalWidth > img.naturalHeight) img.classList.add('swb-landscape');
    };
    img.onerror = () => portrait.replaceWith(initials);
    portrait.append(el('div', 'swb-art', img));
  }
  const caption = el(
    'div',
    'swb-player' + (name.length > 12 ? ' swb-long' : ''),
    el('strong', '', name),
    el('span', '', leader?.title ?? (side ? 'Opponent' : 'You')),
  );
  return el('div', 'swb-wing', leader?.art ? portrait : initials, caption);
}

function banner(view: MatchView, names: string[], queued: boolean) {
  const { match, game, round, phase, outcome } = view;
  const series = match.bestOf === 3;
  const result = match.status === 'abandoned' ? 'abandoned' : (match.outcome ?? outcome);
  const center = el(
    'div',
    'swb-center',
    el('span', 'swb-format', series ? 'Best of three' : 'Best of one'),
  );
  const label = result
    ? { win: 'Victory!', loss: 'Defeat', draw: 'Draw', abandoned: 'No result' }[result]
    : series
      ? 'Game ' + game
      : 'In progress';
  const heading = el('div', 'swb-result', label);
  if (result === 'win') heading.prepend(icon('trophy'));
  if (!result) heading.prepend(el('i'));
  center.append(heading);
  if (series)
    center.append(
      el(
        'div',
        'swb-score',
        el('b', '', String(match.wins)),
        '–',
        el('b', '', String(match.losses)),
      ),
    );
  else if (outcome)
    center.append(el('span', 'swb-detail', queued ? 'Quick Match' : 'Game complete'));
  if (!outcome)
    center.append(
      el(
        'span',
        'swb-detail',
        (round ? 'Round ' + round + ' · ' : '') +
          { setup: 'Setup', action: 'Action phase', regroup: 'Regroup phase' }[phase],
      ),
    );
  return el(
    'section',
    'swb-face swb-' + (result ?? 'live'),
    player(0, names[0], view.leaders[0]),
    center,
    player(1, names[1], view.leaders[1]),
  );
}

// Only enhance recognized Current Game layouts. Style the original controls
// in place so their handlers, disabled states and confirmations stay native.
export function gameDialog(panel: HTMLElement, frame: HTMLIFrameElement, view: MatchView) {
  const buttons = [...panel.querySelectorAll('button')];
  const reports = buttons.filter(b => /^Report /i.test(b.textContent.trim()));
  const concede = buttons.find(b => /^Concede/i.test(b.textContent.trim()));
  const primary = buttons.find(b =>
    /^(Requeue|Ready for Next Game|Waiting for opponent)/i.test(b.textContent.trim()),
  );
  const groups = [...panel.children].filter(e => e !== frame);
  const table = groups.find(e => e.querySelector('table'));
  const invite = groups.find(e => e.querySelector('input'));
  const findStats = () =>
    [...panel.querySelectorAll(':scope > div > h3')].find(h =>
      /^deck stats$/i.test(h.textContent.trim()),
    )?.parentElement;
  const stats = findStats();
  const thanks = groups.find(e => e !== stats && e.querySelector('a'));
  const title = [...document.querySelectorAll('h1')].find(e =>
    /preferences|ended|game over/i.test(e.textContent),
  );
  const actions = buttons.filter(b => !invite?.contains(b));
  const other = actions.filter(b => b !== concede && b !== primary && !reports.includes(b));
  if (
    !title ||
    !thanks ||
    reports.length !== 2 ||
    other.length > 4 ||
    actions.some(b => !groups.includes(b.parentElement!.parentElement!)) ||
    !panel.clientWidth
  )
    return;
  const heading = title.parentElement!;
  const rows = [...(table?.querySelectorAll<HTMLTableRowElement>('tbody tr') ?? [])];
  const own = rows.find(r => r.cells[0]?.textContent.endsWith('(You)'));
  const names = [own, rows.find(r => r !== own)].map(r =>
    r?.cells[0]?.textContent.replace(/\s*\(You\)$/, '').trim(),
  );
  const board = [...document.querySelectorAll<HTMLElement>('[data-card-type="leader"] p')]
    .filter(e => e.offsetWidth)
    .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
  const face = banner(
    view,
    [names[0] || board[0]?.textContent || 'You', names[1] || board[1]?.textContent || 'Opponent'],
    primary?.textContent === 'Requeue',
  );
  const left = el('h3', 'swb-reports', concede ? 'Game actions' : 'Report');
  const css = el('style', '', layout);
  const remove: (() => void)[] = [];
  function tag(e: Element, name: string) {
    e.classList.add(name);
    remove.push(() => e.classList.remove(name));
  }
  tag(panel, 'swb-panel');
  tag(heading, 'swb-heading');
  if (primary) tag(panel, 'swb-primary');
  if (table) tag(table, 'swb-table');
  if (invite) tag(invite, 'swb-invite');
  if (thanks) tag(thanks, 'swb-thanks');
  if (stats) tag(stats, 'swb-deck-stats');
  for (const b of actions) {
    const row = b.parentElement!;
    const container = row.parentElement!;
    tag(container, 'swb-group');
    tag(row, 'swb-action');
    tag(
      row,
      b === primary
        ? 'swb-main'
        : b === concede
          ? 'swb-concede'
          : reports.includes(b)
            ? 'swb-report-' + reports.indexOf(b)
            : 'swb-other',
    );
    const hint = row.querySelector('p')?.textContent;
    if (hint && !b.hasAttribute('title')) {
      b.title = hint;
      remove.push(() => b.removeAttribute('title'));
    }
  }
  panel.style.setProperty('--swb-span', String(12 / (other.length || 1)));
  panel.append(face, left);
  document.head.append(css);
  const align = () => {
    const a = face.getBoundingClientRect(),
      b = heading.getBoundingClientRect();
    heading.style.setProperty('--swb-offset', a.x + a.width / 2 - b.x - b.width / 2 + 'px');
  };
  align();
  const resize = new ResizeObserver(align);
  resize.observe(panel);
  const signature = JSON.stringify(view);
  const labels = buttons.map(b => b.textContent);
  const tableText = table?.textContent;
  return {
    valid: (next: MatchView) =>
      face.isConnected &&
      title.isConnected &&
      findStats() === stats &&
      buttons.every((b, i) => panel.contains(b) && b.textContent === labels[i]) &&
      table?.textContent === tableText &&
      (!table || panel.contains(table)) &&
      panel.querySelectorAll('button').length === buttons.length &&
      JSON.stringify(next) === signature,
    dispose() {
      resize.disconnect();
      face.remove();
      left.remove();
      css.remove();
      panel.style.removeProperty('--swb-span');
      heading.style.removeProperty('--swb-offset');
      for (const reset of remove) reset();
    },
  };
}
