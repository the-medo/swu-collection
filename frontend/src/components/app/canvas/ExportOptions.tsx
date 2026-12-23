import { useEffect, useRef, useState, type RefObject } from 'react';
import { FileDown, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ViewArea } from '../../../../../shared/canvas/view.ts';
import { canvasImage, downloadImage, outputSize } from './canvasImage';
import { renderSaved } from './renderSaved';
import type { Editor } from './useEditor';

async function presentationPdf(e: Editor, signal: AbortSignal, progress: (status: string) => void) {
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(e.draft.title);
  for (const [i, page] of e.pages.entries()) {
    signal.throwIfAborted();
    progress('Slide ' + (i + 1) + ' of ' + e.pages.length);
    const file = await renderSaved(
      e.draft,
      { scope: 'page', pageId: page.id },
      e.catalog,
      signal,
      'jpeg',
    );
    if (!file) throw Error('Could not render slide ' + (i + 1) + '.');
    const art = await pdf.embedJpg(await file.arrayBuffer());
    pdf.addPage([960, 540]).drawImage(art, { x: 0, y: 0, width: 960, height: 540 });
  }
  return new File([new Uint8Array(await pdf.save())], 'presentation.pdf', {
    type: 'application/pdf',
  });
}

export function ExportOptions({
  e,
  scene,
  area,
  disabled,
}: {
  e: Editor;
  scene: RefObject<SVGSVGElement | null>;
  area: ViewArea;
  disabled: boolean;
}) {
  const [format, setFormat] = useState<'png' | 'webp' | 'pdf'>('png');
  const [width, setWidth] = useState(String(outputSize(area).width));
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController>(undefined);
  const w = Number(width),
    h = Math.max(1, Math.round((w * area.height) / area.width));
  const valid = Number.isInteger(w) && w >= 1 && Math.max(w, h) <= 8192 && w * h <= 16_777_216;
  const pdf = format === 'pdf';
  const busy = !!status;
  useEffect(() => () => active.current?.abort(), []);
  async function save() {
    if (!scene.current) return;
    const controller = (active.current = new AbortController());
    const { signal } = controller;
    setError('');
    setStatus('Preparing…');
    try {
      let file: File;
      if (pdf) file = await presentationPdf(e, signal, setStatus);
      else {
        const image = await canvasImage(scene.current, area, signal, format, {
          width: w,
          height: h,
        });
        if (image.missing.length)
          throw Error('Some artwork is unavailable. Retry the export when it loads.');
        file = image.file;
      }
      signal.throwIfAborted();
      downloadImage(file);
    } catch (err) {
      if (!signal.aborted)
        setError(err instanceof Error ? err.message : 'Could not export the canvas.');
    } finally {
      if (!signal.aborted) setStatus('');
    }
  }
  return (
    <Popover
      onOpenChange={open => {
        if (!open) {
          active.current?.abort();
          setStatus('');
          setError('');
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          disabled={disabled}
          size="sm"
          variant="outline"
          aria-label="Export options"
          title="Export options"
        >
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="amp-block max-h-[var(--radix-popover-content-available-height)] w-[min(320px,92vw)] space-y-3 overflow-y-auto rounded-xl text-sm"
        aria-label="Export options"
      >
        <strong>Export options</strong>
        <div role="group" aria-label="File format" className="flex gap-1 rounded-xl bg-muted p-1">
          {(['png', 'webp', 'pdf'] as const).map(
            f =>
              (f !== 'pdf' || e.presentation) && (
                <Button
                  key={f}
                  size="sm"
                  variant="ghost"
                  className="flex-1 rounded-lg aria-pressed:bg-background aria-pressed:shadow-sm"
                  disabled={busy}
                  aria-pressed={format === f}
                  onClick={() => {
                    setFormat(f);
                    setError('');
                  }}
                >
                  {f === 'webp' ? 'WebP' : f.toUpperCase()}
                </Button>
              ),
          )}
        </div>
        {pdf ? (
          <p className="text-muted-foreground">
            All {e.pages.length} slides · one Full HD image per page. Off-page content stays
            private.
          </p>
        ) : (
          <>
            <label className="flex items-center justify-between gap-2">
              Width
              <input
                aria-label="Export width"
                type="number"
                min={1}
                max={8192}
                className="h-9 w-24 rounded-md border bg-background px-2"
                value={width}
                disabled={busy}
                onChange={ev => {
                  setWidth(ev.target.value);
                  setError('');
                }}
              />
              <span className="text-muted-foreground">× {valid ? h : '–'} px</span>
            </label>
            <div className="flex flex-wrap gap-1">
              {[1280, 1920, 2560, 3840].map(n => (
                <Button
                  size="xs"
                  variant="outline"
                  key={n}
                  disabled={busy}
                  onClick={() => {
                    setWidth(String(n));
                    setError('');
                  }}
                >
                  {n}
                </Button>
              ))}
            </div>
            {!valid && (
              <p role="alert">
                Choose a whole number for width. The limit is 8,192 pixels per side and 16
                megapixels overall.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <Button
          className="w-full"
          disabled={(!pdf && !valid) || busy || disabled}
          onClick={() => void save()}
        >
          <FileDown />
          {status || 'Export ' + (format === 'webp' ? 'WebP' : format.toUpperCase())}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
