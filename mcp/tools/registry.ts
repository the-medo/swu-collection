import { createReplayTools } from '../owner/replays.ts';
import { createStatisticsTools } from '../owner/statistics.ts';
import { createCollectionEditTools } from '../owner/collections.ts';
import { createInventoryTools } from '../inventory.ts';
import { createPriceTools } from '../prices.ts';
import { createAnalysisTools } from '../deck-analysis.ts';
import { createWorkspaceTools } from '../workspace.ts';
import type { McpRepository } from '../database.ts';
import { createTournamentTools } from '../tournaments/tools.ts';
import { createCanvasTools, type CanvasTools } from '../canvases.ts';
import { createAccountTools } from './account.ts';
import type { AccountRepository } from '../account.ts';
import { createCardPoolTools } from './card-pools.ts';
import type { CardPoolRepository } from '../card-pools.ts';
import { createDeckWritingTools } from './deck-writing.ts';
import type { DeckWritingRepository } from '../deck-writing.ts';
import { createCollectionTools } from './collections.ts';
import type { CollectionRepository } from '../collections.ts';
import { createArticleTools, type ArticleServices } from '../articles/tools.ts';
import { createCatalogTools } from './catalog.ts';
import type { DeckRepository } from '../decks.ts';

export type McpTool =
  | ReturnType<typeof createReplayTools>[number]
  | ReturnType<typeof createStatisticsTools>[number]
  | ReturnType<typeof createCollectionEditTools>[number]
  | ReturnType<typeof createInventoryTools>[number]
  | ReturnType<typeof createPriceTools>[number]
  | ReturnType<typeof createAnalysisTools>[number]
  | ReturnType<typeof createWorkspaceTools>[number]
  | ReturnType<typeof createTournamentTools>[number]
  | ReturnType<typeof createCanvasTools>[number]
  | ReturnType<typeof createArticleTools>[number]
  | ReturnType<typeof createCatalogTools>[number]
  | ReturnType<typeof createAccountTools>[number]
  | ReturnType<typeof createCardPoolTools>[number]
  | ReturnType<typeof createCollectionTools>[number]
  | ReturnType<typeof createDeckWritingTools>[number];
export type McpToolName = McpTool['name'];
export function createToolRegistry(
  services: DeckRepository & {
    library?: McpRepository['library'];
    canvases?: CanvasTools;
    articleServices?: ArticleServices;
    collections?: CollectionRepository;
    cardPools?: CardPoolRepository;
    account?: AccountRepository;
    deckWriting?: DeckWritingRepository;
  },
  options: { connected?: boolean; disabled?: readonly string[] } = {},
) {
  const definitions = [
    ...createCatalogTools(services),
    ...(services.library ? createReplayTools() : []),
    ...(services.library ? createStatisticsTools() : []),
    ...(services.library ? createCollectionEditTools(services.library.database) : []),
    ...(services.library ? createInventoryTools(services.library.database) : []),
    ...(services.library ? createPriceTools(services.library.database) : []),
    ...(services.library ? createAnalysisTools(services.library.database) : []),
    ...(services.library
      ? createWorkspaceTools(services.library.database, services.library.resource)
      : []),
    ...(services.library ? createTournamentTools(services.library.database) : []),
    ...(services.canvases ? createCanvasTools(services.canvases) : []),
    ...(services.account ? createAccountTools(services.account) : []),
    ...(services.cardPools ? createCardPoolTools(services.cardPools) : []),
    ...(services.deckWriting ? createDeckWritingTools(services.deckWriting) : []),
    ...(services.collections ? createCollectionTools(services.collections) : []),
    ...(services.articleServices ? createArticleTools(services.articleServices) : []),
  ];
  const disabled = new Set(options.disabled);
  for (const name of disabled)
    if (!definitions.some(tool => tool.name === name))
      throw new Error('Unknown MCP_DISABLED_TOOLS entry.');
  const tools = definitions.filter(
    tool => !disabled.has(tool.name) && (options.connected !== false || !('connected' in tool)),
  );
  const byName = new Map<string, McpTool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new Error('Duplicate MCP tool registration.');
    byName.set(tool.name, tool);
  }
  return {
    tools,
    get: (name: unknown) => (typeof name === 'string' ? byName.get(name) : undefined),
  };
}
