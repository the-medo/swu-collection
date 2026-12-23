import {
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useUser } from '@/hooks/useUser';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';
import { clearCanvasBackups } from '@/dexie/canvas';
import type { CanvasDraft, CanvasRecord, CanvasFilters } from '../../../../shared/types/canvas.ts';

const headers = { 'X-Requested-With': 'swubase' };
const keys = {
  list: (user?: string) => ['canvases', user, 'list'] as const,
  detail: (user: string | undefined, id: string) => ['canvases', user, 'detail', id] as const,
};
type Cursor = { createdAt: string; id: string };
type Version = Pick<CanvasRecord, 'id' | 'revision'>;
export function useCanvases(filters: CanvasFilters = {}) {
  const user = useUser();
  return useInfiniteQuery({
    queryKey: [...keys.list(user?.id), filters],
    initialPageParam: null as Cursor | null,
    queryFn: user
      ? async ({ pageParam }) => {
          const response = await api.canvases.$get({ query: { ...filters, ...pageParam } });
          if (!response.ok) throw await createApiError(response, 'Could not load canvases.');
          return (await response.json()).data;
        }
      : skipToken,
    getNextPageParam: page => page.next,
    staleTime: 0,
    gcTime: 0,
  });
}
export function useCanvas(id: string) {
  const user = useUser();
  return useQuery({
    queryKey: keys.detail(user?.id, id),
    queryFn:
      user && id
        ? async () => {
            const response = await api.canvases[':id'].$get({ param: { id } });
            if (!response.ok) throw await createApiError(response, 'Could not open this canvas.');
            return (await response.json()).data as CanvasRecord;
          }
        : skipToken,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
export function writeDraft({ title, document }: CanvasDraft) {
  const { schemaVersion, type, pages } = document;
  return { title, document: { schemaVersion, type, pages } };
}
export function useCanvasVersions(id: string, enabled: boolean) {
  const user = useUser();
  return useQuery({
    queryKey: [...keys.detail(user?.id, id), 'versions'],
    queryFn:
      user && enabled
        ? async () => {
            const response = await api.canvases[':id'].versions.$get({ param: { id } });
            if (!response.ok) throw await createApiError(response, 'Could not load versions.');
            return (await response.json()).data;
          }
        : skipToken,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
export async function recoverCanvas(id: string, source: number | CanvasDraft) {
  const response = await api.canvases[':id'].recover.$post(
    { param: { id }, json: typeof source === 'number' ? { revision: source } : writeDraft(source) },
    { headers },
  );
  if (!response.ok) throw await createApiError(response, 'Could not load this version.');
  return (await response.json()).data;
}

export function useCanvasActions() {
  const user = useUser();
  const cache = useQueryClient();
  const refresh = () => cache.invalidateQueries({ queryKey: keys.list(user?.id) });
  const create = useMutation({
    mutationKey: ['create-canvas', user?.id],
    mutationFn: async (copy?: { draft: CanvasDraft; source?: Version }) => {
      const response = await api.canvases.$post(
        { json: copy ? { ...copy, draft: writeDraft(copy.draft) } : {} },
        { headers },
      );
      if (!response.ok) throw await createApiError(response, 'Could not create canvas.');
      return (await response.json()).data;
    },
    onSuccess: refresh,
  });
  const save = useMutation({
    // Surface network errors so the user can retry or leave with a discard warning.
    networkMode: 'always',
    mutationFn: async ({ id, revision, draft }: Version & { draft: CanvasDraft }) => {
      const response = await api.canvases[':id'].$patch(
        { param: { id }, json: { ...writeDraft(draft), revision } },
        { headers, init: { signal: AbortSignal.timeout(20000) } },
      );
      if (!response.ok) throw await createApiError(response, 'Could not save changes.');
      const result = (await response.json()).data as CanvasRecord;
      if (draft.document.images) result.document.images = draft.document.images;
      return result;
    },
    onSuccess: data => {
      cache.setQueryData(keys.detail(user?.id, data.id), data);
      void refresh();
    },
  });
  const duplicate = useMutation({
    mutationFn: async ({ id, revision }: Version) => {
      const response = await api.canvases[':id'].duplicate.$post(
        { param: { id }, json: { revision } },
        { headers },
      );
      if (!response.ok) throw await createApiError(response, 'Could not duplicate canvas.');
      return (await response.json()).data;
    },
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async ({ id, revision }: Version) => {
      const response = await api.canvases[':id'].$delete(
        { param: { id }, json: { revision } },
        { headers },
      );
      if (!response.ok) throw await createApiError(response, 'Could not delete canvas.');
    },
    onSuccess: (_, input) => {
      cache.removeQueries({ queryKey: keys.detail(user?.id, input.id) });
      if (user) void clearCanvasBackups(user.id, input.id).catch(() => {});
    },
    onSettled: refresh,
  });
  return { create, save, duplicate, remove };
}
