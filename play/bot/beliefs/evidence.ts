import { bundledCatalog } from '../../cards/catalog.ts';
import type { CardEffect } from '../../cards/definition.ts';

// The event actor need not be the owner of the cards. Consult only the
// printed instructions and the mode publicly chosen at the table.
type TopSearch = Extract<CardEffect, { kind: 'search-deck' }>;
// A public reveal immediately after an optional search may instead be
// the next play. Reject faces excluded by the printed search filters.
export function possibleTop(source: string, title: string) {
  const search = evidence(source).searchToTop;
  const card = bundledCatalog.find(title);
  if (
    !search ||
    !card ||
    !(card.kind === 'unit' || card.kind === 'upgrade' || card.kind === 'event')
  )
    return false;
  return (
    (search.filter === 'any' || search.filter === card.kind) &&
    search.cardFilter?.notKind !== card.kind &&
    (!search.trait || card.traits.includes(search.trait))
  );
}
type Hint = 'hand' | 'top' | 'self' | 'enemy';
const cache = new Map<string, ReturnType<typeof inspect>>();
type Side = 'unit' | 'leader';
export function evidence(source: string, mode?: string, side?: Side) {
  const key = source + '\0' + (mode ?? '') + '\0' + (side ?? '');
  if (!cache.has(key)) cache.set(key, inspect(source, mode, side));
  return cache.get(key)!;
}
function inspect(source: string, mode?: string, side?: Side) {
  const definition = bundledCatalog.find(source);
  const reveals = new Set<Hint>();
  const destinations = new Set<string>();
  const looks: { enemy: boolean; bottom: boolean; leavesOne: boolean }[] = [];
  let searchToTop: TopSearch | undefined;
  let zones = false,
    revealsResource = false,
    drawnTrigger = false,
    ordersTop = false,
    append = false,
    fromDiscard = false;
  function visit(o: unknown, waitForMode = false) {
    if (!o || typeof o !== 'object') return;
    if ('timing' in o && o.timing === 'drawn') drawnTrigger = true;
    if ('kind' in o) {
      if (o.kind === 'choose-mode' && 'options' in o && Array.isArray(o.options)) {
        const chosen = mode && o.options.find(option => option.id === mode);
        if (chosen) visit(chosen);
        else for (const option of o.options) visit(option, !('private' in o && o.private));
        return;
      }
      if (o.kind === 'search-zones') zones = true;
      if (o.kind === 'inspect-zone' && 'zone' in o && o.zone === 'resources')
        revealsResource = true;
      if (o.kind === 'search-deck' && 'destination' in o && o.destination === 'deck-top')
        searchToTop = o as TopSearch;
      if (o.kind === 'look-deck') {
        ordersTop = true;
        if (!waitForMode)
          looks.push({
            enemy: 'player' in o && o.player === 'enemy',
            bottom: 'mode' in o && o.mode === 'bottom-any',
            leavesOne:
              'mode' in o &&
              o.mode === 'discard-one' &&
              'count' in o &&
              o.count === 2 &&
              'minDiscard' in o &&
              o.minDiscard === 1,
          });
      }
      if (o.kind === 'reveal-top') reveals.add('top');
      if (o.kind === 'reveal-hand') reveals.add('hand');
      if (o.kind === 'reveal-deck-cards') {
        reveals.add('player' in o && o.player === 'enemy' ? 'enemy' : 'self');
        if ('append' in o && o.append) append = true;
      }
      if (o.kind === 'bottom-deck-group' && 'from' in o && o.from === 'discard') fromDiscard = true;
      if (
        o.kind === 'move-card' &&
        'to' in o &&
        typeof o.to === 'string' &&
        o.to.startsWith('deck-')
      )
        destinations.add(o.to);
      if (o.kind === 'unit-to-deck')
        destinations.add('position' in o ? 'deck-' + o.position : 'unknown');
      if (o.kind === 'schedule-regroup-operation' && 'operation' in o && o.operation === 'bottom')
        destinations.add('deck-bottom');
    }
    for (const v of Object.values(o)) visit(v, waitForMode);
  }
  visit(side && definition?.kind === 'leader' ? definition.faces[side] : definition);
  const destination = destinations.size === 1 ? [...destinations][0] : undefined;
  const reveal = reveals.size === 1 ? [...reveals][0] : undefined;
  return {
    zones,
    fromDiscard,
    append,
    reveal,
    destination,
    ordersTop,
    looks,
    drawnTrigger,
    searchToTop,
    revealsResource,
  };
}
