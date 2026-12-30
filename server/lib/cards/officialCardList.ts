import { createHash } from 'node:crypto';
import { cardList } from '../../db/lists.ts';

// Hash the exact public JSON after the server's aspect sorting. Vite embeds only
// the identifier and integrity metadata, never the card data itself.
export const officialCardListJson = Buffer.from(JSON.stringify(cardList));
const digest = createHash('sha256').update(officialCardListJson).digest();
export const officialCardListVersion = `sha256-${digest.toString('hex')}`;
export const officialCardListAsset = {
  version: officialCardListVersion,
  file: `${officialCardListVersion}.json.gz`,
  integrity: `sha256-${digest.toString('base64')}`,
};

export const officialCardDescriptor = {
  schemaVersion: 1,
  version: officialCardListVersion,
  checksum: officialCardListVersion,
  bytes: officialCardListJson.byteLength,
  count: Object.keys(cardList).length,
  path: '/api/cards/official/' + officialCardListAsset.file,
  integrity: officialCardListAsset.integrity,
};
