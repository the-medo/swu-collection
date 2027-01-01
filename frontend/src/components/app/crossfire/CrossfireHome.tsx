import { BrowsePage } from '@/components/app/global/BrowsePage/BrowsePage.tsx';
import { PortalThemeProvider } from '@/components/ui/portal-theme.ts';
import { workspaceTheme } from '@/components/app/global/WorkspacePage/workspaceStyles.ts';
import { CrossfireHeader } from './CrossfireHeader.tsx';
import './matchup.css';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';
import { Link, Navigate } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import { Button } from '@/components/ui/button.tsx';
import { useCrossfireLobby } from '@/api/crossfire/useCrossfireLobby.ts';
import type { ClientSession } from '@/lib/auth-client.ts';
import { CrossfireSession } from './CrossfireSession.tsx';
import { CrossfirePlayDesk } from './CrossfirePlayDesk.tsx';
import { RunningGames } from './RunningGames.tsx';
import { GameHistory } from './GameHistory.tsx';
import { WaitingInvitation } from './WaitingInvitation.tsx';
import { crossfireError } from './presentation.ts';

function Home({
  session,
  initialDeck,
  invitationId,
}: {
  session: ClientSession;
  initialDeck?: string;
  invitationId?: string;
}) {
  const sessionId = session.session.id;
  const query = useCrossfireLobby(sessionId, invitationId ?? '');
  const lobby = invitationId ? query.data : undefined;
  if (lobby?.status === 'started')
    return <Navigate to="/crossfire/$lobbyId" params={{ lobbyId: lobby.id }} replace />;
  const ready = !invitationId || lobby?.status === 'waiting';
  return (
    <PortalThemeProvider value={workspaceTheme}>
      <div className="cf-home">
        <BrowsePage className={styles.page}>
          <Helmet>
            <title>Crossfire | SWUBASE</title>
          </Helmet>
          <CrossfireHeader key={invitationId} sessionId={sessionId} />
          {invitationId && !ready ? (
            <section className={`${styles.panel} space-y-3`}>
              <p role={query.isPending ? 'status' : 'alert'}>
                {query.isPending
                  ? 'Opening invitation…'
                  : query.isError
                    ? crossfireError(query.error)
                    : lobby?.status === 'expired'
                      ? 'This invitation has expired.'
                      : 'This invitation is no longer available.'}
              </p>
              <Button asChild variant="outline">
                <Link to="/crossfire" search={{}}>
                  Back to Crossfire
                </Link>
              </Button>
            </section>
          ) : lobby?.mySeat ? (
            <WaitingInvitation lobby={lobby} sessionId={sessionId} />
          ) : (
            <>
              <CrossfirePlayDesk
                key={`${invitationId ?? ''}:${initialDeck ?? ''}`}
                sessionId={sessionId}
                initialDeck={initialDeck}
                lobby={lobby ?? undefined}
              />
            </>
          )}
          {lobby?.mySeat && <RunningGames sessionId={sessionId} />}
          {invitationId && <GameHistory sessionId={sessionId} />}
        </BrowsePage>
      </div>
    </PortalThemeProvider>
  );
}
export function CrossfireHome({
  initialDeck,
  invitationId,
}: {
  initialDeck?: string;
  invitationId?: string;
}) {
  return (
    <CrossfireSession>
      {session => <Home session={session} initialDeck={initialDeck} invitationId={invitationId} />}
    </CrossfireSession>
  );
}
