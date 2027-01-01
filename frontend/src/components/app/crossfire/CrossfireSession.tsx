import './crossfire.css';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { hasCrossfireAccess } from '../../../../../shared/lib/auth/roles.ts';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSession, type ClientSession } from '@/lib/auth-client.ts';
import { crossfireKeys } from '@/api/crossfire/queryKeys.ts';
import { Button } from '@/components/ui/button.tsx';
import { CrossfireLogo } from './CrossfireLogo.tsx';

function CrossfireAccessRequired() {
  return (
    <section className="cf-access" aria-labelledby="cf-access-title">
      <div className="cf-access-message">
        <h1 id="cf-access-title">
          <span className="flex items-center gap-[0.3em]">
            <CrossfireLogo dark className="h-auto w-[1.5em]" />
            Crossfire
          </span>
          <span className="cf-access-status">
            <LockKeyhole size={16} aria-hidden />
            Access required
          </span>
        </h1>
        <p className="max-w-sm text-pretty text-base text-[#cfdee2]">
          To play or spectate, ask a SWUBASE admin to add the Crossfire role to your account.
        </p>
        <Button
          asChild
          size="lg"
          className="mt-7 gap-3 rounded-lg bg-[#94ecc1] px-6 font-semibold text-[#09261f] hover:bg-[#b2f6d5] focus-visible:ring-white focus-visible:ring-offset-[#07151e]"
        >
          <Link to="/">
            <ArrowLeft aria-hidden />
            Return home
          </Link>
        </Button>
      </div>
    </section>
  );
}

function Session({
  session,
  children,
}: {
  session: ClientSession;
  children: (session: ClientSession) => ReactNode;
}) {
  const client = useQueryClient();
  const id = session.session.id;
  useEffect(
    () => () => {
      client.removeQueries({ queryKey: crossfireKeys.session(id) });
    },
    [client, id],
  );
  return children(session);
}
// Changing or losing the signed-in session unmounts the complete game subtree.
export function CrossfireSession({
  children,
}: {
  children: (session: ClientSession) => ReactNode;
}) {
  const { data, isPending } = useSession();
  if (!data || isPending) return <p role="status">Loading your session…</p>;
  if (!hasCrossfireAccess(data.user.role)) return <CrossfireAccessRequired />;
  return (
    <Session key={data.session.id} session={data}>
      {children}
    </Session>
  );
}
