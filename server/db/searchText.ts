import { sql, type SQLWrapper } from 'drizzle-orm';

// Use exactly the same immutable expression in queries and trigram indexes.
// The common ASCII case needs no Unicode decomposition or regex work.
export function searchText(field: SQLWrapper) {
  return sql<string>`(case when octet_length(${field}) = length(${field}) then ${field}
    else translate(regexp_replace(normalize(${field}, NFD), U&'[\\0300-\\036f]', '', 'g'), 'łŁøØđĐ', 'lLoOdD') end)`;
}
