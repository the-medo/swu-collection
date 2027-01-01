import { advance } from '../../engine/advance.ts';
import { position, ids, choose } from '../../testing/helpers.ts';
import { scenario, type ScenarioInput } from '../../testing/scenario.ts';
import { forcedInput, randomInput } from '../sim.ts';
import { seeded } from '../random.ts';
import { greedy } from './anchors.ts';
import { command, decide, observeDecision, projector, type Policy } from './policy.ts';
import type { Deck } from './decks.ts';

const examples = [
  'Ambush and Overwhelm',
  'Saboteur and Raid',
  'Shield',
  'Removal',
  'Plot',
  'Initiative',
] as const;
const cards = (n: number) => Array.from({ length: n }, () => ({ card: ids.marine }));
export function puzzle(name: (typeof examples)[number]) {
  const p = position('chain');
  const [a, b] = p.players;
  for (const player of p.players)
    player.leader = { ...player.leader, exhausted: true, abilityUses: { deploy: 1 } };
  a.ground = [{ card: ids.marine, ref: 'marine' }];
  b.ground = [{ card: 'cell-block-guard', ref: 'guard' }];
  b.base.damage = 27;
  switch (name) {
    case 'Ambush and Overwhelm':
      a.hand = [{ card: 'mercenary-company' }];
      a.resources = cards(8);
      b.base.damage = 25;
      break;
    case 'Saboteur and Raid':
      a.ground = [{ card: 'rogue-operative' }];
      b.base.damage = 26;
      p.attachments = [{ unit: 'guard', card: 'shield', owner: 'bob' }];
      break;
    case 'Shield':
      a.ground.push({ card: 'at-st' });
      b.base.damage = 27;
      p.attachments = [{ unit: 'guard', card: 'shield', owner: 'bob' }];
      break;
    case 'Removal':
      a.hand = [{ card: 'open-fire' }];
      a.resources = cards(3);
      a.ground = [{ card: 'volunteer-soldier' }];
      b.ground = [{ card: 'cloud-city-wing-guard' }];
      break;
    case 'Plot':
      b.ground = [];
      b.base.damage = 24;
      a.leader = { card: ids.leader, exhausted: true };
      a.resources = [...cards(6), { card: 'cinta-kaz--the-struggle-comes-first' }];
      break;
    case 'Initiative':
      p.initiative.holder = 'bob';
      a.base.damage = 27;
      for (const player of p.players) player.ground = [{ card: ids.marine, exhausted: true }];
      break;
  }
  return p;
}

export function puzzleDeck(p: ScenarioInput['players'][number]): Deck {
  const qty = new Map<string, number>();
  for (const zone of [p.hand, p.deck, p.resources, p.ground, p.space, p.discard])
    for (const { card } of zone ?? []) qty.set(card, (qty.get(card) ?? 0) + 1);
  return {
    leader: p.leader.card,
    base: p.base.card,
    deck: [...qty].map(([cardId, quantity]) => ({ cardId, quantity })),
  };
}

// A maximum of two friendly actions plus their choice chains. The defender
// passes between actions, except in the race where it takes the winning swing.
export function solve(p: ScenarioInput, policy: Policy, openList: boolean) {
  let s = scenario(p).state,
    actions = 0;
  const [a, b] = p.players;
  const rng = seeded(939);
  const learner = policy.create({
    seat: a.id,
    own: puzzleDeck(a),
    ...(openList ? { openList: puzzleDeck(b) } : {}),
  });
  const reply = greedy.create({ seat: b.id, own: puzzleDeck(b) });
  const mine = projector(p.gameId, a.id, 13),
    theirs = projector(p.gameId, b.id, 17);
  for (let n = 0; n < 64 && !s.result; n++) {
    if (s.execution.random) {
      s = advance(s, randomInput(s, rng)).state;
      continue;
    }
    const d = s.execution.decision!;
    const view = mine.project(s);
    observeDecision(learner, s, view);
    const forced = forcedInput(s);
    if (forced) {
      s = advance(s, forced).state;
      if (d.playerId === a.id)
        learner.acted?.(view, { option: 0, picks: forced.selections.map(() => 0) });
      continue;
    }
    const us = d.playerId === a.id;
    if (d.kind === 'action') {
      if (us && ++actions > 2) return false;
      if (!us && s.round === 1) {
        s = advance(s, choose(s, 'pass')).state;
        continue;
      }
    }
    const proj = us ? mine : theirs,
      v = us ? view : theirs.project(s);
    const { move } = decide(us ? learner : reply, s, d.playerId, v, rng(2 ** 32));
    s = advance(s, proj.command(s, command(v, move))).state;
    if (us) learner.acted?.(view, move);
  }
  return s.result?.winner === a.id;
}
export function scoreChains(policy: Policy, openList = false) {
  return Object.fromEntries(examples.map(name => [name, solve(puzzle(name), policy, openList)]));
}
