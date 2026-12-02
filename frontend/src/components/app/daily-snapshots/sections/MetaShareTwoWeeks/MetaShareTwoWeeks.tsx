import { Link } from '@tanstack/react-router';
import { ArrowRight, ChartPie } from 'lucide-react';
import * as React from 'react';
import { useState, useMemo, useEffect } from 'react';
import MetaFilters from '../components/MetaFilters.tsx';
import MetaEmptyState from '../components/MetaEmptyState.tsx';
import MetaSharePieChart from './MetaSharePieChart.tsx';
import MetaShareTable from './MetaShareTable.tsx';
import MetaShareTwoWeeksInfoTooltip from './MetaShareTwoWeeksInfoTooltip.tsx';
import MetaShareDropdownMenu from './MetaShareDropdownMenu.tsx';
import SectionHeader from '../components/SectionHeader.tsx';
import { getMetaShareData } from './metaShareData.ts';
import { isKnownSnapshotDeckKey } from '../snapshotDeckKey.ts';
import { DailySnapshotRow } from '@/api/daily-snapshot';
import DecksForModalDialog from '@/components/app/decks/DecksForModal/DecksForModalDialog.tsx';
import type { DailySnapshotMetaPart } from './MetaPartSelector.tsx';
import type { DailySnapshotMetaView } from './MetaViewSelector.tsx';
import type {
  DailySnapshotSectionData,
  SectionMetaShare2Weeks,
} from '../../../../../../../types/DailySnapshots.ts';
import LeaderAvatar from '@/components/app/global/LeaderAvatar.tsx';
import BaseAvatar from '@/components/app/global/BaseAvatar.tsx';
import { Button } from '@/components/ui/button.tsx';
import { DialogTitle } from '@/components/ui/dialog.tsx';

export interface MetaShareTwoWeeksProps {
  payload: DailySnapshotSectionData<SectionMetaShare2Weeks>;
  dailySnapshot?: DailySnapshotRow | null;
  sectionUpdatedAt?: string;
}

const profileCut = { total: 'all', top8: 'top8', winners: 'champions' } as const;

