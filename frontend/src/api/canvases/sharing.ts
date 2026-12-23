import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/hooks/useUser';
import { api } from '@/lib/api';
import { createApiError } from '@/api/errors';
import type { ViewScope } from '../../../../shared/canvas/view.ts';

const headers = { 'X-Requested-With': 'swubase' };
const links = api.canvases[':id'].share;

export type PublishProgress =
  | { phase: 'saving' | 'processing' | 'cancelling' }
  | { phase: 'rendering'; slide: number; total: number }
  | { phase: 'uploading'; percent: number };
export type ReportProgress = (progress: PublishProgress) => void;

// Keep the typed route and use XHR for the multipart body. Fetch doesn't
// expose the point at which the browser finishes sending the slides.
function slideTransport(
  id: string,
  attempt: string,
  body: FormData,
  signal: AbortSignal,
  report: ReportProgress,
) {
  return async (url: string | URL | Request, init?: RequestInit) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    let uploaded = false;
    let idle: number | undefined;
    let cancellation: Promise<unknown> | undefined;
    const stopEncoding = () => {
      cancellation ??= api.canvases[':id'].presentation
        .$delete(
          { param: { id }, json: { attempt } },
          { headers, init: { keepalive: true, signal: AbortSignal.timeout(6000) } },
        )
        .then(response => response.json())
        .catch(() => undefined);
    };
    const cancel = () => {
      // Stop an incomplete upload immediately. Once the upload has finished,
      // keep listening for the result in case the commit already won the race.
      if (!uploaded) xhr.abort();
      stopEncoding();
    };
    try {
      return await new Promise<Response>((resolve, reject) => {
        xhr.open('POST', String(url));
        new Headers(init?.headers).forEach((value, name) => xhr.setRequestHeader(name, value));
        // A large slideshow can take minutes on a slow uplink. Time out
        // inactivity, then allow a separate window for the server to encode.
        const restartTimer = () => {
          window.clearTimeout(idle);
          idle = window.setTimeout(() => {
            stopEncoding();
            reject(new Error('Publishing timed out. Please retry.'));
            xhr.abort();
          }, 180000);
        };
        xhr.upload.onprogress = event => {
          restartTimer();
          if (event.lengthComputable && event.total && !signal.aborted)
            report({ phase: 'uploading', percent: Math.floor((100 * event.loaded) / event.total) });
        };
        xhr.upload.onload = () => {
          uploaded = true;
          restartTimer();
          if (!signal.aborted) report({ phase: 'processing' });
        };
        xhr.onabort = () => reject(new DOMException('Publishing cancelled.', 'AbortError'));
        xhr.onerror = () => {
          stopEncoding();
          reject(new Error('Connection lost. Check your connection and retry.'));
        };
        xhr.onload = () => {
          if (xhr.status === 409 && signal.aborted)
            reject(new DOMException('Publishing cancelled.', 'AbortError'));
          else resolve(new Response(xhr.responseText || null, { status: xhr.status }));
        };
        signal.addEventListener('abort', cancel, { once: true });
        report({ phase: 'uploading', percent: 0 });
        restartTimer();
        xhr.send(body);
      });
    } finally {
      window.clearTimeout(idle);
      signal.removeEventListener('abort', cancel);
      await cancellation;
    }
  };
}

async function sendSlides(
  id: string,
  slides: File[],
  revision: number,
  mode: 'fixed' | 'live',
  signal: AbortSignal,
  report: ReportProgress,
  token?: string,
  baseRevision?: number,
) {
  const body = new FormData();
  for (const file of slides) body.append('slide', file);
  if (baseRevision != null) body.append('baseRevision', String(baseRevision));
  if (token) body.append('token', token);
  const attempt = crypto.randomUUID();
  const response = await api.canvases[':id'].presentation.$post(
    { param: { id }, query: { mode, revision: String(revision), attempt } },
    { headers, fetch: slideTransport(id, attempt, body, signal, report) },
  );
  if (!response.ok) throw await createApiError(response, 'Could not share the presentation.');
  return (await response.json()).data;
}

