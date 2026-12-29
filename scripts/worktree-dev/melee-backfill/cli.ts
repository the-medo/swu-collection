import { parseArgs } from 'node:util';
import { eventId, isGuid, readInventory } from './inventory.ts';
import { collectStandings, retryStandings, standingsStatus } from './standings.ts';
import { collect } from './worker.ts';
import {
  control,
  privateDirectory,
  requeue,
  snapshot,
  status,
  UsageError,
  withStore,
  type Start,
} from './store.ts';
import { exportEvidence } from './export.ts';

const help = `bun --no-env-file scripts/worktree-dev/melee-backfill/cli.ts [command]

  inventory [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--event ID] [--limit N] [--save]
  status
  pilot [--size 1..100] [--checks N] [--include DECKLIST_GUID] [--limit N]
  standings [--check] [--limit N]
  run [--limit N]
  resume [--limit N]
  requeue --state failed|unavailable|unresolved
  requeue --reason REASON
  export

Inventory defaults to offline counts. --save checkpoints the selection in private local state.
Only standings, pilot, run and resume contact Melee. Each --limit there counts all HTTP attempts,
including retries and profile checks. Stop with Ctrl+C and use resume to continue.
Use standings --check before starting or resuming standings.
Pilot defaults to 100 lists and five profile checks. Run selects all remaining candidates.
`;

function number(
  value: string | undefined,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    throw new UsageError('Invalid numeric option. See --help for limits.');
  return Number(value);
}

function date(value?: string) {
  if (!value) {
    if (value === undefined) return;
    throw new UsageError('Empty date.');
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new UsageError('Expected a valid YYYY-MM-DD date.');
  return value;
}

export function parse(argv: string[]) {
  const [command = 'inventory', ...args] = argv;
  if (command === '--help' || command === 'help') return { command: 'help' } as const;
  const allowed: Record<string, string[]> = {
    inventory: ['from', 'to', 'event', 'limit', 'save'],
    pilot: ['size', 'checks', 'include', 'limit'],
    standings: ['check', 'limit'],
    run: ['limit'],
    resume: ['limit'],
    requeue: ['state', 'reason'],
    status: [],
    export: [],
  };
  if (!Object.hasOwn(allowed, command)) throw new UsageError('Unknown command. See --help.');
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    strict: true,
    allowPositionals: false,
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      event: { type: 'string' },
      limit: { type: 'string' },
      save: { type: 'boolean' },
      check: { type: 'boolean' },
      size: { type: 'string' },
      checks: { type: 'string' },
      include: { type: 'string' },
      state: { type: 'string' },
      reason: { type: 'string' },
    },
  });
  if (
    tokens.length !== Object.keys(values).length ||
    Object.keys(values).some(key => !allowed[command]!.includes(key))
  )
    throw new UsageError('Duplicate or unsupported option. See --help.');
  const limit = number(values.limit, Infinity);
  if (command === 'standings') return { command, limit, check: !!values.check } as const;
  if (command === 'inventory') {
    const from = date(values.from),
      to = date(values.to);
    if ((from && to && from > to) || (values.event !== undefined && !eventId.test(values.event)))
      throw new UsageError('Invalid date range or Melee event ID.');
    return {
      command,
      scope: { from, to, event: values.event, limit },
      save: !!values.save,
    } as const;
  }
  if (command === 'export' || command === 'status') return { command } as const;
  if (command === 'requeue') {
    if (values.reason !== undefined) {
      if (values.state !== undefined || !/^[a-z0-9-]+$/.test(values.reason))
        throw new UsageError('Choose a single reason from status.');
      return { command: 'retryStandings', reason: values.reason } as const;
    }
    const state = values.state;
    if (state !== 'failed' && state !== 'unavailable' && state !== 'unresolved')
      throw new UsageError('Choose failed, unavailable or unresolved for --state.');
    return { command, state } as const;
  }
  let start: Start;
  if (command === 'pilot') {
    const size = number(values.size, 100, 1, 100);
    const checks = number(values.checks, Math.min(5, size), 0, size);
    const include = values.include?.toLowerCase();
    if (include !== undefined && !isGuid(include))
      throw new UsageError('Invalid included decklist GUID.');
    start = { mode: 'pilot', size, checks, include };
  } else if (command === 'resume' || command === 'run') start = { mode: command };
  else throw new UsageError('Unknown command.');
  return { command: 'collect', start, limit } as const;
}

async function main() {
  process.umask(0o077);
  const options = parse(Bun.argv.slice(2));
  if (options.command === 'help') return console.log(help);
  const print = (report: unknown) => console.log(JSON.stringify(report, null, 2));
  if (options.command === 'inventory') {
    const { generation, counts, keys } = readInventory(options.scope);
    const report = { generation, ...counts, selected: keys.length };
    if (!options.save) return print(report);
    return withStore(privateDirectory(), 'create', db => {
      snapshot(db, generation, keys);
      print({ ...report, queue: status(db) });
    });
  }
  const dir = privateDirectory();
  if (options.command === 'status')
    return withStore(dir, 'read', db =>
      print(control(db).mode === 'standings' ? standingsStatus(db) : status(db)),
    );
  if (options.command === 'requeue')
    return withStore(dir, 'write', db =>
      print({ requeued: requeue(db, options.state), queue: status(db) }),
    );
  if (options.command === 'retryStandings')
    return withStore(dir, 'write', db =>
      print({ requeued: retryStandings(db, options.reason), queue: standingsStatus(db) }),
    );
  if (options.command === 'export')
    return withStore(dir, 'write', db => print(exportEvidence(db, dir)));
  if (options.command !== 'collect' && options.command !== 'standings') return;
  let stopping = false;
  process.on('SIGINT', () => {
    stopping = true;
  });
  process.on('SIGTERM', () => {
    stopping = true;
  });
  await withStore(dir, 'write', async db => {
    const runtime: import('./worker.ts').Runtime = {
      now: Date.now,
      random: Math.random,
      wait: ms => Bun.sleep(ms),
      request: (url, init) => fetch(url, init),
      stopping: () => stopping,
    };
    const state =
      options.command === 'standings'
        ? await collectStandings(db, options.check, options.limit, runtime)
        : await collect(db, options.start, options.limit, runtime);
    print(state.mode === 'standings' ? standingsStatus(db) : status(db));
    if (!['complete', 'request-limit', 'check-passed'].includes(state.reason)) process.exitCode = 2;
  });
}

if (import.meta.main) {
  main().catch(error => {
    // Error objects can contain a response body, account handle, command arguments or a URL.
    console.error(
      error instanceof UsageError
        ? error.message
        : 'Backfill stopped. Check --help, the local worktree database and private state directory.',
    );
    process.exitCode = 1;
  });
}
