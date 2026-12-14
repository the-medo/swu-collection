import type { Composition } from './recording.ts';

type List = Composition['main'];
type ExportCard = { id: string; count: number };
export type DeckExport = {
  leader?: ExportCard;
  secondleader?: ExportCard;
  base?: ExportCard;
  deck: ExportCard[];
  sideboard: ExportCard[];
};

function totals(entries: ExportCard[]) {
  const map = new Map<string, number>();
  for (const { id, count } of entries) map.set(id, (map.get(id) ?? 0) + count);
  return map;
}
function equal(left: List, right: ExportCard[]) {
  const a = totals(left.map(c => ({ id: c.code, count: c.count }))),
    b = totals(right);
  return a.size === b.size && [...a].every(([id, n]) => b.get(id) === n);
}

export function matchesExport(deck: Composition, selected: DeckExport, sideboarded: boolean) {
  if (
    deck.base.code !== selected.base?.id ||
    deck.leader.code !== selected.leader?.id ||
    deck.secondLeader?.code !== selected.secondleader?.id
  )
    return false;
  return sideboarded
    ? equal([...deck.main, ...deck.sideboard], [...selected.deck, ...selected.sideboard])
    : equal(deck.main, selected.deck) && equal(deck.sideboard, selected.sideboard);
}

export function swaps(before: Composition | null, after: Composition | null) {
  if (!before || !after) return null;
  const entry = (c: List[number]) => ({ id: c.code, count: c.count });
  if (
    !matchesExport(
      after,
      {
        leader: entry(before.leader),
        base: entry(before.base),
        secondleader: before.secondLeader && entry(before.secondLeader),
        deck: before.main.map(entry),
        sideboard: before.sideboard.map(entry),
      },
      true,
    )
  )
    return null;
  function added(a: List, b: List) {
    const prior = totals(a.map(entry));
    return b
      .map(c => ({ ...c, count: c.count - (prior.get(c.code) ?? 0) }))
      .filter(c => c.count > 0);
  }
  return { in: added(before.main, after.main), out: added(after.main, before.main) };
}
