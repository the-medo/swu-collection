import { useId, useState } from 'react';
import { LeaderBaseArtwork } from '@/components/app/global/LeaderBaseArtwork.tsx';
import DeckPreviewDialog from '@/components/app/decks/DeckPreviewDialog.tsx';
import { List, ArrowRight, ChevronDown, ChevronRight, Layers, LockKeyhole } from 'lucide-react';
import { useCrossfireDeck } from '@/api/crossfire/useCrossfireDecks.ts';
import { DeckPicker } from '@/components/app/global/DeckPicker/DeckPicker.tsx';

import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog.tsx';
import chopper from '@/assets/crossfire/chopper-sec147.webp';
import { InvitationPortraits } from './InvitationPortraits.tsx';
import type { CrossfireDeckSummary } from '../../../../../shared/types/crossfire-decks.ts';

type Props = {
  sessionId: string;
  deck?: CrossfireDeckSummary;
  selectedId?: string;
  disabled: boolean;
};

function DeckChoices({
  sessionId,
  selectedId,
  onConfirm,
}: {
  sessionId: string;
  selectedId?: string;
  onConfirm?: (id: string) => void;
}) {
  const [draft, setDraft] = useState(selectedId);
  const selected = useCrossfireDeck(sessionId, draft);
  return (
    <div className="cf-deck-picker flex h-[min(36rem,calc(100dvh-11rem))] min-h-80 min-w-0 flex-col">
      <DeckPicker
        fillHeight
        crossfireSessionId={sessionId}
        selected={draft}
        onSelect={setDraft}
        galleryArtwork={choice => (
          <InvitationPortraits
            leaderId={choice.leaderId ?? undefined}
            baseId={choice.baseId ?? undefined}
            stacked
          />
        )}
      />
      <div className="cf-linked-deck flex shrink-0 flex-wrap items-center gap-2 border-t bg-background/50 px-3 py-3 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3" aria-live="polite">
          {selected.data && !selected.isError ? (
            <>
              <LeaderBaseArtwork
                leaderId={selected.data.leaderId}
                baseKey={selected.data.baseId}
                size="compact"
                className="hidden sm:block"
              />
              <div className="min-w-0">
                <span className="block text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
                  {onConfirm ? 'Selected deck' : 'SWUBOT deck'}
                </span>
                <strong className="block truncate text-sm" title={selected.data.name}>
                  {selected.data.name || 'Untitled deck'}
                </strong>
              </div>
            </>
          ) : draft ? (
            selected.isError ? (
              <p role="alert" className="text-xs">
                Deck unavailable.{' '}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void selected.refetch()}
                >
                  Try again
                </Button>
              </p>
            ) : (
              <p className="text-sm">Loading deck…</p>
            )
          ) : (
            <span className="text-xs text-muted-foreground">Choose a deck above</span>
          )}
        </div>
        {selected.data && !selected.isError && (
          <DeckPreviewDialog
            deckId={selected.data.id}
            compact={false}
            trigger={
              <Button
                type="button"
                variant="outline"
                aria-label="View selected decklist"
                className="px-2 sm:px-3"
              >
                <List />
                <span className="hidden sm:inline">View list</span>
              </Button>
            }
          />
        )}
        <DialogClose asChild>
          <Button type="button" variant="ghost" className="hidden sm:flex">
            Cancel
          </Button>
        </DialogClose>
        {onConfirm ? (
          <Button
            type="button"
            disabled={!selected.data || selected.isError}
            onClick={() => draft && onConfirm(draft)}
          >
            Select deck <ArrowRight />
          </Button>
        ) : (
          <Button type="button" disabled>
            <LockKeyhole size={16} />
            Start practice
          </Button>
        )}
      </div>
    </div>
  );
}

