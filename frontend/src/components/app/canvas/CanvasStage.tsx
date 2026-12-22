import { snapMove } from '../../../../../shared/canvas/guides.ts';
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useStore } from '@tanstack/react-store';
import { cn } from '@/lib/utils';
import {
  anchor,
  arrowTarget,
  between,
  bounds,
  boundsOf,
  clamp,
  endpoint,
  expandGroups,
  marqueeSelection,
  resizeEdge,
  toggleSelection,
  type Edge,
  transform,
  type Bounds,
  type Point,
} from '../../../../../shared/canvas/geometry.ts';
import { newShape, headerBox } from '../../../../../shared/canvas/editing.ts';
import { slideAt, slideStep, transferSlide } from '../../../../../shared/canvas/slides.ts';
import {
  pageWidth,
  pageHeight,
  maxObjectSize,
  type CanvasPage,
  type CanvasObject,
} from '../../../../../shared/types/canvas.ts';
import { CanvasScene } from './CanvasScene';
import { SelectionControls } from './SelectionControls';
import { CanvasContextMenu, type MenuPosition } from './CanvasContextMenu';
import type { Editor } from './useEditor';
import { useTouchNavigation, useWheelZoom } from './useTouchNavigation';

type Gesture = {
  pointer: number;
  origin: Point;
  page: CanvasPage;
  ids: string[];
  operation: 'move' | 'resize' | 'pan' | 'marquee' | 'draw' | 'start' | 'end' | 'toggle';
  background?: boolean;
  moved?: boolean;
  pivot?: Point;
  edge?: Edge;
  initialPan: Point;
  initialClient: Point;
};
const cornerHandles = ['nw', 'ne', 'se', 'sw'];
const boxProps = (b: Bounds) => ({
  x: b.left,
  y: b.top,
  width: b.right - b.left,
  height: b.bottom - b.top,
});

function Overlay({
  page,
  ids,
  scale,
  marquee,
  snapping,
}: {
  page: CanvasPage;
  ids: string[];
  scale: number;
  marquee?: Bounds;
  snapping?: 'start' | 'end';
}) {
  const b = bounds(page, ids),
    r = 5 / scale;
  const single = ids.length === 1 ? page.objects.find(o => o.id === ids[0]) : undefined;
  const arrow = single?.kind === 'arrow' ? single : undefined;
  const targetId = snapping && arrow?.[snapping].targetId;
  const target = targetId && arrowTarget(page, targetId);
  return (
    <g stroke="#86ebca" fill="none" strokeWidth={1.7 / scale} pointerEvents="none">
      {marquee && <rect {...boxProps(marquee)} fill="#86ebca" fillOpacity=".15" />}
      {target && (
        <rect
          data-snap-target={target.id}
          transform={`translate(${target.x} ${target.y}) rotate(${target.rotation})`}
          x={-target.w / 2}
          y={-target.h / 2}
          width={target.w}
          height={target.h}
          rx={4 / scale}
          fill="#86ebca"
          fillOpacity=".12"
        />
      )}
      {ids.length > 0 && (
        <>
          {ids.length > 1 &&
            page.objects
              .filter(o => ids.includes(o.id))
              .map(o => <rect key={o.id} {...boxProps(boundsOf(page, o))} opacity=".55" />)}
          {page.objects.some(o => ids.includes(o.id) && o.locked) ? (
            <rect {...boxProps(b)} strokeDasharray={6 / scale} />
          ) : arrow?.kind === 'arrow' ? (
            (['start', 'end'] as const).map(key => {
              const p = endpoint(page, arrow[key]);
              return (
                <circle
                  key={key}
                  data-handle={key}
                  pointerEvents="all"
                  cursor="crosshair"
                  r={r * 1.5}
                  cx={p.x}
                  cy={p.y}
                  fill={arrow[key].targetId ? '#86ebca' : '#12352c'}
                />
              );
            })
          ) : (
            <>
              <rect {...boxProps(b)} strokeDasharray={ids.length > 1 ? '8 4' : undefined} />
              {single && single.kind !== 'arrow' && single.kind !== 'card' && (
                <g transform={`translate(${single.x} ${single.y}) rotate(${single.rotation})`}>
                  {!!single.rotation && (
                    <rect
                      x={-single.w / 2}
                      y={-single.h / 2}
                      width={single.w}
                      height={single.h}
                      strokeDasharray="6 6"
                    />
                  )}
                  {(['n', 'e', 's', 'w'] as const).map((edge, i) => {
                    const vertical = i % 2 === 0;
                    const length = Math.min(3.2 * r, (vertical ? single.w : single.h) * 0.46);
                    const cursor = ['ns', 'nesw', 'ew', 'nwse'][
                      (Math.round(single.rotation / 45) + i * 2 + 8) % 4
                    ];
                    return (
                      <rect
                        key={edge}
                        data-handle={edge}
                        transform={`rotate(${i * 90})`}
                        x={-length / 2}
                        y={-(vertical ? single.h : single.w) / 2 - r * 0.75}
                        width={length}
                        height={1.5 * r}
                        rx={r * 0.5}
                        fill="white"
                        stroke="#277f68"
                        pointerEvents="all"
                        cursor={cursor + '-resize'}
                      />
                    );
                  })}
                </g>
              )}
              {cornerHandles.map(key => (
                <rect
                  key={key}
                  data-handle={key}
                  pointerEvents="all"
                  cursor={key + '-resize'}
                  x={(key.includes('w') ? b.left : b.right) - r}
                  y={(key.includes('n') ? b.top : b.bottom) - r}
                  width={2 * r}
                  height={2 * r}
                  rx={r * 0.35}
                  fill="white"
                  stroke="#277f68"
                />
              ))}
            </>
          )}
        </>
      )}
    </g>
  );
}

