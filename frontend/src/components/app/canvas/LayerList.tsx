import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical, Layers, FolderOutput } from 'lucide-react';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles';
import { moveLayers, type LayerDrop } from '../../../../../shared/canvas/moveLayers.ts';
import type { CanvasPage } from '../../../../../shared/types/canvas.ts';
import type { Editor } from './useEditor';
import { HoveredFolder } from './useFolder';

type Point = { x: number; y: number };
type Drag = {
  source: HTMLElement;
  ids: string[];
  label: string;
  page: CanvasPage;
  cards: boolean;
  canLeave: boolean;
  start: Point;
  pointer?: number;
  active: boolean;
};
type Target = {
  row: HTMLElement;
  mark: 'before' | 'after' | 'into';
  drop: LayerDrop;
  hint: string;
};

export function Grip() {
  return (
    <GripVertical
      aria-hidden
      className="size-3.5 shrink-0 touch-none cursor-grab text-muted-foreground/60 active:cursor-grabbing"
    />
  );
}

function startDrag(e: Editor, source: HTMLElement, start: Point, pointer?: number): Drag {
  const page = e.page;
  const id = source.dataset.move!;
  const folder = page.groups.find(g => g.id === id);
  // Dragging a single member of the active folder should move only that card.
  // Drag the folder itself to reorder the whole block.
  const ids = !folder && !e.group && e.selected.includes(id) ? e.selected : [id];
  const cards =
    !folder && ids.every(id => page.objects.some(o => o.id === id && o.kind === 'card'));
  return {
    source,
    ids,
    page,
    start,
    pointer,
    cards,
    active: false,
    canLeave: cards && page.groups.some(g => g.members.some(id => ids.includes(id))),
    label: ids.length > 1 ? ids.length + (cards ? ' cards' : ' objects') : source.dataset.name!,
  };
}

function targetFor(drag: Drag, row: HTMLElement, after: boolean): Target | undefined {
  if (row.hasAttribute('data-outside')) {
    if (drag.canLeave) return { row, mark: 'into', drop: {}, hint: 'Move out of group' };
    return;
  }
  if (row.closest('[data-category]') !== drag.source.closest('[data-category]')) return;
  const folder = row.closest<HTMLElement>('[data-folder]');
  const groupId = folder?.dataset.folder;
  const name = row.dataset.name;
  if (groupId && drag.cards && row.dataset.move === groupId) {
    return { row, mark: 'into', drop: { groupId }, hint: 'Move to ' + name };
  }
  // An annotation or another folder can pass above/below a group but never join it.
  if (folder && !drag.cards) {
    row = folder.querySelector<HTMLElement>('[data-move]')!;
    if (drag.page.groups.find(g => g.id === groupId)?.members.some(id => drag.ids.includes(id)))
      return;
  }
  const anchorId = row.dataset.move!;
  if (drag.ids.includes(anchorId)) return;
  return {
    row,
    mark: after ? 'after' : 'before',
    drop: { groupId: drag.cards ? groupId : undefined, anchorId, after },
    hint: (after ? 'After ' : 'Before ') + row.dataset.name,
  };
}