export function MatchupDeck({
  sessionId,
  deck,
  selectedId,
  disabled,
  onSelect,
  name,
  detail,
}: Props & {
  onSelect: (id: string) => void;
  name: string;
  detail: string;
}) {
  const [open, setOpen] = useState(false);
  const descriptionId = useId();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="cf-selected-deck cf-seat"
          aria-label="Choose your deck"
          aria-describedby={descriptionId}
          disabled={disabled}
        >
          <span className="cf-cap">Your deck</span>
          {deck?.leaderId || deck?.baseId ? (
            <InvitationPortraits
              leaderId={deck.leaderId ?? undefined}
              baseId={deck.baseId ?? undefined}
              stacked
            />
          ) : (
            <span className="cf-card-stack grid place-items-center rounded-xl border border-dashed border-white/40 bg-black/20">
              <Layers size={36} />
            </span>
          )}
          <span className="flex max-w-full items-center gap-2">
            <strong className="truncate text-lg tracking-tight sm:text-xl" title={name}>
              {name}
            </strong>
            <ChevronDown size={18} className="shrink-0" />
          </span>
          <small className="text-xs text-[#ccdbdf]">{detail}</small>
        </button>
      </DialogTrigger>
      <span id={descriptionId} className="sr-only" aria-live="polite">
        {name} · {detail}
      </span>
      <DialogContent
        className="cf-library-dialog max-w-[960px] gap-3 p-0 pt-4 rounded-2xl"
        aria-describedby={undefined}
      >
        <div className="px-5">
          <DialogTitle>Choose your deck</DialogTitle>
        </div>
        <DeckChoices
          sessionId={sessionId}
          selectedId={selectedId}
          onConfirm={id => {
            onSelect(id);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

// Chopper, War Hero (SEC 147), illustrated by Luke Harrington.
function Chopper() {
  const clip = useId();
  return (
    <svg viewBox="63 66 184 128" className="cf-chopper" aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <path d="M75 196 L77 177 L80 163 L96 157 L99 147 L80 155 Q65 164 65 150 L75 114 L77 112 L76 108 L91 93 L96 95 L97 98 L83 110 L90 110 L101 96 L104 99 L95 113 L87 116 L82 142 L99 138 L110 104 Q112 99 129 92 Q130 82 145 81 L145 69 L147 68 L149 80 Q165 79 168 86 Q190 88 196 97 L214 129 L231 126 L224 97 L216 96 L205 84 L206 81 L212 82 L223 90 L225 88 L212 79 L214 75 L227 82 L233 86 L233 93 L243 130 Q246 142 232 140 L215 141 L217 146 Q240 139 246 196 Z" />
        </clipPath>
      </defs>
      <image
        clipPath={`url(#${clip})`}
        href={chopper}
        width="300"
        height="419"
        preserveAspectRatio="xMinYMin meet"
      />
    </svg>
  );
}

export function SwubotPreview({ sessionId, deck, disabled }: Props) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="cf-swubot" disabled={disabled}>
          <Chopper />
          <span className="flex flex-col gap-0.5 sm:text-left">
            <strong>Play SWUBOT</strong>
            <small className="hidden text-xs text-[#ccdbdf] sm:block">Solo practice</small>
          </span>
          <span className="rounded-md bg-amber-700/35 px-2 py-1 text-[10px] font-semibold text-amber-200 sm:ml-auto">
            Coming soon
          </span>
          <ChevronRight className="hidden size-4 sm:block" />
        </button>
      </DialogTrigger>
      <DialogContent className="cf-library-dialog max-w-[960px] gap-3 p-0 pt-4 rounded-2xl">
        <div className="flex items-center gap-3 pl-4 pr-12">
          <div className="grid size-12 shrink-0 place-items-end overflow-hidden rounded-xl border bg-muted">
            <Chopper />
          </div>
          <div className="min-w-0">
            <DialogTitle>Choose SWUBOT’s deck</DialogTitle>
            <DialogDescription className="truncate text-xs">
              Solo practice is coming soon. Preview a deck
              {deck ? ` against ${deck.name || 'your deck'}` : ''}.
            </DialogDescription>
          </div>
        </div>
        <DeckChoices sessionId={sessionId} />
      </DialogContent>
    </Dialog>
  );
}
