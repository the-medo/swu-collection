import { History, Layers } from 'lucide-react';
import { useCrossfireDecks } from '@/api/crossfire/useCrossfireDecks.ts';
import { DeckPickerRow } from '@/components/app/global/DeckPicker/DeckPickerRow.tsx';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';

/** Quick picks never auto-select a deck for an invited player. */
export function DeckBrowser({
  sessionId,
  onSelect,
  disabled,
}: {
  sessionId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  const recent = useCrossfireDecks(sessionId, 'recent', '');
  const played = recent.data?.pages[0]?.data;
  const own = useCrossfireDecks(sessionId, 'mine', '', recent.isSuccess && !played?.length);
  const decks = played?.length ? played : own.data?.pages[0]?.data;
  if (!decks?.length) return null;
  return (
    <section className={styles.panel}>
      <h2 className={`${styles.heading} flex items-center gap-2`}>
        {played?.length ? (
          <History size={17} className="text-primary" />
        ) : (
          <Layers size={17} className="text-primary" />
        )}
        {played?.length ? 'Recently played decks' : 'Your latest decks'}
      </h2>
      <div className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        {decks.slice(0, 3).map(deck => (
          <DeckPickerRow key={deck.id} deck={deck} onSelect={onSelect} disabled={disabled} />
        ))}
      </div>
    </section>
  );
}
