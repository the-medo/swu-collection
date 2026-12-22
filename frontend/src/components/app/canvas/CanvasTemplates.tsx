import { useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { LayoutTemplate } from 'lucide-react';
import { useCanvasActions } from '@/api/canvases';
import { useCardList } from '@/api/lists/useCardList';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogContent,
  DialogTrigger,
} from '@/components/ui/dialog';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { templates, templateDraft, type Template } from '../../../../../shared/canvas/templates.ts';
import { CanvasScene } from './CanvasScene';

function Choices() {
  const { create } = useCanvasActions();
  const catalog = useCardList();
  const navigate = useNavigate();
  const choices = useMemo(
    () =>
      catalog.data &&
      (Object.keys(templates) as Template[]).map(key => ({
        key,
        draft: templateDraft(key, catalog.data!.cards),
      })),
    [catalog.data],
  );
  if (!catalog.data || !choices) return <p>{catalog.error?.message ?? 'Loading templates…'}</p>;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {choices.map(({ key, draft }) => (
          <button
            key={key}
            type="button"
            disabled={create.isPending}
            aria-label={templates[key]}
            className="overflow-hidden rounded-xl border text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() =>
              create.mutate(
                { draft },
                {
                  onSuccess: canvas =>
                    void navigate({ to: '/canvas/$canvasId', params: { canvasId: canvas.id } }),
                },
              )
            }
          >
            <div className="aspect-video">
              <CanvasScene
                page={draft.document.pages[0]}
                catalog={catalog.data!.cards}
                title={draft.title}
                thumbnail
              />
            </div>
            <div className="flex items-center justify-between p-3 text-sm font-medium">
              {templates[key]}
              {draft.document.pages.length > 1 && (
                <span className="text-xs text-muted-foreground">2 slides</span>
              )}
            </div>
          </button>
        ))}
      </div>
      {create.error && <p role="alert">{create.error.message}</p>}
    </>
  );
}

export function CanvasTemplates() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="rounded-xl">
          <LayoutTemplate />
          Templates
        </Button>
      </DialogTrigger>
      <DialogContent className={workspaceTheme + ' amp-block max-w-3xl'}>
        <DialogHeader>
          <DialogTitle>Start with a template</DialogTitle>
          <DialogDescription>
            Choose an editable example to create a private canvas. For your own cards, use From
            deck.
          </DialogDescription>
        </DialogHeader>
        <Choices />
      </DialogContent>
    </Dialog>
  );
}
