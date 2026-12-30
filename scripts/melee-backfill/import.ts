import postgres from 'postgres';
import { parseArgs } from 'node:util';
import { privateDirectory, UsageError } from '../worktree-dev/melee-backfill/store.ts';
import { readExport } from '../worktree-dev/melee-backfill/validate.ts';
import { runImport, type Command } from './importer.ts';

export function options(args: string[], url: string | undefined) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    allowPositionals: false,
    strict: true,
    options: {
      export: { type: 'string' },
      sha256: { type: 'string' },
      target: { type: 'string' },
      canary: { type: 'boolean' },
      apply: { type: 'boolean' },
      rollback: { type: 'boolean' },
      confirm: { type: 'string' },
    },
  });
  const actions = (['canary', 'apply', 'rollback'] as const).filter(k => values[k]);
  if (
    tokens.length !== Object.keys(values).length ||
    !values.export ||
    !values.target ||
    !values.sha256 ||
    !/^[0-9a-f]{64}$/.test(values.sha256) ||
    actions.length > 1 ||
    (actions.length === 0
      ? values.confirm !== undefined
      : !values.confirm || !/^[0-9a-f]{64}$/.test(values.confirm))
  )
    throw new UsageError(
      'Use --target HOST:PORT/DB --export export-UUID --sha256 DIGEST [--canary|--apply|--rollback --confirm PLAN].',
    );
  if (!url) throw new UsageError('Expected an explicit DATABASE_URL in the environment.');
  const db = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !db.username ||
    !/^[a-zA-Z0-9._-]+$/.test(db.hostname) ||
    db.port === '0' ||
    !/^\/[a-zA-Z0-9_-]+$/.test(db.pathname) ||
    db.hash ||
    [...db.searchParams.keys()].some(k => k !== 'sslmode') ||
    values.target !== db.hostname + ':' + (db.port || '5432') + db.pathname
  )
    throw new UsageError('Expected the exact configured database target.');
  return {
    url,
    port: Number(db.port || 5432),
    host: db.hostname,
    database: db.pathname.slice(1),
    target: values.target,
    directory: values.export,
    digest: values.sha256,
    command: { action: actions.at(0) ?? 'preview', confirm: values.confirm } satisfies Command,
  };
}

async function main() {
  const cfg = options(Bun.argv.slice(2), process.env.DATABASE_URL);
  const bundle = readExport(privateDirectory(), cfg.directory, cfg.digest);
  if (bundle.manifest.formatVersion !== 3) throw new UsageError('Use a reviewed version 3 export.');
  const sql = postgres(cfg.url, {
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    debug: false,
    max: 1,
    max_lifetime: null,
    connect_timeout: 10,
    prepare: false,
    onnotice: () => {},
    connection: {
      application_name: 'swubase-melee-backfill',
      search_path: 'pg_temp,pg_catalog,public',
    },
  });
  try {
    const [db] = await sql`select current_database() as name`;
    if (db.name !== cfg.database) throw new UsageError('Database name mismatch.');
    const result = await runImport(sql, bundle, cfg.target, cfg.command);
    console.log(JSON.stringify({ digest: cfg.digest, ...result }, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    // SQL errors, URLs and runtime validation messages may contain private material.
    console.error(
      error instanceof UsageError
        ? error.message
        : 'Offline import stopped. Check the target, migration, export and locks.',
    );
    console.error('Prior events may have committed. Run a fresh preview before continuing.');
    process.exitCode = 1;
  }
}
