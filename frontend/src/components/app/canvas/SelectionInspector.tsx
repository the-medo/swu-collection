import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BringToFront, SendToBack } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import CardSearchCommand from '@/components/app/global/CardSearchCommand/CardSearchCommand';
import { Action } from './Action';
import { LayoutSliders } from './LayoutMenu';
import type { Editor } from './useEditor';

export function SelectionInspector({ e }: { e: Editor }) {
  const { single: o, group: g, layout } = e;
  const card = o?.kind === 'card' ? e.catalog[o.cardId] : undefined;
  const text = o && 'text' in o ? o : undefined;
  const visibleCounts = e.cards.filter(c => c.showAmount).length;
  return (
    <>
      {e.onlyCards && (
        <label className="flex items-center justify-between">
          Count display
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={
              !visibleCounts ? 'hidden' : visibleCounts === e.cards.length ? 'visible' : 'mixed'
            }
            onChange={ev => {
              const showAmount = ev.target.value === 'visible';
              e.change(item => (item.kind === 'card' ? { ...item, showAmount } : item));
            }}
          >
            {visibleCounts > 0 && visibleCounts < e.cards.length && (
              <option disabled value="mixed">
                Mixed
              </option>
            )}
            <option value="visible">Visible</option>
            <option value="hidden">Hidden</option>
          </select>
        </label>
      )}
      {g && (
        <>
          <Input
            className="h-9 px-2"
            placeholder="Group header"
            aria-label="Group header"
            maxLength={120}
            value={g.header}
            onChange={ev => e.updateGroup({ header: ev.target.value }, 'header')}
          />
          <label className="flex items-center justify-between">
            Show group total
            <Switch checked={g.showTotal} onCheckedChange={v => e.updateGroup({ showTotal: v })} />
          </label>
        </>
      )}
      {e.onlyCards && (e.cards.length > 1 || g) && (
        <LayoutSliders value={layout} change={(next, key) => e.arrangeCards(next, key)} />
      )}
      {o?.kind === 'card' && (
        <>
          {o.cardPoolNumber !== undefined && (
            <div className="text-xs text-muted-foreground">Pool card #{o.cardPoolNumber}</div>
          )}
          {card?.preview && (
            <div className="text-xs text-amber-600">Preview card • artwork may change</div>
          )}
          <details>
            <summary className="cursor-pointer text-xs">Replace card</summary>
            <CardSearchCommand
              id="canvas-replace-card"
              onSelectCard={(cardId, variantId) => e.flipOrReplace({ cardId, variantId })}
            />
          </details>
        </>
      )}
      {text && (
        <>
          <Textarea
            aria-label="Selected text"
            maxLength={1200}
            value={text.kind === 'headline' && text.mode === 'linked' ? e.draft.title : text.text}
            onChange={ev => e.editText(text.id, ev.target.value)}
          />
          <label className="flex items-center justify-between">
            Font size
            <input
              className="accent-[var(--workspace-accent)]"
              type="range"
              min="10"
              max="148"
              value={text.fontSize}
              onChange={ev =>
                e.change(
                  item =>
                    'fontSize' in item ? { ...item, fontSize: ev.target.valueAsNumber } : item,
                  'font',
                )
              }
            />
          </label>
        </>
      )}
      {o && 'color' in o && (
        <label className="flex items-center justify-between">
          {o.kind === 'note' ? 'Paper color' : 'Color'}
          <input
            type="color"
            className="h-8 w-12 cursor-pointer"
            value={o.color}
            onChange={ev =>
              e.change(
                item => ('color' in item ? { ...item, color: ev.target.value } : item),
                'color',
              )
            }
          />
        </label>
      )}
      {o && o.kind !== 'arrow' && (
        <label className="flex items-center justify-between">
          Rotation
          <input
            className="accent-[var(--workspace-accent)]"
            type="range"
            min="-180"
            max="180"
            value={o.rotation}
            onChange={ev =>
              e.change(
                item =>
                  item.kind === 'arrow' ? item : { ...item, rotation: ev.target.valueAsNumber },
                'rotation',
              )
            }
          />
        </label>
      )}
      <div className="flex items-center justify-between">
        <Action label="Move left" onClick={() => e.nudge(-5, 0)}>
          <ArrowLeft />
        </Action>
        <Action label="Move up" onClick={() => e.nudge(0, -5)}>
          <ArrowUp />
        </Action>
        <Action label="Move down" onClick={() => e.nudge(0, 5)}>
          <ArrowDown />
        </Action>
        <Action label="Move right" onClick={() => e.nudge(5, 0)}>
          <ArrowRight />
        </Action>
        <Action label="Send to back" onClick={() => e.stack(false)}>
          <SendToBack />
        </Action>
        <Action label="Bring to front" onClick={() => e.stack(true)}>
          <BringToFront />
        </Action>
      </div>
    </>
  );
}
