import { createFileRoute, ErrorComponent, Link, SearchParamError } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import { searchParams } from '../../../shared/types/search.ts';
import { SearchPage } from '@/components/app/search/SearchPage.tsx';

export const Route = createFileRoute('/search')({
  validateSearch: (raw: Record<string, unknown>) => {
    // The router decodes unquoted JSON primitives in links typed or pasted into the browser.
    const values = { ...raw };
    for (const key of ['q', 'event', 'place', 'player']) {
      const value = values[key];
      if (typeof value === 'number' || typeof value === 'boolean' || value === null)
        values[key] = String(value);
    }
    return searchParams.parse(values);
  },
  errorComponent: ({ error }) =>
    error instanceof SearchParamError ? (
      <div role="alert" className="p-6 text-center">
        This search link contains invalid filters.{' '}
        <Link to="/search" search={{}} className="underline">
          Start a new search
        </Link>
      </div>
    ) : (
      <ErrorComponent error={error} />
    ),
  component: GlobalSearchPage,
});

function GlobalSearchPage() {
  const params = searchParams.parse(Route.useSearch());
  // Sorting and paging change the results without discarding in-progress filter edits.
  const filters = { ...params, orderBy: undefined, p: undefined };
  return (
    <>
      <Helmet title="Search | SWUBase" />
      <SearchPage key={JSON.stringify(filters)} params={params} />
    </>
  );
}
