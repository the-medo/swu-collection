import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';

export const root = realpathSync(join(import.meta.dir, '../../..'));
export const eventId = /^[1-9][0-9]{0,14}$/;
export function isGuid(value: string) {
  return (
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(value) &&
    value !== '00000000-0000-0000-0000-000000000000'
  );
}

export type Candidate = { event: string; deck: string; date: string };
export type Scope = { from?: string; to?: string; event?: string; limit?: number };
type SourceRow = {
  event: string | null;
  date: string;
  deck: string | null;
  events: number;
  hasDeck: boolean;
  matchesOnly: boolean;
};

export function inventory(rows: SourceRow[], scope: Scope) {
  // Compute uniqueness before narrowing by event/date. A filter cannot resolve a collision.
  const copies = new Map<string, number>();
  for (const { deck } of rows) {
    if (deck) copies.set(deck, (copies.get(deck) ?? 0) + 1);
  }
  const counts = {
    entries: 0,
    invalidEvent: 0,
    ambiguousEvent: 0,
    missingList: 0,
    duplicateList: 0,
    eligible: 0,
    matchesOnly: 0,
  };
  const keys: Candidate[] = [];
  for (const { event, date, deck, events, hasDeck, matchesOnly } of rows) {
    if (
      (scope.from && date < scope.from) ||
      (scope.to && date > scope.to) ||
      (scope.event && event !== scope.event)
    )
      continue;
    if (!hasDeck) {
      if (matchesOnly) counts.matchesOnly++;
      continue;
    }
    counts.entries++;
    if (!event || !eventId.test(event)) counts.invalidEvent++;
    else if (events !== 1) counts.ambiguousEvent++;
    else if (!deck || !isGuid(deck)) counts.missingList++;
    else if (copies.get(deck) !== 1) counts.duplicateList++;
    else keys.push({ event, deck, date });
  }
  counts.eligible = keys.length;
  return { counts, keys: keys.slice(0, scope.limit) };
}

// Read only non-secret fields. Do not source shell assignments or accept a DATABASE_URL.
export function worktreeTarget(path: string, state: string) {
  const values = new Map(
    state.split('\n').map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    }),
  );
  const hash = createHash('sha256').update(path).digest('hex').slice(0, 16);
  const id = values.get('SWUBASE_WORKTREE_ID') ?? '';
  const generation = values.get('SWUBASE_DUMP_SHA256') ?? '';
  const name = 'swubase_' + id.replaceAll('-', '_');
  const container = 'swubase-db-' + id;
  if (
    !/^[a-z0-9-]+$/.test(id) ||
    !id.endsWith('-' + hash.slice(0, 8)) ||
    values.get('SWUBASE_WORKTREE_PATH') !== path ||
    values.get('SWUBASE_WORKTREE_PATH_HASH') !== hash ||
    values.get('SWUBASE_DB_NAME') !== name ||
    values.get('SWUBASE_DB_CONTAINER') !== container ||
    !/^[0-9a-f]{64}$/.test(generation) ||
    basename(values.get('SWUBASE_DUMP_SOURCE') ?? '') !== generation + '.dmp'
  ) {
    throw new Error('Expected the current worktree with a verified sanitized dump');
  }
  return { generation, id, container, name, hash };
}

const query = `
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH imported AS (
  SELECT id, melee_id, date, count(*) OVER (PARTITION BY melee_id) AS n
  FROM tournament WHERE imported
)
SELECT json_build_object(
  'event', t.melee_id, 'date', to_char(t.date, 'YYYY-MM-DD'), 'events', t.n,
  'deck', lower(d.melee_decklist_guid), 'hasDeck', d.deck_id IS NOT NULL,
  'matchesOnly', d.deck_id IS NULL AND EXISTS (
    SELECT 1 FROM tournament_match m WHERE m.tournament_id=t.id
  )
)
FROM imported t LEFT JOIN tournament_deck d ON d.tournament_id=t.id
ORDER BY t.date, t.melee_id, lower(d.melee_decklist_guid);
ROLLBACK;`;

export function worktreeDatabase() {
  const state = readFileSync(join(root, '.swubase/worktree-dev.env'), 'utf8');
  const target = worktreeTarget(root, state);
  // Pin the inspected container ID on the local Docker socket. No host port or credentials.
  const docker = (...args: string[]) =>
    execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const [id, feature, owner, hash] = docker(
    'inspect',
    '--type=container',
    '--format',
    '{{.Id}} {{index .Config.Labels "com.swubase.feature"}} {{index .Config.Labels "com.swubase.worktree-id"}} {{index .Config.Labels "com.swubase.worktree-path-hash"}}',
    target.container,
  ).split(' ');
  if (!id || feature !== 'remote-dev-setup' || owner !== target.id || hash !== target.hash)
    throw new Error('Database container does not belong to this worktree');
  return {
    generation: target.generation,
    execute(input: string) {
      return execFileSync(
        'docker',
        [
          '--host',
          'unix:///var/run/docker.sock',
          'exec',
          '-i',
          id,
          'psql',
          '-X',
          '-qAtw',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          'postgres',
          '-d',
          target.name,
          '-f',
          '-',
        ],
        { input, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] },
      ).trim();
    },
  };
}

export function readInventory(scope: Scope) {
  const target = worktreeDatabase();
  const result = target.execute(query);
  const rows: SourceRow[] = result ? result.split('\n').map(line => JSON.parse(line)) : [];
  return { generation: target.generation, ...inventory(rows, scope) };
}
