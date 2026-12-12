import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ExternalLink, Loader2, Search } from 'lucide-react';
import { useApplyWeekendMeleeIds, usePreviewWeekendMeleeIds } from '@/api/tournament-weekends';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import type {
  WeekendMeleePreview,
  WeekendMeleeRow,
} from '../../../../../../types/TournamentMeleeIds.ts';
import { getMeleeUrl } from './utils';

type Choice = { id: string; selected: boolean; manual: boolean };
const searchable = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const validId = (id: string) => /^[1-9]\d{0,14}$/.test(id);
const displayDate = (date: string) => format(parseISO(date), 'EEE d MMM');

export function WeekendMeleeDialog({ weekendId }: { weekendId: string }) {
  const [open, setOpen] = useState(false);
  const preview = usePreviewWeekendMeleeIds(weekendId);
  const apply = useApplyWeekendMeleeIds(weekendId);
  const find = () => {
    apply.reset();
    preview.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (apply.isPending) return;
        setOpen(next);
        if (next) find();
        else preview.cancel();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Search className="mr-2 size-4" />
          Find Melee IDs
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[92dvh] w-[96vw] max-w-6xl flex-col gap-3 overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Find Melee IDs</DialogTitle>
          <DialogDescription>
            Compare the names, dates and venues. Only selected tournaments will be updated.
          </DialogDescription>
        </DialogHeader>
        {preview.isPending && (
          <div role="status" className="flex items-center gap-2 py-6">
            <Loader2 className="size-4 animate-spin" />
            Checking this weekend’s results for Melee IDs…
          </div>
        )}
        {preview.isError && (
          <div role="alert">
            {preview.error.message}{' '}
            <Button variant="outline" onClick={find}>
              Retry
            </Button>
          </div>
        )}
        {preview.data && (
          <ReviewMeleeIds
            preview={preview.data}
            apply={apply}
            onRefresh={find}
            onClose={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReviewMeleeIds({
  preview,
  apply,
  onRefresh,
  onClose,
}: {
  preview: WeekendMeleePreview;
  apply: ReturnType<typeof useApplyWeekendMeleeIds>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      preview.rows.map(row => [
        row.tournamentId,
        {
          id: row.suggestedId ?? '',
          selected: row.status === 'suggested',
          manual: !row.suggestedId,
        },
      ]),
    ),
  );
  const [filter, setFilter] = useState('');
  const assignments = preview.rows
    .filter(row => choices[row.tournamentId].selected)
    .map(({ tournamentId, updatedAt }) => ({
      tournamentId,
      updatedAt,
      meleeId: choices[tournamentId].id,
    }));
  const duplicates = new Set(assignments.map(item => item.meleeId)).size !== assignments.length;
  const filtered = preview.rows.filter(row => {
    const id = choices[row.tournamentId].id;
    const event = preview.listings.find(listing => listing.meleeId === id);
    return searchable([row.name, row.venue, event?.name, event?.venue, id].join(' ')).includes(
      searchable(filter.trim()),
    );
  });
  const hiddenSelections =
    assignments.length - filtered.filter(row => choices[row.tournamentId].selected).length;
  const save = () =>
    apply.mutate(
      { date: preview.date, assignments },
      {
        onSuccess: ids => {
          toast({ title: 'Melee IDs assigned', description: `${ids.length} tournaments updated.` });
          onClose();
        },
      },
    );
  if (!preview.rows.length)
    return (
      <p className="py-4 text-sm">
        {preview.skipped
          ? 'All tournaments are already linked or imported.'
          : 'No tournaments synced for this weekend.'}
      </p>
    );
  return (
    <>
      {preview.warning && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {preview.warning}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-muted-foreground">
          {preview.checked} {preview.checked === 1 ? 'result' : 'results'} checked ·{' '}
          {preview.rows.filter(row => row.status === 'suggested').length} suggested ·{' '}
          {preview.rows.filter(row => row.status === 'review').length} to review ·{' '}
          {preview.rows.filter(row => row.status === 'missing').length} missing · {preview.skipped}{' '}
          already linked or imported
        </div>
        <div className="w-full sm:w-64">
          <Input
            type="search"
            aria-label="Filter tournaments"
            className="h-8"
            placeholder="Find name, venue or ID"
            value={filter}
            onChange={event => setFilter(event.target.value)}
          />
        </div>
      </div>
      <div className="min-h-32 overflow-y-auto rounded-md border">
        <div className="sticky top-0 z-10 hidden grid-cols-[1.25rem_1fr_1fr_13rem] gap-3 border-b bg-muted p-3 text-xs font-medium md:grid">
          <span />
          <span>SWUBASE name</span>
          <span>Listed name</span>
          <span>Match / Melee ID</span>
        </div>
        {!filtered.length && <p className="p-4 text-sm">No tournaments match this filter.</p>}
        <fieldset disabled={apply.isPending} className="min-w-0 divide-y">
          {filtered.map(row => (
            <MatchRow
              key={row.tournamentId}
              row={row}
              listings={preview.listings}
              choice={choices[row.tournamentId]}
              onChange={choice =>
                setChoices(current => ({ ...current, [row.tournamentId]: choice }))
              }
            />
          ))}
        </fieldset>
      </div>
      {hiddenSelections > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {hiddenSelections} selected outside this filter will also be updated.
        </p>
      )}
      {duplicates && (
        <p role="alert" className="text-sm text-destructive">
          Each Melee ID can be assigned only once.
        </p>
      )}
      {apply.isError && (
        <p role="alert" className="text-sm text-destructive">
          {apply.error.message}
        </p>
      )}
      <DialogFooter className="items-center sm:justify-between">
        <Button variant="ghost" disabled={apply.isPending} onClick={onRefresh}>
          Reload suggestions
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" disabled={apply.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!assignments.length || duplicates || apply.isPending} onClick={save}>
            {apply.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Apply{' '}
            {assignments.length} selected
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

function MatchRow({
  row,
  listings,
  choice,
  onChange,
}: {
  row: WeekendMeleeRow;
  listings: WeekendMeleePreview['listings'];
  choice: Choice;
  onChange: (choice: Choice) => void;
}) {
  const listing = listings.find(item => item.meleeId === choice.id);
  const changed = choice.id !== (row.suggestedId ?? '');
  const suggested = !changed && row.status === 'suggested';
  const dateConflict = listing && row.date !== listing.date;
  const conflictStyle = 'font-semibold text-amber-800 dark:text-amber-300';
  const dateStyle = dateConflict ? conflictStyle : '';
  const nameStyle =
    listing &&
    row.city &&
    (!searchable(listing.name).includes(searchable(row.city)) ||
      !searchable(row.name).includes(searchable(row.city)))
      ? conflictStyle
      : '';
  const review = Boolean(choice.id) || row.status === 'review';
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 p-3 text-sm md:grid-cols-[1.25rem_1fr_1fr_13rem]">
      <Checkbox
        className="mt-1"
        aria-label={`Assign ID to ${row.name}`}
        checked={choice.selected}
        disabled={!validId(choice.id)}
        onCheckedChange={value => onChange({ ...choice, selected: value === true })}
      />
      <div className="min-w-0 break-words">
        <span className="block text-xs text-muted-foreground md:hidden">SWUBASE name</span>
        <a
          href={`/tournaments/${row.tournamentId}/details`}
          target="_blank"
          rel="noreferrer"
          className={`font-semibold hover:underline ${nameStyle}`}
        >
          {row.name} <ExternalLink className="inline size-3" />
        </a>
        <div className="text-xs text-muted-foreground">{row.venue}</div>
        <div className="text-xs text-muted-foreground">
          <span className={dateStyle}>{displayDate(row.date)}</span> · {row.format}
        </div>
      </div>
      <div className="col-start-2 min-w-0 break-words md:col-start-auto">
        <span className="block text-xs text-muted-foreground md:hidden">Listed name</span>
        {listing && (
          <>
            <div className={`font-semibold ${nameStyle}`}>{listing.name}</div>
            <div className="text-xs text-muted-foreground">
              {[listing.venue, listing.city, listing.country].filter(Boolean).join(' · ')}
            </div>
            <div className="text-xs text-muted-foreground">
              <span className={dateStyle}>{displayDate(listing.date)}</span> · {listing.level}
            </div>
          </>
        )}
        {!!listings.length && (
          <select
            aria-label={`Listing for ${row.name}`}
            className="mt-1 h-8 w-full truncate rounded-md border bg-background px-2 text-xs"
            value={choice.manual ? '' : 'change'}
            onChange={e =>
              onChange({ id: e.target.value, selected: false, manual: !e.target.value })
            }
          >
            <option value="change" disabled>
              Change listing…
            </option>
            <option value="">Enter an ID manually</option>
            {listings.map(item => (
              <option value={item.meleeId} key={item.meleeId}>
                {item.name} · {displayDate(item.date)} · {item.meleeId}
              </option>
            ))}
          </select>
        )}
        {choice.manual && (
          <Input
            aria-label={`Melee ID for ${row.name}`}
            inputMode="numeric"
            placeholder="Melee ID"
            className="mt-1 h-8"
            value={choice.id}
            onChange={e => onChange({ id: e.target.value.trim(), manual: true, selected: false })}
          />
        )}
      </div>
      <div className="col-start-2 space-y-1 md:col-start-auto">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={suggested ? 'success' : review ? 'warning' : 'secondary'}>
            {suggested ? 'Suggested' : review ? 'Review' : 'Missing'}
          </Badge>
          {validId(choice.id) && (
            <a
              className="font-medium tabular-nums text-foreground underline underline-offset-2"
              href={getMeleeUrl(choice.id)!}
              target="_blank"
              rel="noreferrer"
            >
              {choice.id} <ExternalLink className="inline size-3" />
            </a>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {changed
            ? choice.id && !validId(choice.id)
              ? 'Enter a positive numeric Melee ID.'
              : 'Check the box to include the new ID.'
            : row.reason}
        </p>
      </div>
    </div>
  );
}
