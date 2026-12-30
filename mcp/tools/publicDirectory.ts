import { drizzle } from 'drizzle-orm/postgres-js';
import { describeTools } from './directory.ts';
import { createMcpRepository } from '../database.ts';
import { createToolRegistry } from './registry.ts';

export const directoryUrl = new URL('../../frontend/public/mcp/tools.json', import.meta.url);

export function publicDirectory() {
  // Build definitions only. No account, credentials or live database are involved.
  const repository = createMcpRepository(drizzle.mock(), 'https://mcp.example/mcp', 60);
  return describeTools(createToolRegistry(repository).tools);
}

if (import.meta.main) {
  await Bun.write(
    directoryUrl,
    '[\n' +
      publicDirectory()
        .map(item => JSON.stringify(item))
        .join(',\n') +
      '\n]\n',
  );
}
