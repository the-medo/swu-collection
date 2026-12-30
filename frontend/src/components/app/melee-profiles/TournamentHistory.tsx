import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { getTournamentTypeLogo } from '@/lib/tournamentTypeLogo';
import { Art, EventDialog, Metrics, Results, TournamentName } from './ProfileParts';
import { bestFinishes, played, stats, winRate, ordinal, type Result } from './results';
import { BestFinishes } from './BestFinishes';
import type { UserMeleeTournamentStats } from '../../../../../shared/types/UserMeleeTournaments';
import './profiles.css';

function Achievements({ summary }: { summary: UserMeleeTournamentStats }) {
  return (
    <div className="mp-achievements">
      <div>
        <span>PQ / Open top 8s</span>
        <strong>
          {summary.topEights} / {summary.pqOpenTotal}
        </strong>
      </div>
      <div>
        <span>Major Day 2s</span>
        <strong>
          {summary.dayTwos} / {summary.majorTotal}
        </strong>
      </div>
      {summary.unknownDayTwoCutoffs > 0 && (
        <small>
          Day 2 cutoff unknown for {summary.unknownDayTwoCutoffs}{' '}
          {summary.unknownDayTwoCutoffs === 1 ? 'major' : 'majors'}.
        </small>
      )}
    </div>
  );
}

function MajorFinishes({ summary, rows }: { summary: UserMeleeTournamentStats; rows: Result[] }) {
  return (
    <section className="mp-panel mp-majors">
      <div className="mp-section-title">
        <h2>Best major finishes</h2>
      </div>
      {summary.bestMajorFinishes.map(finish => {
        const event = rows.find(row => row.tournamentId === finish.tournamentId);
        const logo = getTournamentTypeLogo(event?.type);
        return (
          <Link
            key={finish.tournamentId}
            to="/tournaments/$tournamentId"
            params={{ tournamentId: finish.tournamentId }}
          >
            {logo && <img width={32} src={logo} alt={event?.typeName ?? ''} />}
            <span className="mp-detail">
              <strong>
                <TournamentName name={finish.name} countryCode={event?.countryCode} />
              </strong>
              <small>
                {ordinal(finish.placement)} of {finish.attendance} players
              </small>
            </span>
          </Link>
        );
      })}
    </section>
  );
}

type HistoryProps = {
  rows: Result[];
  summary?: UserMeleeTournamentStats;
  identity?: ReactNode;
  share?: ReactNode;
  shareNames?: boolean;
};

export function TournamentHistory({
  rows,
  summary,
  identity,
  share,
  shareNames = false,
}: HistoryProps) {
  const [picked, setPicked] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [eventId, setEventId] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const highlights = useMemo(() => bestFinishes(rows), [rows]);
  const rankings = useMemo(() => played(rows), [rows]);
  const leader = rankings.find(r => r.leader.id === picked)?.leader;
  const filtered = leader
    ? rows.filter(row => row.deck?.leaders.some(c => c.id === leader.id))
    : rows;
  const total = stats(rows);
  const known = rows.filter(row => row.deck?.leaders.length).length;

  function open(row: Result, button: HTMLButtonElement) {
    trigger.current = button;
    setEventId(row.id);
  }
  function filter(id?: string) {
    setPicked(id);
    const section = results.current;
    if (section && section.getBoundingClientRect().top < 0)
      section.scrollIntoView({ block: 'start' });
  }

  return (
    <>
      <div className="mp-profile">
        <aside className="mp-pass mp-panel">
          {identity}
          <Metrics rows={rows} />
          {summary && <Achievements summary={summary} />}
          {share}
        </aside>
        <div className="mp-main-results">
          {highlights.length > 0 && <BestFinishes rows={highlights} open={open} />}
          <div ref={results} className="mp-result-block">
            <Results
              key={leader?.id}
              title={leader?.name}
              clearLeader={leader ? () => filter() : undefined}
              rows={filtered}
              open={open}
              searchable={!!summary}
            />
          </div>
        </div>
        <aside className="mp-side">
          {!!rankings.length && (
            <section className="mp-panel">
              <div className="mp-section-title">
                <h2>Most played</h2>
                {leader ? (
                  <button className="mp-reset" onClick={() => filter()}>
                    Clear filter
                  </button>
                ) : (
                  <span className="mp-caption">Win rate</span>
                )}
              </div>
              {rankings.slice(0, expanded ? undefined : 5).map(r => (
                <button
                  type="button"
                  className="mp-ranking"
                  key={r.leader.id}
                  aria-pressed={leader?.id === r.leader.id}
                  onClick={() => filter(leader?.id === r.leader.id ? undefined : r.leader.id)}
                >
                  <Art leader={r.leader} />
                  <span className="mp-detail">
                    <strong>{r.leader.name}</strong>
                    <small>
                      {r.entries} {r.entries === 1 ? 'event' : 'events'}
                    </small>
                  </span>
                  <b>{winRate(r.rate)}</b>
                </button>
              ))}
              {rankings.length > 5 && (
                <button
                  className="mp-more"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? 'Show fewer leaders' : 'Show all ' + rankings.length + ' leaders'}
                </button>
              )}
              {known < rows.length && (
                <p className="mp-coverage">
                  Leader known for {known} of {rows.length} events
                </p>
              )}
            </section>
          )}
          {total.matches > 0 && (
            <section className="mp-panel mp-summary">
              <div className="mp-section-title">
                <h2>Match record</h2>
                <span className="mp-caption">{total.matches} matches</span>
              </div>
              <div className="mp-stack" aria-hidden="true">
                <i style={{ flex: total.wins }} />
                <i style={{ flex: total.losses }} />
                <i style={{ flex: total.draws }} />
              </div>
              <div className="mp-key">
                <span>{total.wins} wins</span>
                <span>{total.losses} losses</span>
                <span>{total.draws} draws</span>
              </div>
              {total.records < rows.length && (
                <small>
                  Based on {total.records} of {rows.length} events with final match records.
                </small>
              )}
            </section>
          )}
          {!!summary?.bestMajorFinishes.length && <MajorFinishes rows={rows} summary={summary} />}
        </aside>
      </div>
      <EventDialog
        shareNames={shareNames}
        row={rows.find(row => row.id === eventId) ?? null}
        close={() => setEventId(undefined)}
        restoreFocus={() => trigger.current?.focus({ preventScroll: true })}
      />
    </>
  );
}
