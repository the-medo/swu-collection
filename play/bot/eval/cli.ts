import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readSplit, readCustom, dataset } from './manifest.ts';
import { assertInvariance } from './invariance.ts';
import { oneHp, scorePairs } from './tactics.ts';
import { capacity, root } from './storage.ts';
import { resolvePolicy, isAnchor, fixed, type Spec } from './registry.ts';
import { distribute, schedule, verifyLosses, type Series } from './worker.ts';
import { record, type Assessment } from './report.ts';
import { provenance, ratingName } from './provenance.ts';
import { scoreChains } from './chains.ts';
import { assess, qualification } from './controls.ts';
import { ratingGames } from './ratings.ts';

const flags = {
  split: { type: 'string' },
  manifest: { type: 'string' },
  candidate: { type: 'string', default: 'greedy' },
  opponent: { type: 'string', default: 'random' },
  seed: { type: 'string', default: '2481' },
  workers: { type: 'string', default: '2' },
  offset: { type: 'string', default: '0' },
  pairs: { type: 'string', default: '8' },
  budget: { type: 'string', default: '300' },
  'opponent-budget': { type: 'string' },
  timed: { type: 'boolean' },
  'uniform-opponent': { type: 'boolean' },
  'open-list': { type: 'boolean' },
  'allow-sealed-test': { type: 'boolean' },
  'export-decks': { type: 'boolean' },
  hypothesis: { type: 'string' },
  help: { type: 'boolean' },
} as const;

