import { z } from 'zod';
import { pagination } from '../data.ts';
import { readOnly } from '../tools/definition.ts';
import { ownerTool } from './client.ts';
import { orderedDates, resultFilters } from './statistics.ts';

const scopes = ['replays:read'] as const;
const replayId = z
  .string()
  .regex(/^(karabast|crossfire):[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
  .describe('Use the exact reference from list_my_replays.');
const list = z
  .strictObject({
    ...resultFilters,
    ...pagination,
    source: z.enum(['karabast', 'crossfire']).optional(),
    quality: z.enum(['complete', 'partial', 'pending', 'unavailable', 'incompatible']).optional(),
    includePractice: z.boolean().default(false),
  })
  .refine(orderedDates, 'Check the played date range.');
export type ReplayFilters = z.infer<typeof list>;
const review = {
  replayId,
  round: z.number().int().min(0).max(500).optional(),
  ...pagination,
  limit: z.number().int().min(1).max(50).default(20),
};
export const listReplaysTool = ownerTool({
  name: 'list_my_replays',
  description:
    'Browse your own completed Companion and Crossfire recordings by played date, outcome, opposing leader, source, quality or linked deck/version. Include practice only when requested. Select a replayId for review.',
  scopes,
  inputSchema: list,
  annotations: readOnly,
  countField: 'replays',
});
export const timelineTool = ownerTool({
  name: 'get_replay_timeline',
  description:
    'Page through the surviving replay branch from your seat. Choose positions, rounds, actions or bookmarks without labels. Use an exact position for the visible board, your hand and resources. No live games or opposing private cards.',
  scopes,
  inputSchema: z
    .strictObject({
      ...review,
      mode: z.enum(['positions', 'actions', 'rounds', 'bookmarks']).default('positions'),
      position: z.number().int().min(0).max(2147483647).optional(),
    })
    .refine(
      v => v.position === undefined || (!v.cursor && v.round == null && v.mode === 'positions'),
      'Use position by itself.',
    ),
  annotations: readOnly,
  countField: 'positions',
});
export const analyzeReplayTool = ownerTool({
  name: 'analyze_replay',
  description:
    'Review observed mulligans, resource use, passes, initiative, attacks, damage swings and card plays. Cite replay, round and position. Respect capture gaps and label strategic alternatives as hypotheses.',
  scopes,
  inputSchema: z.strictObject(review),
  annotations: readOnly,
  countField: 'findings',
});
export const createReplayTools = () => [listReplaysTool, timelineTool, analyzeReplayTool] as const;
