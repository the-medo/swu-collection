import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { guid, mozillaApi } from './firefox-store.mjs';

const screenshots = [
  ['01-companion.png', 'Choose what to save, check your record and open your latest replay.'],
  ['02-karabast.png', 'Invite a teammate or queue with your SWUBASE deck on Karabast.'],
  ['03-decks.png', 'Find a deck by name, leader or base and browse folders and favorites.'],
  ['04-replay.png', 'Replay a match round by round and review each play on the Crossfire board.'],
];

export async function addScreenshots(amo) {
  const base = 'addon/' + guid + '/';
  async function readListing() {
    const listing = await amo('GET', base);
    if (listing.guid !== guid || !Array.isArray(listing.previews))
      throw Error('Could not verify the SWUBASE Companion listing.');
    return listing.previews;
  }

  const images = screenshots.map(([name, caption]) => {
    const bytes = readFileSync('extension/store/screenshots/' + name);
    return { file: new File([bytes], name, { type: 'image/png' }), caption };
  });
  // Resume only from a matching sequence. Leave any manually edited gallery alone.
  const existing = await readListing();
  if (
    existing.length > images.length ||
    existing.some((p, i) => p.caption?.['en-US'] !== images[i].caption)
  )
    throw Error('Unexpected screenshots. Check the existing gallery in Developer Hub.');
  const ids = existing.map(p => p.id);
  for (const [position, { file, caption }] of images.entries()) {
    if (position < existing.length) continue;
    const body = new FormData();
    body.set('image', file);
    body.set('position', String(position));
    const { id } = await amo('POST', base + 'previews/', body);
    if (!Number.isSafeInteger(id) || id <= 0 || ids.includes(id))
      throw Error('Unexpected preview ID. Check Developer Hub before retrying.');
    ids.push(id);
    console.log('Uploaded ' + file.name + ' as preview ' + id);
    // AMO requires a separate JSON request for translated captions.
    await amo('PATCH', base + 'previews/' + id + '/', { caption: { 'en-US': caption } });
  }

  // Mozilla processes thumbnails asynchronously. Only repeat reads.
  for (let attempt = 0; attempt < 30; attempt++) {
    const previews = await readListing();
    if (
      previews.length === images.length &&
      previews.every(
        (p, i) =>
          p.id === ids[i] &&
          p.caption?.['en-US'] === images[i].caption &&
          p.image_size?.[0] > 0 &&
          p.thumbnail_size?.[0] > 0,
      )
    ) {
      for (const p of previews)
        console.log('Verified preview ' + p.id + ' (' + p.image_size.join('x') + ')');
      return;
    }
    await sleep(2000);
  }
  throw Error('Could not confirm all screenshots, thumbnails and captions. Inspect Developer Hub.');
}

if (import.meta.main) await addScreenshots(mozillaApi(process.env));