function inlineText(o: CanvasObject, e: Editor, scale: number) {
  if (!('text' in o)) return null;
  const header = e.group?.id === o.id;
  const value = o.kind === 'headline' && o.mode === 'linked' ? e.draft.title : o.text;
  return (
    <textarea
      key={o.id}
      autoFocus
      onFocus={ev => {
        e.editor.endMerge();
        ev.currentTarget.select();
      }}
      aria-label={header ? 'Edit group title' : 'Edit text on canvas'}
      maxLength={header ? 120 : 1200}
      className="absolute z-10 rounded-md border-2 border-emerald-500 bg-card p-1 text-center text-foreground outline-none"
      style={{
        left: o.x * scale,
        top: o.y * scale,
        width: Math.max(145, o.w * scale),
        height: Math.max(64, o.h * scale),
        fontSize: Math.max(14, o.fontSize * scale),
        transform: 'translate(-50%, -50%)',
      }}
      value={value}
      onChange={ev =>
        header
          ? e.updateGroup({ header: ev.target.value }, 'header-' + o.id)
          : e.editText(o.id, ev.target.value)
      }
      onBlur={() => {
        e.setEditing(undefined);
        e.editor.endMerge();
      }}
      onKeyDown={ev => {
        if (ev.nativeEvent.isComposing) return;
        if (ev.key === 'Escape' || (ev.key === 'Enter' && (header || !ev.shiftKey))) {
          ev.preventDefault();
          if (ev.key === 'Escape') e.editor.cancelMerge((header ? 'header-' : 'text-') + o.id);
          ev.currentTarget.blur();
        }
      }}
    />
  );
}

