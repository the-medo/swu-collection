import type { ReactNode } from 'react';
import { Clock3, Eye, EyeOff, LockKeyhole, Swords, Users, ShieldQuestion } from 'lucide-react';
import type { CrossfireLobby } from '../../../../../shared/types/crossfire.ts';
import { useCardList } from '@/api/lists/useCardList.ts';
import { InvitationCountdown } from './CrossfireInvitations.tsx';
import { InvitationPortraits } from './InvitationPortraits.tsx';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';

function HostSeat({ lobby }: { lobby: CrossfireLobby }) {
  const { data } = useCardList();
  const host = lobby.host;
  const leader = data?.cards[host?.leaderId ?? ''];
  const base = data?.cards[host?.baseId ?? ''];
  const visible = host?.leaderId || host?.baseId;
  return (
    <div className="cf-seat justify-items-center">
      <span className="cf-cap flex items-center gap-1.5">
        <LockKeyhole size={13} />
        {lobby.mySeat ? 'Your deck' : 'Opponent'}
      </span>
      {visible ? (
        <InvitationPortraits leaderId={host?.leaderId} baseId={host?.baseId} stacked />
      ) : (
        <div className="cf-card-stack grid place-items-center rounded-xl border border-dashed border-white/30 bg-black/20">
          <ShieldQuestion size={36} />
        </div>
      )}
      <strong className="text-xl">{visible ? (leader?.title ?? 'Leader') : 'Hidden deck'}</strong>
      <span className="text-xs text-[#ccdbdf]">
        {visible
          ? [leader?.subtitle, base?.name].filter(Boolean).join(' · ')
          : 'Revealed when play begins'}
      </span>
    </div>
  );
}

export function InvitationStage({
  lobby,
  title,
  children,
  actions,
  extra,
}: {
  lobby: CrossfireLobby;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  extra?: ReactNode;
}) {
  const { policy } = lobby;
  return (
    <section
      className={`cf-lobby-banner cf-duel ${lobby.mySeat ? 'cf-host-waiting' : ''}`}
      aria-label={title}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 bg-[#06141e]/75 px-5 py-4 text-white sm:px-7">
        <h2
          className={`${styles.heading} flex min-w-0 items-center gap-3 text-white! wrap-anywhere`}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#94ecc1]/25 bg-[#94ecc1]/10 text-[#94ecc1]">
            <Swords size={17} />
          </span>
          {title}
        </h2>
        {lobby.expiresAt && (
          <span className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs tabular-nums">
            <Clock3 size={14} />
            Expires in <InvitationCountdown expiresAt={lobby.expiresAt} />
          </span>
        )}
      </div>
      <div className="cf-matchup">
        {lobby.mySeat ? <HostSeat lobby={lobby} /> : children}
        <span className="cf-versus">VS</span>
        {lobby.mySeat ? children : <HostSeat lobby={lobby} />}
      </div>
      <div className="bg-card">
        <section
          aria-label="Invitation settings"
          className="grid gap-4 border-b px-5 py-4 text-xs sm:grid-cols-[1fr_1.4fr_1.2fr] sm:px-7"
        >
          <div className="flex items-start gap-3">
            <Swords className="size-4 shrink-0 text-primary" />
            <div>
              <strong>Best of {lobby.bestOf ?? 1}</strong>
              <p className="mt-1 text-muted-foreground">
                {lobby.bestOf === 3 ? 'Sideboard between games' : 'Single game'}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Users className="size-4 shrink-0 text-primary" />
            <div>
              <strong>
                {policy.allowSpectators ? 'Spectators by link' : 'Spectators disabled'}
              </strong>
              <p className="mt-1 text-muted-foreground">
                {policy.allowSpectators
                  ? policy.handsToSpectators
                    ? 'Spectators can see both hands.'
                    : 'Hands hidden from spectators.'
                  : 'Only the two players can join.'}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            {policy.handsToPlayers ? (
              <Eye className="size-4 shrink-0 text-primary" />
            ) : (
              <EyeOff className="size-4 shrink-0 text-primary" />
            )}
            <div>
              <strong>{policy.handsToPlayers ? 'Both hands revealed' : 'Private hands'}</strong>
              <p className="mt-1 text-muted-foreground">
                {policy.handsToPlayers
                  ? 'Both players see each other’s hands.'
                  : 'Each player can reveal their hand.'}
              </p>
            </div>
          </div>
        </section>
        {extra}
        <div className="flex flex-wrap items-center gap-3 px-5 py-4 sm:px-7">{actions}</div>
      </div>
    </section>
  );
}
