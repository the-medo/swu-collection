import { createFileRoute } from '@tanstack/react-router';
import { DevelopersPage } from '@/components/app/pages/DevelopersPage';

export const Route = createFileRoute('/developers')({
  component: DevelopersPage,
});
