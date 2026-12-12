import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api.ts';
import { createApiError } from '@/api/errors.ts';
import { toast } from '@/hooks/use-toast.ts';

export function useUpdateMemberDeckEditing(teamId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      userId,
      allowTeamDeckEdits,
    }: {
      userId: string;
      allowTeamDeckEdits: boolean;
    }) => {
      const response = await api.teams[':id'].members[':userId'].$patch({
        param: { id: teamId, userId },
        json: { allowTeamDeckEdits },
      });
      if (!response.ok) throw await createApiError(response, 'Could not update team editing');
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['team-members', teamId] }),
        client.invalidateQueries({ queryKey: ['deck'] }),
      ]);
    },
    onError: error =>
      toast({
        title: 'Team editing was not updated',
        description: error.message,
        variant: 'destructive',
      }),
  });
}
