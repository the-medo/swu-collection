import { cardDefinition } from '../../cards/registry.ts';
import { advance } from '../../engine/advance.ts';
import type { GameState, Intent } from '../../engine/model.ts';
import { scenario, type ScenarioInput } from '../../testing/scenario.ts';
import { choose } from '../../testing/helpers.ts';
import { forcedInput } from '../sim.ts';
import { seeded, shuffled } from '../random.ts';
import { command, decide, projector, type Policy } from './policy.ts';
import { expand, type Deck, type Entry } from './decks.ts';
import { roster, type Manifest } from './manifest.ts';

const foils = { ground: 'outer-rim-constable', space: 'first-order-tie-fighter' };
function spent(list: Deck) {
  const leader = cardDefinition(list.leader);
  return (
    leader.kind === 'leader' &&
    leader.faces.leader.actions?.some(a => a.id === 'deploy' && a.limit === 'once-per-game')
  );
}
function combatant(
  id: string,
  list: Deck,
  card: string,
  life: number,
): ScenarioInput['players'][number] {
  const base = cardDefinition(list.base),
    unit = cardDefinition(card);
  if (unit.kind !== 'unit' || base.kind !== 'base' || life > base.hp)
    throw new Error('Invalid diagnostic');
  const deck = expand(list);
  const index = deck.indexOf(card);
  if (index < 0) throw new Error('Wrong diagnostic deck');
  deck.splice(index, 1);
  return {
    id,
    leader: { card: list.leader, exhausted: true, abilityUses: { deploy: 1 } },
    base: { card: list.base, damage: base.hp - life },
    resources: deck.splice(0, 9).map(card => ({ card, exhausted: true })),
    deck: deck.map(card => ({ card })),
    [unit.arena]: [{ card, ref: id + 'Unit' }],
  };
}

function after(s: GameState, filter: Intent['kind'] | ((i: Intent) => boolean)) {
  let next = advance(s, choose(s, filter)).state;
  for (let n = 0; n < 64; n++) {
    const forced = forcedInput(next);
    if (!forced) return next;
    next = advance(next, forced).state;
  }
  throw new Error('Unbounded tactical fixture');
}

function verify({ state: s, refs }: ReturnType<typeof scenario>, lethal: boolean) {
  const d = s.execution.decision;
  if (!d || d.kind !== 'action' || d.playerId !== 'A' || d.options.length !== 4) return;
  const targets = (id: string) => (i: Intent) => i.kind === 'attack' && i.defender === id;
  const face = targets(s.players.B!.base),
    trade = targets(refs.BUnit!);
  if (
    ![
      face,
      trade,
      (i: Intent) => i.kind === 'pass',
      (i: Intent) => i.kind === 'take-initiative',
    ].every(f => d.options.some(o => f(o.intent)))
  )
    return;
  const pressure = after(s, face);
  const replies = targets(s.players.A!.base);
  const reply = (state: GameState) =>
    state.execution.decision?.playerId === 'B' &&
    state.execution.decision.options.some(o => replies(o.intent)) &&
    after(state, replies).result?.winner === 'B';
  if (lethal)
    return pressure.result?.winner === 'A' ? d.options.findIndex(o => face(o.intent)) : undefined;
  const defense = after(s, trade);
  if (
    !reply(pressure) ||
    !reply(after(s, 'pass')) ||
    !reply(after(s, 'take-initiative')) ||
    defense.result ||
    defense.execution.decision?.kind !== 'action' ||
    !defense.players.B!.discard.includes(refs.BUnit!) ||
    reply(defense)
  )
    return;
  return d.options.findIndex(o => trade(o.intent));
}

// All eligibility checks precede any policy call. Both decks, including
// resources and remaining draws, come from the specified development roster.
export function oneHp(m: Manifest, count = 128, seed = 701) {
  if (m.split !== 'val-seen-leaders') throw new Error('One-HP diagnostics require validation data');
  const decks = roster(m, seed).filter(spent),
    random = seeded(seed);
  const opponents = (id: string) => decks.filter(d => d.deck.some(x => x.cardId === id));
  const banks = { ground: opponents(foils.ground), space: opponents(foils.space) };
  const cases: { a: Entry; b: Entry; unit: string; states: GameState[]; correct: number[] }[] = [];
  const seen = new Set<string>();
  for (const a of decks) {
    const cards = shuffled(a.deck, random).sort(
      (a, b) => Number(seen.has(a.cardId)) - Number(seen.has(b.cardId)),
    );
    for (const { cardId } of cards) {
      const unit = cardDefinition(cardId);
      if (
        unit.kind !== 'unit' ||
        unit.power <= 0 ||
        unit.hp <= 0 ||
        unit.auras?.some(a => typeof a.hp === 'number' && a.hp < 0)
      )
        continue;
      const bank = banks[unit.arena];
      const b = bank[cases.length % bank.length];
      if (!b || a.id === b.id) continue;
      const pair = [0, 1].map(extra =>
        scenario({
          gameId: 'hp-' + cases.length,
          activePlayer: 'A',
          initiative: { holder: 'A' },
          round: 8,
          players: [
            combatant('A', a, cardId, 1),
            combatant('B', b, foils[unit.arena], unit.power + extra),
          ],
        }),
      );
      const correct = pair.map((pos, i) => verify(pos, i === 0));
      if (correct.every((n): n is number => n !== undefined)) {
        cases.push({ a, b, unit: cardId, states: pair.map(p => p.state), correct });
        seen.add(cardId);
        break;
      }
    }
    if (cases.length === count) return cases;
  }
  throw new Error('Insufficient eligible tactical pairs: ' + cases.length);
}

export function scorePairs(cases: ReturnType<typeof oneHp>, policy: Policy, openList = false) {
  let wins = 0,
    stops = 0,
    both = 0;
  const failures: string[] = [];
  const times: number[] = [];
  for (const { a, b, unit, states, correct } of cases) {
    const result = states.map((s, i) => {
      const p = projector(s.gameId, 'A', 430),
        view = p.project(s);
      const agent = policy.create({ seat: 'A', own: a, ...(openList ? { openList: b } : {}) });
      agent.observe?.(view);
      const start = performance.now();
      const { move } = decide(agent, s, 'A', view, 430);
      times.push(performance.now() - start);
      advance(s, p.command(s, command(view, move)));
      return move.option === correct[i];
    });
    if (result[0]) wins++;
    if (result[1]) stops++;
    if (result[0] && result[1]) both++;
    else failures.push(a.id + '/' + unit);
  }
  times.sort((a, b) => a - b);
  return {
    total: cases.length,
    leaders: new Set(cases.map(c => c.a.leader)).size,
    units: new Set(cases.map(c => c.unit)).size,
    wins,
    stops,
    both,
    failures,
    meanMs: times.reduce((a, b) => a + b, 0) / times.length,
    p95Ms: times[Math.floor(0.95 * times.length)]!,
  };
}
