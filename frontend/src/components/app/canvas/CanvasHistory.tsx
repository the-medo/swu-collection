import { useState } from 'react';
import { History, ChevronLeft, ChevronRight } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { recoverCanvas, useCanvasActions, useCanvasVersions } from '@/api/canvases';
import { useUser } from '@/hooks/useUser';
import { toast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { copyPage } from '../../../../../shared/canvas/copy.ts';
import { visiblePages } from '../../../../../shared/types/canvas.ts';
import { CanvasScene } from './CanvasScene';
import type { Editor } from './useEditor';
import type { CanvasBackup } from '@/dexie/canvas';

type Version = { revision: number; title: string; savedAt: string; backup?: CanvasBackup };
type Props = { id: string; e: Editor };
function Preview({ e, id, version, close }: Props & { version: Version; close: () => void }) {
  const { revision, backup } = version;
  const [index, setIndex] = useState(0);
  const user = useUser();
  const navigate = useNavigate();
  const { create } = useCanvasActions();
  const preview = useQuery({
    queryKey: ['canvases', user?.id, 'detail', id, 'recover', backup?.session, revision],
    queryFn: () =>
      recoverCanvas(
        id,
        backup
          ? { ...backup.draft, title: backup.draft.title.trim() || 'Untitled canvas' }
          : revision,
      ),
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  });
  const result = preview.data;
  const draft = result?.draft;
  const pages = draft && visiblePages(draft.document);
  const hasChanges = e.dirty || e.state.saving;
  const disabled = hasChanges || !draft || create.isPending;
  const live = e.sharing.active.data?.liveRevision != null;
  const outdated = backup && backup.revision !== e.state.revision;
  const fail = (err: Error) => toast({ title: err.message, variant: 'destructive' });
  async function discard() {
    if (!backup || !window.confirm('Delete this unsaved draft from this browser?')) return;
    try {
      await e.recovery.discard(backup);
      close();
    } catch (err) {
      fail(err as Error);
    }
  }
  function restore() {
    if (!draft || disabled) return;
    if (
      (live || outdated) &&
      !window.confirm(
        'Replace the current version? This saves a new revision.' +
          (live
            ? ' Viewers will see the restored content. Links to removed slides will be revoked.'
            : ''),
      )
    )
      return;
    try {
      e.editor.commit(draft, [], '', draft.document.pages[0].id, true);
      e.recovery.markRestored(backup);
      e.setTool('select');
      e.setEditing(undefined);
      close();
      void e.flush().then(ok => {
        if (ok) toast({ title: backup ? 'Draft restored' : 'Version restored', duration: 2000 });
      });
    } catch (error) {
      fail(error as Error);
    }
  }
  function copy() {
    if (!draft || disabled) return;
    create.mutate(
      {
        draft: {
          title: draft.title.slice(0, 132) + ' (copy)',
          document: { ...draft.document, pages: draft.document.pages.map(copyPage) },
        },
        source: { id, revision },
      },
      {
        onSuccess: async record => {
          if (backup) await e.recovery.discard(backup).catch(fail);
          close();
          void navigate({ to: '/canvas/$canvasId', params: { canvasId: record.id } });
        },
        onError: fail,
      },
    );
  }
  return (
    <div className="min-w-0 space-y-3 text-sm">
      {preview.isPending && <div role="status">Loading preview…</div>}
      {preview.isError && (
        <p role="alert">
          {preview.error.message}{' '}
          <Button size="xs" variant="outline" onClick={() => void preview.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {pages && draft && (
        <>
          <div className="aspect-video overflow-hidden rounded-xl border bg-neutral-900">
            <CanvasScene
              page={pages[index]}
              title={draft.title}
              images={draft.document.images}
              catalog={e.catalog}
              thumbnail
            />
          </div>
          {pages.length > 1 && (
            <div className="flex items-center justify-center gap-3">
              <Button
                variant="outline"
                size="xs"
                aria-label="Previous preview slide"
                disabled={!index}
                onClick={() => setIndex(index - 1)}
              >
                <ChevronLeft />
              </Button>
              Slide {index + 1} of {pages.length}
              <Button
                variant="outline"
                size="xs"
                aria-label="Next preview slide"
                disabled={index === pages.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </>
      )}
      {result?.missingBackgrounds && (
        <p>A deleted background will be replaced by the aspect gradient.</p>
      )}
      {outdated && <p>The canvas has changed since this draft. Save a copy to keep both.</p>}
      {live && <p>Restoring changes what people see on your live link.</p>}
      {hasChanges && <p>Finish saving the current canvas before restoring.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {backup && (
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto text-destructive"
            disabled={create.isPending}
            onClick={() => void discard()}
          >
            Discard draft
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={disabled} onClick={copy}>
          Save a copy
        </Button>
        <Button size="sm" disabled={disabled || !e.sharing.active.isSuccess} onClick={restore}>
          {backup ? 'Restore draft' : 'Restore version'}
        </Button>
      </div>
    </div>
  );
}

export function CanvasHistory({ e, id }: Props) {
  const { backups } = e.recovery;
  const [requested, setRequested] = useState<boolean>();
  const open = requested ?? !!backups.length;
  const [key, setKey] = useState<string>();
  const history = useCanvasVersions(id, open);
  const versions: Version[] = [
    ...backups.map(backup => ({
      backup,
      revision: backup.revision,
      title: backup.draft.title || 'Untitled canvas',
      savedAt: new Date(backup.updatedAt).toISOString(),
    })),
    ...(history.data ?? []),
  ];
  const identify = (v: Version) => v.backup?.session ?? String(v.revision);
  const current = versions.find(v => identify(v) === key) ?? versions[0];
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        setRequested(next);
        setKey(undefined);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="xs" title="Version history" aria-label="Version history">
          <History />
          {backups.length ? <span>Draft</span> : <span className="hidden 2xl:inline">History</span>}
        </Button>
      </DialogTrigger>
      <DialogContent className={workspaceTheme + ' amp-block max-w-4xl gap-4 p-4 sm:p-6'}>
        <DialogHeader>
          <DialogTitle>{backups.length ? 'Unsaved draft found' : 'Version history'}</DialogTitle>
          <DialogDescription>
            {backups.length
              ? 'Local drafts stay in this browser for seven days. Choose a draft to recover or keep the saved canvas.'
              : 'Preview the last 25 saves. Restoring adds a new version.'}
          </DialogDescription>
        </DialogHeader>
        {history.isError && (
          <div role="alert">
            Could not load previous saves.{' '}
            <Button variant="outline" size="xs" onClick={() => void history.refetch()}>
              Retry
            </Button>
          </div>
        )}
        {!current ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            {history.isPending
              ? 'Loading versions…'
              : history.isError
                ? ''
                : 'No previous versions yet.'}
          </div>
        ) : (
          <div className="grid min-w-0 gap-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <div
              className="flex max-h-96 gap-1 overflow-auto sm:flex-col"
              aria-label="Saved versions"
            >
              {versions.map(v => (
                <button
                  key={identify(v)}
                  className="w-44 shrink-0 rounded-lg border border-transparent p-2 text-left text-xs hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10 sm:w-full"
                  aria-pressed={current === v}
                  onClick={() => setKey(identify(v))}
                >
                  <span className="block truncate text-sm font-medium">{v.title}</span>
                  <span className="text-muted-foreground">
                    {v.backup ? 'Local draft' : 'v' + v.revision} ·{' '}
                    {new Date(v.savedAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </button>
              ))}
            </div>
            <Preview
              key={identify(current)}
              id={id}
              e={e}
              version={current}
              close={() => setRequested(false)}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
