import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';

export const Route = createFileRoute('/companion')({
  component: lazyRouteComponent(() => import('@/components/app/companion/CompanionPage')),
});
