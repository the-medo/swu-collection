import { formatDataById } from '../../../types/Format.ts';
import type { WeekendListing, WeekendMeleeRow } from '../../../types/TournamentMeleeIds.ts';
import type { Tournament } from '../../db/schema/tournament.ts';

const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const normalize = (value: string) =>
  value
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const same = (left: string, right: string) =>
  !!normalize(left) && normalize(left) === normalize(right);
const countries = new Intl.DisplayNames(['en'], { type: 'region' });
function countryName(value: string) {
  const code = value.trim().toUpperCase();
  if (code === 'USA') return 'United States';
  return /^[A-Z]{2}$/.test(code) ? (countries.of(code) ?? value) : value;
}
const formatSuffixes: Record<number, string> = { 1: '', 3: ' Limited', 6: ' Eternal' };
const levels: Record<string, string> = {
  pq: 'Planetary Qualifier',
  sq: 'Sector Qualifier',
  rq: 'Regional Qualifier',
  gc: 'Galactic Championship',
};

type MatchTournament = Pick<
  Tournament,
  'id' | 'name' | 'date' | 'location' | 'additionalInfo' | 'format' | 'type' | 'updatedAt'
>;

export function matchWeekendListings(tournaments: MatchTournament[], listings: WeekendListing[]) {
  const rows = tournaments.map((tournament): WeekendMeleeRow => {
    const info = tournament.additionalInfo;
    const date = tournament.date.toISOString().slice(0, 10);
    const city = clean(info.city);
    const venue = clean(info.venueName);
    const country = countryName(clean(info.country) || tournament.location);
    const row: WeekendMeleeRow = {
      tournamentId: tournament.id,
      name: tournament.name,
      date,
      city,
      venue,
      country,
      updatedAt: tournament.updatedAt.toISOString(),
      format: formatDataById[tournament.format]?.name ?? 'Unknown format',
      suggestedId: null,
      status: 'missing',
      reason: 'Choose a listing or enter an ID.',
    };
    const candidates = listings.flatMap(listing => {
      const byVenue = same(venue, listing.venue);
      const byCity = same(city, listing.city);
      const byCountry = same(country, countryName(listing.country));
      const byName = same(tournament.name, listing.name);
      if (!byName && !(byCountry && (byVenue || byCity))) return [];
      const level = levels[tournament.type];
      const formatSuffix = formatSuffixes[tournament.format];
      const sameLevel =
        level && formatSuffix !== undefined && same(listing.level, level + formatSuffix);
      const issues: string[] = [];
      if (listing.date !== date) issues.push('Date differs');
      if (!byCountry || !byCity) issues.push('Check location');
      if (
        level &&
        (!same(listing.name, level + ' ' + city) ||
          !normalize(tournament.name).includes(normalize(city)))
      ) {
        issues.push('Check event name');
      }
      if (!sameLevel) issues.push('Check level or format');
      if (!byVenue) issues.push('Check venue');
      return [{ listing, issues }];
    });
    if (!candidates.length) return row;
    // Do not guess when two listings could be the same local tournament.
    const exact = candidates.filter(candidate => !candidate.issues.length);
    const choices = exact.length ? exact : candidates;
    if (choices.length !== 1)
      return { ...row, status: 'review', reason: 'Multiple possible listings.' };
    const { listing, issues } = choices[0];
    return {
      ...row,
      suggestedId: listing.meleeId,
      status: issues.length ? 'review' : 'suggested',
      reason: issues.length ? issues.join(' · ') : 'Venue, city, date and format match.',
    };
  });

  // One listing may also match multiple local tournaments.
  for (const row of rows) {
    if (
      row.suggestedId &&
      rows.some(other => other !== row && other.suggestedId === row.suggestedId)
    ) {
      row.status = 'review';
      row.reason = 'Also matches another tournament.';
    }
  }
  const order = { review: 0, suggested: 1, missing: 2 };
  return rows.sort((a, b) => order[a.status] - order[b.status]);
}
