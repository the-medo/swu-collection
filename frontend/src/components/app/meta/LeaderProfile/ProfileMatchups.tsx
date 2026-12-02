import { useCallback, useState } from 'react';
import { Link } from '@tanstack/react-router';
import MatchupTable from '../../tournaments/TournamentMatchups/components/MatchupTable';
import DisplayModeSelector from '../../tournaments/TournamentMatchups/components/DisplayModeSelector';
import type { MatchupDisplayMode } from '../../tournaments/TournamentMatchups/types';
import MetaInfoSelector, { type MetaInfo } from '../../tournaments/TournamentMeta/MetaInfoSelector';
import { useLabel } from '../../tournaments/TournamentMeta/useLabel';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import type { CardListResponse } from '@/api/lists/useCardList';
import { profileBaseLabel, projectMatchups } from './leaderProfileData';

interface Props {
  data: ReturnType<typeof projectMatchups>;
  catalog: CardListResponse;
  formatId: number;
  opponentGrouping: MetaInfo;
  onOpponentGroupingChange: (grouping: MetaInfo) => void;
  onBase: (base: string) => void;
}
export default function ProfileMatchups({
  data,
  catalog,
  formatId,
  opponentGrouping,
  onOpponentGroupingChange,
  onBase,
}: Props) {
  const [mode, setMode] = useState<MatchupDisplayMode>('winrate');
  const [selection, setSelection] = useState<[string, string]>();
  const renderMetaLabel = useLabel();
  const label = useCallback<ReturnType<typeof useLabel>>(
    (key, _meta, kind) => {
      if (!key) return '';
      if (key.startsWith('opponent:')) {
        const raw = data.table.keyInfo[key].rawKey;
        if (raw === 'no-aspect') return 'No aspect';
        return renderMetaLabel(raw, opponentGrouping, kind);
      }
      const [id, base] = key.split('|');
      const leader = catalog.cards[id];
      const baseName = base ? profileBaseLabel(base, catalog) : '';
      const long = [leader?.title ?? id, leader?.subtitle, baseName].filter(Boolean).join(' · ');
      if (kind === 'text') return long;
      return (
        <Link
          to="/meta"
          search={prev => ({
            ...prev,
            page: 'meta',
            maProfileLeader: id,
            maProfileBase: base,
            maProfileDeckId: undefined,
          })}
          onClick={e => e.stopPropagation()}
          className="font-semibold hover:underline"
          title={long}
        >
          {baseName}
        </Link>
      );
    },
    [catalog, data.table.keyInfo, opponentGrouping, renderMetaLabel],
  );
  const record = selection && data.cells[selection[0]]?.[selection[1]];
  return (
    <section className="profile-panel" id="profile-matchups" aria-label="Matchups">
      <div className="mb-3 flex flex-wrap items-center justify-start gap-x-6 gap-y-2">
        <DisplayModeSelector value={mode} onChange={setMode} />
        <div
          role="group"
          aria-label="Group opponents"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-xs font-medium text-muted-foreground">Opponents</span>
          <MetaInfoSelector value={opponentGrouping} onChange={onOpponentGroupingChange} />
        </div>
      </div>
      {data.table.rowKeys.length > 0 && (
        <div className="max-w-full overflow-hidden rounded border">
          <MatchupTable
            displayMode={mode}
            matchupData={data.table}
            metaInfo={opponentGrouping}
            rowMetaInfo="leadersAndBase"
            labelRenderer={label}
            totalMatchesAnalyzed={data.matchCount}
            formatId={formatId}
            onSelectRow={row => onBase(row.split('|')[1])}
            onMatchupCellClick={(row, col) => setSelection([row, col])}
          />
        </div>
      )}
      {!data.table.colKeys.length && <p>No eligible matches for this selection.</p>}
      {record && selection && (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setSelection(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Match record</DialogTitle>
              <DialogDescription>
                {label(selection[0], 'leadersAndBase', 'text')} vs{' '}
                {label(selection[1], 'leadersAndBase', 'text')}
              </DialogDescription>
            </DialogHeader>
            <p>
              {record.wins} wins · {record.losses} losses · {record.draws} draws
            </p>
            <p>
              Games won / lost: {record.gameWins} / {record.gameLosses}
            </p>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
