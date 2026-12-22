import type { PublishProgress } from '@/api/canvases/sharing';
import { PublishStatus } from './PublishStatus';
import { ExportOptions } from './ExportOptions';
import { slideImages } from './renderSaved';
import { useEffect, useState, useRef, type RefObject, type ReactNode } from 'react';
import { Copy, Download, Link2, LoaderCircle, RotateCw, Share2, Unlink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ViewArea, ViewScope } from '../../../../../shared/canvas/view.ts';
import { canvasImage, downloadImage, outputSize } from './canvasImage';
import { ViewSurface } from './ViewSurface';
import type { Editor } from './useEditor';

type ShareProps = {
  e: Editor;
  id: string | null;
  scope: ViewScope;
  area: ViewArea;
  scene: RefObject<SVGSVGElement | null>;
  children: ReactNode;
};

export function CanvasShare({ e, id, scope, area, scene, children }: ShareProps) {
  const [result, setResult] = useState<{ file: File; missing: string[]; url: string }>();
  const file = result?.file;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  const [selectedMode, setMode] = useState('fixed');
  const mode = !e.presentation && selectedMode.startsWith('slides') ? 'fixed' : selectedMode;
  const live = mode === 'live' || mode === 'slides-live';
  const slideshow = e.presentation && mode.startsWith('slides');
  const publishing = useRef<AbortController>(undefined);
  const [progress, setProgress] = useState<PublishProgress>();
  const [retryPublish, setRetryPublish] = useState(false);
  // A transport failure shouldn't require rasterizing an unchanged show twice.
  const rendered = useRef<{
    draft: Editor['draft'];
    catalog: Editor['catalog'];
    revision: number;
    slides: File[];
  }>(undefined);
  useEffect(
    () => () => {
      publishing.current?.abort();
      publishing.current = undefined;
      rendered.current = undefined;
    },
    [],
  );
  const { active, update } = e.sharing;
  const current = active.data;
  const url =
    current?.scope === scope || current?.scope === 'presentation'
      ? location.origin + '/canvas/view#' + current.token
      : '';
  const size = outputSize(area);
  const catalog = e.catalog;
  const page = e.page;
  const pages = e.pages;
  const title = e.draft.title;
  const [working, setBusy] = useState(false);
  const busy = working || !!progress;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), notice.error ? 5000 : 2100);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    setError('');
    if (!scene.current) return;
    const slides = scope === 'page' ? [page] : pages;
    if (
      !Object.keys(catalog).length &&
      slides.some(slide => slide.objects.some(o => o.kind === 'card'))
    ) {
      setError('Waiting for card artwork.');
      return;
    }
    let objectUrl: string | undefined;
    canvasImage(scene.current, area, signal).then(
      image => {
        if (signal.aborted) return;
        objectUrl = URL.createObjectURL(image.file);
        setResult({ ...image, url: objectUrl });
      },
      err => {
        if (!signal.aborted)
          setError(err instanceof Error ? err.message : 'Could not prepare your image.');
      },
    );
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [scene, area, scope, retry, catalog, page, pages, title]);

  async function run(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      if (success) setNotice({ text: success });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError'))
        setNotice({
          text: err instanceof Error ? err.message : 'Sharing failed. Please try again.',
          error: true,
        });
    } finally {
      setBusy(false);
    }
  }
  async function publishSlides() {
    if (publishing.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    publishing.current = controller;
    let startedUpload = false;
    setProgress({ phase: 'saving' });
    setNotice(undefined);
    try {
      if (!(await e.flush()) || e.editor.store.state.draft !== e.draft)
        throw Error('Save your current edits before creating a link.');
      signal.throwIfAborted();
      const revision = e.editor.store.state.revision;
      const previous = rendered.current;
      const slides =
        previous?.draft === e.draft &&
        previous.catalog === catalog &&
        previous.revision === revision
          ? previous.slides
          : await slideImages(e.draft, catalog, signal, setProgress);
      signal.throwIfAborted();
      rendered.current = { draft: e.draft, catalog, revision, slides };
      startedUpload = true;
      await update.mutateAsync({
        slides,
        revision,
        mode: live ? 'live' : 'fixed',
        signal,
        report: setProgress,
      });
      rendered.current = undefined;
      setRetryPublish(false);
      setNotice({
        text: signal.aborted
          ? 'Publishing finished before cancellation. The link is active.'
          : 'Link ready.',
      });
    } catch (err) {
      // A lost response can race a successful commit. Never offer to create
      // a second link until the owner's share has been reconciled.
      if (publishing.current !== controller) return;
      if (startedUpload && e.sharing.currentShare()) {
        rendered.current = undefined;
        setRetryPublish(false);
        setNotice({ text: 'A link is already active.' });
        return;
      }
      setRetryPublish(true);
      setNotice(
        signal.aborted && err instanceof DOMException && err.name === 'AbortError'
          ? { text: 'Publishing cancelled.' }
          : {
              text: err instanceof Error ? err.message : 'Publishing failed. Please retry.',
              error: true,
            },
      );
    } finally {
      if (publishing.current === controller) {
        publishing.current = undefined;
        setProgress(undefined);
      }
    }
  }
  async function publishImage() {
    if (!file || !(await e.flush()) || e.editor.store.state.draft !== e.draft)
      throw Error('Save your current edits before creating a link.');
    await update.mutateAsync({
      image: file,
      scope,
      mode: live ? 'live' : 'fixed',
      pageId: scope === 'page' ? page.id : undefined,
      revision: e.editor.store.state.revision,
    });
  }
  const linkIndex = pages.findIndex(p => p.id === current?.pageId);
  const otherPage = scope === 'page' && linkIndex >= 0 && linkIndex !== e.index;
  const linkArea =
    current?.scope === 'presentation'
      ? 'Slideshow'
      : current?.scope === 'everything'
        ? 'Everything'
        : linkIndex < 0
          ? 'Page'
          : `Page ${linkIndex + 1}`;
  const warning =
    error ||
    (result?.missing.length
      ? 'Artwork unavailable for ' + result.missing.join(', ') + '. The image uses placeholders.'
      : '');
  return (
    <>
      <ViewSurface ratio={area.width / area.height}>
        {children}
        {result && (
          <img
            alt="Canvas PNG"
            src={result.url}
            draggable={false}
            className="absolute inset-0 block size-full cursor-auto"
          />
        )}
      </ViewSurface>
      <div className="relative h-44 max-h-[45dvh] shrink-0 border-t bg-card sm:h-28">
        {current?.scope === 'presentation' &&
          !notice &&
          !warning &&
          (e.sharing.progress || e.sharing.failed) && (
            <div className="absolute bottom-full left-1/2 z-10 mb-3 w-80 max-w-[94%] -translate-x-1/2 rounded-xl border bg-popover px-3 py-2 text-popover-foreground shadow-lg">
              {e.sharing.progress ? (
                <PublishStatus progress={e.sharing.progress} cancel={e.sharing.cancel} />
              ) : (
                <Button size="xs" className="w-full" variant="outline" onClick={e.sharing.retry}>
                  Retry live update
                </Button>
              )}
            </div>
          )}
        {!progress && (notice || warning) && (
          <div
            className="absolute bottom-full left-1/2 z-10 mb-3 flex w-max max-w-[94%] -translate-x-1/2 items-center gap-2 rounded-xl border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg"
            role={notice ? (notice.error ? 'alert' : 'status') : 'alert'}
          >
            <span className="line-clamp-3">{notice?.text || warning}</span>
            {!notice && (
              <Button size="xs" variant="outline" onClick={() => setRetry(r => r + 1)}>
                {error ? 'Retry' : 'Retry artwork'}
              </Button>
            )}
            {notice && (
              <button aria-label="Dismiss notification" onClick={() => setNotice(undefined)}>
                <X className="size-3.5" />
              </button>
            )}
          </div>
        )}
        <section
          aria-label="Share canvas"
          className="mx-auto grid h-full max-w-5xl content-start gap-3 overflow-auto px-3 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] sm:gap-6 sm:px-5 sm:py-5"
        >
          <div className="min-w-0 space-y-1.5">
            <div className="flex h-5 items-center gap-2 font-semibold">
              Image
              <span className="text-xs font-normal text-muted-foreground">
                {size.width} × {size.height} · PNG
              </span>
              {!file && !error && (
                <LoaderCircle
                  className="size-3.5 animate-spin"
                  role="status"
                  aria-label="Preparing image"
                />
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                className="px-2.5"
                disabled={!file}
                onClick={() => file && downloadImage(file)}
              >
                <Download /> Download PNG
              </Button>
              <ExportOptions e={e} scene={scene} area={area} disabled={busy || !file} />
              {typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write && (
                <Button
                  size="sm"
                  className="px-2.5"
                  variant="outline"
                  aria-label="Copy image"
                  title="Copy image"
                  disabled={!file || busy}
                  onClick={() =>
                    file &&
                    void run(
                      () => navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]),
                      'Image copied.',
                    )
                  }
                >
                  <Copy />
                  <span className="max-lg:hidden">Copy image</span>
                </Button>
              )}
              {file && navigator.canShare?.({ files: [file] }) && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Share image"
                  title="Share image"
                  disabled={busy}
                  onClick={() => void run(() => navigator.share({ files: [file] }))}
                >
                  <Share2 />
                </Button>
              )}
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex h-5 items-center gap-2 font-semibold">
              Read-only link
              {!current && (slideshow || scope === 'everything') && (
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {slideshow
                    ? 'All ' + pages.length + ' slides · frames only'
                    : 'Includes off-page content'}
                </span>
              )}
              {current && (
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {current.liveRevision !== null ? 'Live' : 'Fixed'} · {linkArea}
                </span>
              )}
            </div>
            {!id ? (
              <span className="text-xs text-muted-foreground">
                Save a copy of the example to create a link.
              </span>
            ) : progress ? (
              <PublishStatus
                progress={progress}
                cancel={() => {
                  setProgress({ phase: 'cancelling' });
                  publishing.current?.abort();
                }}
              />
            ) : active.isError ? (
              <Button size="sm" variant="outline" onClick={() => void active.refetch()}>
                Retry loading link
              </Button>
            ) : active.isPending ? (
              <LoaderCircle
                className="size-4 animate-spin"
                role="status"
                aria-label="Checking for a link"
              />
            ) : current ? (
              <div className="flex items-center gap-1.5">
                {otherPage ? (
                  <Button size="sm" variant="outline" onClick={() => e.goToSlide(linkIndex)}>
                    Show linked page {linkIndex + 1}
                  </Button>
                ) : url ? (
                  <>
                    <input
                      aria-label="Read-only link"
                      value={url}
                      readOnly
                      onFocus={ev => ev.currentTarget.select()}
                      className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(() => navigator.clipboard.writeText(url), 'Link copied.')
                      }
                    >
                      <Copy /> Copy link
                    </Button>
                  </>
                ) : (
                  <span className="flex-1 text-xs">
                    Switch to {current.scope === 'page' ? 'Page' : 'Everything'} to copy this link.
                  </span>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Remove link"
                  title="Remove link"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('Remove this link? Anyone using it will lose access.'))
                      void run(() => update.mutateAsync({ token: current.token }), 'Link removed.');
                  }}
                >
                  <Unlink />
                  <span className="hidden lg:inline">Remove link</span>
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Link updates"
                  className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                  value={mode}
                  disabled={busy}
                  onChange={ev => {
                    setMode(ev.target.value);
                    setRetryPublish(false);
                    setNotice(undefined);
                    rendered.current = undefined;
                  }}
                >
                  {e.presentation && (
                    <optgroup label="Presentation">
                      <option value="slides-fixed">Slideshow · fixed</option>
                      <option value="slides-live">Slideshow · live</option>
                    </optgroup>
                  )}
                  <option value="fixed">Fixed version</option>
                  <option value="live">Live · show future saves</option>
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!file || busy}
                  onClick={() =>
                    slideshow ? void publishSlides() : void run(publishImage, 'Link ready.')
                  }
                >
                  {slideshow && retryPublish ? <RotateCw /> : <Link2 />}
                  {busy ? 'Working…' : slideshow && retryPublish ? 'Retry' : 'Create link'}
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
