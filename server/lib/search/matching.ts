import { and, eq, ilike, inArray, or, sql, type SQLWrapper } from 'drizzle-orm';
import { countryList } from '../../db/lists.ts';
import { searchText } from '../../db/searchText.ts';
import { tournament as event } from '../../db/schema/tournament.ts';

export const city = sql<string | null>`${event.additionalInfo}->>'city'`;
export const venue = sql<string | null>`${event.additionalInfo}->>'venueName'`;
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

// Mirror the indexed PostgreSQL expression on input. Keep % and _ literal.
function fold(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/đ/g, 'd');
}

function words(text: string, separator: RegExp) {
  const tokens = fold(text).split(separator).filter(Boolean);
  return tokens.length ? [...new Set(tokens)] : [text];
}

export function nameMatch(field: SQLWrapper, q: string) {
  const name = searchText(field);
  return and(...words(q, /\s+/).map(word => ilike(name, `%${literal(word)}%`)));
}

// Regional Championships are stored under the historical Regional Qualifier ID.
const abbreviations = new Map([
  ['pq', 'pq'],
  ['sq', 'sq'],
  ['rc', 'rq'],
  ['rq', 'rq'],
  ['gc', 'gc'],
  ['lgs', 'local'],
]);
const eventSeparator = /[\s,–—-]+/;
const typePrefix = `^(${[...abbreviations.keys()].join('|')}) `;

export function matchRank(field: SQLWrapper, q: string) {
  let name = searchText(field);
  let phrase = fold(q);
  if (field === event.name) {
    // Compare the city in "PQ Prague" with the one in "PQ - Prague, CZ".
    phrase = phrase
      .split(eventSeparator)
      .filter(word => word && !abbreviations.has(word))
      .join(' ');
    if (!phrase) return undefined;
    name = sql<string>`regexp_replace(
      regexp_replace(${name}, '[[:space:],–—-]+', ' ', 'g'), ${typePrefix}, '', 'i'
    )`;
  }
  return sql`case when lower(${name}) = ${phrase} then 0
    when ${ilike(name, literal(phrase) + '%')} then 1 else 2 end`;
}

const countries = Object.values(countryList).map(c => ({ code: c.code, name: fold(c.name) }));
const location = searchText(sql`concat_ws(' ', ${event.name}, ${city}, ${venue},
  ${event.additionalInfo}->>'state', ${event.additionalInfo}->>'country')`);

export function locationMatch(q: string) {
  const terms = words(q, eventSeparator);
  return and(
    ...terms.map(word => {
      const type = abbreviations.get(word);
      if (type) return eq(event.type, type);
      const codes =
        word.length >= 3 ? countries.filter(c => c.name.includes(word)).map(c => c.code) : [];
      return or(
        ilike(location, `%${literal(word)}%`),
        word.length === 2 ? ilike(event.location, literal(word)) : undefined,
        codes.length ? inArray(event.location, codes) : undefined,
      );
    }),
  );
}
