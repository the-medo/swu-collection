export const MCP_CANVAS_READ_SCOPE = 'canvases:read';
export const MCP_CANVAS_WRITE_SCOPE = 'canvases:write';
export const MCP_CANVAS_PUBLISH_SCOPE = 'canvases:publish';
export const MCP_SCOPE = 'cards:read';
export const MCP_USAGE_READ_SCOPE = 'usage:read';
export const MCP_CARD_POOL_READ_SCOPE = 'card-pools:read';
export const MCP_COLLECTION_READ_SCOPE = 'collections:read';
export const MCP_DECK_WRITE_SCOPE = 'decks:write';
export const MCP_DECK_SCOPE = 'decks:read';
export const MCP_ARTICLE_READ_SCOPE = 'articles:read';
export const MCP_ARTICLE_WRITE_SCOPE = 'articles:write';
export const MCP_ARTICLE_PUBLISH_SCOPE = 'articles:publish';
export const MCP_IMAGE_READ_SCOPE = 'images:read';
export const MCP_IMAGE_WRITE_SCOPE = 'images:write';
export const MCP_MELEE_SCOPE = 'melee:read';
export const MCP_RESOURCE_SCOPES = [
  MCP_SCOPE,
  MCP_DECK_SCOPE,
  MCP_DECK_WRITE_SCOPE,
  MCP_COLLECTION_READ_SCOPE,
  MCP_CARD_POOL_READ_SCOPE,
  MCP_USAGE_READ_SCOPE,
  MCP_CANVAS_READ_SCOPE,
  MCP_CANVAS_WRITE_SCOPE,
  MCP_CANVAS_PUBLISH_SCOPE,
  MCP_ARTICLE_READ_SCOPE,
  MCP_ARTICLE_WRITE_SCOPE,
  MCP_ARTICLE_PUBLISH_SCOPE,
  MCP_IMAGE_READ_SCOPE,
  MCP_IMAGE_WRITE_SCOPE,
  MCP_MELEE_SCOPE,
  'tournaments:read',
  'decks:history',
  'collections:write',
  'prices:read',
  'games:read',
  'teams:stats:read',
  'replays:read',
] as const;
export const MCP_SCOPE_DESCRIPTIONS: Record<(typeof MCP_RESOURCE_SCOPES)[number], string> = {
  'tournaments:read':
    'Search public imported tournament decks, download results and analyze the meta.',
  'decks:history':
    'Browse version history and change notes. With deck write access, save new versions and edit change notes on your normal decks.',
  'collections:write':
    'Create private collections, wantlists and card lists. Edit titles, descriptions, deck ownership flags and card quantities on your lists, including public lists.',
  'prices:read': 'Read stored market prices for individual card printings and estimate deck costs.',
  'games:read':
    'Read your recorded game and match results, analyze statistics and export your results to your agent. Downloaded copies can remain after disconnection.',
  'teams:stats:read':
    'Read your current team memberships and aggregate results for decks shared with those teams.',
  'replays:read':
    'Review your own finished Companion recordings and Crossfire games from your perspective, including visible card choices.',
  'card-pools:read':
    'Read your card pools, including private pools and their physical cards, plus public or link-accessible pools to propose limited decks.',
  'usage:read':
    'Read summaries of your MCP activity across agent clients, including tools, dates, outcomes and server execution time.',
  'cards:read': 'Search the official Star Wars Unlimited card catalog.',
  'collections:read':
    'Read your collections and owned card quantities, including private collections, to find missing cards for decks.',
  'decks:write':
    'Create and duplicate normal decks, edit their cards and metadata, and change the visibility of decks you own.',
  'decks:read':
    'Read your saved decks, including private decks, and decks shared with you or available by link.',
  'canvases:read':
    'Read, render and export your canvases and previous versions, including notes, hidden slides and off-page objects.',
  'canvases:write':
    'Create and edit canvases you own, unlock objects and restore earlier versions.',
  'canvases:publish':
    'Create, view and revoke read-only links and publish changes to live canvases. Anyone with the link can view the shared content.',
  'articles:read':
    'Read your personal articles, managed creator articles, drafts and revisions, and private pool/album names for article references.',
  'articles:write':
    'Create and edit article drafts, restore revisions, and explicitly transfer your personal articles to a creator you own.',
  'articles:publish':
    'Publish article drafts, update published articles, and unpublish articles you manage.',
  'images:read': 'Browse your uploaded image library and storage usage.',
  'images:write':
    'Upload images to your account using your storage allowance. Uploaded images are shareable.',
  'melee:read':
    'Read and refresh tournament history from your connected Melee account and prepare reports with your results.',
};
// Supported scopes; each challenge requests only the missing operation permissions.
export const MCP_AUTH_SCOPES = [...MCP_RESOURCE_SCOPES, 'offline_access'] as const;
// Start with card access and refresh support; request additional permissions on use.
export const MCP_DEFAULT_SCOPES = [MCP_SCOPE, 'offline_access'] as const;

function secureUrl(value: string, name: string): URL {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `${name} must use HTTPS (HTTP is allowed on loopback), without credentials, a query or a fragment.`,
    );
  }
  return url;
}

export function readMcpResourceUrl(value: string): string {
  const url = secureUrl(value, 'MCP_RESOURCE_URL');
  if (url.pathname !== '/mcp') throw new Error('MCP_RESOURCE_URL must end in /mcp.');
  return url.href;
}

export function readMcpAuthIssuer(value: string): string {
  const url = secureUrl(value, 'MCP_AUTH_ISSUER');
  if (url.pathname !== '/api/auth') throw new Error('MCP_AUTH_ISSUER must end in /api/auth.');
  return url.href;
}
