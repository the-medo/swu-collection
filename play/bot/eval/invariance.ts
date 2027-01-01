import assert from 'node:assert/strict';
import { advance } from '../../engine/advance.ts';
import { scenario } from '../../testing/scenario.ts';
import { position, ids } from '../../testing/helpers.ts';
import { encode } from '../nn/encode.ts';
import { pack } from '../nn/wire.ts';
import { expand } from './decks.ts';
import { seeded } from '../random.ts';
import { command, decide, projector, type Policy } from './policy.ts';

export function invariantPosition(alternate: boolean) {
  const p = position('private-slots');
  const a = p.players[0],
    b = p.players[1];
  a.hand = [{ card: ids.trooper }, { card: ids.marine }];
  a.resources = [{ card: ids.consular }, { card: ids.marine }, { card: ids.fighter }];
  a.ground = [{ card: ids.marine }];
  b.ground = [{ card: ids.trooper }];
  const front = alternate ? ids.consular : ids.marine,
    back = alternate ? ids.marine : ids.consular;
  b.hand = [{ card: front }, { card: back }];
  b.resources = [{ card: back, exhausted: true }, { card: front }];
  b.deck = [{ card: front }, { card: back }, { card: ids.trooper }];
  a.deck = [{ card: back }, { card: front }, { card: ids.fighter }];
  const game = scenario(p);
  if (alternate) {
    // Change the identities as well as permuting the hidden positions.
    const cards = game.state.cards;
    cards[game.state.players.bob!.hand[0]!]!.cardId = 'open-fire';
    cards[game.state.players.bob!.resources[0]!]!.cardId = ids.fighter;
    for (const zone of [
      game.state.players.bob!.hand,
      game.state.players.bob!.deck,
      game.state.players.alice!.deck,
    ]) {
      for (const [i, id] of zone.entries()) {
        const next = 'private' + id;
        cards[next] = { ...cards[id]!, instanceId: next };
        delete cards[id];
        zone[i] = next;
      }
    }
  }
  return game.state;
}

// Two independent seats, including independent memory. Compare the entire
// distribution and freshly sampled worlds, never just the winning index.
export function assertInvariance(policy: Policy, seed = 613) {
  const own = {
    leader: ids.leader,
    base: ids.base,
    deck: [
      { cardId: ids.marine, quantity: 4 },
      { cardId: ids.trooper, quantity: 1 },
      { cardId: ids.consular, quantity: 2 },
      { cardId: ids.fighter, quantity: 2 },
    ],
  };
  const runs = [false, true].map(other => {
    const seat = 'alice',
      state = invariantPosition(other);
    const p = projector(state.gameId, seat, seed),
      view = p.project(state);
    const agent = policy.create({ seat, own: structuredClone(own) });
    agent.observe?.(view);
    const world = agent.sample?.(state, view, seeded(seed));
    const legal = state.execution.decision!.options.map((_, option) => ({ option, picks: [] }));
    const tensors = pack(encode(state, seat, legal, expand(own)));
    const { move, policy: distribution } = decide(agent, state, seat, view, seed);
    advance(state, p.command(state, command(view, move)));
    return { view, move, distribution, world, tensors };
  });
  assert.deepStrictEqual(runs[0]!.view, runs[1]!.view, 'Fixture disclosed hidden information');
  assert.deepStrictEqual(runs[0]!.world, runs[1]!.world, 'Hidden slot reached a sampled world');
  assert.deepStrictEqual(runs[0]!.move, runs[1]!.move, 'Hidden slot changed action');
  assert.deepStrictEqual(
    runs[0]!.distribution,
    runs[1]!.distribution,
    'Hidden slot changed policy',
  );
  assert(runs[0]!.tensors.equals(runs[1]!.tensors), 'Hidden slot changed seat tensors');
  return true;
}
