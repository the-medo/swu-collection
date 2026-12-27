import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardDefinition } from '../../cards/registry.ts';
import { expand } from '../eval/decks.ts';
import { readSplit, type Manifest } from '../eval/manifest.ts';
import { capacity, canonicalOrder, sha, storage } from '../eval/storage.ts';
import dataset from '../eval/dataset.json';
import pin from './pin.json';

export type Prior = {
  trainingHash: string;
  cards: string[];
  // A row retains event multiplicity and includes one integer per copy.
  decks: number[][];
  weights: number[];
  buckets: Record<string, number[]>;
};

const colors = (id: string) => [...cardDefinition(id).aspects].sort().join(',');
export function indexes(leader: string, base: string) {
  const pair = [...cardDefinition(leader).aspects, ...cardDefinition(base).aspects]
    .sort()
    .join(',');
  return [
    'exact/' + leader + '/' + base,
    'leader/' + leader + '/' + colors(base),
    'pair/' + pair,
    'global',
  ];
}

export function compress(m: Manifest): Prior {
  if (m.split !== 'train') throw new Error('Opponent priors require the training partition');
  const cards = [...new Set(m.entries.flatMap(e => e.deck.map(x => x.cardId)))].sort(
    canonicalOrder,
  );
  const numbers = new Map(cards.map((c, i) => [c, i]));
  const model: Prior = { trainingHash: m.hash, cards, decks: [], weights: [], buckets: {} };
  for (const [i, d] of m.entries.entries()) {
    model.weights.push(d.weight);
    model.decks.push(expand(d).map(c => numbers.get(c)!));
    for (const key of indexes(d.leader, d.base)) (model.buckets[key] ??= []).push(i);
  }
  return model;
}

export function buildPrior() {
  const m = readSplit('train');
  const prior = compress(m);
  const bytes = JSON.stringify(prior) + '\n';
  const hash = sha(bytes);
  capacity(Buffer.byteLength(bytes) + 8192);
  const path = join(storage, 'prior-' + hash + '.json');
  if (!existsSync(path)) {
    const tmp = join(storage, 'prior-' + hash + '-' + process.pid + '.tmp');
    writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, path);
  }
  return {
    hash,
    trainingHash: m.hash,
    bytes: Buffer.byteLength(bytes),
    lists: m.entries.length,
    cards: prior.cards.length,
  };
}
let cached: Prior | undefined;
export function trainingPrior(): Prior {
  if (cached) return cached;
  const path = join(storage, 'prior-' + pin.hash + '.json');
  if (!existsSync(path) && buildPrior().hash !== pin.hash)
    throw new Error('Prior generation mismatch');
  if (realpathSync(path) !== path) throw new Error('Refusing linked prior');
  const bytes = readFileSync(path);
  if (sha(bytes) !== pin.hash) throw new Error('Corrupt prior');
  const prior = JSON.parse(bytes.toString()) as Prior;
  if (prior.trainingHash !== dataset.files.train) throw new Error('Mismatched train data');
  return (cached = prior);
}
if (import.meta.main) console.log(JSON.stringify(buildPrior()));
