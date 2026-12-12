import { Store, useStore } from '@tanstack/react-store';
import { useUser } from '@/hooks/useUser.ts';
import { useRole } from '@/hooks/useRole.ts';
import { useGetDeck } from '@/api/decks/useGetDeck.ts';
import { useEffect } from 'react';

interface DeckInfoStore {
  deckInfo: Record<
    string,
    | {
        format: number;
        owned: boolean;
        editable: boolean;
        cardPoolId?: string | null;
      }
    | undefined
  >;
}

const defaultState: DeckInfoStore = {
  deckInfo: {},
};

const store = new Store<DeckInfoStore>(defaultState);

const setDeckInfo = (
  viewerId: string | undefined,
  deckId: string,
  format: number,
  owned: boolean,
  cardPoolId?: string | null,
  editable = owned && !cardPoolId,
) =>
  store.setState(state => ({
    ...state,
    deckInfo: {
      ...state.deckInfo,
      [JSON.stringify([deckId, viewerId])]: { format, owned, editable, cardPoolId },
    },
  }));

export function useDeckInfo(deckId: string) {
  const key = JSON.stringify([deckId, useUser()?.id]);
  return (
    useStore(store, state => state.deckInfo[key]) ?? {
      format: 1,
      owned: false,
      editable: false,
      cardPoolId: undefined,
    }
  );
}

export function useDeckInfoStoreActions() {
  return {
    setDeckInfo: setDeckInfo,
  };
}

export const useSetDeckInfo = (
  deckId: string,
  adminEdit: boolean = false,
  refreshOnMount = false,
) => {
  const user = useUser();
  const hasRole = useRole();
  const isAdmin = hasRole('admin');

  const { data, isFetching, error, refetch, isFetchedAfterMount } = useGetDeck(
    deckId,
    refreshOnMount,
  );
  const { setDeckInfo } = useDeckInfoStoreActions();

  const deckUserId = data?.user?.id ?? '';
  const format = data?.deck.format ?? 1;
  const owned =
    !!data &&
    !error &&
    !data.reference?.versionId &&
    (user?.id === deckUserId || (isAdmin && adminEdit));
  const editable =
    !!data &&
    !error &&
    !data.deck.cardPoolId &&
    !data.reference?.versionId &&
    (owned || !!data.teamEditor);

  useEffect(() => {
    setDeckInfo(user?.id, deckId, format, owned, data?.deck.cardPoolId, editable);
  }, [user?.id, deckId, format, owned, editable, data?.deck.cardPoolId, setDeckInfo]);

  return {
    data,
    loading: isFetching,
    error,
    owned,
    editable,
    deckUserId,
    refetch,
    isFetchedAfterMount,
  };
};
