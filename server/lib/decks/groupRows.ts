export function groupRows<T>(rows: T[], key: (row: T) => string) {
  const groups: Record<string, T[]> = Object.create(null);
  for (const row of rows) (groups[key(row)] ??= []).push(row);
  return groups;
}