function int(value: string, min: number, max: number) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new Error('Expected integer between ' + min + ' and ' + max);
  return n;
}
export function config(args: string[]) {
  const { values: v } = parseArgs({ args, options: flags, strict: true, allowPositionals: false });
  if (v.manifest !== undefined && v.split !== undefined)
    throw new Error('Use exactly one manifest');
  const spec = (id: string, vv: string): Spec => {
    const budget = int(vv, 1, 2000);
    if (isAnchor({ id, budget })) return { id, budget };
    return { id, budget, work: Math.max(8, Math.floor(budget * 0.55)), timed: !!v.timed };
  };
  const y = spec(v.opponent, v['opponent-budget'] ?? v.budget);
  if (v['uniform-opponent']) {
    if (isAnchor(y) || v['open-list'])
      throw new Error('Uniform control requires a closed-list search opponent');
    y.uniform = true;
  }
  return {
    x: spec(v.candidate, v.budget),
    y,
    seed: int(v.seed, 0, 0xffffffff),
    workers: int(v.workers, 1, 8),
    pairs: int(v.pairs, 1, 10000),
    offset: int(v.offset, 0, 100000000),
    openList: v['open-list'] ?? false,
    split: v.split ?? 'val-seen-leaders',
    manifest: v.manifest,
    allowSealed: v['allow-sealed-test'] ?? false,
    exportDecks: v['export-decks'],
    help: v.help,
    hypothesis: v.hypothesis,
  };
}
const greedy: Spec = { id: 'greedy', budget: 1 };
async function main(args: string[]) {
  const cfg = config(args);
  if (cfg.help) {
    console.log(`bun run play:bot:eval [--split val-seen-leaders | --manifest decks.json]
  [--candidate greedy] [--opponent random] [--seed 2481] [--pairs 8]
  [--offset 0] [--workers 2] [--open-list] [--hypothesis text]
  [--candidate beam|puct] [--budget 300] [--opponent-budget 300] [--timed]
  Search uses fixed work by default. --timed uses wall-clock milliseconds for the main games.
  --uniform-opponent    Use uniform aspect-compatible hidden draws for the search opponent.
  --export-decks    Rebuild the pinned splits from this worktree's local DB.
  --allow-sealed-test    For human-authorized final qualification only.
Custom input has the shape {"decks":[{"leader":"...","base":"...","deck":[{"cardId":"...","quantity":3}]}]}.
Anchors are calibration only. Promotion requires a passed self-play, baseline and tactics check.`);
    return;
  }
  const { x, y, seed, offset, openList, pairs } = cfg;
  const phase = isAnchor(x) && isAnchor(y) ? 1 : 2;
  const command =
    'bun run play:bot:eval ' +
    args.map(s => (/^[\w.\/-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'")).join(' ');
  const info = {
    ...provenance(),
    timestamp: new Date().toISOString(),
    command,
  };
  const ledger = (metricsAfter: unknown, decision: 'keep' | 'stop', notes: string) => {
    const hypothesis =
      cfg.hypothesis ??
      (cfg.exportDecks
        ? 'Reproduce the exact deck export'
        : x.id + ' vs ' + y.id + ' with mirrored seeds and automatic controls');
    appendFileSync(
      join(root, 'swubot', 'experiments.jsonl'),
      JSON.stringify({
        ...info,
        session: 1,
        phase,
        hypothesis,
        metricsBefore: {},
        metricsAfter,
        decision,
        notes,
      }) + '\n',
    );
  };
  let logged = false;
  try {
    capacity(500_000_000);
    if (cfg.exportDecks) {
      const exported = await (await import('./export.ts')).exportDecks();
      if (exported.dataset !== dataset)
        throw new Error(
          'New export ' + exported.dataset + ' does not match the pinned dataset ' + dataset,
        );
      ledger(exported, 'keep', 'Reproducible export.');
      logged = true;
      console.log(JSON.stringify(exported));
      return;
    }
    const m =
      cfg.manifest === undefined ? readSplit(cfg.split, cfg.allowSealed) : readCustom(cfg.manifest);
    const val = m.split === 'val-seen-leaders' ? m : readSplit('val-seen-leaders');
    const candidate = resolvePolicy(x),
      opponent = resolvePolicy(y),
      script = resolvePolicy(greedy);
    const start = performance.now();
    const control = fixed(x);
    for (const spec of [control, fixed(y), fixed(greedy)]) assertInvariance(resolvePolicy(spec));
    const tactics = scorePairs(oneHp(val), candidate, openList);
    const chains = scoreChains(candidate, openList);
    const candidateId = ratingName(candidate.name, x, info.source),
      opponentId = ratingName(opponent.name, y, info.source);
    const baselineIsMain = m.split === val.split && opponent.name === script.name;
    const match = schedule('match', m, x, y, cfg);
    const jobs = [
      ...schedule('self', val, control, control, {
        pairs: 2,
        seed: seed ^ 0x7352,
        offset: 0,
        openList,
      }),
      ...(baselineIsMain
        ? []
        : schedule('baseline', val, x, greedy, {
            pairs: 12,
            seed: seed ^ 0x5831,
            offset: 0,
            openList,
          })),
      ...match,
    ];
    const data = await distribute(jobs, cfg.workers);
    let replay: Assessment['replay'];
    let verificationError: string | undefined;
    if (phase === 2 && m.split === 'val-seen-leaders') {
      try {
        replay = await verifyLosses(jobs, data.losses, cfg.workers);
      } catch (error) {
        verificationError = 'Replay verification failed. ' + String(error);
      }
    }
    const games = (s: Series) => data.results.filter(r => r.series === s).map(r => r.game);
    const main = games('match'),
      baseline = baselineIsMain ? main : games('baseline');
    const result = { ...assess(main, games('self'), baseline, tactics, isAnchor(x)) };
    if (data.results.length !== jobs.length * 2 || data.failure) {
      result.controls.complete = false;
      if (result.status !== 'failed') throw new Error('Incomplete arena');
    }
    if (verificationError) {
      result.status = 'failed';
      result.controls.complete = false;
    }
    const valid = result.controls.complete && result.controls.selfPlay;
    const ratings = valid
      ? ratingGames(main, candidateId, opponentId, x.timed || y.timed ? info.timestamp : undefined)
      : [];
    if (valid && !baselineIsMain && m.split === val.split)
      ratings.push(
        ...ratingGames(baseline, candidateId, script.name, x.timed ? info.timestamp : undefined),
      );
    const leaders = new Set(match.flatMap(j => [j.a.leader, j.b.leader])).size;
    const report: Assessment = {
      ...info,
      ...result,
      status: qualification(result, m.split, openList, baselineIsMain),
      replay,
      verificationError,
      chains,
      routingWork: control.work!,
      split: m.split,
      hash: m.hash,
      candidate: candidateId,
      opponent: opponentId,
      seed,
      offset,
      pairs,
      openList,
      leaders,
      tactics,
      elapsedSeconds: (performance.now() - start) / 1000,
    };
    const files = record(report, data, ratings);
    const metrics = { ...report, tactics: { ...tactics, failures: undefined }, ...files };
    ledger(
      metrics,
      result.status === 'failed' ? 'stop' : 'keep',
      data.failures
        ?.map(f => f.series + ' pair ' + f.index + ' ' + f.message.split('\n')[0])
        .join('\n') ??
        data.failure?.message ??
        (isAnchor(x) ? 'Calibration only. Anchor is never eligible for promotion.' : report.status),
    );
    logged = true;
    console.log(JSON.stringify(metrics));
    if (verificationError) throw new Error(verificationError);
    if (data.failure) throw new Error(data.failure.message);
    if (result.status === 'failed') process.exitCode = 2;
  } catch (e) {
    if (!logged) ledger({}, 'stop', String(e));
    throw e;
  }
}
if (import.meta.main) await main(process.argv.slice(2));
