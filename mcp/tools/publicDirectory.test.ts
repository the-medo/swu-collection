import { drizzle } from 'drizzle-orm/postgres-js';
import { createMcpRepository } from '../database.ts';
import { createToolRegistry } from './registry.ts';
import { createMcpApp } from '../app.ts';
import { expect, test } from 'bun:test';
import { isMcpGuidePath, renderMcpGuidePage } from '../../server/lib/utils/mcpGuidePage.ts';
import { mcpGuide } from '../../shared/mcp/publicGuide.ts';
import { cardSearchInput, searchCards } from '../cards.ts';
import { directoryUrl, publicDirectory } from './publicDirectory.ts';

test('public MCP tool directory matches the registry (refresh with bun mcp/tools/publicDirectory.ts)', async () => {
  expect(await Bun.file(directoryUrl).json()).toEqual(publicDirectory());
});

test('the public MCP guide is readable without JavaScript and separate from OAuth', async () => {
  expect(isMcpGuidePath('/mcp')).toBe(true);
  expect(isMcpGuidePath('/mcp/')).toBe(true);
  for (const path of ['/mcp/login', '/mcp/consent', '/api/mcp/authorization', '/mcp/tools.json']) {
    expect(isMcpGuidePath(path)).toBe(false);
  }

  const template = await Bun.file(new URL('../../frontend/index.html', import.meta.url)).text();
  const page = await renderMcpGuidePage(template);
  expect(page).toContain(`<title>${mcpGuide.title}</title>`);
  expect(page).toContain(mcpGuide.endpoint);
  expect(page).toContain(mcpGuide.firstQuestion);
  for (const path of [
    mcpGuide.guidePath,
    mcpGuide.directoryPath,
    mcpGuide.projectPath,
    mcpGuide.workspacePath,
  ]) {
    expect(page).toContain(`href="${path}"`);
    expect(await Bun.file(new URL('../../frontend/public' + path, import.meta.url)).exists()).toBe(
      true,
    );
  }
});

test('the agent guide’s first search finds the advertised official card', async () => {
  const guide = await Bun.file(
    new URL('../../frontend/public/mcp/guide.md', import.meta.url),
  ).text();
  expect(guide).toContain(mcpGuide.endpoint);
  const input = guide.match(/```json\s+([^`]+)```/)?.[1];
  expect(input).toBeDefined();
  const result = searchCards(cardSearchInput.parse(JSON.parse(input!)), 'https://swubase.example');
  expect(result.cards.map(card => card.cardId)).toContain('power-failure');
});

test('examples follow strict tool contracts, conditions are documented and live discovery respects release switches', async () => {
  const resource = 'https://mcp.example/mcp';
  const repo = createMcpRepository(drizzle.mock(), resource, 60);
  const registry = createToolRegistry(repo);
  const site = publicDirectory();
  for (const entry of site) {
    const tool = registry.get(entry.name)!;
    expect(entry.conditional, entry.name).toBe(!!entry.conditions.length);
    if ('example' in entry && entry.example)
      expect(tool.inputSchema.safeParse(entry.example).success, entry.name).toBe(true);
    expect(entry.inputSchema.type, entry.name).toBe('object');
    expect(entry.release).toBe(site[0].release);
  }
  expect(createToolRegistry(repo, { connected: false }).get('save_deck_version')).toBeUndefined();
  expect(createToolRegistry(repo, { connected: false }).get('get_sync_manifest')).toBeDefined();
  const app = createMcpApp(
    {
      resource,
      issuer: 'https://example.com/api/auth',
      allowedOrigins: new Set(),
      disabled: ['search_tournament_decks'],
    },
    repo,
  );
  const response = await app.request('/tools.json');
  expect(response.status).toBe(200);
  const content = (await response.json()) as typeof site;
  expect(content.some(t => t.name === 'search_tournament_decks')).toBe(false);
  expect(content.some(t => t.name === 'search_cards')).toBe(true);
  expect(content[0].release).not.toBe(site[0].release);
  expect(() => createToolRegistry(repo, { disabled: ['unknown_tool'] })).toThrow(
    'Unknown MCP_DISABLED_TOOLS',
  );
});
