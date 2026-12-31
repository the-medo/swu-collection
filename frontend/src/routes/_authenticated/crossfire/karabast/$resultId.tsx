import { lazy, Suspense } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const Replay = lazy(() => import('@/components/app/crossfire/KarabastReplay.tsx'));

export const Route = createFileRoute('/_authenticated/crossfire/karabast/$resultId')({
  validateSearch: z.object({ teamId: z.uuid().optional() }),
  component: Page,
});
function Page() {
  const { teamId } = Route.useSearch();
  const { resultId } = Route.useParams();
  if (!z.uuid().safeParse(resultId).success)
    return (
      <p className="p-8" role="alert">
        Invalid replay link.
      </p>
    );
  return (
    <Suspense fallback={<p role="status">Opening replay…</p>}>
      <Replay id={resultId} teamId={teamId} />
    </Suspense>
  );
}
