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
  for (const path of [mcpGuide.guidePath, mcpGuide.directoryPath, mcpGuide.projectPath]) {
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
