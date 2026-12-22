import { Lock, LockOpen, Copy, Group, Trash2, Ungroup } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Action } from './Action';
import type { Editor } from './useEditor';

export function SelectionBar({ e }: { e: Editor }) {
  const { single, selected, group } = e;
  const card = single?.kind === 'card' ? single : undefined;
  const data = card ? e.catalog[card.cardId] : undefined;
  return (
    <div className="flex min-h-[54px] shrink-0 items-center overflow-x-auto border-t bg-card px-3 text-xs">
      <div className="mx-auto flex flex-wrap items-center justify-center gap-1 py-1.5">
        {!selected.length ? (
          <span className="text-center text-muted-foreground">
            {e.tool === 'arrow' ? (
              'Drag to draw. Attach either end to a card, text, note, group header or highlight outline.'
            ) : e.tool === 'highlight' ? (
              'Drag a box around an area.'
            ) : e.tool === 'pan' ? (
              'Drag to pan.'
            ) : e.multi ? (
              'Tap objects or drag a box to select several.'
            ) : (
              <>
                <span className="pointer-coarse:hidden">
                  Drag to select · Scroll to zoom · Hold the middle mouse button and drag to pan
                </span>
                <span className="hidden pointer-coarse:inline">
                  Pinch to zoom · Drag the background to pan
                </span>
              </>
            )}
          </span>
        ) : (
          <>
            <span className="mr-1.5 hidden max-w-48 truncate font-medium lg:block">
              {group?.header || data?.title || selected.length + ' selected'}
            </span>
            <Button
              size="xs"
              variant="ghost"
              aria-label={e.locked ? 'Unlock selection' : 'Lock selection'}
              onClick={e.toggleLock}
            >
              {e.locked ? <LockOpen /> : <Lock />}
              {e.locked ? 'Unlock' : 'Lock'}
            </Button>
            {!e.locked && (e.canGroup || group) && (
              <Button size="xs" variant="ghost" onClick={e.toggleGroup}>
                {group ? <Ungroup /> : <Group />}
                {group ? 'Ungroup' : 'Group'}
              </Button>
            )}
            <div className="mx-1.5 h-5 w-px bg-border" />
            <Action label="Duplicate selection" onClick={e.duplicate}>
              <Copy />
            </Action>
            <Action
              disabled={e.locked}
              label="Delete selection"
              onClick={e.remove}
              className="hover:text-destructive"
            >
              <Trash2 />
            </Action>
          </>
        )}
      </div>
    </div>
  );
}
