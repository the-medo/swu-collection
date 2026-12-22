import type { useCanvasFileUsage } from '@/api/user-files/useCanvasFileUsage';
import { Button } from '@/components/ui/button';

export function CanvasFileWarning({ usage }: { usage: ReturnType<typeof useCanvasFileUsage> }) {
  if (usage.isFetching)
    return (
      <p role="status" className="text-sm">
        Checking affected canvases…
      </p>
    );
  if (usage.isError)
    return (
      <div role="alert" className="text-sm text-destructive">
        Could not check affected canvases.{' '}
        <Button variant="outline" onClick={() => void usage.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!usage.data?.count) return null;
  const { count, slides, titles } = usage.data;
  return (
    <div
      role="alert"
      className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground"
    >
      <p className="font-medium">
        Used by {count} {count === 1 ? 'canvas' : 'canvases'}
      </p>
      <p className="line-clamp-3 break-words">
        {titles.join(' · ')}
        {count > titles.length && ` and ${count - titles.length} more`}
      </p>
      <p>
        Deleting this file clears the background image from{' '}
        {slides === 1 ? 'one page' : `${slides} pages`}. Other content stays in place. Previously
        shared images may still show it.
      </p>
    </div>
  );
}
