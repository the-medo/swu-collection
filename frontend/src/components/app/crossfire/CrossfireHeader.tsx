import { CrossfireLogo } from './CrossfireLogo.tsx';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';
import { Bookmark, Flag, Mail } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { useInvitations, useDeclineInvitation } from '@/api/crossfire/useInvitations.ts';
import { usePractice } from '@/api/crossfire/usePractice.ts';
import { useCrossfireInvitations } from './invitationContext.ts';
import { InvitationPortraits } from './InvitationPortraits.tsx';
import { InvitationCountdown } from './CrossfireInvitations.tsx';
import {
  Dialog,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.tsx';
import { Bookmarks } from './Bookmarks.tsx';
import { ProblemReports } from './ProblemReports.tsx';
import { PracticeInvitations } from './PracticeInvitations.tsx';

export function CrossfireHeader({ sessionId }: { sessionId: string }) {
  const { invitations } = useCrossfireInvitations();
  const practice = usePractice(sessionId);
  const count = invitations.length + (practice.data?.length ?? 0);
  return (
    <header className="cf-mast">
      <h1>
        <CrossfireLogo dark className="h-auto w-11 sm:w-16" />
        Crossfire
      </h1>
      <div className="flex items-center gap-2">
        <Dialog>
          <DialogTrigger asChild>
            <Button className="cf-mast-action" variant="outline" size="sm">
              <Mail aria-hidden />
              <span className="max-sm:sr-only">Invitations</span>
              {count > 0 && (
                <span className="rounded bg-[#94ecc1] px-1.5 text-xs text-[#0a201b]">{count}</span>
              )}
            </Button>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Invitations</DialogTitle>
            <Invitations sessionId={sessionId} />
            <PracticeInvitations sessionId={sessionId} />
          </DialogContent>
        </Dialog>
        <Dialog>
          <DialogTrigger asChild>
            <Button className="cf-mast-action" variant="outline" size="sm">
              <Bookmark aria-hidden />
              <span className="max-sm:sr-only">Bookmarks</span>
            </Button>
          </DialogTrigger>
          <DialogContent
            className="cf-home-dialog max-w-2xl gap-5 rounded-2xl p-4 sm:p-6"
            aria-describedby={undefined}
          >
            <div className="flex items-center gap-3 pr-7">
              <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
                <Bookmark size={21} />
              </span>
              <div>
                <DialogTitle>Saved activity</DialogTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Revisit a position or follow up on a reported issue.
                </p>
              </div>
            </div>
            <Tabs defaultValue="bookmarks" className="min-w-0 cf-saved-activity">
              <TabsList aria-label="Saved Crossfire activity" className={styles.tabs}>
                <TabsTrigger value="bookmarks">
                  <Bookmark size={15} />
                  Bookmarks
                </TabsTrigger>
                <TabsTrigger value="reports">
                  <Flag size={15} />
                  Bug reports
                </TabsTrigger>
              </TabsList>
              <TabsContent value="bookmarks">
                <Bookmarks sessionId={sessionId} embedded />
              </TabsContent>
              <TabsContent value="reports">
                <ProblemReports sessionId={sessionId} embedded />
              </TabsContent>
            </Tabs>
          </DialogContent>
        </Dialog>
      </div>
    </header>
  );
}

function Invitations({ sessionId }: { sessionId: string }) {
  const { invitations } = useCrossfireInvitations();
  const query = useInvitations(sessionId);
  const decline = useDeclineInvitation(sessionId);
  return (
    <div className="grid min-w-0 gap-3">
      {query.isPending && <p role="status">Loading invitations…</p>}
      {query.isError && (
        <p role="alert">
          Could not load invitations.{' '}
          <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </p>
      )}
      {query.isSuccess && !invitations.length && (
        <p className="text-sm text-muted-foreground">No pending game invitations.</p>
      )}
      {invitations.map(invite => (
        <article
          className="grid gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs"
          key={invite.lobbyId}
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="wrap-anywhere">
              {invite.direction === 'incoming'
                ? `${invite.player.name} invited you`
                : `Invited ${invite.player.name}`}
            </strong>
            <InvitationCountdown expiresAt={invite.expiresAt} />
          </div>
          {invite.direction === 'incoming' && (
            <InvitationPortraits leaderId={invite.leaderId} baseId={invite.baseId} />
          )}
          <div className="flex flex-wrap gap-2">
            <DialogClose asChild>
              <Button asChild size="sm" className="flex-1">
                <Link to="/crossfire" search={{ cfInvite: invite.lobbyId }}>
                  {invite.direction === 'incoming' ? 'Open invitation' : 'View invitation'}
                </Link>
              </Button>
            </DialogClose>
            {invite.direction === 'incoming' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={decline.isPending}
                onClick={() => decline.mutate(invite.lobbyId)}
              >
                Decline
              </Button>
            )}
          </div>
        </article>
      ))}
      {decline.isError && <p role="alert">Could not decline this invitation. Try again.</p>}
    </div>
  );
}
