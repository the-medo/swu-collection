import * as React from 'react';
import InfoTooltip from '@/components/app/global/InfoTooltip/InfoTooltip.tsx';

export const AutoAddDeckTooltip: React.FC = () => {
  return (
    <InfoTooltip
      tooltip={
        <div className="flex flex-col gap-2">
          <div>
            Linked Karabast results can add played decks to this team automatically. Turning this
            off keeps existing deck links.
          </div>
          <div>
            Team members can replay past and future recordings for linked decks, including the
            player's hand and resources. Notes and bookmarks stay private.
          </div>
        </div>
      }
    />
  );
};
