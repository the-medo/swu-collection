import { useSession } from '@/lib/auth-client.ts';
import { categories, type Category } from './results.ts';

export type RecentSearch = { q: string; category: Category };
const limit = 5;

// Never fall back to another person's history while the account is unresolved.
export function useSearchHistoryKey() {
  const { data, isPending, error } = useSession();
  if (isPending || error) return;
  return 'swubase:recent-searches:v1:' + (data?.user ? 'user:' + data.user.id : 'guest');
}

export function readRecentSearches(key: string): RecentSearch[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .filter(
        item =>
          typeof item?.q === 'string' &&
          item.q.trim() &&
          item.q.length <= 100 &&
          categories.includes(item.category),
      )
      .slice(0, limit)
      .map(({ q, category }) => ({ q, category }));
  } catch {
    return [];
  }
}

export function writeRecentSearches(key: string, searches: RecentSearch[]) {
  try {
    if (searches.length) localStorage.setItem(key, JSON.stringify(searches.slice(0, limit)));
    else localStorage.removeItem(key);
    return true;
  } catch {
    // Search itself should work when browser storage is disabled or full.
    return false;
  }
}

export function rememberSearch(key: string | undefined, category: Category, text: string) {
  const q = text.trim();
  if (!key || !q || q.length > 100) return;
  const previous = readRecentSearches(key).filter(
    item => item.category !== category || item.q.toLowerCase() !== q.toLowerCase(),
  );
  writeRecentSearches(key, [{ q, category }, ...previous]);
}
