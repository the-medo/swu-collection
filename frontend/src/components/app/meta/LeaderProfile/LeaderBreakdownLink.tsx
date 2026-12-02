import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Layers3 } from 'lucide-react';
import { Route } from '@/routes/meta';
import { useCardList } from '@/api/lists/useCardList';
import { baseSpecialNameValues, getBaseKey } from '../../../../../../shared/lib/basicBases';
import { getAspectGradient } from '../../../../../../shared/lib/aspectLib';

export default function LeaderBreakdownLink() {
  const { csPage, csLeaderId, csBaseId, formatId } = Route.useSearch();
  const { data: catalog } = useCardList();
  const leader = csLeaderId && catalog?.cards[csLeaderId];
  if (!leader || leader.type !== 'Leader' || (formatId !== 1 && formatId !== 6)) return null;

  const base = csPage === 'leader-base' ? csBaseId : undefined;
  if (base && !baseSpecialNameValues.has(base) && catalog?.cards[base]?.type !== 'Base')
    return null;

  return (
    <Link
      to="/meta"
      search={prev => ({
        ...prev,
        page: 'meta',
        maProfileLeader: csLeaderId,
        maProfileBase: base ? getBaseKey(base) : undefined,
        maProfileDeckId: undefined,
        maDeckId: undefined,
      })}
      className="group relative isolate inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-black/20 bg-neutral-800 px-2.5 py-2 text-xs font-semibold text-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:gap-2 sm:px-3.5 sm:text-sm dark:border-white/20"
    >
      <span
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{ background: getAspectGradient(leader.aspects) }}
      />
      <span
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-r from-black/75 to-black/65 transition-colors group-hover:bg-white/10"
      />
      <Layers3 className="size-4" aria-hidden />
      Leader breakdown
      <ArrowUpRight
        className="hidden size-4 sm:block motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  );
}
