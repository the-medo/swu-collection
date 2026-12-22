import { CanvasTemplates } from './CanvasTemplates';
import { useState, useEffect, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import {
  Copy,
  Ellipsis,
  Frame,
  LockKeyhole,
  Trash2,
  Search,
  Presentation,
  Radio,
  Link2,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';
import { workspaceStyles } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { useCanvases, useCanvasActions } from '@/api/canvases';
import { useCardList } from '@/api/lists/useCardList';
import { toast } from '@/hooks/use-toast';
import type { CanvasFilters, CanvasTile } from '../../../../../shared/types/canvas.ts';
import { NewCanvasButton } from './NewCanvasButton';
import { CanvasImport } from './CanvasImport';
import { CanvasScene } from './CanvasScene';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';

function Thumbnail({ tile, catalog }: { tile: CanvasTile; catalog: CardList }) {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={frame}
      className="grid aspect-video place-items-center overflow-hidden bg-neutral-900"
    >
      {tile.preview ? (
        visible && (
          <CanvasScene
            page={tile.preview}
            images={tile.images}
            title={tile.title}
            catalog={catalog}
            thumbnail
          />
        )
      ) : (
        <span className="text-sm text-neutral-300">Preview unavailable</span>
      )}
    </div>
  );
}

export function CanvasGallery() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [type, setType] = useState<CanvasFilters['type']>();
  const [sharing, setSharing] = useState<CanvasFilters['sharing']>();
  const filtered = !!(search || type || sharing);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);
  function clear() {
    setText('');
    setSearch('');
    setType(undefined);
    setSharing(undefined);
  }
  const gallery = useCanvases({ search: search || undefined, type, sharing }),
    { duplicate, remove } = useCanvasActions();
  const { data: catalog } = useCardList();
  const tiles = gallery.data?.pages.flatMap(p => p.items) ?? [];
  const [deleting, setDeleting] = useState<CanvasTile>();
  const showError = (error: Error) =>
    toast({ title: 'Canvas', description: error.message, variant: 'destructive' });
  return (
    <section
      className={
        workspaceStyles.theme +
        ' amp-block mx-auto w-full max-w-[1500px] px-3 py-6 sm:px-7 lg:py-10'
      }
    >
      <Helmet>
        <title>Canvas · SWUBase</title>
      </Helmet>
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-6">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <LockKeyhole className="size-3.5" />
            Private workspace
          </div>
          <h1 className="m-0! border-0! p-0! text-4xl! font-semibold! tracking-tight!">Canvas</h1>
        </div>
        <div className="grid w-full grid-cols-2 items-center gap-2 max-sm:[&>*]:px-1 max-sm:[&>*]:text-xs max-sm:[&>*:last-child]:col-span-2 sm:flex sm:w-auto sm:flex-wrap">
          <Button asChild variant="outline" className="rounded-xl">
            <Link to="/canvas/preview">Try example</Link>
          </Button>
          <CanvasTemplates />
          <CanvasImport kind="deck" />
          <CanvasImport kind="pool" />
          <NewCanvasButton />
        </div>
      </header>
      <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:items-center">
        <div className="relative col-span-2 sm:mr-auto sm:w-80">
          <Input
            icon={Search}
            type="search"
            aria-label="Search canvases"
            placeholder="Search by title"
            value={text}
            maxLength={140}
            onChange={event => setText(event.target.value)}
          />
        </div>
        <select
          aria-label="Filter by type"
          className="h-9 rounded-lg border bg-card px-2 text-sm"
          value={type ?? ''}
          onChange={event => setType((event.target.value || undefined) as CanvasFilters['type'])}
        >
          <option value="">All types</option>
          <option value="classic">Canvas</option>
          <option value="presentation">Presentation</option>
        </select>
        <select
          aria-label="Filter by sharing"
          className="h-9 rounded-lg border bg-card px-2 text-sm"
          value={sharing ?? ''}
          onChange={event =>
            setSharing((event.target.value || undefined) as CanvasFilters['sharing'])
          }
        >
          <option value="">All sharing</option>
          <option value="private">Private</option>
          <option value="fixed">Fixed link</option>
          <option value="live">Live link</option>
        </select>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clear}>
            Clear filters
          </Button>
        )}
      </div>
      {gallery.isPending && (
        <div role="status" className="py-12 text-center">
          Loading canvases…
        </div>
      )}
      {gallery.isError && (
        <div role="alert" className="py-8">
          {gallery.error.message}{' '}
          <Button variant="outline" onClick={() => void gallery.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {gallery.isSuccess && !tiles.length && filtered && (
        <div role="status" className="py-16 text-center text-sm text-muted-foreground">
          No canvases match your filters.
        </div>
      )}
      {gallery.isSuccess && !tiles.length && !filtered && (
        <div className="mt-8 flex min-h-96 flex-col items-center justify-center rounded-2xl border border-dashed bg-[var(--workspace-soft)] p-6 text-center">
          <div
            className="relative mb-7 flex h-28 items-end justify-center text-[var(--workspace-accent)]"
            aria-hidden="true"
          >
            {[-18, 0, 18].map(angle => (
              <div
                key={angle}
                className="absolute grid h-24 w-[70px] origin-bottom place-items-center rounded-lg border-2 border-current bg-card shadow-sm"
                style={{
                  transform: `translateX(${angle * 1.6}px) rotate(${angle}deg)`,
                  zIndex: angle === 0 ? 1 : 0,
                }}
              >
                <Frame />
              </div>
            ))}
          </div>
          <h2 className={workspaceStyles.title}>Create your first canvas</h2>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">
            Lay out an opening hand, highlight a combo or sketch a sideboard plan.
          </p>
        </div>
      )}
      <div className="mt-7 grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {tiles.map(tile => (
          <article
            key={tile.id}
            className="relative overflow-hidden rounded-2xl border bg-card shadow-sm transition hover:border-[var(--workspace-accent)]"
            style={{ contentVisibility: 'auto', containIntrinsicSize: '280px' }}
          >
            <Link
              to="/canvas/$canvasId"
              params={{ canvasId: tile.id }}
              className="block rounded-2xl focus-visible:outline-offset-[-3px]"
              aria-label={'Open ' + tile.title}
            >
              <Thumbnail tile={tile} catalog={catalog?.cards ?? {}} />
              {tile.sharing !== 'private' && (
                <span className="absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-black/80 px-2.5 py-1 text-xs font-medium text-white shadow-sm">
                  {tile.sharing === 'live' ? (
                    <>
                      <Radio className="size-3.5 text-emerald-300" />
                      Live link
                    </>
                  ) : (
                    <>
                      <Link2 className="size-3.5" />
                      Fixed link
                    </>
                  )}
                </span>
              )}
              <div className="p-4 pr-14">
                <div className="truncate font-semibold">{tile.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {tile.presentation ? (
                    <>
                      <Presentation className="size-3.5" /> Presentation
                    </>
                  ) : (
                    <>
                      <Frame className="size-3.5" /> Canvas
                    </>
                  )}{' '}
                  · Edited{' '}
                  {new Date(tile.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                </div>
              </div>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="iconMedium"
                  className="absolute right-3 bottom-5"
                  aria-label={'Options for ' + tile.title}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={duplicate.isPending}
                  onSelect={() => duplicate.mutate(tile, { onError: showError })}
                >
                  <Copy />
                  Duplicate
                </DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(tile)}>
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </article>
        ))}
      </div>
      {gallery.hasNextPage && (
        <Button
          className="mx-auto mt-6 flex"
          variant="outline"
          disabled={gallery.isFetching}
          onClick={() => void gallery.fetchNextPage()}
        >
          Load more
        </Button>
      )}
      <AlertDialog
        open={!!deleting}
        onOpenChange={open => {
          if (!open) setDeleting(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete canvas?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleting?.title}” and its contents will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground"
              onClick={() => deleting && remove.mutate(deleting, { onError: showError })}
            >
              Delete canvas
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