export function useCanvasShare(id: string) {
  const user = useUser();
  const cache = useQueryClient();
  const queryKey = ['canvases', user?.id, 'share', id] as const;
  const active = useQuery({
    queryKey,
    enabled: !!user && !!id,
    gcTime: 0,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await links.$get({ param: { id } }, { init: { signal } });
      if (!response.ok) throw await createApiError(response, 'Could not check the current link.');
      return (await response.json()).data;
    },
  });
  const update = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async (
      action:
        | { token: string }
        | {
            revision: number;
            mode: 'fixed' | 'live';
            slides: File[];
            signal: AbortSignal;
            report: ReportProgress;
          }
        | {
            revision: number;
            scope: ViewScope;
            mode: 'fixed' | 'live';
            pageId?: string;
            image: Blob;
          },
    ) => {
      await cache.cancelQueries({ queryKey });
      if ('slides' in action)
        return sendSlides(
          id,
          action.slides,
          action.revision,
          action.mode,
          action.signal,
          action.report,
        );
      if ('token' in action) {
        const response = await links.$delete({ param: { id }, json: action }, { headers });
        if (!response.ok) throw await createApiError(response, 'Could not remove the link.');
        return null;
      }
      const response = await links.$put(
        {
          param: { id },
          query: {
            scope: action.scope,
            revision: String(action.revision),
            mode: action.mode,
            ...(action.pageId ? { pageId: action.pageId } : {}),
          },
        },
        {
          headers: { ...headers, 'Content-Type': 'image/png' },
          init: { body: action.image },
        },
      );
      if (!response.ok) throw await createApiError(response, 'Could not create the link.');
      return (await response.json()).data;
    },
    onSuccess: data => cache.setQueryData(queryKey, data),
    onSettled: () => cache.invalidateQueries({ queryKey }),
  });
  const refresh = useMutation({
    networkMode: 'always',
    gcTime: 0,
    retry: false,
    mutationFn: async ({
      token,
      baseRevision,
      image,
      revision,
      signal,
      report,
    }: {
      token: string;
      baseRevision?: number | null;
      image: Blob | File[];
      revision: number;
      signal: AbortSignal;
      report: ReportProgress;
    }) => {
      signal.throwIfAborted();
      if (Array.isArray(image))
        return sendSlides(
          id,
          image,
          revision,
          'live',
          signal,
          report,
          token,
          baseRevision ?? undefined,
        );
      const request = new AbortController();
      const abort = () => request.abort();
      const timeout = window.setTimeout(abort, 30000);
      signal.addEventListener('abort', abort, { once: true });
      try {
        const response = await links.$patch(
          {
            param: { id },
            query: { revision: String(revision) },
            header: { 'x-canvas-link': token, 'content-type': 'image/png' },
          },
          { headers, init: { body: image, signal: request.signal } },
        );
        if (!response.ok) throw await createApiError(response, 'Could not update the live link.');
        return (await response.json()).data;
      } finally {
        window.clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
      }
    },
    // A late response cannot restore a revoked link or roll back its revision.
    onSuccess: data =>
      cache.setQueryData<typeof active.data>(queryKey, current =>
        current?.token === data.token &&
        current.liveRevision !== null &&
        data.liveRevision !== null &&
        current.liveRevision < data.liveRevision
          ? data
          : current,
      ),
    onSettled: () => cache.invalidateQueries({ queryKey }),
  });
  // mutateAsync waits for the onSettled refetch. A committed link can
  // therefore be visible here even if we lost the POST response.
  return {
    active,
    update,
    refresh,
    currentShare: () => cache.getQueryData<typeof active.data>(queryKey),
  };
}

export async function readSharedImage(
  token: string,
  signal: AbortSignal,
  revision?: number,
  position?: number,
) {
  const response = await api.canvases.shared.$post(
    { json: { token, revision, position } },
    { init: { signal } },
  );
  if ([400, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error('Could not load this canvas.');
  const next = response.headers.get('X-Canvas-Revision');
  return {
    count: Number(response.headers.get('X-Canvas-Slides')),
    revision: next === null ? undefined : Number(next),
    file: response.status === 204 ? undefined : await response.blob(),
  };
}

export async function canvasAsset(file: string, signal: AbortSignal, backgroundId?: string) {
  const response = backgroundId
    ? await api.canvases.backgrounds[':id'].$get(
        { param: { id: backgroundId } },
        { init: { signal } },
      )
    : await api.canvases.assets[':file'].$get({ param: { file } }, { init: { signal } });
  if (!response.ok) throw new Error('A card or background could not be loaded.');
  return response.blob();
}
