import { useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import Flag from '@/components/app/global/Flag';
import type { CountryCode } from '../../../../../server/db/lists';
import { isLimitedFormat, formatDataById } from '../../../../../types/Format';
import { SetIconImage } from '@/components/app/global/icons/SetIcon';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  FileQuestion,
  Layers,
  PackageOpen,
  Search,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  dateLabel,
  formatLabel,
  formatName,
  limitedSet,
  isTopEight,
  matchRecord,
  ordinal,
  stats,
  winRate,
  type Result,
  type ResultCard,
} from './results';

export type OpenResult = (result: Result, button: HTMLButtonElement) => void;

export function TournamentName({
  name,
  countryCode,
}: {
  name: string;
  countryCode?: string | null;
}) {
  return (
    <>
      {countryCode && (
        <Flag
          countryCode={countryCode as CountryCode}
          className="mr-1.5 inline-block w-[1.2em] rounded-xs align-[-0.06em]"
        />
      )}
      {name}
    </>
  );
}

export function Art({ leader }: { leader: ResultCard }) {
  const src = getCardImageUrl(leader.back || leader.front);
  return (
    <span className="mp-face" style={{ backgroundColor: leader.color }}>
      {src && (
        <img
          loading="lazy"
          src={src}
          alt=""
          style={{ transform: 'translate(-' + (leader.x ?? 50) + '%, -' + (leader.y ?? 28) + '%)' }}
        />
      )}
    </span>
  );
}

export function Metrics({ rows }: { rows: Result[] }) {
  const n = stats(rows);
  return (
    <dl className="mp-metrics">
      <div>
        <dt>Events</dt>
        <dd>{n.entries}</dd>
      </div>
      <div>
        <dt>Win rate</dt>
        <dd>{winRate(n.rate)}</dd>
      </div>
      <div>
        <dt>Top 8</dt>
        <dd>{n.top}</dd>
      </div>
      <div>
        <dt>Wins</dt>
        <dd>
          <Trophy size={18} />
          {n.titles}
        </dd>
      </div>
    </dl>
  );
}

function Placement({ row }: { row: Result }) {
  const won = row.completed && row.place === 1;
  return (
    <span className={cn('mp-place', isTopEight(row) && 'mp-cut', won && 'mp-won')}>
      {won && <Trophy size={13} />}
      {row.place ? ordinal(row.place) : '—'}
    </span>
  );
}

function RecordLine({ row }: { row: Result }) {
  const parsed = matchRecord(row.record);
  return (
    <span
      className="mp-record"
      aria-label={
        parsed
          ? parsed.wins + ' wins, ' + parsed.losses + ' losses, ' + parsed.draws + ' draws'
          : undefined
      }
    >
      {parsed ? [parsed.wins, parsed.losses, parsed.draws].join('–') : row.record || '—'}
    </span>
  );
}

function DeckLink({ deck, children }: { deck: NonNullable<Result['deck']>; children: ReactNode }) {
  if (deck.id)
    return (
      <Link to="/decks/$deckId" params={{ deckId: deck.id }} title={deck.name}>
        {children}
      </Link>
    );
  if (deck.meleeId)
    return (
      <a target="_blank" rel="noreferrer" href={'https://melee.gg/Decklist/View/' + deck.meleeId}>
        {children}
      </a>
    );
  return <>{children}</>;
}

function ResultDeck({ row }: { row: Result }) {
  const { deck } = row;
  if (deck)
    return (
      <span className="mp-deck">
        {deck.leaders[0] && <Art leader={deck.leaders[0]} />}
        <span className="mp-detail">
          <strong>
            <DeckLink deck={deck}>
              {deck.leaders.map(c => c.name).join(' + ') || deck.name}
            </DeckLink>
          </strong>
          <small>{deck.base?.name ?? (deck.id ? 'SWUBase deck' : 'Melee deck')}</small>
        </span>
      </span>
    );

  const limited = isLimitedFormat(row.formatId);
  const Icon = !limited ? FileQuestion : row.formatId === 3 ? PackageOpen : Layers;
  return (
    <span className={cn('mp-deck mp-no-list', limited && 'mp-limited')}>
      <span className="mp-face">
        <Icon size={19} />
      </span>
      <span className="mp-detail">
        <strong>{formatName(row)}</strong>
        <small>{limitedSet(row)?.name ?? 'No decklist'}</small>
      </span>
    </span>
  );
}

