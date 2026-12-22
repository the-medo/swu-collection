import { useState, useCallback, useRef, type ReactNode } from 'react';
import { fitCamera, useTouchNavigation, useWheelZoom } from './useTouchNavigation';
import { Action } from './Action';
import { Maximize } from 'lucide-react';

export function ViewSurface({ ratio, children }: { ratio: number; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [camera, setCamera] = useState(fitCamera);
  const cancel = useCallback(() => {
    drag.current = null;
  }, []);
  const { navigating, handlers } = useTouchNavigation(camera, setCamera, cancel);
  useWheelZoom(stage, drag, navigating, setCamera);
  const { zoom, pan } = camera;
  const reset = () => setCamera(fitCamera);
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-[#101112]">
      <div
        ref={stage}
        className="grid size-full touch-none cursor-grab place-items-center overflow-hidden select-none active:cursor-grabbing [container-type:size]"
        {...handlers}
        onPointerDown={ev => {
          if (ev.button > 1 || drag.current) return;
          ev.preventDefault();
          drag.current = { id: ev.pointerId, x: ev.clientX - pan.x, y: ev.clientY - pan.y };
          ev.currentTarget.setPointerCapture(ev.pointerId);
        }}
        onPointerMove={ev => {
          const start = drag.current;
          if (start?.id === ev.pointerId)
            setCamera({ zoom, pan: { x: ev.clientX - start.x, y: ev.clientY - start.y } });
        }}
        onLostPointerCapture={ev => {
          handlers.onLostPointerCapture(ev);
          if (drag.current?.id === ev.pointerId) cancel();
        }}
        onDoubleClick={reset}
      >
        <div
          className="relative overflow-hidden shadow-xl [&>svg]:pointer-events-none"
          style={{
            width: `min(100cqw, ${ratio * 100}cqh)`,
            aspectRatio: ratio,
            transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})`,
          }}
        >
          {children}
        </div>
      </div>
      {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
        <Action label="Reset view" onClick={reset} className="absolute right-3 bottom-3 bg-card">
          <Maximize />
        </Action>
      )}
    </div>
  );
}
