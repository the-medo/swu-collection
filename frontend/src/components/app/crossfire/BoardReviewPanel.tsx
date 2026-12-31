import { useId, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Bug, MessagesSquare, SlidersHorizontal, Swords } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet.tsx';
import { CrossfireLogo } from './CrossfireLogo.tsx';
import './replay.css';

export function BoardReviewPanel({
  title,
  backTo = { to: '/crossfire' },
  backLabel,
  playback,
  practice,
  notice,
  logOpen,
  toggleLog,
  children,
}: {
  title: string;
  backTo?:
    | { to: '/crossfire' | '/statistics/history' }
    | { to: '/teams/$teamId/statistics/history'; params: { teamId: string } };
  backLabel: string;
  playback?: ReactNode;
  practice?: boolean;
  notice?: string | null;
  logOpen: boolean;
  toggleLog?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const label = practice ? 'Practice invitation' : playback ? 'Replay options' : 'Report details';
  const backLink = (
    <Link {...backTo} className="cf-leave" title={backLabel} aria-label={backLabel}>
      <ArrowLeft size={16} />
      <span>{backLabel}</span>
    </Link>
  );
  const alert = notice && (
    <p className="cf-notice cf-review-notice" role="alert">
      {notice}
    </p>
  );
  return (
    <div className="cf-review-panel" data-practice={practice}>
      {playback && backLink}
      {playback && (
        <div className="cf-replay-controls" role="group" aria-label="Replay controls">
          {playback}
        </div>
      )}
      <div className="cf-log-rail cf-review-sidebar">
        <header className="cf-header cf-review-header">
          <div className="cf-review-title">
            <CrossfireLogo dark className="cf-header-logo h-6 w-9" />
            <h1 className="cf-wordmark">
              CROSSFIRE<small>{title}</small>
            </h1>
          </div>
          {backLink}
        </header>
        {!open && alert}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button
              size="sm"
              variant={practice ? 'default' : 'outline'}
              className="cf-review-toggle"
              aria-label={label}
              title={label}
            >
              {practice ? <Swords /> : playback ? <SlidersHorizontal /> : <Bug />}
              <span>{practice ? 'Practice' : playback ? 'Options' : 'Report'}</span>
            </Button>
          </SheetTrigger>
          <SheetContent className="cf-review-sheet" aria-labelledby={titleId}>
            <SheetTitle id={titleId}>{label}</SheetTitle>
            <SheetDescription className="sr-only">{title} controls and details</SheetDescription>
            {open && alert}
            {open && <div className="cf-review-settings">{children}</div>}
          </SheetContent>
        </Sheet>
        {toggleLog && (
          <Button
            className="cf-log-toggle"
            variant="ghost"
            size="icon"
            aria-label="Toggle game log"
            aria-expanded={logOpen}
            onClick={toggleLog}
          >
            <MessagesSquare />
          </Button>
        )}
        {!open && <div className="cf-review-settings">{children}</div>}
      </div>
    </div>
  );
}
