import { useId, useState } from 'react';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  History,
  Info,
  Loader2,
  PencilLine,
  Plus,
  Users,
} from 'lucide-react';
import { useDeckHistory, useSaveVersion, historyPageSize } from '@/api/decks/useDeckHistory.ts';
import { useGetDeckCards } from '@/api/decks/useGetDeckCards.ts';
import { deckKeys } from '@/api/decks/queryKeys.ts';
import { refreshDeck } from '@/api/decks/deckWrites.ts';
import { useUser } from '@/hooks/useUser.ts';
import { toast } from '@/hooks/use-toast.ts';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import type { DeckData } from '../../../../../../types/Deck.ts';
import type { VersionEntry } from '../../../../../../types/DeckVersion.ts';
import HistoryRow from './HistoryRow.tsx';

function VersionHelp() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="iconSmall"
          variant="ghost"
          aria-label="About versions"
          className="text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
        >
          <Info />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="About versions"
        className="max-w-[calc(100vw-2rem)] space-y-2 text-sm leading-5"
      >
        <strong>What gets saved?</strong>
        <p>
          Each version keeps the deck details, main deck and sideboard. The maybeboard stays on the
          current deck.
        </p>
        <p>
          Anyone who can view the deck can see its history and notes. Editors can use the pencil to
          update a saved note without creating a version.
        </p>
        <p>A link to current changes follows your edits until you save that version.</p>
      </PopoverContent>
    </Popover>
  );
}

