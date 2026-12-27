import type { GameResult } from './arena.ts';
import { canonicalOrder } from './storage.ts';

export function wilson(wins: number, n: number) {
  if (!n) return null;
  const z = 1.959963984540054,
    p = wins / n,
    denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom,
    half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function summary(games: GameResult[]) {
  const wins = games.filter(g => g.score === 1).length;
  const losses = games.filter(g => g.score === 0).length;
  const draws = games.filter(g => g.score === 0.5).length;
  const n = wins + losses + draws;
  const latencies = games.flatMap(g => g.latency).sort((a, b) => a - b);
  const other = games.flatMap(g => g.opponentLatency ?? []).sort((a, b) => a - b);
  const opponentMeanMs = other.reduce((a, b) => a + b, 0) / Math.max(other.length, 1);
  const opponentP95Ms = other[Math.max(0, Math.ceil(other.length * 0.95) - 1)] ?? 0;
  function depth(rows: NonNullable<GameResult['searches']>) {
    const searched = rows.filter(x => x.depth > 0);
    const times = rows.map(x => x.proofMs).sort((a, b) => a - b);
    const avg = (over: (s: (typeof rows)[number]) => number) =>
      searched.reduce((t, s) => t + over(s), 0) / Math.max(1, searched.length);
    return {
      searched: searched.length,
      meanDepth: avg(s => s.depth),
      meanWorlds: avg(s => s.worlds),
      prechecks: rows.length,
      precheckP95Ms: times[Math.ceil(times.length * 0.95) - 1] ?? 0,
    };
  }
  const mean = latencies.reduce((a, b) => a + b, 0) / Math.max(latencies.length, 1);
  const quantile = (q: number) => latencies[Math.max(0, Math.ceil(q * latencies.length) - 1)] ?? 0;
  const points = wins + draws / 2;
  const count = (type: string) => games.filter(g => g.end === type).length;
  return {
    games: games.length,
    finished: n,
    distinctDecks: new Set(games.flatMap(g => g.decks)).size,
    wins,
    losses,
    draws,
    cutoffs: count('cutoff'),
    timeouts: count('timeout'),
    illegal: count('illegal'),
    errors: count('error'),
    winRate: n ? wins / n : null,
    wilson95: wilson(wins, n),
    score: n ? points / n : null,
    scoreWilson95: wilson(points, n),
    decisions: latencies.length,
    auditedPositions: games.reduce((t, g) => t + (g.auditedPositions ?? 0), 0),
    nodes: games.reduce((t, g) => t + g.nodes, 0),
    meanMs: mean,
    opponentMeanMs,
    opponentP95Ms,
    search: depth(games.flatMap(g => g.searches ?? [])),
    opponentSearch: depth(games.flatMap(g => g.opponentSearches ?? [])),
    p50Ms: quantile(0.5),
    p95Ms: quantile(0.95),
    maxMs: quantile(1),
  };
}
export type Summary = ReturnType<typeof summary>;
export type RatingGame = {
  a: string;
  b: string;
  seed: number;
  decks: [string, string];
  score: number;
  replicate?: string;
};

export function ratingGames(
  games: GameResult[],
  x: string,
  y: string,
  replicate?: string,
): RatingGame[] {
  if (x === y) return [];
  return games.flatMap(g =>
    g.score === null
      ? []
      : [
          {
            a: g.seat === 'A' ? x : y,
            b: g.seat === 'B' ? x : y,
            seed: g.seed,
            ...(replicate ? { replicate } : {}),
            decks: g.decks,
            score: g.seat === 'A' ? g.score : 1 - g.score,
          },
        ],
  );
}

export function uniqueGames(games: RatingGame[]) {
  const data = new Map<string, RatingGame>();
  for (const g of games) {
    const key = JSON.stringify([g.a, g.b, g.seed, ...g.decks, g.replicate]);
    const old = data.get(key);
    if (old && old.score !== g.score)
      throw new Error('Divergent replay in rating ledger for ' + key);
    data.set(key, g);
  }
  return [...data.values()];
}

// Regularized Bradley-Terry fit in log odds. Add a single neutral draw per
// observed edge to keep sweeps finite. Fix the origin separately in each
// connected component. Disconnected groups are never comparable.
export function ladder(input: RatingGame[]) {
  const edges = new Map<string, { a: string; b: string; wins: number; n: number }>();
  const games = uniqueGames(input);
  const nodes = new Set<string>();
  for (const g of games) {
    const [a, b] = canonicalOrder(g.a, g.b) < 0 ? [g.a, g.b] : [g.b, g.a];
    if (a === b) continue;
    nodes.add(a);
    nodes.add(b);
    const key = JSON.stringify([a, b]);
    const e = edges.get(key) ?? { a, b, wins: 0.5, n: 1 };
    e.wins += a === g.a ? g.score : 1 - g.score;
    e.n++;
    edges.set(key, e);
  }
  const rows: { name: string; reference: string; elo: number; games: number }[] = [];
  const names = [...nodes].sort(canonicalOrder);
  if (nodes.has('Greedy-Script')) names.unshift('Greedy-Script');
  for (const reference of names) {
    if (!nodes.delete(reference)) continue;
    const scores = new Map([[reference, 0]]);
    for (const id of scores.keys())
      for (const { a, b } of edges.values()) {
        const other = id === a ? b : id === b ? a : null;
        if (other && nodes.delete(other)) scores.set(other, 0);
      }
    const related = [...edges.values()].filter(e => scores.has(e.a));
    for (let i = 0; i < 2000; i++) {
      let delta = 0;
      for (const [id, value] of scores) {
        if (id === reference) continue;
        let grad = 0,
          hess = 0;
        for (const { a, b, wins, n } of related) {
          if (a !== id && b !== id) continue;
          const p = 1 / (1 + Math.exp(scores.get(b)! - scores.get(a)!));
          grad += (id === a ? 1 : -1) * (wins - n * p);
          hess += p * (1 - p) * n;
        }
        const change = Math.max(-2, Math.min(2, grad / hess));
        scores.set(id, value + change);
        delta = Math.max(delta, Math.abs(change));
      }
      if (delta < 1e-8) break;
      if (i === 1999) throw new Error('Bradley-Terry failed to converge');
    }
    for (const [name, n] of scores)
      rows.push({
        name,
        reference,
        elo: Math.round((n * 4000) / Math.LN10) / 10,
        games: related.filter(e => e.a === name || e.b === name).reduce((t, e) => t + e.n - 1, 0),
      });
  }
  return rows.sort((a, b) => canonicalOrder(a.reference, b.reference) || b.elo - a.elo);
}
