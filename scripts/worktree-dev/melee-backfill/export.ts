import type { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { control, status, UsageError } from './store.ts';
import { standingsStatus } from './standings.ts';

type Evidence = {
  event: string;
  deck: string;
  username: string;
  guid: string;
  observed: number;
  sourceGeneration: string;
  sourceParser: number;
  entrant?: number;
  anchor?: string;
  verifiedAt?: number;
};

export function exportEvidence(db: Database, dir: string) {
  const c = control(db);
  if (c.reason !== 'complete')
    throw new UsageError('Finish the current pilot or run before exporting.');
  const scope = c.mode === 'pilot' ? 'AND pilot=1' : '';
  const grouped = c.mode === 'standings';
  const rows = grouped
    ? db
        .query<Evidence, []>(
          `
    SELECT l.event,l.deck,l.entrant,l.username,l.observed,a.guid,a.deck anchor,a.observed verifiedAt
    FROM standing_links l
    JOIN standing_jobs e ON e.event=l.event AND e.username IS NULL AND e.state='done'
    JOIN standing_jobs a ON l.username=a.username AND a.state='done' AND a.guid IS NOT NULL
    ORDER BY l.event,l.deck`,
        )
        .all()
    : db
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
          source: grouped
            ? row.deck === row.anchor
              ? 'player-details'
              : 'standings-username'
            : 'decklist',
          ...(grouped
            ? {
                entrantId: row.entrant,
                verifiedDecklistGuid: row.anchor,
                accountObservedAt: new Date(row.verifiedAt!).toISOString(),
                requiresReview: row.deck !== row.anchor,
              }
            : {}),
          observedAt: new Date(row.observed).toISOString(),
          username: row.username,
          sourceGeneration: grouped ? c.generation : row.sourceGeneration,
          parserVersion: grouped ? c.parserVersion : row.sourceParser,
        }) + '\n',
    )
    .join('');
  const summary = grouped ? standingsStatus(db) : status(db);
  const manifest = {
    formatVersion: grouped ? 2 : 1,
    runId: c.runId,
    mode: c.mode,
    generation: c.generation,
    parserVersion: c.parserVersion,
    exportedAt: new Date().toISOString(),
    counts: summary.counts,
    ...('missing' in summary
      ? { missing: summary.missing, partialEvents: summary.partialEvents, held: summary.held }
      : {}),
    total: summary.total,
    records: rows.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
  return publishBundle(dir, manifest, content);
}

export function publishBundle<T extends { sha256: string }>(
  dir: string,
  manifest: T,
  content: string,
) {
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
