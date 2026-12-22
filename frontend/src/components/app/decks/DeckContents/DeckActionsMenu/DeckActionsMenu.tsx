import * as React from 'react';
import { useMemo } from 'react';
import { NavigationMenuItem, NavigationMenuList } from '@/components/ui/navigation-menu.tsx';
import { CanvasImport } from '@/components/app/canvas/CanvasImport';
import { useGetDeck } from '@/api/decks/useGetDeck.ts';
import { useGetDeckCards } from '@/api/decks/useGetDeckCards.ts';
import { useCardList } from '@/api/lists/useCardList.ts';
import { useRole } from '@/hooks/useRole.ts';
import { ComparerEntryAdditionalData } from '@/components/app/comparer/useComparerStore.ts';
import DeckNavigationMenu from '@/components/app/decks/DeckContents/DeckNavigationMenu/DeckNavigationMenu.tsx';
import FavoriteButton from './components/FavoriteButton';
import CopyLinkButton from './components/CopyLinkButton';
import ComparerButton from './components/ComparerButton';
import DuplicateButton from './components/DuplicateButton';
import ExportOptionsMenu from './components/ExportOptionsMenu';
import AdminEditButton from './components/AdminEditButton';
import AdminMockGameDataButton from './components/AdminMockGameDataButton';
import PriceSourceSelector from './components/PriceSourceSelector';
import SettingsMenu from './components/SettingsMenu';
import RefreshImportedDeckButton from './components/RefreshImportedDeckButton';
import { useUser } from '@/hooks/useUser.ts';

interface DeckActionsMenuProps {
  deckId: string;
}

const DeckActionsMenu: React.FC<DeckActionsMenuProps> = ({ deckId }) => {
  const hasRole = useRole();
  const isAdmin = hasRole('admin');
  const user = useUser();

  const { data: deckData } = useGetDeck(deckId);
  const { data: deckCardsData } = useGetDeckCards(deckId);
  const { data: cardListData } = useCardList();

  const isFavorite = !!deckData?.isFavorite;

  const additionalData: ComparerEntryAdditionalData = useMemo(
    () => ({
      title: deckData?.deck.name,
    }),
    [deckData?.deck],
  );

  return (
    <DeckNavigationMenu deckId={deckId} className="z-20">
      <NavigationMenuList className="flex-wrap justify-start gap-1 z-10">
        <FavoriteButton deckId={deckId} isFavorite={isFavorite} />
        <CopyLinkButton deckId={deckId} isPublic={!!deckData?.deck.public} inNavigation={true} />
        <ComparerButton deckId={deckId} additionalData={additionalData} />
        <DuplicateButton deckId={deckId} isLimited={!!deckData?.deck.cardPoolId} />
        {user && (
          <NavigationMenuItem>
            <CanvasImport kind="deck" id={deckId} />
          </NavigationMenuItem>
        )}
        <PriceSourceSelector showPricesOption={true} />
        <ExportOptionsMenu
          deckData={deckData}
          deckCardsData={deckCardsData}
          cardListData={cardListData}
        />
        {deckData?.importSource && deckData.user.id === user?.id && (
          <RefreshImportedDeckButton deckId={deckId} source={deckData.importSource.source} />
        )}
        <SettingsMenu />
        <AdminEditButton deckId={deckId} isAdmin={isAdmin && !deckData?.reference?.versionId} />
        <AdminMockGameDataButton deckId={deckId} isAdmin={isAdmin} />
      </NavigationMenuList>
    </DeckNavigationMenu>
  );
};

export default DeckActionsMenu;
