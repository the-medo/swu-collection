import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { tournamentMapKeys } from '@/api/tournaments/mapQueryKeys.ts';
import { api } from '@/lib/api.ts';
import type { WeekendMeleeAssignments } from '../../../../types/TournamentMeleeIds.ts';
import { tournamentWeekendQueryKeys } from './queryKeys';

export function useApplyWeekendMeleeIds(weekendId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (json: WeekendMeleeAssignments) => {
      const response = await api['tournament-weekends'][':id']['melee-ids'].$patch({
        param: { id: weekendId },
        json,
      });
      if (!response.ok) throw await createApiError(response, 'Failed to assign Melee IDs');
      return (await response.json()).data.tournamentIds;
    },
    onSuccess: ids => {
      for (const queryKey of [
        tournamentWeekendQueryKeys.all,
        tournamentMapKeys.all,
        ['tournaments'],
        ['tournament-locations'],
        ['tournament-groups'],
        ['tournament-group'],
        ['user-tournament-saves'],
        ...ids.map(id => ['tournament', id]),
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
