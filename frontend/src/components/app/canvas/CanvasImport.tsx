import { templates, templateDraft, type Template } from '../../../../../shared/canvas/templates.ts';
import { useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, PanelsTopLeft, Layers, Library } from 'lucide-react';
import { useCanvasActions } from '@/api/canvases';
import { useCanvasSource, type SourceKind } from '@/api/canvases/useCanvasSource';
import { useCardList } from '@/api/lists/useCardList';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useUser } from '@/hooks/useUser';
import { cn } from '@/lib/utils';
import {
  canvasFromSections,
  rememberSource,
  canvasSections,
  type Section,
} from '../../../../../shared/canvas/import.ts';
import { CanvasImportOptions } from './CanvasImportOptions';
import { readOptions, rememberOptions, type ImportSettings } from './importSettings';
import { CanvasScene } from './CanvasScene';
import { DeckPicker, PoolPicker } from './CanvasSourcePicker';

type Option = NonNullable<Section['optional']>;
const optionLabels: Record<Option, string> = {
  sideboard: 'Sideboard',
  maybeboard: 'Maybeboard',
  unused: 'All unused cards',
  trash: 'All trashed cards',
};
const total = (section: Section) => section.entries.reduce((n, entry) => n + entry.amount, 0);

function Preview({
  kind,
  id,
  back,
  create,
}: {
  kind: SourceKind;
  id: string;
  back?: () => void;
  create: ReturnType<typeof useCanvasActions>['create'];
}) {
  const navigate = useNavigate();
  const source = useCanvasSource(kind, id);
  const catalog = useCardList();
  const sourceKind = source.data?.kind;
  const defaults = useMemo(() => sourceKind && readOptions(sourceKind), [sourceKind]);
  const [custom, setCustom] = useState<ImportSettings>();
  const options = custom ?? defaults;
  const [template, setTemplate] = useState<Template | ''>('');
  const [slide, setSlide] = useState(0);
  const [include, setInclude] = useState<Record<Option, boolean>>({
    sideboard: true,
    maybeboard: false,
    unused: true,
    trash: false,
  });
  const result = useMemo(() => {
    if (!source.data || !catalog.data || !options) return;
    const sections = canvasSections(source.data, catalog.data.cards, options.group);
    const chosen = sections.filter(s => !s.optional || include[s.optional]);
    try {
      if (template && source.data.kind === 'deck')
        return {
          sections,
          draft: templateDraft(template, catalog.data.cards, source.data),
          count: undefined,
        };
      const draft = canvasFromSections(source.data.title, chosen, catalog.data.cards, options);
      rememberSource(draft.document.pages[0], {
        ...options,
        kind,
        id,
        include: (Object.keys(include) as Option[]).filter(key => include[key]),
      });
      return { sections, draft, count: chosen.reduce((n, section) => n + total(section), 0) };
    } catch (error) {
      return { sections, error: (error as Error).message };
    }
  }, [source.data, catalog.data, options, include, template, kind, id]);

  const draft = result?.draft;
  const busy = create.isPending;
  const failure = source.error || catalog.error;
  return (
    <>
      {failure ? (
        <div role="alert" className="text-sm">
          {failure.message}
          <Button variant="link" onClick={() => void (source.error ? source : catalog).refetch()}>
            Retry
          </Button>
        </div>
      ) : !result || !options || !sourceKind ? (
        <div role="status">Loading cards…</div>
      ) : (
        <>
          {draft && catalog.data && (
            <div className="pointer-events-none aspect-video min-w-0 overflow-hidden rounded-xl border bg-neutral-900">
              <CanvasScene
                page={draft.document.pages[slide]}
                catalog={catalog.data.cards}
                title={draft.title}
                thumbnail
              />
            </div>
          )}
          {result.error && (
            <div role="alert" className="text-sm">
              {result.error}
            </div>
          )}
          {sourceKind === 'deck' && (
            <label className="flex items-center justify-between gap-2 text-sm">
              Template
              <select
                className="h-9 min-w-0 rounded-lg border bg-background px-2"
                value={template}
                disabled={busy}
                onChange={ev => {
                  setTemplate(ev.target.value as Template | '');
                  setSlide(0);
                }}
              >
                <option value="">Custom layout</option>
                {Object.entries(templates).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {template && draft && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              {template === 'breakdown'
                ? 'Main deck by type, plus sideboard.'
                : 'Sample selection from this deck. Edit the cards and notes after creating.'}
              {template === 'hand' && (
                <Button variant="outline" size="sm" onClick={() => setSlide(1 - slide)}>
                  {slide ? 'Show hand' : 'Show answer'}
                </Button>
              )}
            </div>
          )}
          {!template && (
            <>
              <CanvasImportOptions
                kind={sourceKind}
                value={options}
                change={setCustom}
                disabled={busy}
              />
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <label className="flex cursor-pointer items-center gap-2 py-1">
                  <Checkbox
                    disabled={busy}
                    checked={options.totals}
                    onCheckedChange={v => setCustom({ ...options, totals: v === true })}
                  />
                  Group totals
                </label>
                {result.sections.map(s => {
                  const option = s.optional;
                  return (
                    option && (
                      <label key={option} className="flex cursor-pointer items-center gap-2 py-1">
                        <Checkbox
                          disabled={busy}
                          checked={include[option]}
                          onCheckedChange={v =>
                            setInclude(current => ({ ...current, [option]: v === true }))
                          }
                        />
                        {optionLabels[option]} ({total(s)})
                      </label>
                    )
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
      {create.isError && (
        <div role="alert" className="text-sm text-destructive">
          {create.error.message}
        </div>
      )}
      <DialogFooter className="flex-row items-center justify-between border-t pt-4 sm:justify-between">
        {back ? (
          <Button variant="ghost" disabled={busy} onClick={back}>
            <ArrowLeft /> Back
          </Button>
        ) : (
          <DialogClose asChild>
            <Button disabled={busy} variant="ghost">
              Cancel
            </Button>
          </DialogClose>
        )}
        <div className="flex items-center gap-3">
          {result?.count && (
            <span className="hidden text-sm text-muted-foreground sm:inline">
              {result.count} {result.count === 1 ? 'card' : 'cards'}
            </span>
          )}
          <Button
            className="rounded-xl"
            disabled={!draft || busy || !!failure}
            onClick={() =>
              draft &&
              create.mutate(
                { draft },
                {
                  onSuccess: canvas => {
                    if (!template && sourceKind && options) rememberOptions(sourceKind, options);
                    void navigate({ to: '/canvas/$canvasId', params: { canvasId: canvas.id } });
                  },
                },
              )
            }
          >
            <PanelsTopLeft />
            {busy ? 'Creating…' : 'Create canvas'}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

export function CanvasImport({
  kind,
  id,
  compact = false,
}: {
  kind: SourceKind;
  id?: string;
  compact?: boolean;
}) {
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const { create } = useCanvasActions();
  if (!user) return null;
  const label = kind === 'deck' ? 'deck' : 'card pool';
  const Icon = id ? PanelsTopLeft : kind === 'deck' ? Layers : Library;
  const selected = id ?? picked;
  const Picker = kind === 'deck' ? DeckPicker : PoolPicker;
  const reset = () => {
    setPicked(undefined);
    create.reset();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (create.isPending) return;
        if (next) reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size={compact ? 'sm' : 'default'}
          title={'Create canvas from ' + label}
          className={cn(!id && 'rounded-xl', compact && 'max-sm:px-2')}
        >
          <Icon />
          <span className={compact && kind === 'deck' ? 'max-sm:sr-only' : undefined}>
            {id ? 'Create canvas' : 'From ' + label}
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent
        className={cn(
          workspaceTheme,
          'amp-block max-w-xl grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:p-6',
        )}
        onKeyDown={event => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Canvas from {label}</DialogTitle>
          <DialogDescription>
            {selected
              ? 'Create a private copy. Your edits here won’t change the original ' + label + '.'
              : 'Choose a ' + label + ' to preview on your canvas.'}
          </DialogDescription>
        </DialogHeader>
        {selected ? (
          <Preview kind={kind} id={selected} back={id ? undefined : reset} create={create} />
        ) : (
          <Picker userId={user.id} select={setPicked} />
        )}
      </DialogContent>
    </Dialog>
  );
}
