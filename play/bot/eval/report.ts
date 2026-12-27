import {
  mkdirSync,
  renameSync,
  readFileSync,
  readdirSync,
  realpathSync,
  mkdtempSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { capacity, root, sha, storage, storeFile } from './storage.ts';
import type { provenance } from './provenance.ts';
import { splits } from './decks.ts';
import { ladder, uniqueGames, type RatingGame, type Summary } from './ratings.ts';
import type { Outcome } from './worker.ts';
import type { Manifest } from './manifest.ts';
import type { scorePairs } from './tactics.ts';

export type Assessment = ReturnType<typeof provenance> & {
  replay?: { verified: number; commands: number; auditedPositions: number };
  verificationError?: string;
  chains: Record<string, boolean>;
  routingWork: number;
  split: Manifest['split'];
  hash: string;
  openList: boolean;
  candidate: string;
  opponent: string;
  commit: string;
  command: string;
  timestamp: string;
  leaders: number;
  seed: number;
  offset: number;
  pairs: number;
  elapsedSeconds: number;
  main: Summary;
  self: Summary;
  baseline: Summary;
  tactics: ReturnType<typeof scorePairs>;
  controls: {
    selfPlay: boolean;
    greedy: boolean;
    complete: boolean;
    invariance: boolean;
    tactical: boolean;
  };
  status: 'calibration' | 'eligible' | 'controls-passed' | 'failed';
};
const pct = (x: number | null) => (x === null ? 'n/a' : (100 * x).toFixed(2) + '%');
const fmt = (x: Summary) =>
  pct(x.winRate) + ' (' + (x.wilson95?.map(pct).join(' – ') ?? 'n/a') + ')';
function markdown(a: Assessment, ratings: ReturnType<typeof ladder>) {
  const m = a.main;
  const tracks: string[] = [...splits];
  if (a.split === 'custom') tracks.push('custom');
  const elo = ratings.find(r => r.name === a.candidate);
  const search = (s: Summary['search']) =>
    s.searched +
    ' searches reaching a mean maximum of ' +
    s.meanDepth.toFixed(2) +
    ' action plies over ' +
    s.meanWorlds.toFixed(2) +
    ' common worlds. ' +
    s.prechecks +
    ' tactical checks at ' +
    s.precheckP95Ms.toFixed(2) +
    ' ms p95.';
  return [
    '# ' + a.candidate + ' vs ' + a.opponent,
    '',
    a.status +
      ' · ' +
      (a.openList ? 'open-list' : 'closed-list') +
      ' · ' +
      a.timestamp +
      ' · `' +
      a.commit +
      (a.dirty ? ' + working changes' : '') +
      ' @' +
      a.source.slice(0, 12) +
      '`',
    '',
    '`' + a.command + '`',
    '',
    '## Generalization',
    '',
    '| Split | W / D / L | Win rate (Wilson 95%) | Score | Elo and reference |',
    '| --- | --- | --- | --- | --- |',
    ...tracks.map(name =>
      name === a.split
        ? '| ' +
          name +
          ' | ' +
          [m.wins, m.draws, m.losses].join(' / ') +
          ' | ' +
          fmt(m) +
          ' | ' +
          pct(m.score) +
          ' | ' +
          (elo ? elo.elo + ' vs ' + elo.reference : '—') +
          ' |'
        : '| ' +
          name +
          ' | ' +
          (name.startsWith('test-') ? 'Sealed' : 'Unevaluated') +
          ' | — | — | — |',
    ),
    '',
    m.distinctDecks +
      ' lists across ' +
      a.leaders +
      ' leaders. Manifest `' +
      a.hash +
      '`. Draws score half a point. Intervals use finished games as trials. Paired games can be correlated.',
    '',
    m.decisions +
      ' candidate decisions at ' +
      m.meanMs.toFixed(2) +
      ' ms mean, ' +
      m.p95Ms.toFixed(2) +
      ' ms p95, ' +
      m.maxMs.toFixed(2) +
      ' ms max. ' +
      m.nodes +
      ' nodes.',
    '',
    m.cutoffs +
      ' cutoffs, ' +
      m.timeouts +
      ' timeouts, ' +
      m.illegal +
      ' illegal inputs and ' +
      m.errors +
      ' errors in the main match.',
    '',
    'Opponent decisions averaged ' +
      m.opponentMeanMs.toFixed(2) +
      ' ms (' +
      m.opponentP95Ms.toFixed(2) +
      ' ms p95).',
    '',
    ...(m.search.prechecks ? ['Candidate ran ' + search(m.search), ''] : []),
    ...(m.opponentSearch.prechecks ? ['Opponent ran ' + search(m.opponentSearch), ''] : []),
    ...(a.replay
      ? [
          'Replayed ' +
            a.replay.verified +
            ' retained losses with matching command digests across ' +
            a.replay.commands +
            ' inputs and ' +
            a.replay.auditedPositions +
            ' hidden-position checks.',
          '',
        ]
      : []),
    ...(a.verificationError ? [a.verificationError, ''] : []),
    '## Controls',
    '',
    'Compared redacted worlds under hidden mutations in ' +
      m.auditedPositions +
      ' match positions across both players, outside the decision timer.',
    '',
    '- The paired self-play routing check scored ' +
      pct(a.self.score) +
      ' in ' +
      a.self.games +
      ' games. Required range is 45–55%. Work limit per decision is ' +
      a.routingWork +
      '. Paired input digests must match.',
    '- Against Greedy-Script on unseen development decks the candidate won ' +
      fmt(a.baseline) +
      ' in ' +
      a.baseline.games +
      ' games. Promotion requires more than 90%.',
    '- All sampled policies passed hidden-information invariance. Engine and inference errors fail the run. There is no fallback.',
    '- One-HP pairs passed ' +
      a.tactics.both +
      '/' +
      a.tactics.total +
      ' across ' +
      a.tactics.leaders +
      ' leaders. ' +
      a.tactics.wins +
      ' immediate wins and ' +
      a.tactics.stops +
      ' correct defenses.',
    '',
    '## Action chains',
    '',
    ...Object.entries(a.chains).map(
      ([name, solved]) => '- ' + name + ' ' + (solved ? 'passed' : 'failed'),
    ),
    '',
    '## Bradley–Terry ratings',
    '',
    '| Policy | Elo | Reference | Games |',
    '| --- | --- | --- | --- |',
    ...ratings.map(
      r => '| ' + r.name + ' | ' + r.elo + ' | ' + r.reference + ' | ' + r.games + ' |',
    ),
    '',
    'One neutral draw per comparison stabilizes sweeps. Ratings are split by manifest and list visibility. Only compare policies with a common reference.',
    '',
  ].join('\n');
}

export function record(a: Assessment, data: Outcome, games: RatingGame[]) {
  const bucket = join(
    storage,
    'arena',
    sha([a.hash, a.split, a.openList, a.environment].join('/')),
  );
  mkdirSync(bucket, { recursive: true });
  if (realpathSync(bucket) !== bucket) throw new Error('Linked run directory');
  const evidence = {
    'results.json':
      JSON.stringify({
        ...a,
        games: data.results,
        failure: data.failure,
        failures: data.failures,
      }) + '\n',
    'losses.json': JSON.stringify(data.losses) + '\n',
  };
  capacity(Object.values(evidence).reduce((t, s) => t + Buffer.byteLength(s), 1_000_000));
  const dir = mkdtempSync(join(bucket, '.partial-'));
  for (const [name, bytes] of Object.entries(evidence)) storeFile(dir, name, bytes);
  const previous: RatingGame[] = [];
  for (const dir of readdirSync(bucket).sort()) {
    if (!/^run-[A-Za-z0-9]+$/.test(dir)) continue;
    const file = join(bucket, dir, 'ratings.json');
    if (realpathSync(file) !== file) throw new Error('Linked rating history');
    previous.push(...JSON.parse(readFileSync(file, 'utf8')));
  }
  let ratings: ReturnType<typeof ladder>;
  try {
    ratings = ladder([...previous, ...games]);
  } catch (cause) {
    throw new Error(
      'Ladder conflict. Raw evidence at ' + relative(root, dir) + '. ' + String(cause),
      { cause },
    );
  }
  const files = {
    'report.md': markdown(a, ratings),
    'ladder.json': JSON.stringify(ratings) + '\n',
    'ratings.json': JSON.stringify(uniqueGames(games)) + '\n',
  };
  capacity(Object.values(files).reduce((t, s) => t + Buffer.byteLength(s), 1_000_000));
  for (const [name, bytes] of Object.entries(files)) storeFile(dir, name, bytes);
  const final = join(bucket, 'run-' + dir.slice(-6));
  renameSync(dir, final);
  return { path: relative(root, final), ratings };
}
