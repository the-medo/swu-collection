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
  group: z.string(),
  release: z.string(),
  conditions: z.array(z.string()),
  example: z.record(z.string(), z.unknown()).optional(),
});

export type McpTool = z.infer<typeof tool>;
export const { directoryPath } = mcpGuide;

async function readDirectory(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  });
  if (!response.ok) throw await createApiError(response, 'Could not load the tool directory.');
  const tools = z.array(tool).parse(await response.json());
  return { tools, url, live: url === mcpGuide.serverDirectory };
}

export function useMcpDirectory() {
  return useQuery({
    queryKey: ['mcp', 'public-directory'],
    staleTime: 15 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      // Local and preview builds always use their own matching release.
      if (window.location.origin === 'https://swubase.com') {
        try {
          return await readDirectory(
            mcpGuide.serverDirectory,
            AbortSignal.any([signal, AbortSignal.timeout(3500)]),
          );
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      return readDirectory(directoryPath, signal);
    },
  });
}
