import { createHash } from 'node:crypto';
import { publishBundle } from './export.ts';
import { UsageError } from './store.ts';
import { validateExport, type EvidenceRow } from './validate.ts';

// An operator's supplemental evidence is private and scoped to the same snapshot.
// Callers use only exact event/entrant/list matches, never labels or ranks.
export type Standing = {
  event: string;
  entrant: number;
  deck: string;
  username: string;
  observedAt: string;
};
export type PlayerCheck = {
  event: string;
  entrant: number;
  decks: string[];
  username: string;
  guid: string;
  observedAt: string;
};
export function reviewedExport(
  dir: string,
  original: ReturnType<typeof validateExport>,
  additions: Standing[],
  checks: PlayerCheck[],
) {
  const { manifest } = original;
  if (manifest.formatVersion !== 2) throw new UsageError('Expected the original standings export.');
  const byDeck = new Map(original.rows.map(r => [r.decklistGuid, r]));
  const byHandle = new Map(
    original.rows.filter(r => !r.requiresReview).map(r => [r.username.toLowerCase(), r]),
  );
  const details = new Map<string, PlayerCheck>();
  for (const check of checks) {
    const key = check.event + '/' + check.entrant;
    if (details.has(key)) throw new UsageError('Ambiguous supplemental player details.');
    details.set(key, check);
  }
  const entries: Standing[] = [...additions];
  for (const row of original.rows) {
    if (!details.has(row.meleeTournamentId + '/' + row.entrantId)) continue;
    if (!row.requiresReview) throw new UsageError('Cannot replace direct evidence.');
    entries.push({
      event: row.meleeTournamentId,
      entrant: row.entrantId,
      deck: row.decklistGuid,
      username: row.username,
      observedAt: row.observedAt,
    });
  }
  const added = new Set<string>();
  for (const row of additions) {
    if (byDeck.has(row.deck) || added.has(row.deck))
      throw new UsageError('Duplicate supplemental deck.');
    added.add(row.deck);
  }
  // Add independently verified references first. Other rows remain review candidates.
  const pending: Standing[] = [];
  function make(row: Standing, proof: PlayerCheck | undefined): EvidenceRow {
    const handle = row.username.toLowerCase();
    const anchor = byHandle.get(handle);
    if (!proof && !anchor) throw new UsageError('No verified account for this standing.');
    if (
      proof &&
      (proof.username.toLowerCase() !== handle ||
        proof.decks.filter(d => d === row.deck).length !== 1 ||
        (anchor && anchor.meleeUserId !== proof.guid))
    )
      throw new UsageError('Player details contradict the standing.');
    return {
      meleeTournamentId: row.event,
      decklistGuid: row.deck,
      entrantId: row.entrant,
      username: row.username,
      observedAt: row.observedAt,
      meleeUserId: proof ? proof.guid : anchor!.meleeUserId,
      accountObservedAt: proof ? proof.observedAt : anchor!.accountObservedAt,
      verifiedDecklistGuid: proof ? row.deck : anchor!.decklistGuid,
      source: proof ? 'player-details' : 'standings-username',
      requiresReview: !proof,
      sourceGeneration: manifest.generation,
      parserVersion: manifest.parserVersion,
    };
  }
  for (const row of entries) {
    const key = row.event + '/' + row.entrant;
    const check = details.get(key);
    if (!check) {
      pending.push(row);
      continue;
    }
    const direct = make(row, check);
    byDeck.set(row.deck, direct);
    const name = direct.username.toLowerCase();
    if (!byHandle.has(name)) byHandle.set(name, direct);
    details.delete(key);
  }
  if (details.size) throw new UsageError('Player checks without corresponding standings.');
  for (const row of pending) byDeck.set(row.deck, make(row, undefined));
  const rows = Array.from(byDeck.values());
  const direct = rows.filter(r => !r.requiresReview).length;
  const content = rows.map(r => JSON.stringify(r) + '\n').join('');
  const sha256 = createHash('sha256').update(content).digest('hex');
  const meta = {
    formatVersion: 3,
    mode: 'review',
    runId: manifest.runId,
    generation: manifest.generation,
    parserVersion: manifest.parserVersion,
    exportedAt: new Date().toISOString(),
    parentSha256: manifest.sha256,
    sha256,
    direct,
    accounts: byHandle.size,
    records: rows.length,
    total: manifest.total,
    requiresReview: rows.length - direct,
    missing: manifest.total - rows.length,
  };
  validateExport(meta, Buffer.from(content), sha256);
  return publishBundle(dir, meta, content);
}
