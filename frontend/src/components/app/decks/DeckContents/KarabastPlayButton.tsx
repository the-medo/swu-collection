import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import DeckGradientButton from './DeckImage/DeckGradientButton.tsx';

export default function KarabastPlayButton({ deckId, owner }: { deckId: string; owner: string }) {
  const [installed, setInstalled] = useState(
    document.documentElement.dataset.swubaseCompanion === 'ready',
  );
  const [error, setError] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ready = () => setInstalled(true);
    window.addEventListener('swubase:companion-ready', ready);
    if (document.documentElement.dataset.swubaseCompanion === 'ready') ready();
    return () => window.removeEventListener('swubase:companion-ready', ready);
  }, []);
  useEffect(() => {
    const button = target.current?.querySelector('button');
    const fail = () => setError(true);
    button?.addEventListener('swubase:play-error', fail);
    return () => button?.removeEventListener('swubase:play-error', fail);
  }, [installed]);
  if (!installed) return null;
  return (
    <div ref={target} className="flex flex-col items-center gap-0.5">
      <DeckGradientButton
        deckId={deckId}
        type="button"
        variant="outline"
        data-companion-play={deckId}
        data-owner={owner}
        onClick={() => setError(false)}
        aria-describedby="companion-sharing"
      >
        <ExternalLink />
        Play on Karabast
      </DeckGradientButton>
      <small id="companion-sharing" className="text-[10px] text-muted-foreground">
        Shares this list now and on future visits
      </small>
      {error && (
        <span className="text-xs text-destructive" role="alert">
          Check your sign-in and reload.
        </span>
      )}
    </div>
  );
}
