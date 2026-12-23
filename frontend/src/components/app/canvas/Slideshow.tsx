import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Pause,
  Play,
  Presentation,
  RotateCcw,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { clamp } from '../../../../../shared/canvas/geometry.ts';
import { CanvasScene } from './CanvasScene';
import { Action } from './Action';
import type { Editor } from './useEditor';

export function Slideshow({ e }: { e: Editor }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="xs" title="Play slideshow" aria-label="Play slideshow">
          <Presentation />
          <span className="hidden xl:inline">Play</span>
        </Button>
      </DialogTrigger>
      {open && (
        <Player
          count={e.pages.length}
          render={current => (
            <CanvasScene
              images={e.draft.document.images}
              key={e.pages[current].id}
              page={e.pages[current]}
              title={e.draft.title}
              catalog={e.catalog}
              thumbnail
            />
          )}
        />
      )}
    </Dialog>
  );
}

export function Player({ count, render }: { count: number; render: (index: number) => ReactNode }) {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [awake, setAwake] = useState(true);
  const container = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const start = useRef<{ x: number; y: number }>(undefined);
  const last = count - 1;
  const current = Math.min(index, last);
  function wake() {
    setAwake(true);
    scheduleHide();
  }
  function scheduleHide() {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), 3000);
  }
  useEffect(() => {
    scheduleHide();
    const update = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener('fullscreenchange', update);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('fullscreenchange', update);
    };
  }, []);
  useEffect(() => {
    if (!auto) return;
    const id = window.setTimeout(() => {
      if (index >= last) setAuto(false);
      else setIndex(index + 1);
    }, 5000);
    return () => window.clearTimeout(id);
  }, [auto, index, last]);
  function go(to: number) {
    wake();
    setAuto(false);
    setIndex(clamp(to, 0, last));
  }
  function toggle() {
    if (!auto && current === last) setIndex(0);
    setAuto(!auto);
    wake();
  }
  return (
    <DialogContent
      ref={container}
      tabIndex={-1}
      onOpenAutoFocus={ev => {
        ev.preventDefault();
        container.current?.focus();
      }}
      className={`amp-block top-0 left-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-none bg-black p-0 text-white outline-none data-[state=open]:animate-none [&>button]:bg-black/70 [&>button]:text-white ${awake ? '' : 'cursor-none [&>button:not(:focus-visible)]:opacity-0 [&>button:not(:focus-visible)]:pointer-events-none'}`}
      onPointerMove={wake}
      onKeyDown={ev => {
        ev.stopPropagation();
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (ev.key === ' ' && ev.target instanceof HTMLButtonElement) return;
        switch (ev.key) {
          case 'ArrowRight':
          case 'ArrowDown':
          case 'PageDown':
          case ' ':
            go(current + 1);
            break;
          case 'ArrowLeft':
          case 'ArrowUp':
          case 'PageUp':
            go(current - 1);
            break;
          case 'Home':
            go(0);
            break;
          case 'End':
            go(last);
            break;
          default:
            wake();
            return;
        }
        ev.preventDefault();
      }}
    >
      <DialogTitle className="sr-only">Slideshow</DialogTitle>
      <DialogDescription className="sr-only">
        Use arrow keys, tap or swipe to change slides. Press Escape to close.
      </DialogDescription>
      <div
        className="grid size-full touch-none place-items-center [container-type:size]"
        onPointerDown={ev => {
          if (!ev.isPrimary || ev.button !== 0) return;
          wake();
          start.current = { x: ev.clientX, y: ev.clientY };
          ev.currentTarget.setPointerCapture(ev.pointerId);
        }}
        onPointerCancel={() => {
          start.current = undefined;
        }}
        onPointerUp={ev => {
          const origin = start.current;
          if (!ev.isPrimary || !origin) return;
          start.current = undefined;
          const dx = ev.clientX - origin.x,
            dy = ev.clientY - origin.y;
          const distance = Math.abs(dx) > Math.abs(dy) ? dx : dy;
          const previous =
            Math.abs(distance) > 35
              ? distance > 0
              : ev.clientX < ev.currentTarget.clientWidth * 0.25;
          go(current + (previous ? -1 : 1));
        }}
      >
        <div
          className="pointer-events-none aspect-video overflow-hidden"
          style={{ width: 'min(100cqw, 177.77778cqh)' }}
        >
          {render(current)}
        </div>
      </div>
      <div
        className={`absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/15 bg-black/80 px-2 py-1 shadow-xl transition-opacity has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 ${awake ? '' : 'pointer-events-none opacity-0'}`}
        onFocus={wake}
      >
        <Action label="Previous slide" disabled={!current} onClick={() => go(current - 1)}>
          <ChevronLeft />
        </Action>
        <span className="min-w-14 text-center text-sm tabular-nums" aria-live="polite">
          {current + 1} / {last + 1}
        </span>
        {current === last ? (
          <Action label="Restart slideshow" onClick={() => go(0)}>
            <RotateCcw />
          </Action>
        ) : (
          <Action label="Next slide" onClick={() => go(current + 1)}>
            <ChevronRight />
          </Action>
        )}
        <span className="mx-1 h-4 w-px bg-white/25" />
        <Action label={auto ? 'Pause slideshow' : 'Autoplay every 5 seconds'} onClick={toggle}>
          {auto ? <Pause /> : <Play />}
        </Action>
        {document.fullscreenEnabled && (
          <Action
            label={fullscreen ? 'Exit full screen' : 'Full screen'}
            onClick={() => {
              const task = fullscreen
                ? document.exitFullscreen()
                : container.current?.requestFullscreen();
              void task?.catch(() => setFullscreen(false));
            }}
          >
            {fullscreen ? <Minimize /> : <Maximize />}
          </Action>
        )}
      </div>
    </DialogContent>
  );
}
