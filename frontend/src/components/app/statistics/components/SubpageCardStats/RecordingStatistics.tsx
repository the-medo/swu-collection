import { useState } from 'react';
import { Activity, ChevronDown } from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import {
  useRecordingStatistics,
  type RecordingPeriod,
} from '@/api/crossfire/useRecordingStatistics.ts';
import { Button } from '@/components/ui/button.tsx';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group.tsx';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table.tsx';

type Props = { deckId: string; gameNumber?: 1 | 2; revision: string };
export default function RecordingStatistics(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <section
      className="min-w-0 rounded-lg border bg-card"
      aria-label="Private recording statistics"
    >
      <button
        className="flex w-full items-center gap-2 rounded-lg p-4 text-left text-sm font-medium hover:bg-muted/60"
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <Activity size={18} className="text-primary" /> Karabast recording statistics
        <ChevronDown size={16} className={open ? 'ml-auto rotate-180' : 'ml-auto'} />
      </button>
      {open && <Details {...props} />}
    </section>
  );
}
function Details({ deckId, gameNumber, revision }: Props) {
  const [period, setPeriod] = useState<RecordingPeriod>('meta');
  const [rounds, setRounds] = useState(false);
  const stats = useRecordingStatistics(deckId, period, gameNumber, revision);
  const catalog = useCardList();
  const data = stats.data;
  return (
    <div className="flex min-w-0 flex-col gap-3 p-4 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          type="single"
          aria-label="Recording period"
          value={period}
          onValueChange={v => {
            if (v === 'meta' || v === 'set' || v === 'all') setPeriod(v);
          }}
        >
          <ToggleGroupItem value="meta">Current meta</ToggleGroupItem>
          <ToggleGroupItem value="set">Current set</ToggleGroupItem>
          <ToggleGroupItem value="all">All time</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          type="single"
          aria-label="Recording breakdown"
          value={rounds ? 'rounds' : 'cards'}
          onValueChange={v => {
            if (v) setRounds(v === 'rounds');
          }}
        >
          <ToggleGroupItem value="cards">Cards</ToggleGroupItem>
          <ToggleGroupItem value="rounds">Rounds</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p className="text-xs text-muted-foreground">
        Your complete recordings for this deck across versions. Only the recording period and
        sideboard filters apply. Counts are based on visible actions.
      </p>
      {stats.isPending ? (
        <p role="status">Loading recordings…</p>
      ) : stats.isError ? (
        <div role="alert">
          Could not load recording statistics.{' '}
          <Button variant="outline" size="sm" onClick={() => void stats.refetch()}>
            Retry
          </Button>
        </div>
      ) : !data?.games ? (
        <p className="text-sm">No complete recordings for this selection.</p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {data.games} recorded {data.games === 1 ? 'game' : 'games'}{' '}
            {data.groups.map(
              g =>
                g.window && (
                  <span key={g.format} className="ml-2 text-muted-foreground">
                    {g.window.name} · since {g.window.start}
                  </span>
                ),
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {rounds
              ? 'Each row averages games that reached that round. HP, hand and resources reflect the last observed position.'
              : 'Totals across games, with the average round of first play. Damage includes only hits with a single identified source.'}
          </p>
          <div className="overflow-x-auto">
            <Table className="whitespace-nowrap text-right tabular-nums">
              <TableHeader>
                <TableRow>
                  {(rounds
                    ? [
                        'Round',
                        'Games',
                        'Base HP',
                        'Opp. HP',
                        'Hand',
                        'Resources',
                        'Ready',
                        'Actions',
                        'Opp. actions',
                        'Seconds',
                      ]
                    : [
                        'Card',
                        'Main games',
                        'Drawn',
                        'Resourced',
                        'Played',
                        'First play',
                        'Attacks',
                        'Abilities',
                        'Damage',
                        'Paid',
                        'In',
                        'Out',
                      ]
                  ).map((h, i) => (
                    <TableHead key={h} className={i ? 'text-right' : 'text-left'}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rounds
                  ? data.rounds.map(r => (
                      <TableRow key={r.round}>
                        <TableCell className="text-left">{r.round}</TableCell>
                        {[
                          r.games,
                          r.baseHp,
                          r.opponentHp,
                          r.hand,
                          r.resources,
                          r.ready,
                          r.actions,
                          r.opponentActions,
                          r.durationMs === null ? null : Math.round(r.durationMs / 1000),
                        ].map((v, i) => (
                          <TableCell key={i}>{v ?? '–'}</TableCell>
                        ))}
                      </TableRow>
                    ))
                  : data.cards.map(c => (
                      <TableRow key={c.cardId}>
                        <TableCell className="text-left font-medium">
                          {catalog.data?.cards[c.cardId]?.name ?? c.cardId}
                        </TableCell>
                        {[
                          c.copies === null ? null : c.mainGames,
                          c.drawn,
                          c.resourced,
                          c.played,
                          c.firstPlayed,
                          c.attacks,
                          c.abilities,
                          c.damage,
                          c.paid,
                          c.boardedIn,
                          c.boardedOut,
                        ].map((v, i) => (
                          <TableCell key={i}>{v ?? '–'}</TableCell>
                        ))}
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
