import { readMcpConfig } from './config.ts';
import { connectMcpDatabase } from './database.ts';
import { createMcpApp } from './app.ts';

const config = readMcpConfig(process.env);
const database = connectMcpDatabase(config.databaseUrl, config.resource, config.callsPerMinute);
await database.repository.health();
const app = createMcpApp(config, database.repository);
const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  fetch: app.fetch,
  // A before/after comparison performs two sequential 90-second renders.
  idleTimeout: 210,
  maxRequestBodySize: 14_000_000,
});
console.log(`SWUBASE MCP listening on port ${server.port}`);
const stop = async () => {
  await server.stop(false);
  await database.close();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
