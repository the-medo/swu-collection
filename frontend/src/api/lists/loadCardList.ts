import { createApiError } from '@/api/errors.ts';
import { readCardListCache, writeCardListCache } from '@/dexie/cardList.ts';
import { api } from '@/lib/api.ts';
import type { CardList } from '../../../../lib/swu-resources/types.ts';

declare const __OFFICIAL_CARD_LIST_ASSET__: { version: string; file: string; integrity: string };

async function checkVersions(
  officialLastUpdated?: string,
  previewLastUpdated?: string,
  officialAssetVersion?: string,
) {
  const response = await api.cards.$post({
    json: { officialLastUpdated, previewLastUpdated, officialAssetVersion },
  });
  if (!response.ok) throw await createApiError(response, 'Failed to check card list version');
  return response.json();
}

async function downloadOfficialCards(signal: AbortSignal): Promise<CardList> {
  const { file, integrity } = __OFFICIAL_CARD_LIST_ASSET__;
  const response: Response = await api.cards.official[':file'].$get(
    { param: { file } },
    { init: { credentials: 'omit', integrity, signal } },
  );
  if (!response.ok) throw await createApiError(response, 'Failed to download official cards');
  return response.json();
}

async function fetchUpdates(officialVersion?: string, previewVersion?: string) {
  const { version } = __OFFICIAL_CARD_LIST_ASSET__;
  if (officialVersion === version) return checkVersions(officialVersion, previewVersion);

  // Start the large download alongside the live check. A different server build
  // returns its own cards inline, so an old bundle cannot pin a stale catalog.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const download = downloadOfficialCards(controller.signal).catch(() => undefined);
  try {
    const update = await checkVersions(officialVersion, previewVersion, version);
    if (update.official.needsUpdate || update.official.lastUpdated === officialVersion)
      return update;
    if (update.official.lastUpdated !== version)
      return checkVersions(officialVersion, previewVersion);

    const cards = await download;
    if (!cards) return checkVersions(officialVersion, previewVersion);
    return { ...update, official: { lastUpdated: version, needsUpdate: true, cards } };
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

export async function loadCardList() {
  const cached = await readCardListCache();
  let update;
  try {
    update = await fetchUpdates(
      cached.official && cached.officialVersion,
      cached.preview && cached.previewVersion,
    );
  } catch (error) {
    if (!cached.official) throw error;
  }

  const official = update?.official.cards ?? cached.official;
  const preview = update?.preview.cards ?? cached.preview;
  if (!official) throw new Error('Failed to load official cards');

  if (update && (update.official.cards || update.preview.cards)) {
    // A storage quota error should not discard a successful network response.
    await writeCardListCache(update.official, update.preview).catch(() => {});
  }

  return { official, preview, karabastUnimplemented: update?.karabast_unimplemented ?? {} };
}
