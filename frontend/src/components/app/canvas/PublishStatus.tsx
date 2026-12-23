import { LoaderCircle, X } from 'lucide-react';
import type { PublishProgress } from '@/api/canvases/sharing';
import { Button } from '@/components/ui/button';

function describe(progress: PublishProgress) {
  switch (progress.phase) {
    case 'saving':
      return 'Saving changes…';
    case 'rendering':
      return `Rendering slide ${progress.slide} of ${progress.total}`;
    case 'uploading':
      return `Uploading slides · ${progress.percent}%`;
    case 'processing':
      return 'Processing slides…';
    case 'cancelling':
      return 'Cancelling…';
  }
}

export function PublishStatus({
  progress,
  cancel,
}: {
  progress: PublishProgress;
  cancel: () => void;
}) {
  const label = describe(progress);
  const completed =
    progress.phase === 'rendering'
      ? progress.slide - 1
      : progress.phase === 'uploading'
        ? progress.percent
        : undefined;
  const total = progress.phase === 'rendering' ? progress.total : 100;
  return (
    <div className="flex h-9 min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <span
          role="status"
          aria-atomic="true"
          className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium tabular-nums"
        >
          {completed === undefined && (
            <LoaderCircle
              aria-hidden
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
          )}
          {label}
        </span>
        {completed !== undefined && (
          <div
            role="progressbar"
            aria-label="Publishing slideshow"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={completed}
            aria-valuetext={label}
            className="h-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary motion-safe:transition-[width]"
              style={{ width: `${(completed * 100) / total}%` }}
            />
          </div>
        )}
      </div>
      <Button
        size="xs"
        variant="outline"
        aria-label="Cancel publishing"
        disabled={progress.phase === 'cancelling'}
        onClick={cancel}
      >
        <X aria-hidden /> Cancel
      </Button>
    </div>
  );
}
