import type { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { control, status, UsageError } from './store.ts';

type Evidence = {
  event: string;
  deck: string;
  username: string;
  guid: string;
  observed: number;
  sourceGeneration: string;
  sourceParser: number;
};

export function exportEvidence(db: Database, dir: string) {
  const c = control(db);
  if (c.reason !== 'complete')
    throw new UsageError('Finish the current pilot or run before exporting.');
  const scope = c.mode === 'pilot' ? 'AND pilot=1' : '';
  const rows = db
    .query<Evidence, []>(
      `SELECT event,deck,username,guid,observed,sourceGeneration,sourceParser FROM items
    WHERE active=1 AND state='confirmed' ${scope} ORDER BY event,deck`,
    )
    .all();
  if (!rows.length) throw new UsageError('No confirmed evidence to export.');
  const content = rows
    .map(
      row =>
        JSON.stringify({
          meleeTournamentId: row.event,
          decklistGuid: row.deck,
          meleeUserId: row.guid,
          source: 'decklist',
          observedAt: new Date(row.observed).toISOString(),
          username: row.username,
          sourceGeneration: row.sourceGeneration,
          parserVersion: row.sourceParser,
        }) + '\n',
    )
    .join('');
  const summary = status(db);
  const manifest = {
    formatVersion: 1,
    runId: c.runId,
    mode: c.mode,
    generation: c.generation,
    parserVersion: c.parserVersion,
    exportedAt: new Date().toISOString(),
    counts: summary.counts,
    total: summary.total,
    records: rows.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
  // Publish the manifest and evidence together. Never overwrite an earlier export.
  const key = 'export-' + randomUUID();
  const temp = join(dir, '.' + key);
  mkdirSync(temp, { mode: 0o700 });
  writeFileSync(join(temp, 'evidence.jsonl'), content, { flag: 'wx', mode: 0o600 });
  writeFileSync(join(temp, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  renameSync(temp, join(dir, key));
  return { directory: key, ...manifest };
}
