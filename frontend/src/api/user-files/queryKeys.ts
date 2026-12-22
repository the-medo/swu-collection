export const userFileKeys = {
  all: (userId: string | undefined) => ['user-files', userId] as const,
  // Refreshing library lists after deletion must not refetch the just-deleted file.
  canvasUsage: (userId: string, id: string) => ['canvas-file-usage', userId, id] as const,
  list: (userId: string | undefined, page: number) => [...userFileKeys.all(userId), page] as const,
  infinite: (userId: string | undefined) => [...userFileKeys.all(userId), 'infinite'] as const,
};
