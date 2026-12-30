import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Trophy } from 'lucide-react';
import { Art, TournamentName, type OpenResult } from './ProfileParts';
import { SetIconImage } from '@/components/app/global/icons/SetIcon';
import { isLimitedFormat } from '../../../../../types/Format';
import { dateLabel, ordinal, formatLabel, limitedSet, type Result } from './results';

export function BestFinishes({
  rows,
  open,
}: {
  rows: (Result & { place: number })[];
  open: OpenResult;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(true);
  const [last, setLast] = useState(false);

  useEffect(() => {
    const strip = track.current!;
    function update() {
      setFirst(strip.scrollLeft <= 1);
      setLast(strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1);
    }
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    update();
    strip.addEventListener('scroll', update);
    return () => {
      observer.disconnect();
      strip.removeEventListener('scroll', update);
    };
  }, [rows]);

  function step(direction: -1 | 1) {
    if (direction === -1 ? first : last) return;
    const strip = track.current!;
    const [a, b] = strip.querySelectorAll('button');
    if (a && b) strip.scrollBy({ left: direction * (b.offsetLeft - a.offsetLeft) });
  }

  return (
    <section className="mp-finishes" aria-label="Best finishes">
      <div className="mp-section-title">
        <h2>
          Best finishes <small>{rows.length}</small>
        </h2>
        <div className="mp-tools" hidden={first && last}>
          <button
            type="button"
            className="mp-icon"
            aria-label="Previous finishes"
            aria-disabled={first}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            type="button"
            className="mp-icon"
            aria-label="Next finishes"
            aria-disabled={last}
            onClick={() => step(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="mp-finish-track" ref={track} data-count={rows.length}>
        {rows.map(row => (
          <button
            type="button"
            key={row.id}
            className="mp-finish"
            data-rank={row.place}
            onClick={e => open(row, e.currentTarget)}
          >
            {row.deck?.leaders[0]?.back ? (
              <Art leader={row.deck.leaders[0]} />
            ) : row.set && limitedSet(row) ? (
              <SetIconImage className="mp-finish-set" set={row.set} alt="" />
            ) : (
              <Trophy aria-hidden="true" className="mp-finish-cup" strokeWidth={1.2} />
            )}

            <strong>
              <Trophy size={21} />
              {ordinal(row.place)}
            </strong>
            <b title={row.event}>
              <TournamentName name={row.event} countryCode={row.countryCode} />
            </b>
            {(isLimitedFormat(row.formatId) || !row.deck) && (
              <small className="mp-finish-format">{formatLabel(row)}</small>
            )}
            <small>
              {dateLabel(row.date, { month: 'short', year: 'numeric' })} · {row.players} players
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}