export function Results({
  rows,
  open,
  title = 'Tournament results',
  searchable,
  clearLeader,
}: {
  rows: Result[];
  open: OpenResult;
  title?: string;
  searchable: boolean;
  clearLeader?: () => void;
}) {
  const formats = [...new Set(rows.map(row => row.formatId))];
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const [format, setFormat] = useState('all');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(6);
  const [oldest, setOldest] = useState(false);
  const shown = rows.filter(r => {
    const formatMatch =
      format === 'all' ||
      (format === 'limited' ? isLimitedFormat(r.formatId) : String(r.formatId) === format);
    const placementMatch =
      filter === 'all' || (filter === 'cut' ? isTopEight(r) : r.completed && r.place === 1);
    return (
      formatMatch &&
      placementMatch &&
      (!term ||
        [
          r.event,
          r.typeName,
          formatLabel(r),
          r.deck?.name,
          r.deck?.base?.name,
          ...(r.deck?.leaders.map(c => c.name) ?? []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term))
    );
  });
  if (oldest) shown.reverse();
  return (
    <section className="mp-panel mp-results" aria-label="Tournament results">
      <div className="mp-section-title">
        <h2>
          {title} <small>{shown.length}</small>
          {clearLeader && (
            <button className="mp-icon" aria-label="Clear leader filter" onClick={clearLeader}>
              <X size={15} />
            </button>
          )}
        </h2>
        <div className="mp-tools">
          {formats.length > 1 && (
            <label className="mp-select">
              <select
                aria-label="Filter by format"
                value={format}
                onChange={e => {
                  setFormat(e.target.value);
                  setLimit(6);
                }}
              >
                <option value="all">All formats</option>
                {formats.some(isLimitedFormat) && <option value="limited">Limited</option>}
                {formats.map(id => (
                  <option key={id} value={id}>
                    {formatDataById[id]?.name ?? 'Unknown format'}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
          )}
          <label className="mp-select">
            <select
              aria-label="Filter by placement"
              value={filter}
              onChange={e => {
                setFilter(e.target.value);
                setLimit(6);
              }}
            >
              <option value="all">All finishes</option>
              <option value="cut">Top 8</option>
              <option value="wins">Wins</option>
            </select>
            <ChevronDown size={14} />
          </label>
          <button
            className="mp-icon"
            title={oldest ? 'Show newest first' : 'Show oldest first'}
            aria-label={oldest ? 'Show newest first' : 'Show oldest first'}
            onClick={() => setOldest(v => !v)}
          >
            {oldest ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
          </button>
        </div>
      </div>
      {searchable && (
        <label className="mp-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search tournaments"
            placeholder="Search tournaments…"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setLimit(6);
            }}
          />
        </label>
      )}
      <div className="mp-row mp-cols" aria-hidden="true">
        <span>Place</span>
        <span>Tournament</span>
        <span>Deck / format</span>
        <span>W–L–D</span>
      </div>
      {shown.slice(0, limit).map(r => (
        <div key={r.id} className="mp-row">
          <Placement row={r} />
          <span className="mp-detail">
            <strong>
              {r.tournamentId ? (
                <Link to="/tournaments/$tournamentId" params={{ tournamentId: r.tournamentId }}>
                  <TournamentName name={r.event} countryCode={r.countryCode} />
                </Link>
              ) : (
                <TournamentName name={r.event} countryCode={r.countryCode} />
              )}
            </strong>
            <small>
              {dateLabel(r.date)} · {r.players} players
            </small>
            {r.deck && (searchable || isLimitedFormat(r.formatId)) && (
              <small>{formatLabel(r)}</small>
            )}
            {!r.completed && <small>Not finalized</small>}
            {r.dayTwo && <span className="mp-day">Day 2</span>}
          </span>
          <ResultDeck row={r} />
          <RecordLine row={r} />
          <button
            className="mp-open"
            aria-label={'Result details for ' + r.event + ', ' + dateLabel(r.date)}
            onClick={e => open(r, e.currentTarget)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      ))}
      {!shown.length && (
        <p className="mp-empty">
          No results match these filters.{' '}
          <button
            onClick={() => {
              setSearch('');
              setFilter('all');
              setFormat('all');
            }}
          >
            Clear filters
          </button>
        </p>
      )}
      {shown.length > 6 && (
        <button
          className="mp-more"
          aria-expanded={limit > 6}
          onClick={() => setLimit(limit === 6 ? shown.length : 6)}
        >
          {limit === 6 ? 'View all ' + shown.length + ' results' : 'Show fewer results'}{' '}
          <ChevronDown size={15} className={limit === 6 ? '' : 'rotate-180'} />
        </button>
      )}
    </section>
  );
}

export function EventDialog({
  shareNames,
  row,
  close,
  restoreFocus,
}: {
  shareNames: boolean;
  row: Result | null;
  close: () => void;
  restoreFocus: () => void;
}) {
  const set = row && limitedSet(row);
  const cards = row?.deck ? [...row.deck.leaders, ...(row.deck.base ? [row.deck.base] : [])] : [];
  const parsed = row && matchRecord(row.record);
  return (
    <Dialog
      open={!!row}
      onOpenChange={isOpen => {
        if (!isOpen) close();
      }}
    >
      {row && (
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
          onCloseAutoFocus={e => {
            e.preventDefault();
            restoreFocus();
          }}
        >
          <DialogTitle className="pr-5">
            <TournamentName name={row.event} countryCode={row.countryCode} />
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <CalendarDays size={15} />
            {dateLabel(row.date)}
            <Users size={15} className="ml-2" />
            {row.players} players
            {row.typeName && <span> · {row.typeName}</span>}
            <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground">
              {isLimitedFormat(row.formatId) && 'Limited · '}
              {row.deck ? formatLabel(row) : formatName(row)}
            </span>
          </DialogDescription>
          <div className="bg-muted grid grid-cols-3 gap-1 rounded-xl p-4 text-sm">
            {[
              [row.place ? ordinal(row.place) : '—', row.completed ? 'Finish' : 'Not finalized'],
              [
                parsed ? [parsed.wins, parsed.losses, parsed.draws].join('–') : row.record || '—',
                'W–L–D',
              ],
              shareNames && row.label
                ? [row.label, 'Played as']
                : [winRate(stats([row]).rate), 'Win rate'],
            ].map(([value, label]) => (
              <div key={label}>
                <div className="text-muted-foreground text-xs">{label}</div>
                <b className="text-base">{value}</b>
              </div>
            ))}
          </div>
          {row.deck ? (
            cards.length > 0 && (
              <div className="grid grid-cols-2 gap-3">
                {cards.map(card => (
                  <figure key={card.id}>
                    {card.front && (
                      <img alt="" className="w-full rounded-lg" src={getCardImageUrl(card.front)} />
                    )}
                    <figcaption className="mt-2 text-sm font-bold">
                      {card.name}
                      {card.subtitle && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {card.subtitle}
                        </span>
                      )}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-xl border p-4 text-center min-[380px]:flex-row min-[380px]:text-left">
              {set ? (
                <SetIconImage set={set.code} alt="" className="w-24 rounded-md bg-black p-2" />
              ) : (
                <FileQuestion className="shrink-0 text-muted-foreground" size={25} />
              )}
              <div className="text-sm">
                <b>{set?.name ?? formatName(row)}</b>
                <p className="text-muted-foreground">No decklist available</p>
              </div>
            </div>
          )}
          {row.deck?.choiceOnly && (
            <p className="text-sm text-muted-foreground">No decklist available</p>
          )}
          {(row.tournamentId || row.deck?.id || row.deck?.meleeId) && (
            <div className="flex flex-wrap gap-4 text-sm font-medium underline underline-offset-4">
              {row.tournamentId && (
                <Link to="/tournaments/$tournamentId" params={{ tournamentId: row.tournamentId }}>
                  View tournament
                </Link>
              )}
              {row.deck && (
                <DeckLink deck={row.deck}>
                  {row.deck.choiceOnly
                    ? 'View deck choice'
                    : row.deck.id
                      ? 'View deck'
                      : 'View Melee deck'}
                </DeckLink>
              )}
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
