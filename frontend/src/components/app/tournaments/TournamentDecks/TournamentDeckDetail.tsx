import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@/components/ui/button.tsx';
import { X } from 'lucide-react';
import { DeckPreview } from '@/components/app/decks/DeckPreviewDialog';
import DeckContents from '@/components/app/decks/DeckContents/DeckContents.tsx';

interface TournamentDeckDetailProps {
  deckId?: string;
  highlightedCardId?: string;
  deckIdSearchParam: 'maDeckId' | 'csDeckId' | 'maProfileDeckId';
  compact?: boolean;
}

const TournamentDeckDetail: React.FC<TournamentDeckDetailProps> = ({
  deckId: selectedDeckId,
  highlightedCardId,
  deckIdSearchParam,
  compact,
}) => {
  const navigate = useNavigate();
  const setSelectedDeckId = (value: string | undefined) => {
    navigate({
      to: '.',
      search: prev => ({ ...prev, [deckIdSearchParam]: value }),
    });
  };

  return (
    <div
      className="scroll-smooth flex-1 lg:mt-0 relative h-auto lg:h-[calc(100vh-200px)] overflow-auto border rounded-md p-2"
      id="tournament-deck-detail"
    >
      {selectedDeckId ? (
        deckIdSearchParam === 'maProfileDeckId' ? (
          <DeckPreview deckId={selectedDeckId} compact={compact} />
        ) : (
          <>
            <Button
              variant="outline"
              size="iconSmall"
              className="absolute top-2 right-2 z-30"
              aria-label="Close deck details"
              onClick={() => setSelectedDeckId(undefined)}
            >
              <X />
            </Button>
            <DeckContents
              deckId={selectedDeckId}
              setDeckId={setSelectedDeckId}
              highlightedCardId={highlightedCardId}
              compact={compact}
            />
          </>
        )
      ) : (
        <div className="flex w-full h-full items-center justify-center">
          Select a deck to view details
        </div>
      )}
    </div>
  );
};
export default TournamentDeckDetail;
