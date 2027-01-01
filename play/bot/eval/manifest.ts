import { realpathSync, statSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { versions } from '../../engine/model.ts';
import { deckSchema, deduplicate, listOf, splits, type Entry, type Split } from './decks.ts';
import { cluster } from './cluster.ts';
import { root, sha, storage } from './storage.ts';
import index from './dataset.json';
import { seeded, shuffled } from '../random.ts';

export const dataset = sha(JSON.stringify(index, null, 2) + '\n');
export type Manifest = { split: Split | 'custom'; hash: string; entries: Entry[]; cards: string[] };
export function checkSplit(name: string, allowSealed = false): asserts name is Split {
  if (!splits.includes(name as Split)) throw new Error('Unknown split');
  if (name.startsWith('test-') && !allowSealed)
    throw new Error('Sealed split requires --allow-sealed-test');
}
export function readSplit(name: string, allowSealed = false): Manifest {
  checkSplit(name, allowSealed);
  if (index.versions.cards !== versions.cards || index.versions.rules !== versions.rules)
    throw new Error('The deck pin does not match this engine');
  const file = join(storage, 'decks', dataset, name + '.json');
  if (realpathSync(file) !== file) throw new Error('Refusing linked deck data');
  const bytes = readFileSync(file);
  const hash = sha(bytes);
  if (hash !== index.files[name]) throw new Error('Split checksum mismatch');
  const parsed = JSON.parse(bytes.toString()) as Manifest & {
    version: number;
    sourceDigest: string;
  };
  if (parsed.version !== 1 || parsed.sourceDigest !== index.sourceDigest || parsed.split !== name)
    throw new Error('Unexpected deck manifest');
  return { split: name, hash, entries: parsed.entries, cards: parsed.cards };
}

export function readCustom(file: string): Manifest {
  const local = resolve(root, file);
  // A custom input is a set of caller-supplied lists. It cannot alias a
  // managed split or opt itself into qualification.
  if (
    !local.endsWith('.json') ||
    !local.startsWith(root + sep) ||
    local.startsWith(join(storage, 'decks') + sep) ||
    /test-unseen-/i.test(local) ||
    realpathSync(local) !== local ||
    statSync(local).nlink !== 1
  )
    throw new Error('Invalid custom manifest path');
  const bytes = readFileSync(local);
  const hash = sha(bytes);
  if (Object.values(index.files).includes(hash)) throw new Error('Use --split for managed data');
  const parsed = z
    .strictObject({ decks: z.array(deckSchema).min(1) })
    .parse(JSON.parse(bytes.toString()));
  const entries = cluster(deduplicate(parsed.decks.map(listOf))).flatMap(c => c.lists);
  return { entries, hash, cards: [], split: 'custom' };
}

// Draw without replacement. Round-robin across shuffled leader buckets,
// then across components within a bucket before selecting another variant.
export function roster(m: Manifest, seed: number): Entry[] {
  const rng = seeded(seed),
    held = new Set(m.cards);
  const leaders = new Map<string, Map<string, Entry[]>>();
  for (const entry of shuffled(m.entries, rng)) {
    if (held.size && !entry.deck.some(x => held.has(x.cardId))) continue;
    if (!leaders.has(entry.leader)) leaders.set(entry.leader, new Map());
    const groups = leaders.get(entry.leader)!;
    if (!groups.has(entry.cluster)) groups.set(entry.cluster, []);
    groups.get(entry.cluster)!.push(entry);
  }
  const buckets = [...leaders.values()].map(groups => {
    const ordered: Entry[] = [];
    const queue = [...groups.values()];
    for (let i = 0; i < queue.length; i++) {
      const group = queue[i]!;
      ordered.push(group.pop()!);
      if (group.length) queue.push(group);
    }
    return ordered.reverse();
  });
  const result: Entry[] = [];
  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i]!;
    result.push(bucket.pop()!);
    if (bucket.length) buckets.push(bucket);
  }
  if (!result.length) throw new Error('No eligible decklists');
  return result;
}
