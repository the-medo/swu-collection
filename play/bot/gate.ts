import assert from 'node:assert/strict';
import { createGame, versions } from '../engine/index.ts';
import { assertFrozen, benchmark } from './benchmark.ts';
import { parity } from './parity.ts';
import { releaseTrace } from './release-trace.ts';
import { simStep } from './sim.ts';

// The frozen trace detects shared live/simulation regressions. Independently
// compare every settled position, including forced choices, in the parity run.
const trace = benchmark(simStep, 100);
console.log(JSON.stringify(trace));
assertFrozen(trace);
console.log(JSON.stringify(parity(100)));

// Preserve the historical Crossfire 1.6.0 release trace alongside 1.6.1.
const historical = releaseTrace(config => ({
  ...createGame(config),
  versions: { ...versions, engine: '1.6.0' },
}));
console.log(JSON.stringify({ engine: '1.6.0', ...historical }));
assert.equal(historical.digest, '117b763858930c96e811c08a6a7192f0a9a7961bc6639576718d389071cc5beb');

const release = releaseTrace();
console.log(JSON.stringify({ engine: versions.engine, ...release }));
assert.equal(release.digest, '866ea7ce2bce5f87a8d84341f40d74fd6b807a5eef0f6edc91bf5295e0f10633');
