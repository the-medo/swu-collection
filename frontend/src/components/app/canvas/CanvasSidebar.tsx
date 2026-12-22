import { sideboardBalance } from '../../../../../shared/canvas/templates.ts';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Layers,
  Palette,
  PanelLeftClose,
  TextCursorInput,
  GalleryVerticalEnd,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible';
import AspectIcon from '@/components/app/global/icons/AspectIcon';
import { SwuAspect } from '../../../../../types/enums.ts';
import { aspectLib } from '../../../../../shared/lib/aspectLib.ts';
import { clamp, visible } from '../../../../../shared/canvas/geometry.ts';
import { Action } from './Action';
import { CanvasObjects } from './CanvasObjects';
import { SlideStrip } from './SlideStrip';
import { BackgroundOptions } from './BackgroundOptions';
import type { Editor } from './useEditor';

function Section({
  title,
  icon,
  children,
  open = true,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <Collapsible defaultOpen={open} className="border-b">
      <CollapsibleTrigger className="group flex w-full items-center gap-2.5 px-4 py-3.5 text-sm font-semibold hover:bg-muted/50 [&_svg]:size-4">
        <span className="text-[var(--workspace-accent)]">{icon}</span>
        {title}
        <ChevronDown className="ml-auto text-muted-foreground group-data-[state=closed]:-rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-4 pb-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

const allAspects = Object.keys(aspectLib) as SwuAspect[];

function Background({ e }: { e: Editor }) {
  const { page } = e;
  const { aspects } = page.background;
  const order = [...aspects, ...allAspects.filter(a => !aspects.includes(a))];
  const gesture = useRef<{ start: number; step: number; pointer: number } | undefined>(undefined);
  const [drag, setDrag] = useState<{ aspect: SwuAspect; dx: number; step: number; to: number }>();
  const suppressClick = useRef(false);
  const restoreFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    restoreFocus.current?.focus({ preventScroll: true });
    restoreFocus.current = null;
  }, [aspects]);
  const update = (next: SwuAspect[]) =>
    e.setPage({ ...page, background: { ...page.background, aspects: next } });
  function move(a: SwuAspect, to: number, button: HTMLButtonElement) {
    if (to < 0 || to >= aspects.length || aspects[to] === a) return;
    const next = aspects.filter(v => v !== a);
    next.splice(to, 0, a);
    if (button === document.activeElement) restoreFocus.current = button;
    update(next);
  }
  function position(index: number, clientX: number) {
    const { start, step } = gesture.current!;
    const delta = clientX - start;
    if (Math.abs(delta) < 5 && !suppressClick.current) return;
    suppressClick.current = true;
    const dx = clamp(delta, -index * step, (aspects.length - 1 - index) * step);
    return { dx, step, to: index + Math.round(dx / step) };
  }
  function finish() {
    gesture.current = undefined;
    setDrag(undefined);
  }
  return (
    <Section title="Background" icon={<Palette />}>
      <div
        role="group"
        aria-label="Background aspects"
        className="flex items-center justify-between gap-1"
      >
        {order.map((a, i) => {
          const picked = i < aspects.length;
          const from = drag ? aspects.indexOf(drag.aspect) : -1;
          const dx = !drag
            ? 0
            : i === from
              ? drag.dx
              : i > from && i <= drag.to
                ? -drag.step
                : i < from && i >= drag.to
                  ? drag.step
                  : 0;
          const sortable = picked && aspects.length > 1;
          const hint = sortable ? 'Drag or use the arrow keys to reorder' : '';
          return (
            <button
              key={a}
              type="button"
              className={cn(
                'relative grid size-9 select-none place-items-center rounded-lg border bg-muted/40 hover:bg-muted aria-pressed:bg-card aria-pressed:shadow-sm [&>*]:pointer-events-none',
                sortable && 'touch-none cursor-grab active:cursor-grabbing',
                drag && (drag.aspect === a ? 'z-10 shadow-md' : 'motion-safe:transition-transform'),
              )}
              style={{
                borderColor: picked ? aspectLib[a] : undefined,
                transform: dx ? 'translateX(' + dx + 'px)' : undefined,
              }}
              aria-label={a}
              aria-description={
                picked
                  ? [i + 1 + ' of ' + aspects.length, hint].filter(Boolean).join('. ')
                  : undefined
              }
              title={[a, hint].filter(Boolean).join(' · ')}
              aria-pressed={picked}
              onPointerDown={ev => {
                if (!ev.isPrimary || ev.button !== 0) return;
                suppressClick.current = false;
                if (!sortable) return;
                const target = ev.currentTarget;
                const step =
                  (target.parentElement!.clientWidth - target.offsetWidth) / (order.length - 1);
                gesture.current = { start: ev.clientX, step, pointer: ev.pointerId };
                target.setPointerCapture(ev.pointerId);
              }}
              onPointerMove={ev => {
                if (gesture.current?.pointer !== ev.pointerId) return;
                const next = position(i, ev.clientX);
                if (next) setDrag({ aspect: a, ...next });
              }}
              onPointerUp={ev => {
                if (gesture.current?.pointer !== ev.pointerId) return;
                const drop = position(i, ev.clientX);
                if (drop) move(a, drop.to, ev.currentTarget);
                finish();
              }}
              onLostPointerCapture={finish}
              onKeyDown={ev => {
                if (ev.key === 'Escape') finish();
                if (!sortable || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
                ev.preventDefault();
                move(a, i + (ev.key === 'ArrowLeft' ? -1 : 1), ev.currentTarget);
              }}
              onClick={ev => {
                if (ev.detail && suppressClick.current) return;
                if (!ev.detail) restoreFocus.current = ev.currentTarget;
                update(picked ? aspects.filter(v => v !== a) : [...aspects, a]);
              }}
            >
              <AspectIcon aspect={a} size="medium" />
              {picked && (
                <span className="absolute -top-1 -right-1 rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {i + 1}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <BackgroundOptions e={e} />
      <label className="flex items-center justify-between text-xs">
        Grain
        <Switch
          checked={page.background.grain}
          onCheckedChange={grain =>
            e.setPage({ ...page, background: { ...page.background, grain } })
          }
        />
      </label>
      {e.pages.length > 1 && (
        <button
          className="w-full rounded-md border py-2 text-xs font-medium hover:bg-muted"
          onClick={() => e.setBackground(page.background, true)}
        >
          Apply to all slides
        </button>
      )}
    </Section>
  );
}
export function CanvasSidebar({ e, onClose }: { e: Editor; onClose: () => void }) {
  const balance = sideboardBalance(e.page);
  const { page, editor, draft } = e;
  const headline = page.objects.find(o => o.kind === 'headline')!;
  return (
    <aside
      aria-label="Canvas tools"
      className="flex h-full w-full shrink-0 flex-col overflow-y-auto overscroll-contain border-r bg-card text-sm lg:w-[292px]"
    >
      <div className="flex min-h-14 items-center justify-between border-b px-4">
        <span className="text-base font-semibold tracking-tight">Canvas</span>
        <Action label="Hide tools" className="hidden lg:flex" onClick={onClose}>
          <PanelLeftClose />
        </Action>
      </div>
      <Section title="Info" icon={<TextCursorInput />}>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">Type</div>
          <div className="flex rounded-lg bg-muted p-1" role="group" aria-label="Canvas type">
            {(['classic', 'presentation'] as const).map(type => (
              <button
                key={type}
                className="h-7 flex-1 rounded-md text-xs aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm"
                aria-pressed={e.presentation === (type === 'presentation')}
                onClick={() => e.changeType(type)}
              >
                {type === 'classic' ? 'Classic canvas' : 'Presentation'}
              </button>
            ))}
          </div>
          {!e.presentation && draft.document.pages.length > 1 && (
            <p className="text-xs text-muted-foreground">
              Other slides are saved. Choose Presentation to show them.
            </p>
          )}
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-muted-foreground">Title</span>
          <Input
            className="h-9 px-2.5"
            aria-label="Canvas title"
            autoFocus={e.state.revision === 0 && draft.title === 'Untitled canvas'}
            onFocus={ev => {
              if (draft.title === 'Untitled canvas') ev.currentTarget.select();
            }}
            value={draft.title}
            maxLength={140}
            onChange={ev => editor.commit({ ...draft, title: ev.target.value }, undefined, 'title')}
            onBlur={() => {
              if (!draft.title.trim())
                editor.commit({ ...draft, title: 'Untitled canvas' }, undefined, 'title');
              editor.endMerge();
            }}
          />
        </label>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">Headline</div>
          <div className="flex rounded-lg bg-muted p-1">
            {(
              [
                ['linked', 'Use title'],
                ['custom', 'Custom'],
                ['hidden', 'Hidden'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                className="h-7 flex-1 rounded-md text-xs aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm"
                aria-pressed={headline.mode === mode}
                onClick={() => {
                  e.change(
                    o =>
                      o.kind === 'headline'
                        ? { ...o, mode, text: mode === 'custom' ? o.text || draft.title : o.text }
                        : o,
                    undefined,
                    [headline.id],
                  );
                  if (mode === 'hidden' && e.selected.includes(headline.id)) e.select([]);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {headline.mode === 'custom' && (
          <Input
            aria-label="Custom headline"
            className="h-9 px-2.5"
            value={headline.text}
            maxLength={1200}
            onChange={ev => e.editText(headline.id, ev.target.value)}
          />
        )}
      </Section>
      {e.presentation && (
        <Section
          title={`Slides · ${e.index + 1} / ${e.pages.length}`}
          icon={<GalleryVerticalEnd />}
        >
          <SlideStrip e={e} />
        </Section>
      )}
      <Background e={e} />
      <Section title={`Objects (${page.objects.filter(visible).length})`} icon={<Layers />}>
        {balance && (
          <p
            role="status"
            className={
              balance.added === balance.removed
                ? 'text-xs text-muted-foreground'
                : 'text-xs text-amber-600'
            }
          >
            {balance.added} in · {balance.removed} out{' '}
            {balance.added !== balance.removed && '· Uneven swap'}
          </p>
        )}
        <CanvasObjects e={e} key={page.id} />
      </Section>
    </aside>
  );
}
