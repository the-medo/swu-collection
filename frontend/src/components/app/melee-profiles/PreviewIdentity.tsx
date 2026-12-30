import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useGetUser } from '@/api/user/useGetUser';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ArrowRight, BadgeCheck, Check, ChevronRight, History, Link2, MapPin } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';
import { dateLabel, type Result } from './results';
import { history, type sampleClaim, labels, profile } from './sample';
import pilot from './pilot.svg';

function Names() {
  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <button className="mp-alias">
            <History size={14} /> Also played as {labels.slice(1).join(' · ')}{' '}
            <ChevronRight size={14} />
          </button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Tournament names</DialogTitle>
          <DialogDescription>
            Names shared by {profile.name}. Dates show when each name appeared in these results.
          </DialogDescription>
          <ul className="divide-y">
            {labels.map(label => {
              const rows = history.filter(r => r.label === label);
              const month = (r: Result) => dateLabel(r.date, { month: 'short', year: 'numeric' });
              return (
                <li key={label} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <b>{label}</b>
                    <div className="text-muted-foreground text-xs">
                      {month(rows[rows.length - 1]!)} – {month(rows[0]!)}
                    </div>
                  </div>
                  {rows.length} events
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ClaimedProfileLink({ account }: { account: typeof sampleClaim }) {
  const { data: user } = useGetUser(account.userId);
  const name = user?.displayName ?? account.displayName;

  return (
    <Link className="mp-account" to="/users/$userId" params={{ userId: account.userId }}>
      <Avatar className="size-9" aria-hidden="true">
        <AvatarImage src={user?.image ?? undefined} alt="" className="object-cover" />
        <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">
          {name.trim().slice(0, 2).toUpperCase() || '?'}
        </AvatarFallback>
      </Avatar>
      <span className="mp-detail">
        <strong>SWUBase profile</strong>
        <small>{name}</small>
      </span>
      <ArrowRight size={17} />
    </Link>
  );
}

export function Player({ account }: { account: typeof sampleClaim | null }) {
  return (
    <div className="mp-player">
      <img className="mp-avatar" alt="" src={pilot} />
      <div>
        <h1>
          {profile.name}{' '}
          {account && <BadgeCheck aria-label="Verified Melee account" className="mp-badge" />}
        </h1>
        <div className="mp-handle">
          @{profile.handle}{' '}
          {account && (
            <span>
              <MapPin size={14} />
              {profile.location}
            </span>
          )}
        </div>
        {account && <ClaimedProfileLink account={account} />}
        {account?.shareNames && <Names />}
      </div>
    </div>
  );
}

export function Share() {
  const [state, setState] = useState<'ready' | 'copied' | 'manual'>('ready');
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setState('copied');
      setTimeout(() => setState('ready'), 2000);
    } catch {
      setState('manual');
    }
  }
  return (
    <>
      <button
        className="mp-copy"
        aria-label="Copy profile preview link"
        onClick={copy}
        title="Copy link"
      >
        {state === 'copied' ? <Check size={16} /> : <Link2 size={16} />}{' '}
        <span aria-live="polite">{state === 'copied' ? 'Copied' : 'Copy link'}</span>
      </button>
      <Dialog open={state === 'manual'} onOpenChange={() => setState('ready')}>
        <DialogContent>
          <DialogTitle>Share this preview</DialogTitle>
          <DialogDescription>Copy this private preview link.</DialogDescription>
          <input
            aria-label="Link"
            className="rounded border p-2"
            onFocus={e => e.target.select()}
            readOnly
            value={window.location.href}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
