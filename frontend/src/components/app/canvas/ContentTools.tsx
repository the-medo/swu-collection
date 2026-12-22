import { useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  GalleryVerticalEnd,
  Heading,
  Plus,
  SquareDashed,
  StickyNote,
  Type,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import CardSearchCommand from '@/components/app/global/CardSearchCommand/CardSearchCommand';
import type { Editor } from './useEditor';

const tools = [
  ['title', 'Title', Heading],
  ['text', 'Text', Type],
  ['note', 'Note', StickyNote],
  ['arrow', 'Arrow', ArrowUpRight],
  ['highlight', 'Highlight', SquareDashed],
] as const;

export function ContentTools({ e, menu = false }: { e: Editor; menu?: boolean }) {
  const [open, setOpen] = useState(false);
  const inlineSearch = !menu && e.workspace.content === 'search';
  const actions = tools.map(([tool, label, Icon]) => (
    <Button
      key={tool}
      size="xs"
      variant={e.tool === tool ? 'secondary' : 'ghost'}
      aria-pressed={e.tool === tool}
      aria-label={label}
      title={label}
      className={menu ? 'h-10 justify-start' : inlineSearch ? 'size-9 p-0' : 'gap-1.5'}
      onClick={() => {
        setOpen(false);
        if (tool === 'arrow' || tool === 'highlight') {
          e.select([]);
          e.setTool(e.tool === tool ? 'select' : tool);
        } else e.addShape(tool);
      }}
    >
      <Icon />
      {!inlineSearch && label}
    </Button>
  ));
  const search = (
    <div className="min-w-0 flex-1">
      <CardSearchCommand
        id="canvas-add-card"
        label="Add a card"
        onSelectCard={(id, variant) => {
          e.addCard(id, variant);
          setOpen(false);
        }}
      />
    </div>
  );
  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="xs"
          className="gap-1.5 rounded-lg"
          aria-label={menu ? 'Add content' : 'Add card'}
        >
          {menu ? <Plus /> : <GalleryVerticalEnd />}
          {menu ? 'Add' : 'Card'}
          <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={menu ? 'Add content' : 'Add a card'}
        className="amp-block max-h-[var(--radix-popover-content-available-height)] w-[min(320px,92vw)] space-y-2 overflow-auto rounded-xl p-3"
      >
        <div className="text-xs font-medium text-muted-foreground">Search cards</div>
        {search}
        {menu && <div className="grid grid-cols-2 gap-1 border-t pt-2">{actions}</div>}
      </PopoverContent>
    </Popover>
  );
  if (menu) return picker;
  return (
    <div
      role="group"
      aria-label="Add content"
      className="flex min-h-12 shrink-0 items-center justify-center gap-1 border-b bg-card px-2 py-1 text-xs"
    >
      {inlineSearch ? (
        <div className="flex w-[min(45%,310px)] items-center gap-2">
          <span className="text-muted-foreground">Add card</span>
          {search}
        </div>
      ) : (
        picker
      )}
      <div className="mx-1.5 h-5 w-px bg-border" />
      {actions}
    </div>
  );
}
