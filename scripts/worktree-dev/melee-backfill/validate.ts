import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { meleeUsernameSchema } from '../../../shared/lib/meleeConnection.ts';
import { eventId, isGuid } from './inventory.ts';
import { parserVersion } from './lookup.ts';
import { UsageError } from './store.ts';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const guid = z.string().refine(isGuid);
const instant = z.iso.datetime({ precision: 3 });
const counter = z.int().nonnegative();
const summary = z.strictObject({
  stage: z.enum(['view', 'page', 'details', 'profile']),
  state: z.enum(['done', 'held', 'conflict']),
  reason: z
    .string()
    .regex(/^[a-z0-9-]{1,100}$/)
    .nullable(),
  n: counter,
});
const base = {
  runId: guid,
  generation: digest,
  parserVersion: z.literal(parserVersion),
  exportedAt: instant,
  sha256: digest,
  records: z.int().positive(),
  total: z.int().positive(),
  missing: counter,
};
const manifestSchema = z.discriminatedUnion('formatVersion', [
  z.strictObject({
    ...base,
    formatVersion: z.literal(2),
    mode: z.literal('standings'),
    counts: z.array(summary),
    held: counter,
    partialEvents: counter,
  }),
  z.strictObject({
    ...base,
    formatVersion: z.literal(3),
    mode: z.literal('review'),
    parentSha256: digest,
    direct: counter,
    accounts: counter,
    requiresReview: counter,
  }),
]);
const evidence = z.strictObject({
  meleeTournamentId: z.string().regex(eventId),
  decklistGuid: guid,
  meleeUserId: guid,
  source: z.enum(['player-details', 'standings-username']),
  entrantId: z.int().positive().max(2147483647),
  verifiedDecklistGuid: guid,
  accountObservedAt: instant,
  requiresReview: z.boolean(),
  observedAt: instant,
  username: meleeUsernameSchema,
  sourceGeneration: digest,
  parserVersion: z.literal(parserVersion),
});
export type EvidenceRow = z.infer<typeof evidence>;

function requireValid(value: unknown, reason: string): asserts value {
  if (!value) throw new UsageError('Invalid standings export. ' + reason);
}

// Validate the whole bundle before any connection to PostgreSQL. Pin the digest
// from the original export separately, since the manifest travels with the data.
export function validateExport(meta: unknown, bytes: Buffer, expected: string) {
  const result = manifestSchema.safeParse(meta);
  requireValid(result.success, 'Unrecognized manifest.');
  const m = result.data;
  requireValid(
    m.sha256 === expected && createHash('sha256').update(bytes).digest('hex') === expected,
    'Checksum mismatch.',
  );
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  requireValid(text.endsWith('\n') && m.records + m.missing <= m.total, 'Incomplete evidence.');
  const rows: EvidenceRow[] = [];
  const byDeck = new Map<string, EvidenceRow>();
  const entrants = new Set<string>(),
    owners = new Set<string>();
  const accounts = new Map<string, string>(),
    handles = new Map<string, string>();
  let changedCase = 0,
    directCount = 0;
  for (const line of text.slice(0, -1).split('\n')) {
    const raw = JSON.parse(line);
    const item = evidence.safeParse(raw);
    requireValid(item.success && item.data.username === raw.username, 'Malformed evidence row.');
    const r = item.data;
    const direct = r.source === 'player-details';
    requireValid(
      direct === (r.verifiedDecklistGuid === r.decklistGuid) && direct !== r.requiresReview,
      'Invalid review flag or source.',
    );
    requireValid(
      r.sourceGeneration === m.generation &&
        r.observedAt <= m.exportedAt &&
        r.accountObservedAt <= m.exportedAt &&
        (!direct || r.observedAt <= r.accountObservedAt),
      'Unexpected generation or timestamp.',
    );
    const entrant = r.meleeTournamentId + '/' + r.entrantId;
    const owner = r.meleeTournamentId + '/' + r.meleeUserId;
    requireValid(
      !byDeck.has(r.decklistGuid) && !entrants.has(entrant) && !owners.has(owner),
      'Duplicate list, entrant or event account.',
    );
    entrants.add(entrant);
    owners.add(owner);
    byDeck.set(r.decklistGuid, r);
    if (direct) {
      const h = r.username.toLowerCase();
      requireValid(
        (!accounts.has(r.meleeUserId) && !handles.has(h)) ||
          (m.formatVersion === 3 &&
            accounts.get(r.meleeUserId) === h &&
            handles.get(h) === r.meleeUserId),
        'Ambiguous account evidence.',
      );
      accounts.set(r.meleeUserId, h);
      handles.set(h, r.meleeUserId);
      directCount++;
    }
    rows.push(r);
  }
  requireValid(rows.length === m.records, 'Unexpected record count.');
  if (m.formatVersion === 2) {
    const done = m.counts
      .filter(c => c.state === 'done' && (c.stage === 'details' || c.stage === 'profile'))
      .reduce((n, c) => n + c.n, 0);
    const held = m.counts.filter(c => c.state !== 'done').reduce((n, c) => n + c.n, 0);
    requireValid(done === accounts.size && held === m.held, 'Manifest job counts disagree.');
  } else {
    requireValid(
      m.accounts === accounts.size &&
        m.direct === directCount &&
        m.requiresReview === rows.length - directCount &&
        m.records + m.missing === m.total,
      'Manifest review counts disagree.',
    );
  }
  for (const r of rows) {
    const anchor = byDeck.get(r.verifiedDecklistGuid);
    requireValid(
      anchor &&
        !anchor.requiresReview &&
        anchor.meleeUserId === r.meleeUserId &&
        anchor.username.toLowerCase() === r.username.toLowerCase() &&
        anchor.accountObservedAt === r.accountObservedAt,
      'Unknown or inconsistent account reference.',
    );
    if (anchor.username !== r.username) changedCase++;
  }
  return {
    manifest: m,
    rows,
    direct: directCount,
    accounts: accounts.size,
    requiresReview: rows.length - directCount,
    changedCase,
  };
}

export function readExport(dir: string, name: string, expected: string) {
  requireValid(
    name.startsWith('export-') && isGuid(name.slice(7)),
    'Expected a private export directory name.',
  );
  const base = join(dir, name);
  function check(path: string, directory = false) {
    const info = lstatSync(path);
    requireValid(
      (directory ? info.isDirectory() : info.isFile()) &&
        info.uid === process.getuid!() &&
        !(info.mode & 0o077),
      'Expected owner-only export files.',
    );
  }
  check(base, true);
  const manifest = join(base, 'manifest.json'),
    jsonl = join(base, 'evidence.jsonl');
  check(manifest);
  check(jsonl);
  return validateExport(JSON.parse(readFileSync(manifest, 'utf8')), readFileSync(jsonl), expected);
}
