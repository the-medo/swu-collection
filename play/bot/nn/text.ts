import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledCatalog } from '../../cards/catalog.ts';
import { sha, storage } from '../eval/storage.ts';
import pin from '../beliefs/pin.json';

export const TEXT_WIDTH = 64;
export type FrozenText = { hash: string; rows: ReadonlyMap<string, Float32Array> };

// Only the optional text variant needs this release asset. Card IDs address
// cached results of an immutable function of text, never trainable weights.
export function loadText(dir = join(storage, 'text')): FrozenText {
  const meta = JSON.parse(readFileSync(join(dir, 'text.json'), 'utf8'));
  const bytes = readFileSync(join(dir, 'text.bin'));
  const ids = bundledCatalog.data.cards.map(c => c.cardId).sort();
  if (
    meta.version !== 'minilm-pca-v1' ||
    meta.dim !== TEXT_WIDTH ||
    meta.revision !== '1110a243fdf4706b3f48f1d95db1a4f5529b4d41' ||
    meta.train !== pin.trainingHash ||
    JSON.stringify(ids) !== JSON.stringify(meta.ids) ||
    bytes.length !== ids.length * 4 * TEXT_WIDTH ||
    sha(bytes) !== meta.hash
  )
    throw new Error('Unpinned frozen text cache. Rebuild with training/text.py');
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  if (!data.every(Number.isFinite)) throw new Error('Nonfinite text embedding');
  return {
    hash: meta.hash,
    rows: new Map(ids.map((id, i) => [id, data.subarray(i * TEXT_WIDTH, (i + 1) * TEXT_WIDTH)])),
  };
}