const MetaShareTwoWeeks: React.FC<MetaShareTwoWeeksProps> = ({
  payload,
  dailySnapshot,
  sectionUpdatedAt,
}) => {
  const [metaPart, setMetaPart] = useState<DailySnapshotMetaPart>('total');
  const [metaView, setMetaView] = useState<DailySnapshotMetaView>('leaders');
  const [selectedDeckKey, setSelectedDeckKey] = useState<string | null>(null);

  const tournamentGroupId = payload.data.tournamentGroupExt?.tournamentGroup.id;

  const processedData = useMemo(
    () => getMetaShareData(payload.data.dataPoints, metaView, metaPart),
    [payload.data.dataPoints, metaView, metaPart],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedDeckKey(null);
  }, [metaView]);

  // Derive leader card ID from the selected key (leaders or leadersAndBase format)
  const { leaderCardId: selectedLeaderCardId, baseCardId: selectedBaseCardId } = useMemo(() => {
    if (!selectedDeckKey || !isKnownSnapshotDeckKey(selectedDeckKey))
      return { leaderCardId: undefined, baseCardId: undefined };
    if (metaView === 'leadersAndBase') {
      const [leader, base] = selectedDeckKey.split('|');
      if (!leader || leader === 'unknown' || leader === 'others') {
        return { leaderCardId: undefined, baseCardId: undefined };
      }
      return { leaderCardId: leader, baseCardId: base };
    } else {
      return { leaderCardId: selectedDeckKey, baseCardId: undefined };
    }
  }, [selectedDeckKey, metaView]);

  const leaderAndBaseContent = useMemo(
    () => (
      <>
        <LeaderAvatar cardId={selectedLeaderCardId} bordered size="40" />
        {selectedBaseCardId && <BaseAvatar cardId={selectedBaseCardId} bordered size="40" />}
      </>
    ),
    [selectedLeaderCardId, selectedBaseCardId],
  );

  const trigger = useMemo(
    () => (
      <Button
        variant="outline"
        size="xl"
        className="gap-2 rounded-xl border-[var(--meta-line)] px-3 shadow-xs @max-[390px]/meta-panel:gap-1 @max-[390px]/meta-panel:px-1 @max-[390px]/meta-panel:text-xs"
      >
        <div
          aria-hidden
          className="flex items-center -space-x-2 @max-[390px]/meta-panel:-space-x-5 @max-[390px]/meta-panel:[zoom:0.75]"
        >
          {leaderAndBaseContent}
        </div>
        Show decks
      </Button>
    ),
    [leaderAndBaseContent],
  );

  const header = useMemo(
    () => (
      <div className="flex items-center gap-2">
        {leaderAndBaseContent}
        <DialogTitle className="mb-0!">Decks - last 2 weeks</DialogTitle>
      </div>
    ),
    [leaderAndBaseContent],
  );

  return (
    <div className="meta-section-content flex flex-col gap-4.5 w-full h-full min-w-0">
      <SectionHeader
        title="Meta share"
        icon={ChartPie}
        description="Last two weeks · Leaders, top cuts and champions"
        info={
          <>
            <MetaShareTwoWeeksInfoTooltip
              dailySnapshot={dailySnapshot}
              sectionUpdatedAt={sectionUpdatedAt}
              tournamentGroupExtendedInfo={
                payload.data.tournamentGroupExt ? [payload.data.tournamentGroupExt] : []
              }
            />
          </>
        }
        dropdownMenu={<MetaShareDropdownMenu tournamentGroupId={tournamentGroupId} />}
      />
      <MetaFilters
        metaPart={metaPart}
        setMetaPart={setMetaPart}
        metaView={metaView}
        setMetaView={setMetaView}
      />
      {processedData.length === 0 ? (
        <MetaEmptyState title="The next meta is taking shape">
          Leader shares will appear here as tournament results become available.
        </MetaEmptyState>
      ) : (
        <div
          className="meta-share-layout @container/meta-2-weeks flex items-center flex-wrap gap-5.5"
          id="section-meta-2-weeks"
        >
          {/* Center - Pie Chart */}
          <div className="meta-share-chart flex-[1_1_220px] min-w-0 flex flex-col items-center">
            <MetaSharePieChart
              processedData={processedData}
              metaView={metaView}
              onClick={setSelectedDeckKey}
            />
            <p className="meta-chart-hint m-0! text-center text-[11px]! text-muted-foreground">
              Select a leader for its breakdown and decks
            </p>
            <span role="status" className="sr-only">
              {selectedLeaderCardId && tournamentGroupId
                ? 'Leader selected. Leader breakdown and Show decks are available.'
                : ''}
            </span>
          </div>

          {/* Right side - Table */}
          <div className="meta-share-ranking flex-[2_1_450px] min-w-0 max-w-full">
            <div className="min-w-0 flex justify-center items-center">
              <MetaShareTable
                processedData={processedData}
                metaPart={metaPart}
                metaView={metaView}
                onClick={setSelectedDeckKey}
                selectedDeckKey={selectedDeckKey}
              />
            </div>
          </div>
          {selectedLeaderCardId && tournamentGroupId && (
            <div
              role="group"
              aria-label="Selected leader actions"
              className="flex basis-full items-center justify-center gap-2 border-t border-[var(--meta-line)] pt-3 @max-[390px]/meta-panel:gap-1"
            >
              <DecksForModalDialog
                trigger={trigger}
                header={header}
                tournamentGroupId={tournamentGroupId}
                leaderCardId={selectedLeaderCardId}
                baseCardId={selectedBaseCardId}
              />
              <Button
                asChild
                variant="outline"
                size="xl"
                className="group gap-2 rounded-xl border-[var(--meta-line)] bg-[var(--meta-tint)] px-3 text-[var(--meta-accent)] shadow-xs hover:bg-[var(--meta-accent)] hover:text-card @max-[390px]/meta-panel:px-1 @max-[390px]/meta-panel:text-xs"
              >
                <Link
                  to="/meta"
                  search={{
                    page: 'meta',
                    formatId: 1,
                    maTournamentGroupId: tournamentGroupId,
                    maMetaPart: profileCut[metaPart],
                    maProfileLeader: selectedLeaderCardId,
                    maProfileBase: selectedBaseCardId,
                  }}
                >
                  Leader breakdown
                  <ArrowRight
                    className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 @max-[390px]/meta-panel:hidden"
                    aria-hidden
                  />
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default MetaShareTwoWeeks;
