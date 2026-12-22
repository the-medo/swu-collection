import { useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from '@tanstack/react-store';
import { Link } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import {
  ArrowLeft,
  CheckCheck,
  Copy,
  Hand,
  LoaderCircle,
  Maximize,
  Minus,
  MousePointer2,
  PanelLeftOpen,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Undo2,
} from 'lucide-react';
import { useCanvas } from '@/api/canvases';
import { useUser } from '@/hooks/useUser';
import { useIsMobile } from '@/hooks/use-mobile';
import { toast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { expandGroups } from '../../../../../shared/canvas/geometry.ts';
import { fitCamera, zoomCamera } from './useTouchNavigation';
import type { CanvasRecord } from '../../../../../shared/types/canvas.ts';
import type { EditorDocument } from './editorStore';
import { useEditor, type Editor } from './useEditor';
import { CanvasSidebar } from './CanvasSidebar';
import { CanvasStage } from './CanvasStage';
import { PublishStatus } from './PublishStatus';
import { CanvasViewer } from './CanvasViewer';
import { Slideshow } from './Slideshow';
import { SelectionBar } from './SelectionBar';
import { WorkspaceMenu } from './WorkspaceMenu';
import { ContentTools } from './ContentTools';
import { Action } from './Action';
import { CanvasHistory } from './CanvasHistory';

function ZoomPercentage({ editor }: { editor: Editor['editor'] }) {
  const percent = useStore(editor.store, s => Math.round(s.camera.zoom * 100));
  return (
    <button className="min-w-11 text-xs tabular-nums" onClick={() => editor.setCamera(fitCamera)}>
      {percent}%
    </button>
  );
}

export function CanvasEditorPage({ id }: { id: string }) {
  const query = useCanvas(id);
  const user = useUser();
  if (query.isPending)
    return (
      <div role="status" className="p-12 text-center">
        Opening canvas…
      </div>
    );
  if (!query.data)
    return (
      <div role="alert" className="flex flex-col items-center gap-4 p-12">
        <span>{query.error?.message}</span>
        <Button onClick={() => void query.refetch()}>Retry</Button>
        <Link to="/canvas">All canvases</Link>
      </div>
    );
  return (
    <EditorWorkspace
      key={user?.id + id}
      record={query.data}
      reload={async () => (await query.refetch({ throwOnError: true })).data}
    />
  );
}

export function EditorWorkspace({
  record,
  reload,
}: {
  record: EditorDocument;
  reload?: () => Promise<CanvasRecord | undefined>;
}) {
  const user = useUser();
  const e = useEditor(record, !!user);
  const preview = record.id === null;
  const { state, editor } = e;
  const { setCamera } = editor;
  const [collapsed, setCollapsed] = useState(false);
  const mobile = useIsMobile();
  const compactAdd = mobile || e.workspace.content === 'menu';
  const stageRef = useRef<HTMLDivElement>(null);
  function savePreview() {
    if (e.copying) return;
    e.saveCopy(canvasId =>
      toast({
        title: 'Copy saved. Your newer edits are still temporary.',
        description: (
          <Link
            className="underline"
            to="/canvas/$canvasId"
            params={{ canvasId }}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open saved copy
          </Link>
        ),
      }),
    );
  }
  function fit() {
    setCamera(fitCamera);
  }
  function zoomBy(factor: number) {
    setCamera(current => zoomCamera(current, factor));
  }
  function keyboard(ev: KeyboardEvent) {
    if (
      ev.defaultPrevented ||
      ev.nativeEvent.isComposing ||
      (ev.target as Element).closest(
        'input,textarea,select,[contenteditable=true],[role=dialog],[role=listbox],[role=menu]',
      )
    )
      return;
    const mod = ev.ctrlKey || ev.metaKey,
      key = ev.key.toLowerCase(),
      step = ev.shiftKey ? 10 : 1;
    if (mod && key === 'a') e.selectAll();
    else if (mod && key === 'c' && e.selected.length && !window.getSelection()?.toString())
      void e.copy();
    else if (mod && key === 'v') void e.paste();
    else if (mod && key === 'z') e.history(ev.shiftKey);
    else if (mod && key === 'y') e.history(true);
    else if (key === 'pagedown' || key === 'pageup')
      e.goToSlide(e.index + (key === 'pagedown' ? 1 : -1));
    else if (mod && key === 'd' && e.selected.length) e.duplicate();
    else if (mod && key === 's') {
      if (preview)
        toast({
          title: user ? 'Choose Save a copy to keep your edits.' : 'Preview edits are temporary.',
        });
      else void e.flush();
    } else if (mod && key === 'g' && !e.locked) e.toggleGroup();
    else if (key === 'escape') {
      const parents = e.single ? expandGroups(e.page, e.selected) : [];
      e.select(parents.length > 1 ? parents : []);
      e.setTool('select');
      e.setMulti(false);
    } else if (ev.target !== stageRef.current) return;
    else if (mod || ev.altKey) return;
    else if (key === 'l' && !ev.repeat) e.toggleLock();
    else if (key === 's' && !ev.repeat) e.configure({ snapping: !e.workspace.snapping });
    else if (key === 'v') e.setTool('select');
    else if (key === 'h') e.setTool('pan');
    else if (key === 'a') e.setTool('arrow');
    else if (key === 'r') e.setTool('highlight');
    else if (key === 't' && !ev.repeat) e.addShape('text');
    else if (key === 'n' && !ev.repeat) e.addShape('note');
    else if (key === '0') fit();
    else if (e.locked) return;
    else if (key === 'delete' || key === 'backspace') e.remove();
    else if (key === 'arrowleft') e.nudge(-step, 0);
    else if (key === 'arrowright') e.nudge(step, 0);
    else if (key === 'arrowup') e.nudge(0, -step);
    else if (key === 'arrowdown') e.nudge(0, step);
    else if (key === 'enter' && e.group) e.select([e.group.members[0]]);
    else if (key === 'enter' && e.single && 'text' in e.single) e.setEditing(e.single.id);
    else return;
    ev.preventDefault();
  }
  return (
    <div
      className={workspaceTheme + ' amp-block flex h-full min-h-0 min-w-0 flex-1'}
      onKeyDown={keyboard}
      onBlur={editor.endMerge}
    >
      <Helmet>
        <title>{preview ? 'Canvas preview · SWUBase' : 'Canvas editor · SWUBase'}</title>
      </Helmet>
      {mobile ? (
        <Sheet open={e.drawer} onOpenChange={e.setDrawer}>
          <SheetContent
            side="left"
            className={workspaceTheme + ' amp-block w-[min(94vw,320px)] p-0'}
          >
            <SheetTitle className="sr-only">Canvas tools</SheetTitle>
            <SheetDescription className="sr-only">
              Edit the canvas, background and objects
            </SheetDescription>
            <CanvasSidebar e={e} onClose={() => e.setDrawer(false)} />
          </SheetContent>
        </Sheet>
      ) : (
        !collapsed && <CanvasSidebar e={e} onClose={() => setCollapsed(true)} />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-y-1 border-b bg-card px-1 py-1.5 sm:gap-x-1 sm:px-4">
          {(collapsed || mobile) && (
            <Action
              label="Show tools"
              onClick={() => (mobile ? e.setDrawer(true) : setCollapsed(false))}
            >
              <PanelLeftOpen />
            </Action>
          )}
          {preview ? (
            <div className="flex items-center sm:gap-1">
              <span className="rounded-md bg-[var(--workspace-soft)] px-2 py-1 text-xs font-medium text-[var(--workspace-accent)]">
                Preview
              </span>
              <Action
                label="Reset example"
                onClick={() => {
                  e.select([]);
                  e.setTool('select');
                  e.setMulti(false);
                  if (e.dirty) editor.commit(state.saved, []);
                  fit();
                }}
              >
                <RotateCcw />
              </Action>
            </div>
          ) : (
            <Button asChild size="xs" variant="ghost" className="shrink-0">
              <Link to="/canvas" aria-label="All canvases">
                <ArrowLeft />
                <span className="hidden xl:inline">All canvases</span>
              </Link>
            </Button>
          )}
          <div className="mx-1 h-5 w-px shrink-0 bg-border max-sm:hidden" />
          <Action label="Undo" disabled={!state.past.length} onClick={() => e.history()}>
            <Undo2 />
          </Action>
          <Action label="Redo" disabled={!state.future.length} onClick={() => e.history(true)}>
            <Redo2 />
          </Action>
          <div className="mx-1 h-5 w-px shrink-0 bg-border max-sm:hidden" />
          <Action
            label="Select"
            active={e.tool === 'select'}
            onClick={() => {
              e.setTool('select');
              stageRef.current?.focus();
            }}
          >
            <MousePointer2 />
          </Action>
          <Action label="Pan" active={e.tool === 'pan'} onClick={() => e.setTool('pan')}>
            <Hand />
          </Action>
          <Action label="Multi-select" active={e.multi} onClick={() => e.setMulti(!e.multi)}>
            <Copy />
          </Action>
          <Action label="Select all" onClick={e.selectAll}>
            <Scan />
          </Action>
          <CanvasViewer e={e} id={record.id} />
          {compactAdd && !mobile && <ContentTools e={e} menu />}
          <div className="ml-auto flex flex-wrap items-center gap-y-1 max-sm:w-full max-sm:justify-between sm:gap-x-1">
            {mobile && <ContentTools e={e} menu />}
            {e.presentation && <Slideshow e={e} />}
            <WorkspaceMenu e={e} />
            {record.id && <CanvasHistory e={e} id={record.id} />}
            {e.sharing.active.data?.liveRevision != null &&
              (e.sharing.waitingForCards ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={e.fetchingCards}
                  onClick={() => void e.reloadCards()}
                >
                  {e.fetchingCards ? 'Waiting for cards…' : 'Retry loading cards'}
                </Button>
              ) : e.sharing.progress ? (
                <div className="w-60 max-w-full">
                  <PublishStatus progress={e.sharing.progress} cancel={e.sharing.cancel} />
                </div>
              ) : e.sharing.failed ? (
                <Button size="xs" variant="outline" onClick={e.sharing.retry}>
                  Retry live update
                </Button>
              ) : (
                <span
                  role="status"
                  className="rounded-md bg-[var(--workspace-soft)] px-2 py-1 text-xs text-[var(--workspace-accent)]"
                >
                  {e.sharing.pending
                    ? 'Updating link…'
                    : e.sharing.active.data.scope === 'everything'
                      ? 'Live · Everything'
                      : e.sharing.active.data.scope === 'presentation' && e.presentation
                        ? 'Live · Slideshow'
                        : e.livePageNumber
                          ? 'Live · Page ' + e.livePageNumber
                          : 'Removing link…'}
                </span>
              ))}
            {preview ? (
              user ? (
                <Button
                  size="xs"
                  aria-live="polite"
                  aria-disabled={e.copying}
                  disabled={!e.draft.title.trim()}
                  onClick={savePreview}
                >
                  {e.copyPaused ? 'Waiting for connection…' : e.copying ? 'Saving…' : 'Save a copy'}
                </Button>
              ) : (
                <span className="px-1 text-center text-xs text-muted-foreground max-sm:w-20">
                  Edits are temporary
                </span>
              )
            ) : (
              <button
                className="ml-auto flex shrink-0 items-center gap-1.5 px-2 text-xs text-muted-foreground"
                aria-live="polite"
                disabled={!e.dirty || !!state.error}
                onClick={() => void e.flush()}
              >
                {state.saving ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  !e.dirty && <CheckCheck className="size-4 text-[var(--workspace-accent)]" />
                )}
                {state.error ? 'Unsaved' : state.saving ? 'Saving…' : e.dirty ? 'Save' : 'Saved'}
              </button>
            )}
            <div className="mx-1 h-5 w-px shrink-0 bg-border max-sm:hidden" />
            <div className="flex items-center sm:gap-1">
              <Action label="Zoom out" onClick={() => zoomBy(0.8)}>
                <Minus />
              </Action>
              <ZoomPercentage editor={editor} />
              <Action label="Zoom in" onClick={() => zoomBy(1.25)}>
                <Plus />
              </Action>
              <Action label="Fit to window" onClick={fit}>
                <Maximize />
              </Action>
            </div>
          </div>
        </div>
        {!compactAdd && <ContentTools e={e} />}
        {state.error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 border-b bg-amber-100 px-3 py-2 text-sm text-amber-950"
          >
            {state.error}
            {state.conflict ? (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  className="text-foreground"
                  onClick={() => e.saveCopy()}
                  disabled={e.copying}
                >
                  Save as copy
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={e.copying}
                  onClick={async () => {
                    if (window.confirm('Discard local changes and reload the latest version?')) {
                      try {
                        const latest = await reload?.();
                        if (latest && editor.store.state.draft === e.draft) {
                          editor.reset(latest);
                          e.setEditing(undefined);
                        }
                      } catch (error) {
                        toast({ title: (error as Error).message, variant: 'destructive' });
                      }
                    }
                  }}
                >
                  Reload latest
                </Button>
              </>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => void e.flush()}>
                Retry
              </Button>
            )}
          </div>
        )}
        <CanvasStage e={e} stageRef={stageRef} />
        <SelectionBar e={e} />
      </div>
    </div>
  );
}
