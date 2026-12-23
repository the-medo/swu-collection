import { isIP } from 'node:net';
import { safeUrl } from '../../../shared/creators/contracts.ts';

export interface PageMetadata {
  path: string;
  title: string;
  description: string;
  image?: string;
  type?: 'website' | 'profile' | 'article';
  noindex?: boolean;
}

export const thumbnail = (name: string) => `https://images.swubase.com/thumbnails/${name}.webp`;

// Avoid embedding local or signed links. Never fetch user URLs on the server.
export function previewImage(...candidates: (string | null | undefined)[]) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = safeUrl.safeParse(candidate);
    if (!parsed.success) continue;
    const url = new URL(parsed.data);
    const host = url.hostname.replace(/\.$/, '');
    if (!host.includes('.') || isIP(host) || /\.(?:localhost|local|internal)$/i.test(host))
      continue;
    if (
      [...url.searchParams.keys()].some(key =>
        /token|signature|credential|secret|^(?:sig|key|auth|api[_-]?key|password)$/i.test(key),
      )
    )
      continue;
    url.hash = '';
    return url.href;
  }
  return thumbnail('base-thumbnail');
}

function plainText(value: string, limit: number) {
  const text = value.replace(/[\u0000-\u001f\s]+/g, ' ').trim();
  const characters = Array.from(text);
  if (characters.length <= limit) return text;
  const truncated = characters
    .slice(0, limit - 1)
    .join('')
    .trimEnd();
  return truncated + '…';
}

function renderMetadata(page: PageMetadata | null) {
  if (!page)
    return '<title>SWUBase</title>\n    <meta name="robots" content="noindex, nofollow" />';

  const title = Bun.escapeHTML(`${plainText(page.title, 140)} | SWUBase`);
  const description = Bun.escapeHTML(plainText(page.description, 240));
  const image = Bun.escapeHTML(previewImage(page.image));
  // Paths are built from validated public identities, never the incoming host or raw query.
  const url = Bun.escapeHTML(`https://swubase.com${page.path}`);
  return [
    `<title>${title}</title>`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="${page.noindex ? 'noindex, nofollow' : 'index, follow'}" />`,
    `<meta name="description" content="${description}" />`,
    '<meta property="og:site_name" content="SWUBase" />',
    `<meta property="og:type" content="${page.type ?? 'website'}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:image" content="${image}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join('\n    ');
}

// Both Vite and the source template can supply defaults. Parse the head so quoting,
// attribute order and embedded scripts cannot interfere with replacement.
export function injectMetaTags(html: string, page: PageMetadata | null) {
  return new HTMLRewriter()
    .on('head title', {
      element(element) {
        element.remove();
      },
    })
    .on('head link', {
      element(element) {
        if (element.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('canonical'))
          element.remove();
      },
    })
    .on('head meta', {
      element(element) {
        for (const attr of ['name', 'property']) {
          if (
            /^(?:description$|keywords$|robots$|og:|twitter:)/i.test(
              element.getAttribute(attr) ?? '',
            )
          ) {
            element.remove();
            break;
          }
        }
      },
    })
    .on('head', {
      element(element) {
        element.append(`    ${renderMetadata(page)}\n  `, { html: true });
      },
    })
    .transform(html);
}
