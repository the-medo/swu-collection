import { X } from 'lucide-react';
import { DeckCardFilters } from './DeckCardFilters.tsx';
import { useCountryList } from '@/api/lists/useCountryList.ts';
import { useGetMetas } from '@/api/meta';
import { Button } from '@/components/ui/button.tsx';
import { formatData } from '../../../../../types/Format.ts';
import { tournamentTypesInfo } from '../../../../../types/Tournament.ts';
import type { SearchParams } from '../../../../../shared/types/search.ts';

type FiltersProps = {
  value: SearchParams;
  change: (patch: SearchParams) => void;
  eventName?: string;
  error?: string;
};

export const fieldClass =
  'h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm font-normal focus-visible:outline-ring';

export function SearchFilters({ value: s, change, eventName, error }: FiltersProps) {
  const { data } = useCountryList();
  const metas = useGetMetas({ limit: 100 });
  const seasons = [...new Set(metas.data?.data.map(m => m.meta.season))].sort((a, b) => b - a);
  const isDeck = s.scope === 'decks';
  const eventFields = s.scope === 'players' || isDeck;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 text-xs font-medium [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5">
      {s.eventId && (
        <div className="flex items-center gap-2 rounded-lg bg-[var(--workspace-soft)] p-2">
          <span className="min-w-0 flex-1 break-words">{eventName ?? 'Selected tournament'}</span>
          <Button
            type="button"
            size="iconMedium"
            variant="ghost"
            aria-label="Clear tournament"
            onClick={() => change({ eventId: undefined })}
          >
            <X />
          </Button>
        </div>
      )}
      {isDeck && (
        <>
          <DeckCardFilters value={s} change={change} />
          <hr />
        </>
      )}
      {s.scope !== 'players' && (
        <label>
          Melee nickname
          <input
            className={fieldClass}
            maxLength={255}
            placeholder="Player name"
            value={s.player ?? ''}
            onChange={e => change({ player: e.target.value || undefined, exactPlayer: undefined })}
          />
        </label>
      )}
      {s.exactPlayer && (
        <span className="-mt-2 text-muted-foreground">Exact spelling from imported standings</span>
      )}
      {(eventFields || s.event) && !s.eventId && (
        <label>
          Tournament
          <input
            className={fieldClass}
            maxLength={100}
            placeholder="Name or location"
            value={s.event ?? ''}
            onChange={e => change({ event: e.target.value || undefined })}
          />
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label>
          Format
          <select
            className={fieldClass}
            value={s.format ?? ''}
            onChange={e => change({ format: Number(e.target.value) || undefined })}
          >
            <option value="">All formats</option>
            {formatData.map(f => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Season
          <select
            className={fieldClass}
            value={s.season ?? ''}
            onChange={e => change({ season: Number(e.target.value) || undefined })}
          >
            <option value="">All seasons</option>
            {seasons.map(season => (
              <option key={season} value={season}>
                {season}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Tournament type
        <select
          className={fieldClass}
          value={s.eventType ?? ''}
          onChange={e => change({ eventType: e.target.value || undefined })}
        >
          <option value="">All types</option>
          {Object.entries(tournamentTypesInfo).map(([id, t]) => (
            <option key={id} value={id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Min. attendance
          <input
            className={fieldClass}
            type="number"
            min={1}
            max={1000000}
            placeholder="Any"
            value={s.attendance ?? ''}
            onChange={e => change({ attendance: Number(e.target.value) || undefined })}
          />
        </label>
        {(eventFields || s.player || s.top) && (
          <label>
            Placement
            <select
              className={fieldClass}
              value={s.top ?? ''}
              onChange={e => change({ top: Number(e.target.value) || undefined })}
            >
              <option value="">Any</option>
              {[1, 2, 4, 8, 16, 32, 64, 128].map(n => (
                <option key={n} value={n}>
                  {n === 1 ? 'Winner' : `Top ${n}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label>
        Country
        <select
          className={fieldClass}
          value={s.country ?? ''}
          onChange={e => change({ country: e.target.value || undefined })}
        >
          <option value="">All countries</option>
          {Object.values(data?.countries ?? {}).map(c => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        City or venue
        <input
          className={fieldClass}
          maxLength={100}
          placeholder="e.g. Prague"
          value={s.place ?? ''}
          onChange={e => change({ place: e.target.value || undefined })}
        />
      </label>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        <label>
          Event from
          <input
            className={fieldClass}
            type="date"
            value={s.from ?? ''}
            onChange={e => change({ from: e.target.value || undefined })}
          />
        </label>
        <label>
          Event through
          <input
            className={fieldClass}
            type="date"
            value={s.until ?? ''}
            onChange={e => change({ until: e.target.value || undefined })}
          />
        </label>
      </div>
      <div className="sticky -bottom-2 -mb-3 grid gap-2 border-t bg-card pt-3 pb-5">
        {error && (
          <span role="alert" className="text-sm text-destructive">
            {error}
          </span>
        )}
        <Button type="submit">Apply filters</Button>
      </div>
    </div>
  );
}
