import { z } from 'zod';
import { MCP_SCOPE } from '../../shared/mcp/config.ts';
import { toolGroup } from '../../shared/mcp/publicGuide.ts';
import { sha256 } from '../data.ts';
import type { McpTool, McpToolName } from './registry.ts';

const source = ['A deck source requires decks:read. A sealed pool requires card-pools:read.'];
const background = 'Using uploaded backgrounds requires images:read.';
const publish = 'Updating a live share requires canvases:publish.';
const datasets = ['Event data requires tournaments:read. Private game months require games:read.'];
const conditions: Partial<Record<McpToolName, string[]>> = {
  get_sync_manifest: datasets,
  read_dataset_page: datasets,
  apply_collection_edit: ['A deck-based wantlist requires decks:read.'],
  find_buildable_decks: ['Tournament candidates require tournaments:read.'],
  estimate_deck_cost: ['Pricing just the missing copies requires collections:read.'],
  prepare_canvas: source,
  preview_canvas_sync: source,
  sync_canvas: [...source, publish],
  prepare_canvas_template: source,
  preview_canvas: [background],
  create_canvas: [background],
  preview_canvas_edit: [background],
  update_canvas: [background, publish],
  restore_canvas_version: [publish],
  search_article_assets: ['Including your decks requires decks:read.'],
  prepare_article_template: [
    'Filled tournament reports require melee:read. Filling from a deck requires decks:read.',
  ],
};
const lando = 'lando-calrissian--buying-time';
const examples: Partial<Record<McpToolName, object>> = {
  search_cards: { query: 'Lando' },
  get_cards: { cardIds: ['power-failure'] },
  list_my_decks: { leaderCardId: lando, limit: 3 },
  search_tournament_decks: { formatId: 1, leaderCardId: lando, maxPlacement: 1, limit: 5 },
  get_meta_breakdown: { formatId: 1, groupBy: 'leader-base', eventLimit: 5 },
  get_matchup_stats: { formatId: 1, side: { leaderCardId: lando }, eventLimit: 10 },
  get_card_popularity: { formatId: 1, leaderCardId: lando, maxPlacement: 8 },
  find_buildable_decks: {
    candidates: { source: 'tournaments', leaderCardId: lando, maxPlacement: 8 },
    maxMissing: 5,
  },
  get_card_prices: { cards: ['power-failure', 'system-shock'] },
  resolve_card_printings: { candidates: [{ name: 'Fleet Lieutenant', set: 'SOR', amount: 2 }] },
  get_sync_manifest: {
    selections: [
      { selection: { dataset: 'cards' } },
      { selection: { dataset: 'events', filters: { country: 'FR', formatId: 1 } } },
    ],
  },
  list_my_games: { source: 'karabast', limit: 10 },
  get_my_game_stats: { period: 'week', stage: 'post' },
  list_my_replays: { outcome: 'loss', limit: 3 },
  list_my_teams: { limit: 10 },
};

export function describeTools(tools: readonly McpTool[]) {
  const entries = tools.map(tool => ({
    name: tool.name,
    group: toolGroup(tool.name),
    description: tool.description,
    readOnly: tool.annotations.readOnlyHint,
    annotations: tool.annotations,
    scopes: [...new Set([MCP_SCOPE, ...tool.scopes])],
    conditional: !!tool.additionalScopes,
    conditions: conditions[tool.name] ?? [],
    fields: Object.keys(tool.inputSchema.shape),
    maxInputBytes: tool.maxInputBytes,
    ...(examples[tool.name] ? { example: examples[tool.name] } : {}),
    inputSchema: z.toJSONSchema(tool.inputSchema, {
      io: 'input',
      unrepresentable: 'any',
      reused: 'ref',
    }),
  }));
  const release = sha256(JSON.stringify(entries)).slice(7, 23);
  return entries.map(item => ({ ...item, release }));
}
