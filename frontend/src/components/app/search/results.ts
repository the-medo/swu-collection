import { useMemo } from 'react';
import { useCardList } from '@/api/lists/useCardList.ts';
import {
  searchForCommandOptions,
  splitToSearchWords,
} from '@/components/app/cards/AdvancedCardSearch/searchService.ts';
import type {
  DeckCardFilter,
  SearchHit,
  SearchGroup,
  SearchResponse,
  SearchScope,
  SearchParams,
} from '../../../../../shared/types/search.ts';

export const categories = ['all', 'cards', 'tournaments', 'players', 'decks'] as const;
export type Category = (typeof categories)[number];
export const titles = {
  all: 'All',
  cards: 'Cards',
  tournaments: 'Tournaments',
  players: 'Players',
  profiles: 'SWUBase profiles',
  decks: 'Decks',
};
export type CardHit = { kind: 'cards'; id: string; name: string; variant: string };
export type Result = SearchHit | CardHit;
export type Group = SearchGroup | { kind: 'cards'; items: CardHit[]; more: boolean };

// Replace legacy single-card parameters atomically when editing a shared link.
export function deckCardsPatch(cards: DeckCardFilter[]): SearchParams {
  return {
    cards: cards.length ? cards : undefined,
    include: undefined,
    exclude: undefined,
    board: undefined,
    copies: undefined,
  };
}

export function useResults(
  q: string,
  category: Category,
  data?: SearchResponse,
  quick = false,
  deckQuery = q,
) {
  const catalog = useCardList();
  const wantCards =
    (category === 'all' || category === 'cards') && splitToSearchWords(q).length > 0;
  const suggestDecks =
    (category === 'decks' || (quick && category === 'all')) &&
    deckQuery.trim().length >= 2 &&
    splitToSearchWords(deckQuery).length > 0;
  const cardQuery = wantCards ? q : suggestDecks ? deckQuery : '';
  const cards = useMemo(
    (): CardHit[] =>
      !cardQuery
        ? []
        : searchForCommandOptions(catalog.data, cardQuery, { rankByRelevance: true }).map(card => ({
            kind: 'cards',
            id: card.cardId,
            variant: card.defaultVariant,
            name: catalog.data?.cards[card.cardId]?.name ?? card.cardId,
          })),
    [cardQuery, catalog.data],
  );
  const groups: Group[] = data?.groups.filter(g => g.items.length) ?? [];
  if (wantCards && cards.length) {
    const limit = category === 'cards' ? 10 : quick ? 3 : 5;
    groups.unshift({ kind: 'cards', items: cards.slice(0, limit), more: true });
  }
  return {
    groups,
    deckSuggestions: suggestDecks ? cards : [],
    loadingCards: wantCards && catalog.isPending,
    cardError: wantCards && catalog.isError,
    retryCards: catalog.refetch,
  };
}

export const hitKey = (hit: Result) => {
  if (hit.kind === 'decks') return `decks-${hit.id}-${hit.eventId ?? ''}`;
  return hit.kind + '-' + (hit.kind === 'players' ? hit.name : hit.id);
};
export const scopeFor = (category: Category | 'profiles') =>
  category === 'profiles' ? 'players' : category;

export function categoryLink(
  category: Category | 'profiles',
  text: string,
  previous: SearchParams = {},
) {
  const scope = scopeFor(category);
  const q = text.trim() || undefined;
  if (scope === 'cards') return { to: '/cards/search', search: { name: q } } as const;
  if (scope === previous.scope)
    return { to: '/search', search: { ...previous, q, p: undefined } } as const;
  const params: SearchParams = { scope, q };
  if (scope !== 'all') {
    const {
      eventId,
      event,
      country,
      place,
      format,
      season,
      eventType,
      attendance,
      from,
      until,
      top,
    } = previous;
    Object.assign(params, {
      eventId,
      event,
      country,
      place,
      format,
      season,
      eventType,
      attendance,
      from,
      until,
      top,
    });
    if (scope !== 'players' && previous.player) {
      params.player = previous.player;
      params.exactPlayer = previous.exactPlayer;
    }
  }
  return { to: '/search', search: params } as const;
}

export function hitLink(hit: Exclude<Result, { kind: 'cards' }>, params: SearchParams = {}) {
  switch (hit.kind) {
    case 'tournaments':
      return {
        to: '/tournaments/$tournamentId/details',
        params: { tournamentId: hit.id },
      } as const;
    case 'profiles':
      return { to: '/users/$userId', params: { userId: hit.id } } as const;
    case 'decks':
      return { to: '/decks/$deckId', params: { deckId: hit.id } } as const;
    case 'players':
      return {
        to: '/search',
        search: {
          ...params,
          scope: 'tournaments' satisfies SearchScope,
          q: undefined,
          p: undefined,
          player: hit.name,
          exactPlayer: 'yes',
          orderBy: 'recent',
        },
      } as const;
  }
}
