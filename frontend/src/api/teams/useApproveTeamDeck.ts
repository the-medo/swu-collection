import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { toast } from '@/hooks/use-toast.ts';

export function useApproveTeamDeck(teamId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ deckId, ownerApproved }: { deckId: string; ownerApproved: boolean }) => {
      const response = await api.teams[':id'].decks[':deckId'].$patch({
        param: { id: teamId, deckId },
        json: { ownerApproved },
      });
      if (!response.ok) throw await createApiError(response, 'Could not change editing permission');
    },
    onSuccess: async (_, { deckId }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['team-decks', teamId] }),
        client.invalidateQueries({ queryKey: ['deck', deckId] }),
      ]);
    },
    onError: error =>
      toast({
        title: 'Editing permission was not updated',
        description: error.message,
        variant: 'destructive',
      }),
  });
}
