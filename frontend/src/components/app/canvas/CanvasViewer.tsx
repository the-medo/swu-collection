import { useMemo, useRef, useState } from 'react';
import { Eye, Frame, Scan, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { viewArea, type ViewScope } from '../../../../../shared/canvas/view.ts';
import { stackArea } from '../../../../../shared/canvas/slides.ts';
import { CanvasScene } from './CanvasScene';
import { ViewSurface } from './ViewSurface';
import { CanvasShare } from './CanvasShare';
import type { Editor } from './useEditor';

export function CanvasViewer({ e, id }: { e: Editor; id: string | null }) {
  const [mode, setMode] = useState<'view' | 'share'>();
  const [scope, setScope] = useState<ViewScope>('page');
  const scene = useRef<SVGSVGElement>(null);
  const area = useMemo(
    () => (scope === 'page' ? viewArea(e.page, 'page') : stackArea(e.pages)),
    [scope, e.page, e.pages],
  );
  function open(next: 'view' | 'share') {
    setScope('page');
    setMode(next);
  }
  const artwork = (
    <CanvasScene
      ref={scene}
      page={scope === 'page' ? e.page : e.pages[0]}
      slides={scope === 'everything' ? e.pages : undefined}
      title={e.draft.title}
      images={e.draft.document.images}
      catalog={e.catalog}
      area={area}
      thumbnail
    />
  );
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        title="View canvas"
        aria-label="View canvas"
        onClick={() => open('view')}
      >
        <Eye />
        <span className="hidden xl:inline">View</span>
      </Button>
      <Button
        size="xs"
        variant="ghost"
        title="Share canvas"
        aria-label="Share canvas"
        onClick={() => open('share')}
      >
        <Share2 />
        <span className="hidden xl:inline">Share</span>
      </Button>
      <Dialog
        open={!!mode}
        onOpenChange={value => {
          if (!value) setMode(undefined);
        }}
      >
        <DialogContent
          className={
            workspaceTheme +
            ' amp-block flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-none p-0'
          }
        >
          <DialogTitle className="sr-only">View canvas</DialogTitle>
          <DialogDescription className="sr-only">
            View the page or all objects. Drag to pan, scroll or pinch to zoom.
          </DialogDescription>
          <div className="flex h-15 shrink-0 items-center justify-between gap-1 border-b bg-card pl-2 pr-14 sm:pl-5">
            <span className="hidden flex-1 truncate font-semibold sm:block">{e.draft.title}</span>
            <div
              className="flex gap-0.5 rounded-xl border bg-muted p-1"
              role="group"
              aria-label="Visible area"
            >
              {(['page', 'everything'] as const).map(s => (
                <Button
                  key={s}
                  size="xs"
                  variant="ghost"
                  className="rounded-lg text-xs aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
                  aria-pressed={s === scope}
                  onClick={() => setScope(s)}
                >
                  {s === 'page' ? (
                    <>
                      <Frame />
                      Page{e.pages.length > 1 ? ' ' + (e.index + 1) : ''}
                    </>
                  ) : (
                    <>
                      <Scan />
                      Everything
                    </>
                  )}
                </Button>
              ))}
            </div>
            <div className="flex flex-1 justify-end">
              <Button
                size="sm"
                aria-pressed={mode === 'share'}
                title="Share"
                aria-label="Share"
                variant={mode === 'share' ? 'secondary' : 'default'}
                onClick={() => setMode(mode === 'share' ? 'view' : 'share')}
              >
                <Share2 />
                <span className="hidden sm:inline">Share</span>
              </Button>
            </div>
          </div>
          {mode === 'share' ? (
            <CanvasShare
              key={'share-' + scope + '-' + e.page.id}
              e={e}
              id={id}
              scope={scope}
              area={area}
              scene={scene}
            >
              {artwork}
            </CanvasShare>
          ) : (
            <ViewSurface key={scope} ratio={area.width / area.height}>
              {artwork}
            </ViewSurface>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
