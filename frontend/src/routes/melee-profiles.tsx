import { createFileRoute, notFound } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { Helmet } from 'react-helmet-async';
import { z } from 'zod';

const Preview = import.meta.env.DEV
  ? lazy(() => import('@/components/app/melee-profiles/Preview'))
  : null;

export const Route = createFileRoute('/melee-profiles')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  validateSearch: z.object({
    mpLinked: z.boolean().optional().catch(undefined),
  }),
  component: ProfilePreviewRoute,
});

function ProfilePreviewRoute() {
  const { mpLinked } = Route.useSearch();
  const navigate = Route.useNavigate();
  if (!Preview) return null;
  return (
    <>
      <Helmet>
        <title>Melee profile preview | SWUBase</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <Suspense
        fallback={
          <p role="status" className="p-6">
            Loading profile…
          </p>
        }
      >
        <Preview
          claimed={!!mpLinked}
          onClaimChange={value =>
            void navigate({
              search: prev => ({ ...prev, mpLinked: value || undefined }),
              replace: true,
            })
          }
        />
      </Suspense>
    </>
  );
}
