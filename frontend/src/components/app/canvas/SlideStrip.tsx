import { memo, useLayoutEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, CopyPlus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Action } from './Action';
import { CanvasScene } from './CanvasScene';
import type { Editor } from './useEditor';
import { canvasSlideLimit } from '../../../../../shared/types/canvas.ts';

const Thumbnail = memo(CanvasScene);

export function SlideStrip({ e }: { e: Editor }) {
  const { pages, index } = e;
  const strip = useRef<HTMLDivElement>(null);
  const full = pages.length >= canvasSlideLimit;
  useLayoutEffect(() => {
    const track = strip.current;
    const slide = track?.children[index] as HTMLElement | undefined;
    if (track && slide)
      track.scrollLeft = slide.offsetLeft + (slide.offsetWidth - track.clientWidth) / 2;
  }, [index, pages.length]);
  return (
    <>
      {pages.length > 1 && (
        <div
          ref={strip}
          className="relative flex gap-2 overflow-x-auto overscroll-contain pb-1"
          role="group"
          aria-label="Slides"
        >
          {pages.map((page, i) => (
            <button
              type="button"
              key={page.id}
              aria-label={`Go to slide ${i + 1}`}
              aria-current={index === i ? 'page' : undefined}
              onClick={() => e.goToSlide(i)}
              className="relative w-28 shrink-0 rounded-lg border-2 border-transparent p-0.5 aria-[current=page]:border-primary hover:bg-muted"
            >
              <div className="pointer-events-none aspect-video overflow-hidden rounded" aria-hidden>
                <Thumbnail
                  thumbnail
                  page={page}
                  images={e.draft.document.images}
                  title={e.draft.title}
                  catalog={e.catalog}
                />
              </div>
              <span className="absolute bottom-1 left-1 min-w-5 rounded bg-black/80 px-1 text-[11px] font-semibold text-white">
                {i + 1}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-1">
        <Button
          variant="outline"
          className="grow text-xs"
          size="xs"
          onClick={() => e.addSlide()}
          disabled={full}
        >
          <Plus />
          Add slide
        </Button>
        <Action label="Duplicate slide" disabled={full} onClick={() => e.addSlide(true)}>
          <CopyPlus />
        </Action>
        {pages.length > 1 && (
          <>
            <Action label="Move slide up" disabled={!index} onClick={() => e.moveSlide(-1)}>
              <ArrowUp />
            </Action>
            <Action
              label="Move slide down"
              disabled={index === pages.length - 1}
              onClick={() => e.moveSlide(1)}
            >
              <ArrowDown />
            </Action>
            <Action
              label="Delete slide"
              className="hover:text-destructive"
              onClick={() => e.deleteSlide()}
            >
              <Trash2 />
            </Action>
          </>
        )}
      </div>
    </>
  );
}
