import { useId, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Check, Info, Link2, PencilLine } from 'lucide-react';
import { useUpdateVersionNote } from '@/api/decks/useDeckHistory.ts';
import { Button } from '@/components/ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import { Textarea } from '@/components/ui/textarea.tsx';
import { toast } from '@/hooks/use-toast.ts';
import { cn } from '@/lib/utils.ts';
import type { VersionEntry } from '../../../../../../types/DeckVersion.ts';
import VersionChanges from './VersionChanges.tsx';

function VersionInfo({ entry }: { entry: VersionEntry }) {
  if (!entry.savedAt) return null;
  return (
    <Popover hover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="shrink-0 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={'About v' + entry.number}
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={'About v' + entry.number}
        onOpenAutoFocus={e => e.preventDefault()}
        onCloseAutoFocus={e => e.preventDefault()}
        className="w-fit max-w-[min(18rem,calc(100vw-2rem))] space-y-1 p-3 text-xs [overflow-wrap:anywhere]"
      >
        {entry.changeNote && (
          <div className="font-semibold whitespace-pre-wrap">{entry.changeNote}</div>
        )}
        <div>
          {entry.automatic ? 'Automatic snapshot' : 'Saved by ' + (entry.savedBy ?? 'Former user')}
        </div>
        <time className="block text-muted-foreground" dateTime={entry.savedAt}>
          {new Date(entry.savedAt).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'long',
          })}
        </time>
      </PopoverContent>
    </Popover>
  );
}

function NoteEditor({ id, entry, close }: { id: string; entry: VersionEntry; close: () => void }) {
  const update = useUpdateVersionNote(id, entry.id);
  const [original, setOriginal] = useState(entry.changeNote);
  const [draft, setDraft] = useState(entry.changeNote ?? '');
  const hint = useId();
  // A successful save refreshes the entry before the mutation closes the editor.
  const conflict = !update.isPending && original !== entry.changeNote;
  const disabled = update.isPending || conflict || (draft.trim() || null) === original;
  return (
    <form
      className="mt-1.5 space-y-2"
      onSubmit={event => {
        event.preventDefault();
        if (disabled) return;
        update.mutate({ expectedChangeNote: original, changeNote: draft }, { onSuccess: close });
      }}
    >
      <Textarea
        autoFocus
        aria-label={'Note for v' + entry.number}
        aria-describedby={hint}
        rows={2}
        placeholder="What changed?"
        className="min-h-16 resize-y px-2 py-1.5 text-sm"
        value={draft}
        maxLength={500}
        disabled={update.isPending}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && !update.isPending) close();
        }}
      />
      <p id={hint} className="text-xs text-muted-foreground">
        Anyone who can view the deck can read this note.
      </p>
      {conflict ? (
        <div role="alert" className="space-y-1 text-xs">
          <strong>This note changed while you were editing.</strong>
          <div className="whitespace-pre-wrap">{entry.changeNote || 'The note was removed.'}</div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              update.reset();
              setOriginal(entry.changeNote);
            }}
          >
            Keep my draft
          </Button>
        </div>
      ) : (
        update.error && (
          <div role="alert" className="text-xs text-destructive">
            {update.error.message}
          </div>
        )
      )}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" disabled={update.isPending} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={disabled}>
          {update.isPending ? 'Saving…' : !draft.trim() && original ? 'Remove note' : 'Save note'}
        </Button>
      </div>
    </form>
  );
}

export default function HistoryRow({
  id,
  entry,
  selected,
  canEditNote,
}: {
  id: string;
  entry: VersionEntry;
  selected: boolean;
  canEditNote: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const saved = !!entry.savedAt;
  const title = saved ? 'Saved v' + entry.number : 'Current changes · v' + entry.number;
  const editLabel = entry.changeNote
    ? 'Edit note for v' + entry.number
    : 'Add note to v' + entry.number;
  const name = saved
    ? entry.changeNote || (entry.number === 1 ? 'Initial version' : 'Saved version')
    : 'Current changes';
  const hasChanges = entry.cardChanges + entry.metadataChanges > 0;
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.origin + '/decks/' + entry.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: 'Could not copy the version link', variant: 'destructive' });
    }
  }
  return (
    <li className="relative min-w-0 pb-4 pl-5 last:pb-0 [overflow-wrap:anywhere] before:absolute before:inset-y-0 before:left-1 before:w-px before:bg-border first:before:top-3 last:before:bottom-auto last:before:h-3 only:before:hidden">
      <span
        aria-hidden
        className={cn(
          'absolute top-2 left-0 size-[9px] rounded-full border-2 ring-[3px] ring-card',
          selected
            ? 'border-primary bg-primary'
            : !saved
              ? 'border-primary bg-card'
              : 'border-muted-foreground/60 bg-card',
        )}
      />
      <div className="flex min-w-0 items-center">
        <Link
          to="/decks/$deckId"
          params={{ deckId: saved ? entry.id : id }}
          aria-label={entry.changeNote ? title + ' · ' + entry.changeNote : title}
          aria-current={selected ? 'page' : undefined}
          className="group inline-flex min-w-0 items-center gap-2 rounded-sm text-sm leading-6! font-semibold focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            className={cn(
              'shrink-0 rounded px-1.5 text-xs leading-5! font-semibold tabular-nums',
              selected
                ? 'bg-primary text-primary-foreground'
                : !saved
                  ? 'text-primary ring-1 ring-primary/50 ring-inset'
                  : 'bg-muted/50 text-foreground',
            )}
          >
            v{entry.number}
          </span>
          <span className="truncate underline-offset-2 group-hover:underline">{name}</span>
        </Link>
        <VersionInfo entry={entry} />
        {saved && canEditNote && (
          <button
            type="button"
            className="shrink-0 rounded-sm p-1 text-muted-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={editLabel}
            title={editLabel}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            <PencilLine className="size-3.5" />
          </button>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-1">
          {entry.savedAt && (
            <time
              className="text-[10px] whitespace-nowrap text-muted-foreground tabular-nums"
              dateTime={entry.savedAt}
            >
              {new Date(entry.savedAt).toLocaleDateString(undefined, { dateStyle: 'short' })}
            </time>
          )}
          <Button
            type="button"
            variant="ghost"
            size="iconMedium"
            className="-my-1 -mr-1.5 text-muted-foreground hover:text-foreground"
            aria-label={copied ? 'Link copied' : 'Copy link to ' + title}
            title={saved ? 'Copy version link' : 'Copy link to current changes'}
            onClick={() => void copy()}
          >
            {copied ? <Check className="text-primary" /> : <Link2 />}
          </Button>
        </div>
      </div>
      {saved && canEditNote && editing && (
        <NoteEditor id={id} entry={entry} close={() => setEditing(false)} />
      )}
      {!saved && !hasChanges && (
        <div className="text-xs leading-5! text-foreground/65">
          Up to date with v{entry.number - 1}
        </div>
      )}
      {entry.number > 1 && hasChanges && entry.diff && <VersionChanges diff={entry.diff} />}
    </li>
  );
}
