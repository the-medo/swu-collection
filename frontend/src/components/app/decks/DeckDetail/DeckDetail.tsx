import { RelatedCreations } from '@/components/app/creators/CreationCards.tsx';
import { useState } from 'react';
import { Navigate } from '@tanstack/react-router';
import { useGetDeckCards } from '@/api/decks/useGetDeckCards.ts';
import { UserDisplay } from '@/components/app/global/UserDisplay.tsx';
import { useUser } from '@/hooks/useUser';
import LoadingTitle from '../../global/LoadingTitle';
import { Button } from '@/components/ui/button.tsx';
import DeckNotFound from './DeckNotFound.tsx';
import EditDeckDialog from '../../dialogs/EditDeckDialog';
import DeleteDeckDialog from '../../dialogs/DeleteDeckDialog';
import DeckContents from '../DeckContents/DeckContents';
import { useSetDeckInfo } from '@/components/app/decks/DeckContents/useDeckInfoStore.ts';
import { Helmet } from 'react-helmet-async';
import { deckPrivacyRenderer } from '@/lib/table/deckPrivacyRenderer.tsx';
import type { DeckDetailTab } from './deckDetailSearch.ts';
import {
  deckBuilderSourceLabels,
  getDeckBuilderDeckLink,
} from '../../../../../../types/DeckImport.ts';

interface DeckDetailProps {
  adminEdit?: boolean;
  deckId: string;
  deckbuilder?: boolean;
  embedded?: boolean;
  openVersionTarget?: '/decks/$deckId' | '/decks/$deckId/edit';
  tab?: DeckDetailTab;
  onTabChange?: (tab: DeckDetailTab) => void;
  articleEditing?: boolean;
  onArticleEditingChange?: (editing: boolean) => void;
}

const DeckDetail: React.FC<DeckDetailProps> = ({
  adminEdit,
  deckId,
  deckbuilder,
  embedded = false,
  openVersionTarget,
  tab,
  onTabChange,
  articleEditing,
  onArticleEditingChange,
}) => {
  const user = useUser();
  const { data, loading, error, owned, editable, refetch, isFetchedAfterMount } = useSetDeckInfo(
    deckId,
    adminEdit,
    embedded,
  );
  const contents = useGetDeckCards(deckId, true);
  const [resolvedDeckId, setResolvedDeckId] = useState<string>();
  if (
    embedded &&
    resolvedDeckId !== deckId &&
    !loading &&
    !contents.isFetching &&
    !error &&
    !contents.isError &&
    data &&
    contents.data
  )
    setResolvedDeckId(deckId);

  // An open link can become a snapshot between visits. Recheck its status
  // before redirecting, and only show cards from the same saved revision.
  const version = openVersionTarget && data?.reference?.versionId ? data.reference : undefined;
  const waitingForDetails =
    version?.kind === 'open' && (loading || (!error && !isFetchedAfterMount));
  const saved = version?.kind === 'saved';
  const unresolvedCards = saved && contents.data?.updatedAt !== data?.deck.updatedAt;
  if (
    waitingForDetails ||
    (unresolvedCards && (contents.isFetching || (!error && contents.isPending)))
  ) {
    return <p role="status">Loading deck…</p>;
  }
  if (!embedded && (error?.status === 404 || (saved && contents.error?.status === 404))) {
    return <DeckNotFound deckId={deckId} />;
  }
  // A failed refresh cannot change a previously resolved, immutable snapshot.
  if (
    (embedded && (error || contents.isError)) ||
    (version?.kind === 'open' && error) ||
    unresolvedCards
  ) {
    return (
      <div role="alert">
        <p>This deck is unavailable, or you do not have access to it.</p>
        <Button
          variant="outline"
          onClick={() => {
            void refetch();
            if (embedded || unresolvedCards) void contents.refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  // Embedded details resolve fresh on opening, including access checks, while retaining
  // the ordinary deck actions and shared caches for user-initiated edits.
  if (
    embedded &&
    (!data || !contents.data || (resolvedDeckId !== deckId && (loading || contents.isFetching)))
  ) {
    return <p role="status">Loading decklist…</p>;
  }

  if (openVersionTarget && version?.kind === 'open') {
    return (
      <Navigate to={openVersionTarget} params={{ deckId: version.deckId }} search hash replace />
    );
  }

  if (deckbuilder && editable) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-0 h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] overflow-y-auto">
        <DeckContents deckId={deckId} deckbuilder />
      </div>
    );
  }

  return (
    <>
      {!embedded && <Helmet title={`${data?.deck.name || 'Loading deck'} | SWUBase`} />}
      <div className="flex max-lg:flex-col gap-4 items-center md:justify-between">
        <LoadingTitle
          mainTitle={data?.deck.name}
          subTitle={
            <span className="inline-flex max-w-full items-center gap-1">
              <span className="shrink-0">deck by</span>
              {data?.user && <UserDisplay user={data.user} size="md" />}
            </span>
          }
          loading={loading}
        />
        {user && (
          <div className="flex flex-row gap-4 items-center">
            {!owned && data?.teamEditor && editable && (
              <EditDeckDialog deck={data.deck} teamEditor trigger={<Button>Edit deck</Button>} />
            )}
            {owned && data?.deck && (
              <>
                {deckPrivacyRenderer(data?.deck.public)}
                <EditDeckDialog deck={data?.deck} trigger={<Button>Edit deck</Button>} />
                <DeleteDeckDialog
                  deck={data?.deck}
                  trigger={<Button variant="destructive">Delete deck</Button>}
                />
              </>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-row gap-4 text-sm italic mb-2">{data?.deck.description}</div>
      {data?.importSource && (
        <a
          className="mb-2 text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={getDeckBuilderDeckLink(data.importSource.source, data.importSource.sourceDeckId)}
          target="_blank"
          rel="noreferrer"
        >
          Imported from {deckBuilderSourceLabels[data.importSource.source]}
        </a>
      )}
      <div className="min-w-0 grow">
        <DeckContents
          deckId={deckId}
          embedded={embedded}
          tab={tab}
          onTabChange={onTabChange}
          discussion={
            !embedded && !deckbuilder && data && !data.reference?.versionId && !error
              ? {
                  ownerId: data.deck.userId,
                  editing: articleEditing ?? false,
                  onEditingChange: onArticleEditingChange,
                }
              : undefined
          }
        />
      </div>
      {!embedded && !deckbuilder && data && !data.reference?.versionId && !error && (
        <RelatedCreations type="deck" id={deckId} />
      )}
    </>
  );
};

export default DeckDetail;
