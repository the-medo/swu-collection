import type { DeckChoice } from '../../../shared/karabast/decks.ts';
import logo from '../../../frontend/src/assets/logo-dark-theme.svg' with { type: 'text' };
import palette from '../karabast.css' with { type: 'text' };

export function attachKarabastUI(host: HTMLElement, css: string) {
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(palette + css);
  shadow.adoptedStyleSheets = [sheet];
  return shadow;
}

const paths = {
  team: 'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 3a4 4 0 0 1 0 8M18 15a4 4 0 0 1 4 4v2',
  swords: 'm3 3 4 1 12 12-3 3L4 7zM14 21l7-7m-4 4 4 4M14 7l4-4 3-1-1 4-4 4M4 14l6 6M2 22l7-7',
  invite:
    'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M19 8v6m-3-3h6',
  watch: 'M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  send: 'M22 2 2 10l8 3 4 9zM10 13 22 2',

  bookmark: 'M6 3h12v18l-6-4-6 4z',
  external: 'M6 18 18 6M7 6h11v11',
  chart: 'M4 20v-6M12 20V4M20 20V9',
  replay: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M10 8.5l5 3.5-5 3.5z',
  record: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  offline:
    'm3 3 18 18M2 9a16 16 0 0 1 5-3M11 5q6-1 11 4M5 13q3-3 6-3M15 10l4 3M8 17q4-4 8 0M12 20v.2',

  bracket: 'M3 4h6v6H3M3 14h6v6H3M9 7h6v10H9M15 12h6',
  back: 'M20 12H4M10 6l-6 6 6 6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  Library: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  Gallery: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  Spotlight: 'M3 4h18v16H3zM14 4v16M6 9h5M6 13h4',
  folder: 'M2 6q0-2 2-2h6l2 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  open: 'M2 19V6a2 2 0 0 1 2-2h6l2 3h7a2 2 0 0 1 2 2M2 19l4-8h17l-4 9H3z',
  star: 'm12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1z',
  trophy:
    'M6 3h12v6a6 6 0 1 1-12 0V3ZM6 5H2v1q0 6 5 6M18 5h4v1q0 6-5 6M12 15v4M8 21h8M10 21l2-3 2 3',
  all: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  recent: 'M3 12a9 9 0 1 1 9 9 9 9 0 0 1-9-9M12 7v5l3 2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  check: 'M5 12l4 4 10-10',
  x: 'M6 6l12 12M6 18L18 6',
  arrow: 'M4 12h16M14 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
};
export function icon(name: keyof typeof paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  ...children: (Node | string)[]
) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children);
  return node;
}
export function button(
  cls: string,
  label: string,
  click: (e: MouseEvent) => void,
  ...children: (Node | string)[]
) {
  const node = el('button', cls, ...children);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.onclick = click;
  return node;
}
export function brandMark() {
  const mark = el('img');
  mark.alt = '';
  mark.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(logo);
  return mark;
}
export function brand() {
  return el('span', 'brand', brandMark(), 'SWUBASE');
}
export function cardImage(file: string, name: string, role = '') {
  const img = el('img', role);
  img.alt = name;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => (name ? img.replaceWith(el('span', '', name)) : img.remove());
  // Preview artwork is stored in a subdirectory on the image host.
  img.src = 'https://images.swubase.com/cards/' + file.split('/').map(encodeURIComponent).join('/');
  return img;
}
export function art(deck: DeckChoice) {
  const wrap = el('span', 'art', icon('all'));
  for (const [role, file] of Object.entries(deck.artwork)) {
    if (file) wrap.append(cardImage(file, '', role));
  }
  return wrap;
}
export function flag(country: string | null) {
  if (!country) return [];
  const img = el('img', 'flag');
  img.alt = country;
  img.title = country;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => img.remove();
  img.src =
    'https://images.swubase.com/flags/countries/' +
    encodeURIComponent(country.toLowerCase()) +
    '.webp';
  return [img];
}
