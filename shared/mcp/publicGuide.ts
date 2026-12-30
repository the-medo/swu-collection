// Public connection instructions shared by the app and the HTML served to non-JS readers.
export const mcpGuide = {
  title: 'SWUBase MCP – Connect an AI agent to Star Wars Unlimited',
  description:
    'Connect an AI assistant to SWUBase. Compare decklists, plan trades and explore the MCP tools, their inputs and your permissions.',
  endpoint: 'https://mcp.swubase.com/mcp',
  guidePath: '/mcp/guide.md',
  workspacePath: '/mcp/workspace.md',
  starterPath: '/mcp/swu.mjs',
  projectPath: '/mcp/project-rules.md',
  directoryPath: '/mcp/tools.json',
  serverDirectory: 'https://mcp.swubase.com/tools.json',
  firstQuestion: 'Which 2-cost red event can remove two upgrades from one unit?',
} as const;

export function toolGroup(name: string) {
  if (name.includes('article')) return 'Articles';
  if (name.includes('canvas')) return 'Canvas';
  if (
    name.includes('tournament') ||
    ['get_meta_breakdown', 'get_matchup_stats', 'get_card_popularity'].includes(name)
  )
    return 'Tournaments';
  if (name.includes('replay')) return 'Replays';
  if (name.includes('game') || name.includes('team') || name === 'get_my_deck_stats')
    return 'Statistics';
  if (['get_card_prices', 'estimate_deck_cost'].includes(name)) return 'Prices';
  if (['get_workspace_guide', 'get_sync_manifest', 'read_dataset_page'].includes(name))
    return 'Local projects';
  if (name.includes('pool')) return 'Sealed pools';
  if (
    name.includes('collection') ||
    [
      'get_multi_deck_missing_cards',
      'preview_deck_wantlist',
      'find_buildable_decks',
      'resolve_card_printings',
    ].includes(name) ||
    name === 'get_card_ownership' ||
    name === 'get_deck_missing_cards'
  )
    return 'Collections';
  if (name.includes('deck')) return 'Decks';
  if (name.includes('mcp')) return 'Account';
  return 'Cards';
}
