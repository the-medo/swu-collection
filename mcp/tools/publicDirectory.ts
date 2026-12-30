import { drizzle } from 'drizzle-orm/postgres-js';
import { MCP_SCOPE } from '../../shared/mcp/config.ts';
import { createMcpRepository } from '../database.ts';
import { createToolRegistry } from './registry.ts';

export const directoryUrl = new URL('../../frontend/public/mcp/tools.json', import.meta.url);

export function publicDirectory() {
  // Build definitions only. No account, credentials or live database are involved.
  const repository = createMcpRepository(drizzle.mock(), 'https://mcp.example/mcp', 60);
  return createToolRegistry(repository).tools.map(tool => ({
    name: tool.name,
    description: tool.description,
    readOnly: tool.annotations.readOnlyHint,
    scopes: [...new Set([MCP_SCOPE, ...tool.scopes])],
    conditional: !!tool.additionalScopes,
    fields: Object.keys(tool.inputSchema.shape),
  }));
}

if (import.meta.main) {
  await Bun.write(directoryUrl, JSON.stringify(publicDirectory(), null, 2) + '\n');
}
