import { useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { api } from '@/lib/api.ts';
import type { WeekendMeleePreview } from '../../../../types/TournamentMeleeIds.ts';

export function usePreviewWeekendMeleeIds(weekendId: string) {
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [weekendId]);
  const preview = useMutation({
    mutationFn: async (): Promise<WeekendMeleePreview> => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      // The server holds each poll for up to five seconds while it checks
      // the weekend. Stop polling if the dialog closes or a new search starts.
      const deadline = Date.now() + 150_000;
      do {
        const response = await api['tournament-weekends'][':id']['melee-ids'].$post(
          { param: { id: weekendId } },
          { init: { signal: controller.signal } },
        );
        if (!response.ok) throw await createApiError(response, 'Failed to find Melee IDs');
        if (response.status === 202) continue;
        return (await response.json()).data;
      } while (Date.now() < deadline);
      throw new Error('Checking results took too long. Please retry.');
    },
  });
  return { ...preview, cancel: () => request.current?.abort() };
}
