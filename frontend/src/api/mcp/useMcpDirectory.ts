import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { createApiError } from '@/api/errors';
import { mcpGuide } from '../../../../shared/mcp/publicGuide.ts';

const tool = z.object({
  name: z.string(),
  description: z.string(),
  readOnly: z.boolean(),
  conditional: z.boolean(),
  scopes: z.array(z.string()),
  fields: z.array(z.string()),
});

export type McpTool = z.infer<typeof tool>;
export const { directoryPath } = mcpGuide;

export function useMcpDirectory() {
  return useQuery({
    queryKey: ['mcp', 'public-directory'],
    staleTime: 15 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      // Static public documentation. No MCP connection or OAuth request is needed.
      const response = await fetch(directoryPath, { signal, credentials: 'omit' });
      if (!response.ok) throw await createApiError(response, 'Could not load the tool directory.');
      return z.array(tool).parse(await response.json());
    },
  });
}
