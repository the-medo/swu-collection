import {
  Copy,
  ClipboardPaste,
  CopyPlus,
  Group,
  Ungroup,
  Lock,
  Unlock,
  BringToFront,
  SendToBack,
  Trash2,
  Scan,
  LayoutGrid,
  Check,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuPortal,
} from '@/components/ui/dropdown-menu';
import { canvasLayouts } from '../../../../../shared/types/canvas.ts';
import type { Point } from '../../../../../shared/canvas/geometry.ts';
import type { Editor } from './useEditor';

export type MenuPosition = { left: number; top: number; target: Point };
export function CanvasContextMenu({
  e,
  position,
  close,
}: {
  e: Editor;
  position?: MenuPosition;
  close: () => void;
}) {
  const hasSelection = e.selected.length > 0;
  return (
    <DropdownMenu
      open={!!position}
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          aria-hidden
          tabIndex={-1}
          className="pointer-events-none fixed size-px opacity-0"
          style={{ left: position?.left, top: position?.top }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={1}
        collisionPadding={8}
        onCloseAutoFocus={event => event.preventDefault()}
        className="amp-block w-52"
      >
        {hasSelection && (
          <DropdownMenuItem onSelect={() => void e.copy()}>
            <Copy />
            Copy<DropdownMenuShortcut>⌘/Ctrl C</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void e.paste(position?.target)}>
          <ClipboardPaste />
          Paste here
        </DropdownMenuItem>
        {!hasSelection && (
          <DropdownMenuItem onSelect={e.selectAll}>
            <Scan />
            Select all
          </DropdownMenuItem>
        )}
        {hasSelection && (
          <>
            <DropdownMenuItem onSelect={e.duplicate}>
              <CopyPlus />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={e.toggleLock}>
              {e.locked ? (
                <>
                  <Unlock />
                  Unlock
                </>
              ) : (
                <>
                  <Lock />
                  Lock
                </>
              )}
            </DropdownMenuItem>
            {(e.canGroup || e.group) && (
              <DropdownMenuItem disabled={e.locked} onSelect={e.toggleGroup}>
                {e.group ? (
                  <>
                    <Ungroup />
                    Ungroup
                  </>
                ) : (
                  <>
                    <Group />
                    Group
                  </>
                )}
              </DropdownMenuItem>
            )}
            {e.onlyCards && e.cards.length > 1 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={e.locked}>
                  <LayoutGrid />
                  Layout
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="amp-block max-h-[var(--radix-dropdown-menu-content-available-height)] w-36 overflow-y-auto">
                    {canvasLayouts.map(layout => (
                      <DropdownMenuItem
                        key={layout}
                        className="capitalize"
                        onSelect={() => e.arrangeCards({ ...e.layout, layout })}
                      >
                        {layout}
                        {e.layout.layout === layout && <Check className="ml-auto" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={e.locked} onSelect={() => e.stack(true)}>
              <BringToFront />
              Bring to front
            </DropdownMenuItem>
            <DropdownMenuItem disabled={e.locked} onSelect={() => e.stack(false)}>
              <SendToBack />
              Send to back
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={e.locked} className="text-destructive" onSelect={e.remove}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
