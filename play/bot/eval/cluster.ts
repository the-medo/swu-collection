import { canonicalOrder } from './storage.ts';
import type { List, Entry } from './decks.ts';

export type Cluster = { id: string; leader: string; lists: Entry[] };

// Integer comparisons include the exact 17/20 boundary. Quantities are
// represented as distinct copy indices for the multiset pass.
function similar(a: number[], b: number[]) {
  const need = Math.ceil((17 * (a.length + b.length)) / 37);
  let i = 0,
    j = 0,
    matches = 0;
  while (matches < need) {
    if (matches + Math.min(a.length - i, b.length - j) < need) return false;
    const x = a[i]!,
      y = b[j]!;
    if (x === y) {
      matches++;
      i++;
      j++;
    } else if (x < y) i++;
    else j++;
  }
  return true;
}
function joinNeighbors(
  lists: List[],
  copies: boolean,
  root: (i: number) => number,
  join: (a: number, b: number) => void,
) {
  const counts = new Map<string, number>();
  const items = lists.map(list =>
    list.deck.flatMap(({ cardId, quantity }) =>
      Array.from({ length: copies ? quantity : 1 }, (_, i) => cardId + '#' + i),
    ),
  );
  for (const row of items) for (const token of row) counts.set(token, (counts.get(token) ?? 0) + 1);
  const rank = new Map(
    [...counts.keys()]
      .sort((a, b) => counts.get(a)! - counts.get(b)! || canonicalOrder(a, b))
      .map((key, i) => [key, i]),
  );
  const rows = items.map(row => row.map(key => rank.get(key)!).sort((a, b) => a - b));
  const inverted: number[][] = Array.from({ length: rank.size }, () => []);
  const visited = new Uint32Array(rows.length);
  for (const [i, row] of rows.entries()) {
    // At J >= .85 each list shares >= ceil(.85 * length) entries.
    // The first shared token must therefore occur in both rare-first prefixes.
    const prefix = 1 + row.length - Math.ceil((17 * row.length) / 20);
    for (let k = 0; k < prefix; k++) {
      const bucket = inverted[row[k]!]!;
      for (const j of bucket) {
        if (visited[j] === i + 1) continue;
        visited[j] = i + 1;
        const other = rows[j]!;
        if (
          20 * Math.min(row.length, other.length) < 17 * Math.max(row.length, other.length) ||
          root(i) === root(j)
        )
          continue;
        if (similar(row, other)) join(i, j);
      }
      bucket.push(i);
    }
  }
}

export function cluster(lists: List[]): Cluster[] {
  const grouped = new Map<string, List[]>();
  for (const list of lists) {
    if (!grouped.has(list.leader)) grouped.set(list.leader, []);
    grouped.get(list.leader)!.push(list);
  }
  const clusters: Cluster[] = [];
  for (const [leader, group] of grouped) {
    group.sort((a, b) => canonicalOrder(a.id, b.id));
    const parents = group.map((_, i) => i);
    const root = (i: number): number => {
      while (parents[i] !== i) {
        parents[i] = parents[parents[i]!]!;
        i = parents[i]!;
      }
      return i;
    };
    const join = (i: number, j: number) => {
      const a = root(i),
        b = root(j);
      parents[Math.max(a, b)] = Math.min(a, b);
    };
    // Either similarity criterion suffices. Transitive components keep a
    // bridge variant from appearing on both sides of any holdout.
    joinNeighbors(group, false, root, join);
    joinNeighbors(group, true, root, join);
    const components = new Map<number, Entry[]>();
    for (const [i, list] of group.entries()) {
      const key = root(i),
        id = group[key]!.id;
      if (!components.has(key)) components.set(key, []);
      components.get(key)!.push({ ...list, cluster: id });
    }
    for (const lists of components.values())
      clusters.push({ leader, id: lists[0]!.cluster, lists });
  }
  return clusters.sort((a, b) => canonicalOrder(a.id, b.id));
}
