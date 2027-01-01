import { useState } from 'react';
import { Check, Copy, Hourglass, Link2, Send, X } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';
import { useCancelLobby } from '@/api/crossfire/useCancelLobby.ts';
import type { CrossfireLobby } from '../../../../../shared/types/crossfire.ts';
import { InvitationStage } from './InvitationStage.tsx';
import { useCrossfireInvitations } from './invitationContext.ts';

export function WaitingInvitation({
  lobby,
  sessionId,
}: {
  lobby: CrossfireLobby;
  sessionId: string;
}) {
  const cancel = useCancelLobby(sessionId, lobby.id);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const { invitations } = useCrossfireInvitations();
  const recipient = invitations.find(
    invite => invite.lobbyId === lobby.id && invite.direction === 'outgoing',
  )?.player;
  const url = `${window.location.origin}/crossfire/${lobby.id}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };
  return (
    <InvitationStage
      lobby={lobby}
      title="Waiting for your opponent"
      actions={
        <>
          <div className="flex min-w-0 flex-1 items-center gap-2 max-lg:basis-full">
            <label htmlFor="crossfire-share" className="sr-only">
              Invitation link
            </label>
            <Input
              id="crossfire-share"
              icon={Link2}
              className="min-w-0 pl-9 text-xs"
              readOnly
              value={url}
              onFocus={e => e.currentTarget.select()}
            />
            <Button aria-label="Copy invitation" onClick={() => void copyLink()}>
              {copy === 'copied' ? <Check /> : <Copy />}
              {copy === 'copied' ? 'Copied' : 'Copy link'}
            </Button>
          </div>
          <Button asChild variant="ghost" className="lg:ml-4">
            <Link to="/crossfire" search={{}}>
              Back to Crossfire
            </Link>
          </Button>
          <Button
            variant="outline"
            className="text-red-700 dark:text-red-300"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            <X />
            Cancel invitation
          </Button>
          {copy === 'failed' && (
            <p role="alert" className="basis-full text-sm">
              Couldn’t copy the link. Select it to copy it manually.
            </p>
          )}
          {copy === 'copied' && (
            <p role="status" className="sr-only">
              Invitation copied.
            </p>
          )}
          {cancel.isError && <p role="alert">Could not cancel this invitation. Try again.</p>}
        </>
      }
    >
      <div className="cf-seat justify-items-center">
        <span className="cf-cap">{recipient ? 'Invitation sent' : 'Open invitation'}</span>
        <div className="grid w-full justify-items-center gap-3 rounded-2xl border border-dashed border-[#94ecc1]/45 bg-[#071b22]/65 px-5 py-6">
          <span className="grid size-12 place-items-center rounded-full bg-[#94ecc1]/10 text-[#94ecc1] ring-4 ring-[#94ecc1]/5">
            {recipient ? <Send size={23} /> : <Hourglass size={23} />}
          </span>
          <strong className="max-w-full truncate text-xl">
            {recipient?.name ?? 'Waiting for a player'}
          </strong>
          <p className="text-sm text-[#ccdbdf]">
            {recipient
              ? 'The game starts when they accept.'
              : 'Share the link below to start playing.'}
          </p>
        </div>
        <span className="text-xs text-[#ccdbdf]">
          {lobby.showLeader
            ? 'Your leader and base are visible.'
            : 'Your leader and base are hidden.'}
        </span>
      </div>
    </InvitationStage>
  );
}
