import { useState, type ReactElement } from 'react';
import { Link } from '@tanstack/react-router';
import { Check, ChevronRight, Swords, UserPlus, Users, X } from 'lucide-react';
import { useTeammates } from '@/api/crossfire/useInvitations.ts';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog.tsx';
import InfoTooltip from '@/components/app/global/InfoTooltip/InfoTooltip.tsx';
import type { CrossfireTeammate } from '../../../../../shared/types/crossfire.ts';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';
import { useCrossfireInvitations } from './invitationContext.ts';

type Props = {
  sessionId: string;
  recipient?: CrossfireTeammate;
  onSelect: (player?: CrossfireTeammate) => void;
  disabled: boolean;
};

function TeammateAvatar({ player }: { player: CrossfireTeammate }) {
  return player.image ? (
    <img
      className="size-full rounded-full object-cover"
      src={player.image}
      alt=""
      referrerPolicy="no-referrer"
    />
  ) : (
    <span
      aria-hidden
      className="grid size-full place-items-center rounded-full bg-primary/15 font-semibold text-primary"
    >
      {Array.from(player.name)[0]?.toUpperCase()}
    </span>
  );
}

function Roster({ limit, ...props }: Props & { limit?: number }) {
  const { invitations } = useCrossfireInvitations();
  const teammates = useTeammates(props.sessionId);
  if (teammates.isPending) return <p role="status">Loading teammates…</p>;
  if (teammates.isError)
    return (
      <div role="alert">
        Could not load teammates.{' '}
        <Button type="button" size="sm" variant="ghost" onClick={() => void teammates.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!teammates.data.length)
    return (
      <div className={styles.empty}>
        <p>
          Join a team to invite teammates directly. You can also share an invite link with anyone
          who has Crossfire access.
        </p>
        <Link to="/teams" className="font-medium text-primary underline underline-offset-4">
          Find your team
        </Link>
      </div>
    );
  return (
    <div className="cf-teammates grid gap-1">
      {teammates.data.slice(0, limit).map(player => {
        const selected = props.recipient?.id === player.id;
        const sent = invitations.some(i => i.direction === 'outgoing' && i.player.id === player.id);
        const action = sent ? 'Invited' : selected ? 'Selected' : 'Invite';
        return (
          <button
            key={player.id}
            type="button"
            className={styles.teammate}
            aria-pressed={selected}
            disabled={props.disabled || sent}
            onClick={() => props.onSelect(selected ? undefined : player)}
            aria-label={`Select teammate ${player.name} · ${action}`}
          >
            <span className="size-10 shrink-0 text-base">
              <TeammateAvatar player={player} />
            </span>
            <span className="min-w-0 flex-1 truncate font-semibold" title={player.name}>
              {player.name}
            </span>
            <span className="cf-deck-row-check flex items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary">
              {selected ? <Check size={14} /> : <Swords size={14} />}
              {action}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function TeammateDialog({ children, ...props }: Props & { children: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogTitle>Choose teammate</DialogTitle>
        <DialogDescription>Review your matchup before sending the invitation.</DialogDescription>
        <Roster
          {...props}
          onSelect={player => {
            props.onSelect(player);
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function OpponentPicker(props: Props) {
  return (
    <div className="relative min-w-0">
      <TeammateDialog {...props}>
        <button
          type="button"
          className="cf-open-seat"
          disabled={props.disabled}
          aria-label={props.recipient ? `Change teammate, ${props.recipient.name}` : undefined}
        >
          {props.recipient ? (
            <span className="size-11 text-xl sm:size-16 sm:text-2xl">
              <TeammateAvatar player={props.recipient} />
            </span>
          ) : (
            <UserPlus className="size-7 text-[#94ecc1] sm:size-9" />
          )}
          <span className="max-w-full truncate" title={props.recipient?.name}>
            {props.recipient?.name ?? 'Choose teammate'}
          </span>
        </button>
      </TeammateDialog>
      {props.recipient && (
        <Button
          type="button"
          variant="ghost"
          size="iconSmall"
          className="absolute top-1 right-1 rounded-full bg-black/40 text-white"
          aria-label="Clear selected teammate"
          disabled={props.disabled}
          onClick={() => props.onSelect(undefined)}
        >
          <X className="size-4" />
        </Button>
      )}
    </div>
  );
}

export function Teammates(props: Props) {
  const teammates = useTeammates(props.sessionId);
  return (
    <section className={`${styles.panel} space-y-3`} aria-label="Teammates">
      <h2 className={`${styles.heading} flex items-center gap-2`}>
        <Users size={18} className="text-primary" /> Teammates
        <InfoTooltip tooltip="Select a teammate, review your deck and settings, then send the invitation. Nothing is sent until you confirm. Sending locks in your deck and settings. Your teammate has 3 minutes to accept. Select the same teammate again to clear your selection." />
      </h2>
      <Roster {...props} limit={3} />
      {!!teammates.data?.length && (
        <TeammateDialog {...props}>
          <button
            type="button"
            disabled={props.disabled}
            className="flex w-full items-center justify-between border-t pt-3 text-xs font-medium text-muted-foreground hover:text-primary"
          >
            All teammates ({teammates.data.length})<ChevronRight size={16} />
          </button>
        </TeammateDialog>
      )}
    </section>
  );
}
