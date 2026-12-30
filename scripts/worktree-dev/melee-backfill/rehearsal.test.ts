import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateExport, readExport } from './validate.ts';
import { reviewedExport, type PlayerCheck } from './reviewBundle.ts';
import { simulation } from './rehearse.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true });
});
function temp() {
  const d = mkdtempSync(join(tmpdir(), 'swubase-rehearse-'));
  dirs.push(d);
  return d;
}

const guid = (i: number) => 'aaaa0000-bbbb-4444-8888-' + String(i).padStart(12, '0');
const generation = 'a'.repeat(64),
  observedAt = '2026-03-01T10:00:00.000Z';
const direct = {
  meleeTournamentId: '1',
  decklistGuid: guid(1),
  entrantId: 123,
  meleeUserId: guid(5),
  username: 'Player',
  observedAt,
  accountObservedAt: observedAt,
  verifiedDecklistGuid: guid(1),
  requiresReview: false,
  source: 'player-details',
  sourceGeneration: generation,
  parserVersion: 1,
};
const candidate = {
  ...direct,
  meleeTournamentId: '2',
  decklistGuid: guid(2),
  entrantId: 321,
  requiresReview: true,
  source: 'standings-username',
};
function prepare(rows: unknown[] = [candidate, direct]) {
  const bytes = Buffer.from(rows.map(r => JSON.stringify(r) + '\n').join(''));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const meta = {
    formatVersion: 2,
    mode: 'standings',
    generation,
    parserVersion: 1,
    records: rows.length,
    total: 3,
    missing: 3 - rows.length,
    held: 0,
    partialEvents: 0,
    runId: guid(6),
    counts: [{ stage: 'details', state: 'done', reason: null, n: 1 }],
    exportedAt: observedAt,
    sha256,
  };
  return { meta, bytes, sha256, read: () => validateExport(meta, bytes, sha256) };
}
test('checks the separately supplied digest, total, provenance and local path', () => {
  const { meta, bytes, sha256 } = prepare();
  expect(() => validateExport(meta, bytes, 'b'.repeat(64))).toThrow();
  expect(() => validateExport(meta, Buffer.concat([bytes, Buffer.from('x')]), sha256)).toThrow();
  expect(() => validateExport({ ...meta, records: 1 }, bytes, sha256)).toThrow();
  expect(() => validateExport({ ...meta, generation: 'b'.repeat(64) }, bytes, sha256)).toThrow();
  expect(() => readExport(temp(), '../export-' + guid(1), sha256)).toThrow();
});
test('rejects broken, duplicate or untrusted references even with a matching checksum', () => {
  for (const patch of [
    { username: 'Other' },
    { username: 'Player\n' },
    { meleeUserId: guid(7) },
    { verifiedDecklistGuid: guid(4) },
    { meleeTournamentId: '1' },
    { decklistGuid: guid(1) },
    { requiresReview: false },
    { source: 'player-details' },
    { username: 'a\tb' },
    { privateBio: 'never' },
    { accountObservedAt: '2026-02-01T10:00:00.000Z' },
    { entrantId: 0 },
  ])
    expect(prepare([direct, { ...candidate, ...patch }]).read).toThrow();
  expect(prepare([direct, candidate, candidate]).read).toThrow();
  expect(
    prepare([
      {
        ...candidate,
        source: 'player-details',
        requiresReview: false,
        verifiedDecklistGuid: guid(2),
      },
      direct,
    ]).read,
  ).toThrow();
});
const check: PlayerCheck = {
  event: '2',
  entrant: 321,
  username: 'Player',
  guid: guid(5),
  decks: [guid(2)],
  observedAt,
};
test('only independent player evidence upgrades an inferred link, without changing the prior snapshot', () => {
  const base = prepare().read(),
    dir = temp();
  const output = reviewedExport(
    dir,
    base,
    [{ event: '3', entrant: 7, deck: guid(3), username: 'player', observedAt }],
    [check],
  );
  const checked = readExport(dir, output.directory, output.sha256);
  expect(checked).toMatchObject({ direct: 2, requiresReview: 1, accounts: 1 });
  expect(checked.rows.find(r => r.entrantId === 321)?.source).toBe('player-details');
  expect(base.rows[0]?.requiresReview).toBe(true);
  expect(checked.rows.find(r => r.entrantId === 7)?.requiresReview).toBe(true);
  expect(
    JSON.parse(readFileSync(join(dir, output.directory, 'manifest.json'), 'utf8')).parentSha256,
  ).toBe(base.manifest.sha256);
});
test('mismatched detail evidence cannot promote an appearance', () => {
  const base = prepare().read(),
    dir = temp();
  for (const patch of [
    { event: '4' },
    { decks: [] },
    { decks: [guid(2), guid(2)] },
    { guid: guid(3) },
    { username: 'Reused' },
    { entrant: 900 },
  ]) {
    expect(() => reviewedExport(dir, base, [], [{ ...check, ...patch }])).toThrow();
  }
  expect(() => reviewedExport(dir, base, [], [check, check])).toThrow();
});
test('new accounts need a verified reference, and conflicting handles stay out', () => {
  const base = prepare().read(),
    dir = temp();
  const fresh = { event: '3', entrant: 999, deck: guid(3), username: 'Fresh', observedAt };
  const details = {
    ...fresh,
    decks: [fresh.deck],
    guid: guid(7),
  };
  expect(() => reviewedExport(dir, base, [fresh], [])).toThrow();
  expect(() => reviewedExport(dir, base, [fresh, fresh], [details])).toThrow();
  expect(() => reviewedExport(dir, base, [fresh], [{ ...details, guid: guid(5) }])).toThrow();
  const out = reviewedExport(dir, base, [fresh], [details]);
  expect(readExport(dir, out.directory, out.sha256)).toMatchObject({
    accounts: 2,
    direct: 2,
    requiresReview: 1,
    manifest: { missing: 0 },
  });
  const bytes = readFileSync(join(dir, out.directory, 'evidence.jsonl'));
  const manifest = JSON.parse(readFileSync(join(dir, out.directory, 'manifest.json'), 'utf8'));
  expect(() => validateExport({ ...manifest, direct: 3 }, bytes, out.sha256)).toThrow(
    'Manifest review counts disagree.',
  );
});
test('local SQL preview excludes writes, both modes end with rollback, and unsafe COPY data is refused', () => {
  const { rows } = prepare().read();
  const preview = simulation(rows, false);
  expect(preview).toContain('REPEATABLE READ READ ONLY');
  expect(preview).not.toContain('INSERT INTO melee_');
  expect(simulation(rows, true)).toContain('ROLLBACK TO before_import');
  for (const live of [false, true])
    expect(simulation(rows, live).trim().endsWith('ROLLBACK;')).toBe(true);
  expect(() => simulation([{ ...rows[0]!, username: 'bad\n\\.' }], true)).toThrow();
});
