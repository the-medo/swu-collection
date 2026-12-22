import { useState } from 'react';
import { Check, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import type { Editor } from './useEditor';

export function VariantDialog({ e }: { e: Editor }) {
  const [open, setOpen] = useState(false);
  const card = e.single;
  if (card?.kind !== 'card') return null;
  const data = e.catalog[card.cardId];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          title="Change printing"
          disabled={!data}
          className="gap-1.5 px-2"
        >
          <Images />
          Variant
        </Button>
      </DialogTrigger>
      <DialogContent className="amp-block max-w-md gap-4 rounded-2xl p-4">
        <DialogHeader>
          <DialogTitle>Choose variant</DialogTitle>
          <DialogDescription>{data?.name}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2">
          {Object.values(data?.variants ?? {}).map(v => {
            if (!v) return null;
            const active = card.variantId === v.variantId;
            const src = getCardImageUrl(v.image[card.face] || v.image.front);
            return (
              <button
                key={v.variantId}
                data-variant={v.variantId}
                aria-pressed={active}
                className="relative flex min-w-0 flex-col items-center gap-1 rounded-xl border p-2 text-center text-xs hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/10"
                onClick={() => {
                  if (!active) e.flipOrReplace({ cardId: card.cardId, variantId: v.variantId });
                  setOpen(false);
                }}
              >
                <img
                  className="h-28 w-full rounded-md object-contain"
                  alt=""
                  loading="lazy"
                  src={src}
                  onError={ev => {
                    ev.currentTarget.style.visibility = 'hidden';
                  }}
                />
                <span className="font-medium">{v.variantName}</span>
                <span className="text-muted-foreground">
                  {v.set} · {v.cardNo}
                </span>
                {active && (
                  <Check className="absolute top-1 right-1 size-5 rounded-full bg-primary p-0.5 text-primary-foreground" />
                )}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
