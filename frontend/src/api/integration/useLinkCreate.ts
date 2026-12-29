import { useMutation } from '@tanstack/react-query';
import { createApiError } from '@/api/errors.ts';
import { api } from '@/lib/api';

export const useLinkCreate = () => {
  return useMutation({
    mutationFn: async (json: {
      clientId: string;
      externalUserId: string;
      scopes: string[];
      integration: 'karabast';
      metadata?: Record<string, string>;
    }) => {
      const res = await api.integration['link-create'].$post({ json });
      if (!res.ok) {
        throw await createApiError(res, 'Failed to approve link. Please try again.');
      }
      return res.json();
    },
  });
};
