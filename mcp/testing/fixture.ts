import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../../server/lib/creators/types.ts';
import { MCP_RESOURCE_SCOPES } from '../../shared/mcp/config.ts';
import type { ToolContext } from '../tools/definition.ts';
export const dbEnabled = process.env.SWUBASE_MCP_DB_TEST === '1';
export function testDatabase() {
  const target = new URL(process.env.DATABASE_URL!);
  if (
    !dbEnabled ||
    target.hostname !== '127.0.0.1' ||
    !/^\/swubase_[a-z0-9_]+$/.test(target.pathname)
  )
    throw Error('Use an isolated worktree database.');
  return target;
}
export function context(userId: string = crypto.randomUUID()): ToolContext {
  return {
    actor: { userId, clientId: crypto.randomUUID(), scopes: [...MCP_RESOURCE_SCOPES] },
    websiteOrigin: 'https://site.example',
  };
}
export async function grants(role: string) {
  return (await Bun.file(new URL('../deploy/grants.sql', import.meta.url)).text())
    .replaceAll('swubase_mcp', role)
    .replace(':"DBNAME"', '"' + testDatabase().pathname.slice(1) + '"');
}
// One rollback includes all fixtures, triggers, role creation and grants.
export async function fixture(
  work: (tx: Transaction, limit: () => Promise<void>, reset: () => Promise<void>) => Promise<void>,
) {
  const client = postgres(testDatabase().href, { max: 1 });
  const role = 'mcp_fixture_' + crypto.randomUUID().replaceAll('-', '');
  const rollback = new Error('rollback fixture');
  try {
    await drizzle(client).transaction(async tx => {
      await tx.execute(sql`create role ${sql.identifier(role)} nologin`);
      for (const grant of (await grants(role))
        .replace(/^--.*$/gm, '')
        .split(';')
        .filter(s => s.trim()))
        await tx.execute(sql.raw(grant));
      await work(
        tx,
        async () => {
          await tx.execute(sql`set local role ${sql.identifier(role)}`);
        },
        async () => {
          await tx.execute(sql`reset role`);
        },
      );
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await client.end();
  }
}
