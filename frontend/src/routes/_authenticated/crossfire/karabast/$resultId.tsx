import { lazy, Suspense } from 'react';
import { useRole } from '@/hooks/useRole.ts';
import { createFileRoute, Navigate } from '@tanstack/react-router';
import { z } from 'zod';
const Replay = lazy(() => import('@/components/app/crossfire/KarabastReplay.tsx'));

export const Route = createFileRoute('/_authenticated/crossfire/karabast/$resultId')({
  component: Page,
});
function Page() {
  const { resultId } = Route.useParams();
  if (!useRole()('admin')) return <Navigate to="/statistics/history" replace />;
  if (!z.uuid().safeParse(resultId).success)
    return (
      <p className="p-8" role="alert">
        Invalid replay link.
      </p>
    );
  return (
    <Suspense fallback={<p role="status">Opening replay…</p>}>
      <Replay id={resultId} />
    </Suspense>
  );
}