export function CanvasStage({
  e,
  stageRef,
}: {
  e: Editor;
  stageRef: RefObject<HTMLDivElement | null>;
}) {
  const camera = useStore(e.editor.store, s => s.camera);
  const { setCamera } = e.editor;
  const { zoom, pan } = camera;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Gesture | null>(null);
  const [panning, setPanning] = useState(false);
  const [menu, setMenu] = useState<MenuPosition>();
  const [preview, setPreview] = useState<{
    page: CanvasPage;
    ids: string[];
    snapping?: 'start' | 'end';
    guides?: ReturnType<typeof snapMove>;
  }>();
  const [marquee, setMarquee] = useState<{ box: Bounds; ids: string[] }>();
  const [view, setView] = useState({ width: 0, height: 0 });
  const margin = view.width < 600 || view.height < 400 ? 20 : 64;
  const fit = Math.max(
    0.05,
    Math.min((view.width - margin) / pageWidth, (view.height - margin) / pageHeight),
  );
  const page = preview?.page ?? e.page;
  const scale = zoom * fit;
  useEffect(() => {
    const node = stageRef.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setView({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [stageRef]);
  function point(ev: Pick<PointerEvent, 'clientX' | 'clientY'>, index = e.index) {
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(
      svg.current!.getScreenCTM()!.inverse(),
    );
    return { x: p.x, y: p.y + (e.index - index) * slideStep };
  }
  // Coordinates are local to the active slide. Rebase the camera when a
  // pointer changes slides so the artwork stays exactly under that pointer.
  const rebase = useCallback(
    (index: number) => {
      if (index === e.index) return;
      setCamera(current => ({
        ...current,
        pan: { x: current.pan.x, y: current.pan.y + (index - e.index) * slideStep * scale },
      }));
    },
    [e.index, setCamera, scale],
  );
  const cancel = useCallback(() => {
    drag.current = null;
    setPanning(false);
    setPreview(undefined);
    setMarquee(undefined);
  }, []);
  const { navigating, handlers } = useTouchNavigation(camera, setCamera, cancel);
  const wasPanning = useRef(false);
  useEffect(() => {
    // At the end of a pan, point the sidebar at the slide now centered
    // in the viewport. Never switch tools or jump during a gesture.
    const finished = wasPanning.current && !navigating && !panning;
    wasPanning.current = navigating || panning;
    if (!finished || e.pages.length < 2 || drag.current) return;
    const index = slideAt(
      pageWidth / 2 - pan.x / scale,
      e.index * slideStep + pageHeight / 2 - pan.y / scale,
      e.pages.length,
    );
    if (index >= 0 && index !== e.index) {
      e.select([], e.pages[index].id);
      rebase(index);
    }
  }, [e, navigating, panning, pan, scale, rebase]);
  useWheelZoom(stageRef, drag, navigating, setCamera);
  const snap = (page: CanvasPage, p: Point, ev: PointerEvent) =>
    anchor(page, p, (ev.pointerType === 'touch' ? 8 : 4) / scale);
  function down(ev: PointerEvent<HTMLDivElement>) {
    if (
      drag.current ||
      ev.button > 1 ||
      !(ev.target instanceof Element) ||
      ev.target.closest('textarea')
    )
      return;
    ev.preventDefault();
    stageRef.current?.focus({ preventScroll: true });
    const target = ev.target.closest<SVGElement>('[data-object],[data-handle]');
    const id = target?.dataset.object,
      handle = target?.dataset.handle;
    const panGesture = ev.button === 1 || e.tool === 'pan';
    const cursor = point(ev);
    const hit = slideAt(cursor.x, cursor.y + e.index * slideStep, e.pages.length);
    const index =
      panGesture || handle
        ? e.index
        : id
          ? Number(target?.closest<SVGElement>('[data-slide]')?.dataset.slide)
          : hit < 0
            ? e.index
            : hit;
    const currentPage = e.pages[index];
    const selected = index === e.index ? e.selected : [];
    const origin = point(ev, index);
    if (index !== e.index) {
      rebase(index);
      e.select([], currentPage.id);
    }
    const start: Gesture = {
      pointer: ev.pointerId,
      origin,
      initialClient: { x: ev.clientX, y: ev.clientY },
      page: currentPage,
      ids: selected,
      initialPan: { x: pan.x, y: pan.y + (index - e.index) * slideStep * scale },
      operation: 'move',
    };
    if (panGesture) start.operation = 'pan';
    else if (e.tool === 'arrow' || e.tool === 'highlight') {
      const shape = newShape(e.tool, origin.x, origin.y);
      if (shape.kind === 'arrow') shape.start = snap(currentPage, origin, ev);
      start.page = { ...currentPage, objects: [...currentPage.objects, shape] };
      start.ids = [shape.id];
      start.operation = 'draw';
    } else if (handle === 'start' || handle === 'end') start.operation = handle;
    else if (handle) {
      const b = bounds(page, e.selected);
      start.operation = 'resize';
      if (handle === 'n' || handle === 'e' || handle === 's' || handle === 'w') start.edge = handle;
      start.pivot = {
        x: handle.includes('w') ? b.right : b.left,
        y: handle.includes('n') ? b.bottom : b.top,
      };
    } else if (id) {
      const toggle = ev.shiftKey || ev.metaKey || ev.ctrlKey || e.multi;
      const hit = target?.dataset.group ? expandGroups(currentPage, [id]) : [id];
      const ids = toggle
        ? toggleSelection(selected, hit)
        : hit.every(member => selected.includes(member))
          ? selected
          : expandGroups(currentPage, hit);
      // Wait until touch release to select. A second finger can still turn
      // this into navigation without changing selection or creating an edit.
      if (ev.pointerType !== 'touch') {
        if (ids !== selected) e.select(ids, currentPage.id);
        if (toggle) return;
      }
      if (currentPage.objects.some(o => o.locked && ids.includes(o.id))) {
        if (ev.pointerType !== 'touch') return;
        start.operation = 'toggle';
      }
      if (toggle) start.operation = 'toggle';
      start.ids = ids;
    } else if (ev.pointerType === 'touch' && !e.multi) {
      start.operation = 'pan';
      start.background = true;
    } else {
      start.operation = 'marquee';
      start.ids = ev.shiftKey || ev.ctrlKey || ev.metaKey || e.multi ? selected : [];
    }
    drag.current = start;
    if (start.operation === 'pan') {
      setPanning(true);
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } else (target ?? ev.currentTarget).setPointerCapture(ev.pointerId);
  }
  function update(ev: PointerEvent<HTMLDivElement>, finish = false) {
    const start = drag.current;
    if (!start || start.pointer !== ev.pointerId) return;
    const { origin, ids, operation, pivot, page: base } = start;
    if (operation === 'toggle') {
      if (finish) {
        e.select(ids);
        cancel();
      }
      return;
    }
    if (operation === 'pan') {
      const dx = ev.clientX - start.initialClient.x,
        dy = ev.clientY - start.initialClient.y;
      if (Math.hypot(dx, dy) > 5) start.moved = true;
      if (!start.background || start.moved)
        setCamera({ zoom, pan: { x: start.initialPan.x + dx, y: start.initialPan.y + dy } });
      else if (finish) e.select([]);
      if (finish && !start.moved) wasPanning.current = false;
      if (finish) cancel();
      return;
    }
    const current = point(ev);
    const delta = { x: current.x - origin.x, y: current.y - origin.y };
    const moved = Math.hypot(delta.x, delta.y) * scale > (ev.pointerType === 'touch' ? 5 : 2);
    let next = base;
    let guides: ReturnType<typeof snapMove> | undefined;
    if (operation === 'marquee') {
      const box = between(origin, current);
      const hits = moved
        ? marqueeSelection(base, box, ids).filter(
            id => !base.objects.find(o => o.id === id)?.locked,
          )
        : ids;
      if (finish) e.select(hits);
      else setMarquee({ box, ids: hits });
    } else if (operation === 'resize' && start.edge) {
      next = resizeEdge(base, ids[0], start.edge, delta);
    } else if (operation === 'resize' && pivot) {
      const factor =
        Math.hypot(current.x - pivot.x, current.y - pivot.y) /
        Math.max(1, Math.hypot(origin.x - pivot.x, origin.y - pivot.y));
      next = transform(base, ids, { x: 0, y: 0 }, factor, pivot);
    } else if (operation === 'move') {
      if (moved) {
        if (
          e.workspace.snapping &&
          !ev.altKey &&
          base.objects.some(o => ids.includes(o.id) && o.kind !== 'arrow')
        )
          guides = snapMove(
            base,
            ids,
            delta,
            Math.min(14, (ev.pointerType === 'touch' ? 7 : 4) / scale),
          );
        next = transform(base, ids, guides?.delta ?? delta);
      }
    } else {
      const box = between(origin, {
        x: origin.x + clamp(delta.x, -maxObjectSize, maxObjectSize),
        y: origin.y + clamp(delta.y, -maxObjectSize, maxObjectSize),
      });
      next = {
        ...base,
        objects: base.objects.map(o => {
          if (o.id !== ids[0]) return o;
          if (o.kind === 'arrow') {
            if (operation === 'draw' && !moved)
              return {
                ...o,
                end: {
                  x: origin.x + 200,
                  y: origin.y + 60,
                },
              };
            return { ...o, [operation === 'start' ? 'start' : 'end']: snap(base, current, ev) };
          }
          if (o.kind !== 'highlight' || !moved) return o;
          return {
            ...o,
            x: (box.left + box.right) / 2,
            y: (box.top + box.bottom) / 2,
            w: Math.max(6, box.right - box.left),
            h: Math.max(6, box.bottom - box.top),
          };
        }),
      };
    }
    if (finish) {
      if (ev.pointerType === 'touch' && operation === 'move' && ids !== e.selected) e.select(ids);
      if (next !== base && (moved || operation === 'draw')) {
        const transfer = operation === 'move' && transferSlide(e.pages, next, ids, e.draft.title);
        if (transfer) {
          if (e.setSlides(transfer.pages, transfer.to, transfer.ids, false)) rebase(transfer.to);
        } else e.setPage(next, ids);
      }
      if (operation === 'draw') e.setTool('select');
      cancel();
    } else if (operation !== 'marquee') {
      const snapping =
        operation === 'draw'
          ? 'end'
          : operation === 'start' || operation === 'end'
            ? operation
            : undefined;
      setPreview(moved || operation === 'draw' ? { page: next, ids, snapping, guides } : undefined);
    }
  }
  const editing =
    e.group && e.editing === e.group.id
      ? { ...headerBox(page, e.group), text: e.group.header }
      : page.objects.find(o => o.id === e.editing);
  const box = bounds(page, e.selected);
  for (const group of page.groups) {
    if (!(group.header || group.showTotal) || !group.members.every(id => e.selected.includes(id)))
      continue;
    const header = headerBox(page, group);
    box.top = Math.min(box.top, header.y - header.h / 2);
  }
  const offsetX = (view.width - pageWidth * scale) / 2 + pan.x;
  const offsetY = (view.height - pageHeight * scale) / 2 + pan.y;
  return (
    <div className="relative flex min-h-0 flex-1 touch-none overflow-hidden" {...handlers}>
      <div
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label="Canvas stage"
        data-tool={e.tool}
        className={cn(
          'relative min-h-0 flex-1 touch-none overflow-hidden bg-[#1a1a1a] outline-none',
          e.tool === 'select' ? 'cursor-default' : 'cursor-crosshair',
          e.tool === 'pan' && 'cursor-grab [&_svg_*]:cursor-grab',
          panning && 'cursor-grabbing **:cursor-grabbing!',
        )}
        onPointerDown={down}
        onContextMenu={event => {
          const element = event.target as Element;
          if (element.closest('textarea,input') || drag.current) return;
          event.preventDefault();
          const object = element.closest<SVGElement>('[data-object]');
          const id = object?.dataset.object;
          const cursor = point(event);
          const hit = slideAt(cursor.x, cursor.y + e.index * slideStep, e.pages.length);
          const index = id
            ? Number(object?.closest<SVGElement>('[data-slide]')?.dataset.slide)
            : hit < 0
              ? e.index
              : hit;
          const slide = e.pages[index];
          if (!slide) return;
          const selected = index === e.index ? e.selected : [];
          const members = id ? expandGroups(slide, [id]) : [];
          const keep =
            id &&
            selected.includes(id) &&
            (!object?.dataset.group || members.every(m => selected.includes(m)));
          rebase(index);
          e.select(keep ? selected : members, slide.id);
          setMenu({ left: event.clientX, top: event.clientY, target: point(event, index) });
        }}
        onPointerMove={ev => update(ev)}
        onPointerUp={ev => update(ev, true)}
        onPointerCancel={cancel}
        onLostPointerCapture={ev => {
          if (drag.current?.pointer === ev.pointerId) cancel();
        }}
        onKeyDown={ev => {
          if (drag.current && (ev.key === 'PageDown' || ev.key === 'PageUp')) cancel();
          if (ev.key === 'Escape' && drag.current) {
            ev.stopPropagation();
            cancel();
            e.setTool('select');
          }
        }}
        onDoubleClick={ev => {
          const target = (ev.target as Element).closest<SVGElement>('[data-object]');
          if (target?.dataset.group) {
            const group = page.groups.find(g => g.id === target.dataset.group);
            if (group) {
              e.select(group.members);
              e.setEditing(group.id);
            }
            return;
          }
          const id = target?.dataset.object;
          const o = page.objects.find(o => o.id === id);
          if (!o) return;
          e.select([o.id]);
          if (!o.locked && 'text' in o) e.setEditing(o.id);
        }}
      >
        <div
          className="absolute top-1/2 left-1/2"
          style={{
            width: pageWidth * scale,
            height: pageHeight * scale,
            transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px)`,
          }}
        >
          <CanvasScene
            images={e.draft.document.images}
            ref={svg}
            catalog={e.catalog}
            page={page}
            slides={e.pages}
            title={e.draft.title}
            viewport={{
              x: (-offsetX - 1) / scale,
              y: (-offsetY - 1) / scale,
              width: (view.width + 2) / scale,
              height: (view.height + 2) / scale,
            }}
            movable={e.tool === 'select'}
          >
            {preview?.guides && (
              <g data-guides="" stroke="#ff78ce" strokeWidth={1.5 / scale} pointerEvents="none">
                {preview.guides.x !== undefined && (
                  <line
                    x1={preview.guides.x}
                    x2={preview.guides.x}
                    y1={-offsetY / scale}
                    y2={(view.height - offsetY) / scale}
                  />
                )}
                {preview.guides.y !== undefined && (
                  <line
                    y1={preview.guides.y}
                    y2={preview.guides.y}
                    x1={-offsetX / scale}
                    x2={(view.width - offsetX) / scale}
                  />
                )}
              </g>
            )}
            <Overlay
              page={page}
              ids={marquee?.ids ?? preview?.ids ?? e.selected}
              scale={scale}
              marquee={marquee?.box}
              snapping={preview?.snapping}
            />
          </CanvasScene>
          {editing && inlineText(editing, e, scale)}
        </div>
      </div>
      <CanvasContextMenu
        e={e}
        position={menu}
        close={() => {
          setMenu(undefined);
          stageRef.current?.focus({ preventScroll: true });
        }}
      />
      {!navigating &&
        !panning &&
        !editing &&
        !preview &&
        !marquee &&
        e.tool === 'select' &&
        e.selected.length > 0 &&
        view.width > 0 && (
          <SelectionControls
            key={e.selected.join(',')}
            e={e}
            view={view}
            box={{
              left: offsetX + box.left * scale,
              top: offsetY + box.top * scale,
              right: offsetX + box.right * scale,
              bottom: offsetY + box.bottom * scale,
            }}
          />
        )}
    </div>
  );
}
