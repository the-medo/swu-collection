import { renderCompanionGuide } from '../frontend/scripts/renderCompanionGuide.tsx';
import { cardsByUid } from '../server/db/lists.ts';
import { selectDefaultVariant } from '../server/lib/cards/selectDefaultVariant.ts';
import sharp from 'sharp';
import { mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { companionVersion } from './version.ts';

if (!process.argv[2]) throw new Error('Provide the SWUBASE origin as the first argument.');
const firefox = process.argv[4] === 'firefox';
const origin = new URL(process.argv[2]);
if (
  origin.pathname !== '/' ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password ||
  (origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname)))
)
  throw new Error('Provide an HTTPS or local development origin.');
// The store command builds in an isolated directory and leaves the unpacked
// development extension (and its configured origin) untouched.
const outdir = process.argv[3] ?? join(import.meta.dir, 'dist');
await mkdir(outdir, { recursive: true });
await Bun.write(join(outdir, 'guide.html'), renderCompanionGuide(origin.origin, firefox));
// Ship just the public leader captions and portrait filenames. New or
// preview leaders can still use the player's initials until the next build.
const leaders = Object.fromEntries(
  Object.entries(cardsByUid).flatMap(([uid, card]) => {
    if (!card || card.type !== 'Leader') return [];
    const variant = card.variants[selectDefaultVariant(card, 'Showcase') ?? ''];
    return [[uid, { title: card.title, art: variant?.image.back }]];
  }),
);
const teamCards = Object.fromEntries(
  Object.entries(cardsByUid).flatMap(([uid, card]) => {
    if (!card || !['Leader', 'Base'].includes(card.type)) return [];
    const variant = card.variants[selectDefaultVariant(card) ?? ''];
    return [[uid, { title: card.title, front: variant?.image.front }]];
  }),
);
const result = await Bun.build({
  entrypoints: ['worker', 'main', 'bridge', 'popup', 'picker', 'launch', 'game'].map(name =>
    join(import.meta.dir, 'src', name + '.ts'),
  ),
  outdir,
  target: 'browser',
  format: 'iife',
  define: {
    // Use Firefox's Promise-based WebExtensions namespace in isolated scripts.
    ...(firefox ? { chrome: 'browser' } : {}),
    SWUBASE_LEADERS: JSON.stringify(leaders),
    SWUBASE_TEAM_CARDS: JSON.stringify(teamCards),
    SWUBASE_FIREFOX: JSON.stringify(firefox),
    SWUBASE_ORIGIN: JSON.stringify(origin.origin),
  },
});
if (!result.success) throw new AggregateError(result.logs, 'Extension build failed');
for (const file of ['popup.html', 'popup.css', 'skyline.svg', 'game.html', 'game.css'])
  await copyFile(join(import.meta.dir, file), join(outdir, file));
// Use the same close crop as the browser tab, including at toolbar sizes.
const icons: Record<number, string> = {};
const favicon = join(import.meta.dir, '../frontend/src/assets/logo_icon.svg');
for (const size of [16, 32, 48, 128]) {
  icons[size] = 'icon-' + size + '.png';
  // Keep the store's 16px transparent margins on each side.
  const margin = size === 128 ? 16 : 0;
  const side = size - 2 * margin;
  const mark = await sharp(favicon)
    .resize(side, side, { fit: 'contain', background: '#00000000' })
    .png()
    .toBuffer();
  // The favicon is black. Give it contrast on dark browser toolbars too.
  const tile = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><rect width="100%" height="100%" rx="${side * 0.18}" fill="#b9d4a8"/></svg>`,
  );
  await sharp({ create: { width: size, height: size, channels: 4, background: '#00000000' } })
    .composite([{ input: tile }, { input: mark }])
    .png()
    .toFile(join(outdir, icons[size]));
}
const matches = ['https://karabast.net/*', 'https://www.karabast.net/*'];
await Bun.write(
  join(outdir, 'manifest.json'),
  JSON.stringify(
    {
      manifest_version: 3,
      name: 'SWUBASE Companion',
      version: companionVersion,
      icons,
      description:
        'Choose SWUBASE decks on Karabast and record Star Wars: Unlimited games for replays and deck statistics.',
      permissions: ['storage', 'alarms'],
      host_permissions: [origin.protocol + '//' + origin.hostname + '/*'],
      action: {
        default_popup: 'popup.html',
        default_icon: icons,
        default_title: 'SWUBASE Companion',
      },
      ...(firefox
        ? {
            background: { scripts: ['worker.js'] },
            // Only local HTTP development origins need to opt out of HTTPS upgrades.
            ...(origin.protocol === 'http:'
              ? {
                  content_security_policy: {
                    extension_pages: "script-src 'self'; object-src 'none'",
                  },
                }
              : {}),
            browser_specific_settings: {
              gecko: {
                id: 'companion@swubase.com',
                // Content scripts can assign shadow.adoptedStyleSheets from Firefox 153.
                strict_min_version: '153.0',
                data_collection_permissions: {
                  required: [
                    'personallyIdentifyingInfo',
                    'authenticationInfo',
                    'websiteContent',
                    'websiteActivity',
                  ],
                },
              },
            },
          }
        : { background: { service_worker: 'worker.js' } }),
      web_accessible_resources: [{ resources: ['game.html'], matches }],
      content_scripts: [
        {
          matches: [origin.protocol + '//' + origin.hostname + '/*'],
          js: ['launch.js'],
          run_at: 'document_idle',
        },
        { matches, js: ['picker.js'], run_at: 'document_start' },
        { matches, js: ['bridge.js'], run_at: 'document_start' },
        { matches, js: ['main.js'], world: 'MAIN', run_at: 'document_start' },
      ],
    },
    null,
    2,
  ),
);
console.log('Load unpacked from', outdir, 'for', origin.origin);
