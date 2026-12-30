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

// Captured with createGame and advance from the committed Crossfire 1.6.0 release (eb8f62fc).
const release = releaseTrace();
console.log(JSON.stringify(release));
assert.equal(release.digest, '117b763858930c96e811c08a6a7192f0a9a7961bc6639576718d389071cc5beb');
