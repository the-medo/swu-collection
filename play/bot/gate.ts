import assert from 'node:assert/strict';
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

// Captured with createGame and advance from the committed, unoptimized 3fcc982a.
const release = releaseTrace();
console.log(JSON.stringify(release));
assert.equal(release.digest, '8992377b7c7f3f7dc2c4ede08cdf612341009493f52c785392035ac81ede7646');
