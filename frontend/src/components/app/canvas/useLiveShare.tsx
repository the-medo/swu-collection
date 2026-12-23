import { useCallback, useEffect, useRef, useState } from 'react';
import { useCanvasShare, type PublishProgress } from '@/api/canvases/sharing';
import { toast } from '@/hooks/use-toast';
import {
  isPresentation,
  visiblePages,
  type CanvasDraft,
} from '../../../../../shared/types/canvas.ts';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';
import { renderSaved, slideImages } from './renderSaved';

type Link = NonNullable<ReturnType<typeof useCanvasShare>['active']['data']>;

function needsCatalog(draft: CanvasDraft, link: Link, catalog: CardList) {
  return (
    !Object.keys(catalog).length &&
    visiblePages(draft.document).some(
      p =>
        (link.scope !== 'page' || p.id === link.pageId) && p.objects.some(o => o.kind === 'card'),
    )
  );
}

export function useLiveShare(
  id: string | null,
  saved: CanvasDraft,
  revision: number,
  catalog: CardList,
) {
  const { active, update, refresh, currentShare } = useCanvasShare(id ?? '');
  const { mutateAsync: upload } = refresh;
  const { data: link, refetch } = active;
  const jobs = useRef<
    { key: string; task: Promise<void>; controller: AbortController } | undefined
  >(undefined);
  const [progress, setProgress] = useState<PublishProgress>();
  const [failure, setFailure] = useState<string>();
  const previous = useRef<{ key: string; draft: CanvasDraft; catalog: CardList }>(undefined);
  useEffect(() => {
    if (link?.scope === 'presentation' && link.liveRevision === revision)
      previous.current = { key: link.token + '-' + revision, draft: saved, catalog };
  }, [link, revision, saved, catalog]);
  const lastStarted = useRef(0);
  const pending = !!link && link.liveRevision !== null && link.liveRevision < revision;
  const waitingForCards = pending && needsCatalog(saved, link, catalog);
  const key = link?.token + '-' + revision;
  const publish = useCallback(
    (draft: CanvasDraft, version: number, force = false) => {
      if (!link || link.liveRevision === null || link.liveRevision >= version) return;
      const jobKey = link.token + '-' + version;
      if (!force && jobs.current?.key === jobKey) return jobs.current.task;
      if (needsCatalog(draft, link, catalog)) return;
      jobs.current?.controller.abort();
      lastStarted.current = Date.now();
      const controller = new AbortController();
      const report = (stage: PublishProgress) => {
        if (!controller.signal.aborted) setProgress(stage);
      };
      const task = Promise.resolve()
        .then(async () => {
          // A saved switch to Classic already revoked this link on the server.
          if (link.scope === 'presentation' && !isPresentation(draft.document)) {
            await refetch({ throwOnError: true });
            return;
          }
          const base = previous.current;
          const same =
            base?.key === link.token + '-' + link.liveRevision && base.catalog === catalog;
          const image =
            link.scope === 'presentation'
              ? await slideImages(
                  draft,
                  catalog,
                  controller.signal,
                  report,
                  same ? base.draft : undefined,
                )
              : await renderSaved(
                  draft,
                  { ...link, scope: link.scope },
                  catalog,
                  controller.signal,
                );
          if (controller.signal.aborted) return;
          if (!image) {
            await refetch({ throwOnError: true });
            return;
          }
          await upload({
            baseRevision: same ? link.liveRevision : undefined,
            token: link.token,
            revision: version,
            image,
            signal: controller.signal,
            report,
          });
          if (!controller.signal.aborted && link.scope === 'presentation')
            previous.current = { key: jobKey, draft, catalog };
        })
        .catch(error => {
          if (!controller.signal.aborted) {
            setFailure(jobKey);
            if (error?.status === 413)
              toast({
                title: 'Live link still shows the previous version',
                description: error.message,
                variant: 'destructive',
              });
          }
        })
        .finally(() => {
          if (jobs.current?.controller === controller) setProgress(undefined);
        });
      jobs.current = { key: jobKey, task, controller };
      return task;
    },
    [link, catalog, refetch, upload],
  );
  useEffect(() => {
    return () => {
      jobs.current?.controller.abort();
      jobs.current = undefined;
      setProgress(undefined);
      lastStarted.current = 0;
    };
  }, [link?.token]);
  // Coalesce rapid autosaves at the viewer's refresh rate. Explicit saves,
  // retries and navigation can flush the latest revision immediately.
  useEffect(() => {
    if (!pending || waitingForCards || jobs.current?.key === key) return;
    // Let the in-flight save reach viewers even if the owner keeps editing.
    // The effect for the most recent revision schedules the next render.
    let cancelled = false;
    let timer: number | undefined;
    void (jobs.current?.task ?? Promise.resolve()).then(() => {
      if (cancelled) return;
      timer = window.setTimeout(
        () => void publish(saved, revision),
        Math.max(0, lastStarted.current + 5000 - Date.now()),
      );
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, pending, waitingForCards, publish, saved, revision]);
  return {
    active,
    currentShare,
    update,
    publish,
    pending,
    waitingForCards,
    failed: pending && failure === key,
    progress: pending && link.scope === 'presentation' ? progress : undefined,
    cancel: () => {
      if (!jobs.current) return;
      setProgress({ phase: 'cancelling' });
      // A newer save may be queued behind the visible render. Pause through
      // the latest saved revision until Retry or another edit changes the key.
      jobs.current.key = key;
      setFailure(key);
      jobs.current.controller.abort();
    },
    retry: () => {
      setFailure(undefined);
      void publish(saved, revision, true);
    },
  };
}
