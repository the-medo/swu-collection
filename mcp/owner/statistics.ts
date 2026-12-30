import { z } from 'zod';
import { logicalId, pagination } from '../data.ts';
import { readOnly } from '../tools/definition.ts';
import { ownerTool } from './client.ts';

export const dates = {
  from: z.iso.date().optional().describe('Inclusive played date in UTC.'),
  to: z.iso.date().optional().describe('Inclusive played date in UTC.'),
};
export function orderedDates({ from, to }: { from?: string; to?: string }) {
  return !from || !to || from <= to;
}
export const resultFilters = {
  ...dates,
  deckId: z.guid().toLowerCase().optional(),
  versionId: z.guid().toLowerCase().optional(),
  opponentLeaderCardId: logicalId.optional(),
  outcome: z.enum(['win', 'loss', 'draw']).optional(),
};
const filters = z.strictObject({
  ...resultFilters,
  source: z.enum(['crossfire', 'karabast', 'manual', 'integration']).optional(),
  format: z.string().trim().min(1).max(80).optional(),
  leaderCardId: logicalId.optional(),
  baseCardKey: logicalId.optional(),
  opponentBaseCardKey: logicalId.optional(),
  initiative: z.boolean().optional(),
  mulligan: z.boolean().optional(),
  stage: z.enum(['pre', 'post']).optional(),
});
export type GameFilters = z.infer<typeof filters>;
const period = z.enum(['day', 'week', 'month']).default('month');
const statsScopes = ['games:read'] as const;
const teamScopes = ['teams:stats:read'] as const;

export const listGamesTool = ownerTool({
  name: 'list_my_games',
  description:
    'Browse your recorded games by played date, opponent, deck or version. Includes finished games of incomplete matches. Excludes practice and ignored games. With replay consent, see available replay references.',
  inputSchema: filters.extend(pagination).refine(orderedDates, 'Check the played date range.'),
  scopes: statsScopes,
  annotations: readOnly,
  countField: 'games',
});
export const gameStatsTool = ownerTool({
  name: 'get_my_game_stats',
  description:
    'Personal game and match records, UTC trends and splits by source, format, leaders, bases, initiative, mulligan and pre/post-sideboard. Match scores include the whole eligible match even across dates. Draws count in win-rate denominators.',
  inputSchema: filters.extend({ period }).refine(orderedDates, 'Check the played date range.'),
  scopes: statsScopes,
  annotations: readOnly,
});
export const deckStatsTool = ownerTool({
  name: 'get_my_deck_stats',
  description:
    'Compare your game results by recorded version for an accessible deck. Use its parent ID for all versions including unknown, or a specific version ID. Includes card and round counts with coverage. Optional cardIds focus the report.',
  inputSchema: filters
    .extend({
      deckId: z.guid().toLowerCase(),
      cardIds: z.array(logicalId).min(1).max(50).optional(),
    })
    .refine(orderedDates, 'Check the played date range.'),
  scopes: ['games:read', 'decks:read'],
  annotations: readOnly,
});
export const myTeamsTool = ownerTool({
  name: 'list_my_teams',
  description: 'List your current team memberships and shortcuts to use with get_team_stats.',
  inputSchema: z.strictObject(pagination),
  scopes: teamScopes,
  annotations: readOnly,
  countField: 'teams',
});
export const teamStatsTool = ownerTool({
  name: 'get_team_stats',
  description:
    'Aggregate current members’ results with team-linked decks by team UUID or shortcut. Distinguishes member perspectives, distinct matches and intra-team matches. Small samples are suppressed. No individual results or replays.',
  inputSchema: z
    .strictObject({ team: z.string().trim().min(1).max(128), ...dates, period })
    .refine(orderedDates, 'Check the played date range.'),
  scopes: teamScopes,
  annotations: readOnly,
});
export const createStatisticsTools = () =>
  [listGamesTool, gameStatsTool, deckStatsTool, myTeamsTool, teamStatsTool] as const;
