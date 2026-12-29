import { LocalGame } from '../../host/session.ts';
import { Projector } from '../../projection/projector.ts';
import { trainingPrior, type Prior } from '../beliefs/prior.ts';
import { searchPolicy } from '../agent.ts';
import { seatInputs } from '../determinize.ts';
import { life } from '../evaluate.ts';
import { auditHidden } from '../eval/audit.ts';
import {
  certain,
  command,
  decide,
  observeDecision,
  policyView,
  type Move,
} from '../eval/policy.ts';
import { expand, type Entry } from '../eval/decks.ts';
import { sha } from '../eval/storage.ts';
import { seeded, shuffled } from '../random.ts';
import type { Budget } from '../search.ts';
import { original } from './baseline.ts';
import type { ExpertGame } from './league.ts';
import { forcedInput } from '../sim.ts';
import { encode } from '../nn/encode.ts';
import type { Neural } from '../nn/guide.ts';
import type { FrozenText } from '../nn/text.ts';
import { pack } from '../nn/wire.ts';
import type { Pairing, Partition } from './mix.ts';

// Version 2 separates observed integer counts from the target distribution.
export const trajectoryVersion = 2;
type Row = {
  seat: number;
  round: number;
  kind: string;
  phase: string;
  forced: boolean;
  unseen: boolean;
  teacher: number;
  played: number;
  pi: number[];
  counts?: number[];
  q: number | null;
  visits: number;
  z: number;
  delta: number[];
  remaining: number;
  cap?: number;
};
const moveKey = (m: Move) => JSON.stringify([m.option, m.picks, m.chosenNumber, m.namedCardId]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
export type Settings = {
  part: Partition;
  held: ReadonlySet<string>;
  text?: FrozenText;
  ms: number;
  work?: number;
  prior?: Prior;
  neural?: Neural;
  expert?: ExpertGame;
};

// Draw a stratified sequence independently of policy and game chance.
// One full search per quartet. Reserve a cap until a decision actually
// reaches PUCT, so tactical and singleton shortcuts cannot consume it.
export function playouts(seed: number) {
  const rng = seeded(seed ^ 0x7d74ef);
  let group: boolean[] = [];
  return () => {
    if (!group.length) group = shuffled([true, false, false, false], rng);
    return group.pop() ? 96 + rng(65) : 16 + rng(9);
  };
}

export function trajectory(
  job: Pairing,
  { part, held, text, ms, work, neural, expert, prior = trainingPrior() }: Settings,
) {
  const { a, b, seed } = job;
  const training = part === 'train';
  if (expert && (!training || text || neural || work !== undefined))
    throw new Error('Expert iterations require AST-only training games');
  const drawCap = playouts(seed);
  let nextCap = expert ? drawCap() : 0;
  const gameId = 'distill-' + job.index,
    ids = ['A', 'B'] as const;
  const own = ({ leader, base, deck }: Entry) => ({ leader, base, deck });
  const host = new LocalGame(
    {
      gameId,
      players: [
        { id: 'A', ...own(a) },
        { id: 'B', ...own(b) },
      ],
    },
    seeded(seed),
  );
  let s = host.state;
  const make = (seat: string, deck: Entry) => {
    let offer: Move[] = [];
    const rival = expert && expert.opponent.seat === seat;
    const anchor = !!rival && expert!.opponent.pool === 'anchor';
    const budget: Budget = expert ? { ms } : { ms, work, timed: work === undefined };
    const guide = expert
      ? {
          network: rival ? expert.other! : expert.current,
          alpha: expert.alpha,
          learnedOpenings: true,
        }
      : neural;
    const policy = anchor
      ? original()('puct', { ms: 100, work: 100 }, prior)
      : searchPolicy('puct', budget, prior, false, guide, moves => {
          offer = moves;
        });
    const agent = policy.create({ seat, own: own(deck) });
    return {
      agent,
      budget,
      anchor,
      deck: expand(deck),
      p: new Projector(gameId, { role: 'player', playerId: seat }),
      random: seeded(parseInt(sha('decision/' + seat + '/' + deck.id).slice(0, 8), 16)),
      offer: () => {
        const legal = offer;
        offer = [];
        return legal;
      },
    };
  };
  const players = [make('A', a), make('B', b)] as const;
  const random = seeded(seed ^ 0x4914f1);
  const rows: Row[] = [],
    packed: Buffer[] = [];
  const hp = () => ids.map(id => life(s, id));
  let from = 0,
    plies = 0,
    audited = 0;
  function closeRound() {
    const next = hp();
    while (from < rows.length) {
      const row = rows[from++]!;
      row.delta = row.delta.map((start, i) => next[row.seat ^ i]! - start);
    }
  }
  while (!s.result) {
    if (rows.length >= 1500) throw new Error('Unfinished trajectory ' + seed);
    const d = s.execution.decision!;
    const seat = d.playerId;
    if (seat !== 'A' && seat !== 'B') throw new Error('Missing host actor');
    if (rows.length && rows.at(-1)!.round !== s.round) closeRound();
    const side = seat === 'A' ? 0 : 1;
    const self = players[side],
      other = players[1 - side]!;
    other.agent.observe!(policyView(other.p.project(s)));
    const view = self.p.project(s);
    observeDecision(self.agent, s, view);
    const forced = forcedInput(s);
    const cap =
      expert && !forced && !self.anchor && d.kind !== 'mulligan' && d.kind !== 'initiative'
        ? nextCap
        : 0;
    if (expert && !self.anchor) {
      self.budget.visits = cap || undefined;
      self.budget.explore = cap >= 96;
    }
    const answer = forced
      ? certain({ option: 0, picks: forced.selections.map(() => 0) })
      : decide(self.agent, s, seat, view, self.random(2 ** 32));
    // The pinned heuristic has no onOffer hook. Its rows contribute
    // terminal value and auxiliary labels only, never policy gradients.
    const legal = forced
      ? [answer.move]
      : self.anchor
        ? answer.policy.map(x => x.move)
        : self.offer();
    if (!forced && auditHidden(self.agent.sample!, s, seat, self.p, view)) audited++;
    const indices = new Map(legal.map((m, i) => [moveKey(m), i]));
    const pi = Array<number>(legal.length).fill(0);
    const visits = self.anchor ? 0 : (answer.search?.visits ?? 0);
    const counts = visits ? Array<number>(legal.length).fill(0) : undefined;
    for (const { move, p, visits: n } of answer.policy) {
      const i = indices.get(moveKey(move));
      if (i === undefined) throw new Error('Search result absent from its legal menu');
      pi[i] = pi[i]! + p;
      if (counts) {
        if (!n || !Number.isSafeInteger(n) || n < 0) throw new Error('Bad root visits');
        counts[i] = counts[i]! + n;
      }
    }
    const teacher = indices.get(moveKey(answer.move))!;
    if (!pi[teacher]) throw new Error('Teacher selected an unvisited action');
    if (
      counts &&
      (counts.reduce((total, n) => total + n, 0) !== visits ||
        pi.some((p, i) => i !== teacher && Math.fround(p) >= Math.fround(pi[teacher]!)))
    )
      throw new Error('Inconsistent PUCT target or visit count');
    if (expert && visits) {
      if (visits !== cap) throw new Error('Search exceeded or missed visit cap');
      nextCap = drawCap();
    }
    let played = teacher;
    // Keep the original label. Only early training trajectories use
    // mild temperature, never validation, tactical proofs or forced inputs.
    if (expert && !forced && !self.anchor && d.kind === 'mulligan' && pi.length === 2) {
      played = random(2 ** 32) / 2 ** 32 < pi[0]! ? 0 : 1;
    } else if (training && visits && s.round <= 3 && random(10) === 0) {
      let u = (random(2 ** 32) / 2 ** 32) * pi.reduce((t, p) => t + p * p, 0);
      for (const [i, p] of pi.entries())
        if ((u -= p * p) < 0) {
          played = i;
          break;
        }
    }
    const unseen =
      view.cards.some(c => c.face && held.has(c.face.cardId)) ||
      view.decision!.inspectedCards.some(c => held.has(c.face.cardId)) ||
      legal.some(m => m.namedCardId && held.has(m.namedCardId));
    if (training && unseen) throw new Error('Held-out card reached a training record');
    const belief = seatInputs(self.agent.sample!).belief;
    const row = encode(s, seat, legal, self.deck, belief, text);
    if (!row.entities.every(Number.isFinite) || !row.actions.every(Number.isFinite))
      throw new Error('Nonfinite observation');
    packed.push(pack(row));
    const lifeBefore = hp();
    rows.push({
      seat: side,
      round: s.round,
      kind: d.kind,
      phase: s.phase,
      forced: !!forced,
      unseen,
      teacher,
      played,
      pi,
      counts,
      q: visits ? answer.value! : null,
      visits,
      z: 0,
      delta: [lifeBefore[side]!, lifeBefore[1 - side]!],
      remaining: plies,
      ...(expert ? { cap } : {}),
    });
    if (d.kind === 'action') plies++;
    const move = legal[played]!;
    s = host.submit(forced ?? self.p.command(s, command(view, move)));
    self.agent.acted!(policyView(view), move);
  }
  closeRound();
  const result = s.result!;
  const counts: Record<string, number> = {};
  for (const row of rows) {
    row.z = result.winner === null ? 0 : result.winner === ids[row.seat] ? 1 : -1;
    row.remaining = plies - row.remaining;
    const key = row.kind === 'resource' ? row.phase + '-resource' : row.kind;
    for (const label of [
      key,
      ...(row.visits ? [key + '/puct'] : []),
      ...(row.forced ? ['forced'] : []),
      ...(row.unseen ? ['unseen'] : []),
      ...(row.teacher !== row.played ? ['sampled'] : []),
    ])
      counts[label] = (counts[label] ?? 0) + 1;
  }
  const meta = Buffer.from(
    JSON.stringify({
      version: trajectoryVersion,
      part,
      index: job.index,
      seed,
      decks: [a.id, b.id],
      sources: job.sources,
      result,
      plies,
      ...(expert ? { opponent: expert.opponent, audited } : {}),
      rows,
    }),
  );
  const gzip = Bun.gzipSync(Buffer.concat([u32(meta.length), meta, ...packed]), { level: 3 });
  return { rows: rows.length, audited, counts, bytes: Buffer.concat([u32(gzip.length), gzip]) };
}
