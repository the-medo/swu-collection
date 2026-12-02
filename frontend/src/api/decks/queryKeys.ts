export const deckKeys = {
  forCardAll: ['public-decks-for-card'] as const,
  forCard: (cardId: string) => ['public-decks-for-card', cardId] as const,
  detail: (id: string | undefined, viewerId?: string) =>
    ['deck', id, viewerId ?? 'anonymous'] as const,
  cards: (id: string | undefined, viewerId?: string) =>
    ['deck-content', id, viewerId ?? 'anonymous'] as const,
  profileLists: (versions: [string, number][], viewerId?: string) =>
    ['decks-bulk', 'profile-lists', viewerId ?? 'anonymous', versions] as const,
  bulk: (ids: string[] | undefined, viewerId?: string) =>
    ['decks-bulk', ids?.join(',') ?? null, viewerId ?? 'anonymous'] as const,
};
