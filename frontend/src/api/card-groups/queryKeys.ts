export const cardGroupKeys = {
  all: ['card-groups'] as const,
  published: ['card-groups', 'published'] as const,
  feed: ['card-groups', 'feed', 'position'] as const,
  admin: ['card-groups', 'admin'] as const,
  prices: (id: string, finish: string, source: string, days: number) =>
    ['card-groups', 'prices', id, finish, source, days] as const,
  detail: (id: string) => ['card-groups', 'detail', id] as const,
};