export function LayerList({
  e,
  search,
  children,
}: {
  e: Editor;
  search: ReactNode;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<Drag | null>(null);
  const target = useRef<Target | undefined>(undefined);
  const suppress = useRef(false);
  const [active, setActive] = useState<Drag>();
  const [feedback, setFeedback] = useState<Point & { hint: string; folder?: string }>();
  const scroll = useRef<number | undefined>(undefined);

  function highlight(next: Target | undefined, point: Point) {
    if (target.current) delete target.current.row.dataset.drop;
    target.current = next;
    if (next) next.row.dataset.drop = next.mark;
    setFeedback({
      ...point,
      hint: next?.hint ?? 'Drop on a folder or between layers',
      folder: next?.mark === 'into' ? next.drop.groupId : undefined,
    });
  }
  function locate(drag: Drag, point: Point) {
    const el = document.elementFromPoint(point.x, point.y);
    const at = (y: number) =>
      document.elementFromPoint(point.x, y)?.closest<HTMLElement>('[data-move]');
    // Also accept the small gaps between adjacent rows.
    const row =
      el?.closest<HTMLElement>('[data-move],[data-outside]') ??
      at(point.y + 3) ??
      at(point.y - 3) ??
      el?.closest('[data-folder]')?.querySelector<HTMLElement>('[data-move]');
    if (!row || !root.current?.contains(row)) return;
    const rect = row.getBoundingClientRect();
    const across = row.dataset.layer && e.workspace.objects === 'grid';
    const after = across
      ? point.x > rect.left + rect.width / 2
      : point.y > rect.top + rect.height / 2;
    return targetFor(drag, row, after);
  }
  function move(drag: Drag, point: Point) {
    const panel = root.current?.closest('aside');
    if (!panel || gesture.current !== drag) return;
    if (scroll.current !== undefined) cancelAnimationFrame(scroll.current);
    highlight(locate(drag, point), point);
    const r = panel.getBoundingClientRect();
    if (point.x < r.left || point.x > r.right || point.y < r.top || point.y > r.bottom) return;
    const speed = Math.max(0, point.y - r.bottom + 48) - Math.max(0, r.top + 48 - point.y);
    if (speed)
      scroll.current = requestAnimationFrame(() => {
        const before = panel.scrollTop;
        panel.scrollTop += Math.sign(speed) * Math.ceil(Math.abs(speed) / 4);
        if (panel.scrollTop !== before) move(drag, point);
      });
  }
  function begin(drag: Drag) {
    drag.active = true;
    drag.source.dataset.dragging = '';
    setActive(drag);
  }
  function stop() {
    if (scroll.current !== undefined) cancelAnimationFrame(scroll.current);
    if (gesture.current) delete gesture.current.source.dataset.dragging;
    if (target.current) delete target.current.row.dataset.drop;
    target.current = undefined;
    gesture.current = null;
    setFeedback(undefined);
    setActive(undefined);
  }
  function finish(drag: Drag, dest?: Target) {
    stop();
    if (!dest || drag.page !== e.page) return;
    if (
      e.page.objects.some(
        o =>
          o.locked &&
          (drag.ids.includes(o.id) ||
            e.page.groups.some(g => drag.ids.includes(g.id) && g.members.includes(o.id))),
      )
    )
      return;
    const next = moveLayers(e.page, drag.ids, dest.drop);
    if (next === e.page) return;
    const ids = e.page.groups.find(g => g.id === drag.ids[0])?.members ?? drag.ids;
    e.setPage(next, ids);
    e.setTool('select');
    if (drag.pointer === undefined)
      requestAnimationFrame(() => {
        const moved = root.current?.querySelector<HTMLElement>(`[data-move="${drag.ids[0]}"]`);
        (moved ?? dest.row).focus({ preventScroll: true });
      });
  }
  useEffect(() => {
    function cancel(ev: KeyboardEvent) {
      if (!gesture.current || ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    }
    function cancelKeyboard() {
      if (gesture.current && gesture.current.pointer === undefined) stop();
    }
    window.addEventListener('pointerdown', cancelKeyboard, true);
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('pointerdown', cancelKeyboard, true);
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', stop);
      if (scroll.current !== undefined) cancelAnimationFrame(scroll.current);
    };
  }, []);
  return (
    <div
      ref={root}
      className="relative space-y-2.5 select-none"
      onDragStart={ev => ev.preventDefault()}
      onBlur={ev => {
        if (
          gesture.current?.pointer === undefined &&
          gesture.current &&
          !ev.currentTarget.contains(ev.relatedTarget)
        )
          stop();
      }}
      onPointerDownCapture={ev => {
        if (!ev.isPrimary || ev.button !== 0) return;
        suppress.current = false;
        const row = (ev.target as Element).closest<HTMLElement>('[data-move]');
        if (!row) return;
        if (gesture.current) stop();
        gesture.current = startDrag(e, row, { x: ev.clientX, y: ev.clientY }, ev.pointerId);
        row.setPointerCapture(ev.pointerId);
      }}
      onPointerMove={ev => {
        const drag = gesture.current;
        if (!drag || drag.pointer !== ev.pointerId) return;
        const point = { x: ev.clientX, y: ev.clientY };
        if (!drag.active) {
          if (Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 6) return;
          suppress.current = true;
          begin(drag);
        }
        move(drag, point);
      }}
      onPointerUp={ev => {
        const drag = gesture.current;
        if (!drag || drag.pointer !== ev.pointerId) return;
        if (!drag.active) return stop();
        finish(drag, locate(drag, { x: ev.clientX, y: ev.clientY }));
      }}
      onPointerCancel={stop}
      onLostPointerCapture={ev => {
        if (gesture.current?.pointer === ev.pointerId) stop();
      }}
      onClickCapture={ev => {
        if (ev.detail && suppress.current) {
          ev.preventDefault();
          ev.stopPropagation();
          suppress.current = false;
        }
      }}
      onKeyDown={ev => {
        const row = (ev.target as HTMLElement).closest<HTMLElement>('[data-move]');
        if (!row || ev.target !== row) return;
        const drag = gesture.current;
        if (!drag) {
          if (ev.key.toLowerCase() !== 'm' || ev.altKey || ev.metaKey || ev.ctrlKey) return;
          ev.preventDefault();
          const rect = row.getBoundingClientRect();
          const point = { x: rect.right, y: rect.top };
          const next = startDrag(e, row, point);
          gesture.current = next;
          begin(next);
          highlight(undefined, point);
          return;
        }
        if (drag.pointer !== undefined) return;
        if (ev.key === 'Tab') return stop();
        ev.preventDefault();
        if (ev.key === 'Enter' || ev.key === ' ') return finish(drag, target.current);
        if (!['ArrowDown', 'ArrowUp'].includes(ev.key)) return;
        const down = ev.key === 'ArrowDown';
        const rows = [
          ...ev.currentTarget.querySelectorAll<HTMLElement>('[data-move],[data-outside]'),
        ];
        let index = rows.indexOf(target.current?.row ?? drag.source);
        while ((index += down ? 1 : -1) >= 0 && index < rows.length) {
          const next = targetFor(drag, rows[index], down);
          if (!next || next.row !== rows[index]) continue;
          next.row.scrollIntoView({ block: 'nearest' });
          const rect = next.row.getBoundingClientRect();
          highlight(next, { x: rect.right, y: rect.top });
          break;
        }
      }}
    >
      <div className={active?.canLeave ? 'sticky top-1 z-10' : 'relative'}>
        {search}
        {active?.canLeave && (
          <div
            data-outside
            className="absolute inset-0 flex items-center justify-center gap-2 rounded-md border border-dashed bg-popover text-xs font-medium data-[drop=into]:border-primary data-[drop=into]:text-primary"
          >
            <FolderOutput className="size-4" /> Move out of group
          </div>
        )}
      </div>
      <HoveredFolder.Provider value={active?.pointer !== undefined ? feedback?.folder : undefined}>
        {children}
      </HoveredFolder.Provider>
      <span role="status" className="sr-only">
        {active && feedback && active.label + '. ' + feedback.hint}
      </span>
      {active &&
        feedback &&
        createPortal(
          <div
            aria-hidden
            className={
              workspaceTheme +
              ' amp-block pointer-events-none fixed z-[100] flex w-52 items-center gap-2 rounded-lg border border-primary/60 bg-popover p-2 text-xs text-popover-foreground shadow-xl'
            }
            style={{
              left: Math.max(4, Math.min(window.innerWidth - 212, feedback.x + 16)),
              top: Math.max(4, Math.min(window.innerHeight - 64, feedback.y + 16)),
            }}
          >
            <Layers className="size-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <div className="truncate font-semibold">{active.label}</div>
              <div className="truncate text-primary">{feedback.hint}</div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
