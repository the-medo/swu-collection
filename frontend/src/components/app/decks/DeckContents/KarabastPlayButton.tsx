import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import DeckGradientButton from './DeckImage/DeckGradientButton.tsx';

interface KarabastPlayButtonProps {
  deckId: string;
  owner: string;
  sharingId: string;
}

export default function KarabastPlayButton({ deckId, owner, sharingId }: KarabastPlayButtonProps) {
  const [error, setError] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const button = target.current?.querySelector('button');
    const fail = () => setError(true);
    button?.addEventListener('swubase:play-error', fail);
    return () => button?.removeEventListener('swubase:play-error', fail);
  }, []);
  return (
    <div ref={target} className="flex w-full flex-col items-center rounded-md bg-background">
      <DeckGradientButton
        deckId={deckId}
        type="button"
        variant="outline"
        size="default"
        className="relative rounded-md border-transparent"
        data-companion-play={deckId}
        data-owner={owner}
        onClick={() => setError(false)}
        aria-describedby={sharingId}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-[inherit] bg-linear-to-r from-primary to-emerald-500 p-px"
          style={{
            mask: 'linear-gradient(white 0 0) content-box, linear-gradient(white 0 0)',
            maskComposite: 'exclude',
          }}
        />
        <ExternalLink className="h-4 w-4 mr-2" />
        Play on Karabast
      </DeckGradientButton>
      {error && (
        <span className="py-1 text-xs text-destructive dark:text-red-400" role="alert">
          Check your sign-in and reload.
        </span>
      )}
    </div>
  );
}
