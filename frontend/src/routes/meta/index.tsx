import { createFileRoute, redirect } from '@tanstack/react-router';
import { formatData } from '../../../../types/Format.ts';
import { z } from 'zod';
import { tournamentTypes } from '../../../../types/Tournament.ts';
import { baseSpecialNames } from '../../../../shared/lib/basicBases';
import MetaPage from '@/components/app/meta/MetaPage/MetaPage.tsx';

export const DEFAULT_MIN_TOURNAMENT_TYPE = 'pq';

const searchParams = z.object({
  formatId: z.number().int().min(1).max(10).optional().default(formatData[0].id),
  metaId: z.number().int().min(1).optional(),
  minTournamentType: z
    .enum([...tournamentTypes])
    .optional()
    .default(DEFAULT_MIN_TOURNAMENT_TYPE),
  maProfileLeader: z.string().min(1).max(255).optional(),
  maProfileBase: z.string().min(1).max(255).optional(),
  maProfileDeckId: z.string().uuid().optional().catch(undefined),
  page: z.enum(['tournaments', 'meta', 'matchups', 'decks', 'card-stats']).default('meta'),
});

export const Route = createFileRoute('/meta/')({
  component: MetaPage,
  validateSearch: searchParams,
  beforeLoad: ({ search, location }) => {
    const base = search.maProfileBase;
    if (base && typeof baseSpecialNames[base] === 'string') {
      throw redirect({
        to: '/meta',
        search: { ...search, maProfileBase: baseSpecialNames[base] },
        hash: location.hash,
        replace: true,
      });
    }
  },
});
