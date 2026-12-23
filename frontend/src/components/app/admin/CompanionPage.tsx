import { CompanionRecordingHealth } from './CompanionRecordingHealth';
import { useEffect, useState } from 'react';
import { Activity, Clock3, Gamepad2, Monitor, Users } from 'lucide-react';
import { useCompanionMaintenance } from '@/api/admin/useCompanionMaintenance';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

function Countdown({ remaining, updated }: { remaining: number; updated: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((remaining - Math.max(now - updated, 0)) / 1000));
  return (
    <span className="font-mono tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  );
}

export function CompanionPage() {
  return (
    <div className="space-y-6">
      <TeamActivity />
      <CompanionRecordingHealth />
    </div>
  );
}

function TeamActivity() {
  const { status, control } = useCompanionMaintenance();
  if (status.isPending) return <p role="status">Loading team activity…</p>;
  if (status.isError)
    return (
      <div role="alert" className="flex items-center gap-3">
        Team activity is unavailable.{' '}
        <Button variant="outline" onClick={() => void status.refetch()}>
          Retry
        </Button>
      </div>
    );
  const { online, tabs, playing, waiting, maintenance, now } = status.data;
  const total = Object.values(waiting).reduce((a, b) => a + b, 0);
  const label = maintenance
    ? maintenance.paused
      ? 'Resume invitations'
      : 'Cancel countdown'
    : 'Start 3-minute countdown';
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4>Companion</h4>
        <span className="text-muted-foreground text-xs">
          Live team activity · refreshes every 3 seconds
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {(
          [
            [Users, 'Players online', online],
            [Monitor, 'Online tabs', tabs],
            [Gamepad2, 'In game', playing],
            [Clock3, 'Waiting pairs', total],
          ] as const
        ).map(([Icon, name, count]) => (
          <div className="rounded-lg border p-3" key={name}>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="size-4 shrink-0" />
              {name}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{count}</div>
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold">
            <Activity className={maintenance ? 'text-amber-500' : 'text-primary'} />
            {maintenance ? (
              <>
                {maintenance.paused
                  ? 'Invitations paused · auto-resume in'
                  : 'Waiting pairs clear in'}
                <Countdown
                  remaining={
                    (maintenance.paused ? maintenance.expiresAt : maintenance.deadline) - now
                  }
                  updated={status.dataUpdatedAt}
                />
              </>
            ) : (
              'Team invitations active'
            )}
          </div>
          <AlertDialog key={maintenance?.deadline ?? 'idle'}>
            <AlertDialogTrigger asChild>
              <Button disabled={control.isPending} variant={maintenance ? 'outline' : 'default'}>
                {label}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{label}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {maintenance
                    ? 'This reopens matchmaking immediately and releases any startup wait. A deployment already in progress will continue. Cleared invitations stay closed.'
                    : 'New invitations and spectator links pause immediately. Waiting pairs have three minutes to join. This also delays startup if a deployment begins during the countdown.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Go back</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    control.mutate(
                      maintenance
                        ? { type: 'cancel', deadline: maintenance.deadline }
                        : { type: 'start' },
                    )
                  }
                >
                  {label}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          During maintenance, players can finish matches, pick decks and save replays. New team
          invites and spectator links pause until the replacement API starts or ten minutes pass.
        </p>
        {control.isError && (
          <p role="alert" className="mt-2 text-destructive">
            {control.error.message}
          </p>
        )}
      </div>
      <div>
        <h5>Waiting pairs</h5>
        <dl className="mt-2 divide-y text-sm">
          {Object.entries({
            'Waiting for a reply': waiting.pending,
            'Accepted, waiting for both players': waiting.accepted,
            'Creating a lobby': waiting.opening,
            'Lobby open, waiting for guest': waiting.ready,
          }).map(([name, count]) => (
            <div className="flex justify-between gap-3 py-2" key={name}>
              <dt>{name}</dt>
              <dd className="font-semibold">{count}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-sm text-muted-foreground">
          At zero, Companion cancels outstanding invitations and removes lobby links. Hosts can
          close any unjoined lobby in Karabast.
        </p>
      </div>
    </section>
  );
}
