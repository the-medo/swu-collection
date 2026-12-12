import { z } from 'zod';
import { cardGroupPriceFinish } from '../../../../../shared/lib/cardGroupBatches.ts';
import { createFileRoute } from '@tanstack/react-router';
import CardGroupGallery from '@/components/app/cards/CardHome/CardGroupGallery.tsx';

export const Route = createFileRoute('/cards/groups/$groupId')({
  validateSearch: z.object({ cgFinish: cardGroupPriceFinish.catch('nonfoil').default('nonfoil') }),
  component: CardGroupRoute,
});
function CardGroupRoute() {
  const { groupId } = Route.useParams();
  const { cgFinish } = Route.useSearch();
  return <CardGroupGallery groupId={groupId} finish={cgFinish} />;
}
