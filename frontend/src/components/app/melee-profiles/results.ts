import type { CardList } from '../../../../../lib/swu-resources/types';
import { setInfo } from '../../../../../lib/swu-resources/set-info';
import type { SwuSet } from '../../../../../types/enums';
import { formatData, formatDataById, isLimitedFormat } from '../../../../../types/Format';
import type { UserMeleeTournament } from '../../../../../shared/types/UserMeleeTournaments';

export type ResultCard = {
  id: string;
  name: string;
  subtitle?: string;
  front?: string;
  back?: string | null;
  x?: number;
  y?: number;
  color?: string;
};

export type Result = {
  id: string;
  tournamentId?: string | null;
  typeName?: string | null;
  type?: string | null;
  date: string;
  event: string;
  countryCode: string | null;
  players: number;
  place: number | null;
  completed: boolean;
  dayTwo?: boolean;
  record: string | null;
  formatId: number;
  format?: string | null;
  set?: SwuSet;
  deck: {
    id?: string;
    meleeId?: number | null;
    choiceOnly?: boolean;
    name: string;
    leaders: ResultCard[];
    base?: ResultCard;
  } | null;
  label?: string;
};

function resultCard(cards: CardList, id: string | null): ResultCard | undefined {
  const card = id && cards[id];
  if (!card) return;
  const variants = card.variants;
  const standard =
    variants[card.variantMap?.Standard ?? ''] ?? Object.values(variants).find(v => v?.image.front);
  const showcase = variants[card.variantMap?.Showcase ?? ''];
  return {
    id: card.cardId,
    name: card.title,
    subtitle: card.subtitle,
    front: standard?.image.front,
    back: showcase?.image.back ?? standard?.image.back,
  };
}

export function tournamentResult(row: UserMeleeTournament, cards: CardList): Result {
  // Some imports create a placeholder deck for an entrant without any cards.
  const saved = row.deck;
  const deck =
    saved?.hasDecklist === false && !saved.leaderId && !saved.leaderId2 && !saved.baseId
      ? null
      : saved;
  const leaders = deck
    ? [...new Set([deck.leaderId, deck.leaderId2])]
        .map(id => resultCard(cards, id))
        .filter((card): card is ResultCard => !!card)
    : [];
  return {
    id: String(row.meleeId),
    tournamentId: row.tournamentId,
    type: row.type,
    typeName: row.typeName,
    date: row.date,
    event: row.name,
    countryCode: row.countryCode,
    players: row.attendance,
    place: row.placement && row.placement > 0 ? row.placement : null,
    completed: row.completed,
    dayTwo: row.dayTwo,
    record: row.record,
    format: row.format,
    formatId: row.formatId ?? formatData.find(f => f.name === row.format)?.id ?? 0,
    deck:
      deck || row.meleeDecklistId
        ? {
            id: deck?.hasDecklist === false && row.meleeDecklistId ? undefined : deck?.id,
            choiceOnly: deck?.hasDecklist === false && !row.meleeDecklistId,
            meleeId: row.meleeDecklistId,
            name: deck ? deck.name || 'View deck' : row.meleeDecklistName || 'Melee deck',
            leaders,
            base: deck ? resultCard(cards, deck.baseId) : undefined,
          }
        : null,
  };
}

export function formatName(row: Result) {
  return row.format ?? formatDataById[row.formatId]?.name ?? 'Unknown format';
}
export function limitedSet(row: Result) {
  return isLimitedFormat(row.formatId) && row.set ? setInfo[row.set] : undefined;
}
export function formatLabel(row: Result) {
  const set = limitedSet(row);
  return set ? formatName(row) + ' · ' + set.name : formatName(row);
}

export function isTopEight(row: Result): row is Result & { place: number } {
  return row.completed && row.place !== null && row.place > 0 && row.place <= 8;
}

export function bestFinishes(rows: Result[]) {
  return rows
    .filter(isTopEight)
    .sort((a, b) => a.place - b.place || b.players - a.players || b.date.localeCompare(a.date));
}

// Some Melee records are missing or use another format. Preserve the source
// text in the results, but only count complete W-L-D records in aggregates.
export function matchRecord(record: string | null) {
  const fields = record?.trim().match(/^(\d+)\s*[-–]\s*(\d+)\s*[-–]\s*(\d+)$/);
  return fields
    ? { wins: Number(fields[1]), losses: Number(fields[2]), draws: Number(fields[3]) }
    : null;
}

export function stats(rows: Result[]) {
  let wins = 0,
    losses = 0,
    draws = 0,
    records = 0;
  for (const row of rows) {
    if (!row.completed) continue;
    const record = matchRecord(row.record);
    if (!record) continue;
    wins += record.wins;
    losses += record.losses;
    draws += record.draws;
    records++;
  }
  const matches = wins + losses + draws;
  return {
    wins,
    losses,
    draws,
    matches,
    records,
    rate: matches ? (wins / matches) * 100 : null,
    entries: rows.length,
    top: rows.filter(isTopEight).length,
    titles: rows.filter(row => row.completed && row.place === 1).length,
  };
}

export function played(rows: Result[]) {
  const groups = new Map<string, { leader: ResultCard; events: Result[] }>();
  for (const row of rows) {
    for (const leader of row.deck?.leaders ?? []) {
      const group = groups.get(leader.id) ?? { leader, events: [] };
      group.events.push(row);
      groups.set(leader.id, group);
    }
  }
  return [...groups.values()]
    .map(({ leader, events }) => ({ leader, ...stats(events) }))
    .sort((a, b) => b.entries - a.entries || (b.rate ?? -1) - (a.rate ?? -1));
}

export function winRate(rate: number | null) {
  return rate === null ? '—' : rate.toFixed(1) + '%';
}

export function dateLabel(
  iso: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
) {
  return new Date(iso).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
}
export function ordinal(n: number) {
  return (
    n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'))
  );
}