function VersionForm({
  detail,
  current,
  updatedAt,
  fetching,
  draft,
  setDraft,
}: {
  detail: DeckData;
  current?: VersionEntry;
  updatedAt: string;
  fetching: boolean;
  draft: string | null;
  setDraft: (value: string | null) => void;
}) {
  const id = detail.deck.id;
  const client = useQueryClient();
  const viewer = useUser();
  const addingNote = draft !== null;
  const noteHint = useId();
  const cards = useGetDeckCards(id);
  const save = useSaveVersion(id);
  const pending = useIsMutating({ mutationKey: deckKeys.write(id, viewer?.id) }) > 0;
  const canSave = !current || current.cardChanges + current.metadataChanges > 0;
  const stale =
    updatedAt !== detail.deck.updatedAt ||
    (cards.data?.updatedAt && cards.data.updatedAt !== updatedAt);
  const writing = pending || fetching || cards.isFetching;
  const disabled = !canSave || writing || !cards.data || !!cards.error || !!stale;
  if (!canSave && !pending && !addingNote && !save.error && !stale && !cards.error) return null;
  const saveLabel = current ? 'Save v' + current.number : 'Save first version';
  return (
    <div className="space-y-2.5 px-4 pb-4">
      {!current && (
        <div className="max-w-[26ch] text-balance text-[13px] leading-[1.45]! text-foreground/70">
          Save your deck now to compare changes later.
        </div>
      )}
      {addingNote && (
        <div className="space-y-1.5">
          <Input
            autoFocus
            aria-label="Version note"
            aria-describedby={noteHint}
            placeholder="What changed?"
            className="h-9 bg-background/80 px-3 text-sm"
            maxLength={500}
            value={draft}
            onChange={event => setDraft(event.target.value)}
            disabled={save.isPending}
          />
          <div
            id={noteHint}
            className="flex items-center gap-1.5 text-xs leading-4! text-foreground/65"
          >
            <Eye className="size-3.5 shrink-0" />
            Anyone who can view the deck can read this note.
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="h-9 flex-1 gap-1.5 rounded-lg px-2 @[320px]/versions:px-3 text-[13px] font-semibold disabled:bg-muted/70 disabled:text-foreground/60 disabled:opacity-100"
          size="sm"
          disabled={disabled}
          onClick={() =>
            save.mutate(
              {
                changeNote: draft ?? '',
                expectedVersionId: current?.id ?? null,
                expectedUpdatedAt: detail.deck.updatedAt,
              },
              {
                onSuccess: result => {
                  setDraft(null);
                  toast({ title: 'Saved v' + result.number });
                },
              },
            )
          }
        >
          {writing ? <Loader2 className="animate-spin" /> : canSave ? <Plus /> : <Check />}
          {save.isPending
            ? 'Saving…'
            : pending
              ? 'Waiting for edits…'
              : !canSave
                ? 'All changes saved'
                : saveLabel}
        </Button>
        {(canSave || addingNote) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 rounded-lg bg-card/60 px-2 @[320px]/versions:px-3 text-[13px] shadow-none"
            disabled={save.isPending}
            aria-expanded={addingNote}
            onClick={() => setDraft(addingNote ? null : '')}
          >
            {!addingNote && <PencilLine className="hidden size-3.5 @[320px]/versions:block" />}
            {addingNote ? 'Remove note' : 'Add note'}
          </Button>
        )}
      </div>
      {save.error && (
        <div role="alert" className="text-xs text-destructive">
          {save.error.message}
        </div>
      )}
      {!writing && (stale || cards.error) && (
        <div role="alert" className="text-xs">
          Refresh the deck to review the latest changes.
          <Button size="sm" variant="link" onClick={() => void refreshDeck(client, id)}>
            Refresh deck
          </Button>
        </div>
      )}
    </div>
  );
}

export default function DeckVersions({
  detail,
  editable,
}: {
  detail: DeckData;
  editable: boolean;
}) {
  const id = detail.reference?.deckId ?? detail.deck.id;
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const history = useDeckHistory(id, offset);
  const { data, error, isFetching } = history;
  const first = data?.entries[0];
  const empty = data && !first && !offset && !error;
  if (!editable && empty) return null;
  return (
    <section
      aria-label="Versions"
      className="support-accent @container/versions relative isolate w-full min-w-0 overflow-hidden rounded-xl border bg-card text-sm text-card-foreground shadow-sm"
    >
      {empty && !detail.teamEditor && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 right-0 -z-10 hidden @[280px]/versions:block h-28 w-36 bg-radial-[at_85%_15%] from-primary/10 to-transparent to-75%"
        >
          <div className="absolute top-5 right-6 h-12 w-9 rotate-[18deg] rounded-md border border-primary/50 bg-primary/10" />
          <div className="absolute top-5 right-9 h-12 w-9 -rotate-[12deg] rounded-md border border-primary/60 bg-card p-1">
            <div className="grid size-full place-items-center rounded-xs border border-primary/35 bg-primary/10">
              <span className="text-base text-primary">✦</span>
            </div>
          </div>
        </div>
      )}
      <header className="flex items-center gap-1 px-4 pt-3.5 pb-2.5">
        <History aria-hidden className="mr-1 size-[18px] text-primary" />
        <h3 className="m-0! border-0! p-0! text-base! leading-6! font-semibold!">Versions</h3>
        <VersionHelp />
        {detail.teamEditor && (
          <span className="ml-auto flex items-center gap-1 text-xs text-foreground/70">
            <Users className="size-3.5" /> Shared editing
          </span>
        )}
      </header>
      {error ? (
        <div role="alert" className="px-4 pb-3">
          Could not load versions.{' '}
          <Button size="sm" variant="link" onClick={() => void history.refetch()}>
            Retry
          </Button>
        </div>
      ) : !data ? (
        <div
          role="status"
          className="flex items-center gap-2 px-4 pb-4 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          Loading versions…
        </div>
      ) : (
        <>
          {editable && !offset && (
            <VersionForm
              detail={detail}
              current={first}
              updatedAt={data.updatedAt}
              fetching={isFetching}
              draft={draft}
              setDraft={setDraft}
            />
          )}
          {first && (
            <ol
              className={cn(
                'm-0! list-none! px-4! pb-4!',
                editable &&
                  !offset &&
                  (first.cardChanges + first.metadataChanges > 0 || draft !== null) &&
                  'border-t pt-4!',
              )}
            >
              {data.entries.map(entry => (
                <HistoryRow
                  key={entry.id}
                  id={id}
                  entry={entry}
                  selected={entry.savedAt ? entry.id === detail.deck.id : id === detail.deck.id}
                  canEditNote={editable || data.canEditNotes}
                />
              ))}
            </ol>
          )}
        </>
      )}
      {(offset > 0 || data?.hasMore) && (
        <div className="flex justify-between gap-2 border-t px-3 py-2">
          <Button
            variant="ghost"
            size="xs"
            disabled={offset === 0}
            onClick={() => setOffset(offset - historyPageSize)}
          >
            <ChevronLeft />
            Newer
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={!data?.hasMore}
            onClick={() => setOffset(offset + historyPageSize)}
          >
            Older
            <ChevronRight />
          </Button>
        </div>
      )}
    </section>
  );
}
