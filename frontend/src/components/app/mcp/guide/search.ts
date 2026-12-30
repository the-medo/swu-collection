import { z } from 'zod';

export const mcpGuideSearch = z.object({
  mcpTab: z.enum(['examples', 'project', 'tools']).optional().catch(undefined),
  mcpExample: z
    .enum(['lando', 'sabine', 'trade', 'upgrades', 'canvas', 'replay'])
    .optional()
    .catch(undefined),
});

type GuideSearch = z.infer<typeof mcpGuideSearch>;
export type Section = NonNullable<GuideSearch['mcpTab']> | 'overview';
export type Example = NonNullable<GuideSearch['mcpExample']>;

export function guideSearch(section: Section, example?: Example) {
  return {
    mcpTab: section === 'overview' ? undefined : section,
    mcpExample: section === 'examples' && example !== 'lando' ? example : undefined,
  };
}
