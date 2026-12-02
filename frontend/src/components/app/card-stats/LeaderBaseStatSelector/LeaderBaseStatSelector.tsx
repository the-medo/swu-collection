import * as React from 'react';
import { useSearch, Link, useNavigate } from '@tanstack/react-router';
import { cn } from '@/lib/utils';
import LeaderSelector from '@/components/app/global/LeaderSelector/LeaderSelector.tsx';
import BaseSelector from '@/components/app/global/BaseSelector/BaseSelector.tsx';
import { useCallback } from 'react';
import { baseSpecialNames, basicBaseForAspect } from '../../../../../../shared/lib/basicBases.ts';
import { SwuAspect } from '../../../../../../types/enums.ts';
import { CardImageVariantProps } from '@/components/app/global/CardImage.tsx';
import { cardFilterByFormatId } from '../../../../../../types/Format.ts';

interface LeaderBaseStatSelectorProps {
  className?: string;
  type?: 'main' | 'secondary';
  showBase?: boolean;
  leaderAction?: React.ReactNode;
  size?: CardImageVariantProps['size'];
}

const LeaderBaseStatSelector: React.FC<LeaderBaseStatSelectorProps> = ({
  className,
  type = 'main',
  showBase = true,
  leaderAction,
  size = 'w300',
}) => {
  const { csLeaderId, csBaseId, csLeaderId2, csBaseId2, formatId } = useSearch({ strict: false });
  const navigate = useNavigate();

  // Determine which URL parameters to use based on type
  const leaderId = type === 'main' ? csLeaderId : csLeaderId2;
  const baseId = type === 'main' ? csBaseId : csBaseId2;
  const leaderUrlParam = type === 'main' ? 'csLeaderId' : 'csLeaderId2';
  const baseUrlParam = type === 'main' ? 'csBaseId' : 'csBaseId2';

  const onBaseSelected = useCallback(
    (baseId: string | undefined) => {
      if (baseId) {
        const specialName = baseSpecialNames[baseId];
        if (specialName) baseId = specialName;
      }

      navigate({
        to: '.',
        search: prev => ({
          ...prev,
          [baseUrlParam]: baseId,
        }),
      });
    },
    [navigate, baseUrlParam],
  );

  const cardColumn = cn(
    'flex flex-col gap-2',
    size === 'responsive' &&
      'w-[300px] min-w-0 max-w-full items-center [&>[aria-haspopup=dialog]]:w-full',
  );

  return (
    <div
      className={cn(
        'flex items-start gap-4',
        size === 'responsive' && 'flex-wrap justify-center',
        className,
      )}
    >
      <div className="flex max-w-full items-center gap-3">
        <div className={cardColumn}>
          <LeaderSelector
            trigger={null}
            leaderCardId={leaderId}
            onLeaderSelected={leaderId => {
              navigate({
                to: '.',
                search: prev => ({
                  ...prev,
                  [leaderUrlParam]: leaderId,
                }),
              });
            }}
            size={size}
            filterByFormat={formatId ? cardFilterByFormatId[formatId] : undefined}
          />
          <Link
            to="."
            search={prev => ({ ...prev, [leaderUrlParam]: undefined })}
            className={cn(
              'text-sm text-muted-foreground hover:text-foreground',
              !leaderId && 'hidden',
            )}
          >
            Clear leader
          </Link>
        </div>
        {leaderId ? leaderAction : null}
      </div>
      {showBase && (
        <div className={cardColumn}>
          <BaseSelector
            trigger={null}
            baseCardId={basicBaseForAspect[baseId as SwuAspect] ?? baseId}
            onBaseSelected={onBaseSelected}
            size={size}
            filterByFormat={formatId ? cardFilterByFormatId[formatId] : undefined}
          />
          <Link
            to="."
            search={prev => ({ ...prev, [baseUrlParam]: undefined })}
            className={cn(
              'text-sm text-muted-foreground hover:text-foreground',
              !baseId && 'hidden',
            )}
          >
            Clear base
          </Link>
        </div>
      )}
    </div>
  );
};

export default LeaderBaseStatSelector;
