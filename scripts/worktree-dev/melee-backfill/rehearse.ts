import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { worktreeDatabase } from './inventory.ts';
import { privateDirectory, UsageError } from './store.ts';
import { readExport, type EvidenceRow } from './validate.ts';

function copyRows(rows: EvidenceRow[]) {
  return rows
    .map(r => {
      const columns = [
        r.meleeTournamentId,
        r.decklistGuid,
        r.entrantId,
        r.meleeUserId,
        r.username,
        r.accountObservedAt,
        !r.requiresReview,
      ].map(String);
      // PostgreSQL text COPY and psql's end-of-input marker must remain unambiguous.
      if (columns.some(v => /[\\\t\n\r]/.test(v))) throw new UsageError('Unsafe COPY value.');
      return columns.join('\t');
    })
    .join('\n');
}

export function simulation(rows: EvidenceRow[], rehearse: boolean) {
  const file = (name: string) => readFileSync(join(import.meta.dir, name), 'utf8');
  return (
    [
      "SET statement_timeout = '60s'; SET lock_timeout = '2s';",
      file('classify.sql'),
      'COPY evidence(event,deck,entrant,guid,username,observed,direct) FROM STDIN;',
      copyRows(rows),
      '\\.',
      'ANALYZE evidence;',
      'BEGIN ISOLATION LEVEL REPEATABLE READ ' + (rehearse ? 'READ WRITE' : 'READ ONLY') + ';',
      "SELECT json_build_object('before',summary) FROM outcome_summary;",
      rehearse ? file('rehearse.sql') : '',
      'ROLLBACK;',
    ].join('\n') + '\n'
  );
}

function main() {
  const { values, tokens } = parseArgs({
    args: Bun.argv.slice(2),
    strict: true,
    allowPositionals: false,
    tokens: true,
    options: {
      export: { type: 'string' },
      sha256: { type: 'string' },
      rehearse: { type: 'boolean' },
    },
  });
  if (!values.export || !values.sha256 || tokens.length !== Object.keys(values).length)
    throw new UsageError('Use --export export-UUID --sha256 DIGEST [--rehearse].');
  const bundle = readExport(privateDirectory(), values.export, values.sha256);
  const target = worktreeDatabase();
  if (target.generation !== bundle.manifest.generation)
    throw new UsageError('Different worktree data generation.');
  const output = target.execute(simulation(bundle.rows, !!values.rehearse));
  const report = Object.assign({}, ...output.split('\n').map(line => JSON.parse(line)));
  if (
    report.before?.records !== bundle.rows.length ||
    (values.rehearse &&
      (!report.rolledBack ||
        report.secondPass !== 0 ||
        report.firstEvent + report.resumed !== (report.before.outcomes.new ?? 0)))
  )
    throw new UsageError('Rehearsal totals did not reconcile.');
  console.log(
    JSON.stringify(
      {
        mode: values.rehearse ? 'rollback' : 'dry-run',
        accounts: bundle.accounts,
        direct: bundle.direct,
        requiresReview: bundle.requiresReview,
        changedCase: bundle.changedCase,
        ...report,
      },
      null,
      2,
    ),
  );
}
if (import.meta.main) {
  try {
    main();
  } catch (e) {
    // Validation errors, database exception text and command inputs may contain identity data.
    console.error(
      e instanceof UsageError
        ? e.message
        : 'Could not validate or rehearse the export on this worktree.',
    );
    process.exitCode = 1;
  }
}
