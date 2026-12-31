import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { guid, mozillaApi } from './firefox-store.mjs';

const screenshots = [
  ['01-companion.png', 'Choose what to save, check your record and open your latest replay.'],
  ['02-karabast.png', 'Invite a teammate or queue with your SWUBASE deck on Karabast.'],
  ['03-decks.png', 'Find a deck by name, leader or base and browse folders and favorites.'],
  ['04-replay.png', 'Replay a match round by round and review each play on the Crossfire board.'],
];

// IDs returned by Mozilla for the images above, in the same order. Pin them
// so a stale or incomplete listing can never cause a duplicate upload.
const publishedIds = [507739, 507740, 507741, 507742];
const captionOf = p => (typeof p.caption === 'string' ? p.caption : p.caption?.['en-US']);

const validSize = value =>
  Array.isArray(value) && value.length === 2 && value.every(n => Number.isSafeInteger(n) && n > 0);

export async function addScreenshots(amo, knownIds = publishedIds) {
  const base = 'addon/' + guid + '/';
  async function readListing(log = false) {
    const listing = await amo('GET', base);
    if (listing.guid !== guid || !Array.isArray(listing.previews))
      throw Error('Could not verify the SWUBASE Companion listing.');
    if (log) {
      // Only report gallery metadata. Listing details may be private before approval.
      const size = value => (validSize(value) ? value.join('x') : null);
      console.log(
        'Mozilla gallery',
        JSON.stringify(
          listing.previews.map((p, i) => ({
            id: Number.isSafeInteger(p.id) ? p.id : null,
            image: size(p.image_size),
            thumbnail: size(p.thumbnail_size),
            caption: !captionOf(p)
              ? 'missing'
              : captionOf(p) === screenshots[i]?.[1]
                ? 'ok'
                : 'different',
          })),
        ),
      );
    }
    return listing.previews;
  }

  const images = screenshots.map(([name, caption]) => {
    const bytes = readFileSync('extension/store/screenshots/' + name);
    return { file: new File([bytes], name, { type: 'image/png' }), caption };
  });
  const existing = await readListing(true);
  if (
    existing.length < knownIds.length ||
    existing.length > images.length ||
    existing.some((p, i) => {
      if (knownIds[i] && p.id !== knownIds[i]) return true;
      return captionOf(p) !== images[i].caption && !(knownIds[i] && !captionOf(p));
    })
  )
    throw Error('Unexpected screenshots. Check the existing gallery in Developer Hub.');

  const ids = existing.map(p => p.id);
  for (const [position, { file }] of images.entries()) {
    if (position < existing.length) continue;
    const body = new FormData();
    body.set('image', file);
    body.set('position', String(position));
    const { id } = await amo('POST', base + 'previews/', body);
    if (!Number.isSafeInteger(id) || id <= 0 || ids.includes(id))
      throw Error('Unexpected preview ID. Check Developer Hub before retrying.');
    ids.push(id);
    console.log('Uploaded ' + file.name + ' as preview ' + id);
  }

  // Mozilla processes thumbnails asynchronously. Wait for resizing to finish
  // before setting captions. Never repeat a write while waiting for readback.
  const sent = new Set();
  for (let attempt = 0; attempt < 30; attempt++) {
    const previews = await readListing(attempt === 29);
    if (
      previews.length === ids.length &&
      previews.every(
        (p, i) => p.id === ids[i] && validSize(p.image_size) && validSize(p.thumbnail_size),
      )
    ) {
      const changed = previews.find((p, i) => captionOf(p) && captionOf(p) !== images[i].caption);
      if (changed)
        throw Error('Unexpected caption for preview ' + changed.id + '. Check Developer Hub.');
      const missing = previews.filter(p => !captionOf(p));
      for (const p of missing) {
        if (sent.has(p.id)) continue;
        const { caption } = images[ids.indexOf(p.id)];
        await amo('PATCH', base + 'previews/' + p.id + '/', { caption: { 'en-US': caption } });
        sent.add(p.id);
        console.log('Set caption for preview ' + p.id);
      }
      if (!missing.length) {
        for (const p of previews)
          console.log(
            'Verified screenshot, thumbnail and caption for ' +
              p.id +
              ' (' +
              p.image_size.join('x') +
              ')',
          );
        return;
      }
    }
    await sleep(2000);
  }
  throw Error('Could not confirm all screenshots, thumbnails and captions. Inspect Developer Hub.');
}

if (import.meta.main) await addScreenshots(mozillaApi(process.env));
