import RecordingStatistics from './RecordingStatistics.tsx';
import * as React from 'react';
import { MatchResult } from '@/components/app/statistics/lib/MatchResult.ts';
import { useMemo, useState } from 'react';
import CardStatsTable from './CardStatsTable/CardStatsTable.tsx';
import GameNumberSelector from './components/GameNumberSelector.tsx';
import { Checkbox } from '@/components/ui/checkbox.tsx';

interface SubpageCardStatsProps {
  matches: MatchResult[];
  recordedDeckId?: string;
}

const SubpageCardStats: React.FC<SubpageCardStatsProps> = ({ matches, recordedDeckId }) => {
  const hasRecordings = matches.some(match =>
    match.games.some(game => game.otherData?.karabastReplay),
  );
  const [includeEstimates, setIncludeEstimates] = useState(false);
  const [gameNumber, setGameNumber] = useState<1 | 2>(); // undefined = all games, 1 = pre-sideboard, 2 = post-sideboard

  const filtered = useMemo(() => {
    let result = (matches ?? []).flatMap(m => m.games);
    if (gameNumber !== undefined)
      result = result.filter(
        g =>
          gameNumber === 1
            ? g.gameNumber === 1 // only pre-sideboard games
            : (g.gameNumber ?? 0) > 1, //only post-sideboard games
      );
    return result;
  }, [matches, gameNumber]);
  const confirmed = useMemo(
    () => filtered.filter(g => !g.otherData?.fromKarabastBrowser),
    [filtered],
  );
  const estimateCount = filtered.length - confirmed.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-8">
        <GameNumberSelector value={gameNumber} onChange={setGameNumber} />
        {estimateCount > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={includeEstimates}
              onCheckedChange={v => setIncludeEstimates(v === true)}
            />
            Include estimated card counts from {estimateCount}{' '}
            {estimateCount === 1 ? 'game' : 'games'}
          </label>
        )}
      </div>
      {hasRecordings && recordedDeckId && (
        <RecordingStatistics
          deckId={recordedDeckId}
          gameNumber={gameNumber}
          revision={
            filtered.length +
            '-' +
            filtered.reduce(
              (last, g) => (g.updatedAt && g.updatedAt > last ? g.updatedAt : last),
              '',
            )
          }
        />
      )}
      <CardStatsTable games={includeEstimates ? filtered : confirmed} />
    </div>
  );
};

export default SubpageCardStats;
