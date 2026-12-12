import { createFileRoute, useNavigate, useSearch } from '@tanstack/react-router';
import { Button } from '@/components/ui/button.tsx';
import DeckNotFound from '@/components/app/decks/DeckDetail/DeckNotFound.tsx';
import DeckDetail from '@/components/app/decks/DeckDetail/DeckDetail.tsx';
import { z } from 'zod';
import { cardSearchParams } from '@/components/app/cards/AdvancedCardSearch/advancedSearchLib.ts';
import Deckbuilder from '@/components/app/decks/Deckbuilder/Deckbuilder.tsx';
import { useGetDeck } from '@/api/decks/useGetDeck.ts';
import { useEffect } from 'react';
import { deckDetailSearchSchema } from '@/components/app/decks/DeckDetail/deckDetailSearch.ts';

const searchParams = cardSearchParams.merge(deckDetailSearchSchema).merge(
  z.object({
    deckbuilder: z.boolean().optional().default(false),
  }),
);

export const Route = createFileRoute('/decks/$deckId/edit')({
  component: RouteComponent,
  validateSearch: searchParams,
});

const fromRoute = {
  from: Route.fullPath,
};

function RouteComponent() {
  const { deckId } = Route.useParams();
  const { deckbuilder, deckTab, deckArticleEdit } = useSearch(fromRoute);
  const navigate = useNavigate(fromRoute);

  const { data: deckInfo, isPending, error, refetch } = useGetDeck(deckId);

  useEffect(() => {
    if (deckInfo?.deck.cardPoolId) {
      navigate({
        search: prev => ({
          ...prev,
          deckbuilder: undefined,
        }),
      });
    }
  }, [deckInfo?.deck.cardPoolId, navigate]);

  if (isPending) return <div>Loading...</div>;

  // Both editor views subscribe to the deck again on mount. Handle failures here
  // so a missing deck cannot cycle between loading and a newly mounted editor.
  if (error?.status === 404) return <DeckNotFound deckId={deckId} />;
  if (!deckInfo) {
    return (
      <div role="alert" className="space-y-2">
        <p>Could not load this deck.</p>
        <Button variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (deckbuilder && !deckInfo.deck.cardPoolId && !deckInfo.reference?.versionId) {
    return <Deckbuilder deckId={deckId} />;
  }

  return (
    <DeckDetail
      key={deckId}
      adminEdit={true}
      deckId={deckId}
      openVersionTarget="/decks/$deckId/edit"
      deckbuilder={deckbuilder}
      tab={deckTab ?? 'decklist'}
      onTabChange={tab => {
        void navigate({
          resetScroll: false,
          search: previous => ({
            ...previous,
            deckTab: tab === 'decklist' ? undefined : tab,
            deckArticleEdit: undefined,
            deckComment: undefined,
          }),
        });
      }}
      articleEditing={deckArticleEdit ?? false}
      onArticleEditingChange={editing => {
        void navigate({
          resetScroll: false,
          replace: true,
          search: previous => ({ ...previous, deckArticleEdit: editing || undefined }),
        });
      }}
    />
  );
}
