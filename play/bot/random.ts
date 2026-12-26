import type { RandomSource } from '../host/session.ts';

// A reproducible, injected stream for experiments only. Live games keep the host's randomInt.
export function seeded(seed: number): RandomSource {
  return upper => {
    if (!Number.isInteger(upper) || upper < 1 || upper > 2 ** 32)
      throw new RangeError('Invalid random bound');
    let value: number;
    do {
      // Mulberry32, with rejection for non-power-of-two bounds.
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      value = (t ^ (t >>> 14)) >>> 0;
    } while (value >= 2 ** 32 - (2 ** 32 % upper));
    return value % upper;
  };
}

export function shuffled<T>(items: readonly T[], random: RandomSource): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
