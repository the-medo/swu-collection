import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { clamp, type Point } from '../../../../../shared/canvas/geometry.ts';

export type Camera = { zoom: number; pan: Point };
export const fitCamera: Camera = { zoom: 1, pan: { x: 0, y: 0 } };

// Midpoints are measured from the stage center in screen pixels. Keep the
// document point under the initial midpoint beneath the moving fingers.
export function zoomCamera(
  camera: Camera,
  factor: number,
  from = fitCamera.pan,
  to = from,
): Camera {
  const zoom = clamp(camera.zoom * factor, 0.5, 6);
  const ratio = zoom / camera.zoom;
  return {
    zoom,
    pan: {
      x: to.x + (camera.pan.x - from.x) * ratio,
      y: to.y + (camera.pan.y - from.y) * ratio,
    },
  };
}

function measure(points: Map<number, Point>) {
  const [a, b = a] = points.values();
  return {
    midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

type Navigation = {
  start: ReturnType<typeof measure>;
  base: Camera;
  latest: Camera;
};

type TouchPointer = PointerEvent<HTMLDivElement>;

export function useTouchNavigation(
  camera: Camera,
  setCamera: (next: Camera) => void,
  cancelEdit: () => void,
) {
  const touches = useRef(new Map<number, Point>());
  const navigation = useRef<Navigation | null>(null);
  const [navigating, setNavigating] = useState(false);

  useEffect(() => {
    function reset() {
      touches.current.clear();
      navigation.current = null;
      setNavigating(false);
      cancelEdit();
    }
    window.addEventListener('blur', reset);
    return () => window.removeEventListener('blur', reset);
  }, [cancelEdit]);

  function position(ev: TouchPointer) {
    const rect = ev.currentTarget.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left - rect.width / 2,
      y: ev.clientY - rect.top - rect.height / 2,
    };
  }

  function begin(ev: TouchPointer) {
    if (
      ev.pointerType !== 'touch' ||
      !(ev.target instanceof Element) ||
      !ev.currentTarget.contains(ev.target) ||
      ev.target.closest('textarea')
    )
      return;
    const points = touches.current;
    points.set(ev.pointerId, position(ev));
    if (points.size < 2) return;
    ev.preventDefault();
    ev.stopPropagation();
    // Take ownership from the card or handle before dismissing its preview.
    for (const id of points.keys()) ev.currentTarget.setPointerCapture(id);
    cancelEdit();
    const base = navigation.current?.latest ?? camera;
    navigation.current = { start: measure(points), base, latest: base };
    setNavigating(true);
  }

  function move(ev: TouchPointer) {
    const points = touches.current;
    if (!points.has(ev.pointerId)) return;
    points.set(ev.pointerId, position(ev));
    const nav = navigation.current;
    if (!nav) return;
    ev.stopPropagation();
    const current = measure(points);
    nav.latest = zoomCamera(
      nav.base,
      current.distance / nav.start.distance,
      nav.start.midpoint,
      current.midpoint,
    );
    setCamera(nav.latest);
  }

  function end(ev: TouchPointer) {
    const points = touches.current;
    if (!points.delete(ev.pointerId)) return;
    const nav = navigation.current;
    if (!nav) return;
    ev.stopPropagation();
    // A remaining finger continues the pan, even if it is now over a card.
    if (points.size) {
      nav.base = nav.latest;
      nav.start = measure(points);
    } else {
      navigation.current = null;
      setNavigating(false);
    }
  }

  return {
    navigating,
    handlers: {
      onPointerDownCapture: begin,
      onPointerMoveCapture: move,
      onPointerUpCapture: end,
      onPointerCancelCapture: end,
      onLostPointerCapture: (ev: TouchPointer) => {
        if (ev.target === ev.currentTarget) end(ev);
      },
    },
  };
}

export function useWheelZoom(
  stageRef: RefObject<HTMLDivElement | null>,
  drag: RefObject<unknown>,
  navigating: boolean,
  setCamera: Dispatch<SetStateAction<Camera>>,
) {
  useEffect(() => {
    const node = stageRef.current!;
    function wheel(event: WheelEvent) {
      if (!event.deltaY || (event.target instanceof Element && event.target.closest('textarea')))
        return;
      event.preventDefault();
      if (drag.current || navigating) return;
      const rect = node.getBoundingClientRect();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const factor = Math.exp(-event.deltaY * units * 0.0015);
      const cursor = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      };
      setCamera(current => zoomCamera(current, factor, cursor));
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [stageRef, drag, setCamera, navigating]);
}
