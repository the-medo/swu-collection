import { expect, test } from 'bun:test';
import { advance } from '../engine/advance.ts';
import { decodeState, encodeState } from '../engine/checkpoint.ts';
import { boardAndDiscard, currentQueries, inPlayCards, withQueries } from '../engine/queries.ts';
import { choose, ids, position } from './helpers.ts';
import { scenario } from './scenario.ts';

test('settled queries preserve physical registry order, including deployed leaders, upgrades and tokens', () => {
  const p = position();
  p.players[0].credits = ['credit'];
  p.players[0].space = [{ card: ids.fighter }];
  p.players[0].ground = [{ card: ids.marine, ref: 'marine' }];
  p.players[1].leader = { card: ids.leader, deployedAs: 'unit' };
  p.players[1].discard = [{ card: ids.racer }];
  p.attachments = [{ card: 'shield', unit: 'marine' }];
  const { state } = scenario(p);
  for (const board of [state, decodeState(encodeState(state))]) {
    const all = Object.values(board.cards);
    const isInPlay = (card: (typeof all)[number]) =>
      ['base', 'space', 'ground'].includes(card.zone);
    withQueries(board, () => {
      const first = inPlayCards(board);
      expect(first).toEqual(all.filter(isInPlay));
      expect(withQueries(board, () => inPlayCards(board))).toBe(first);
      expect(boardAndDiscard(board)).toEqual(all.filter(c => isInPlay(c) || c.zone === 'discard'));
    });
    expect(currentQueries(board)).toBeUndefined();
    expect(inPlayCards(board).every(c => c === board.cards[c.instanceId])).toBe(true);
    const next = advance(
      board,
      choose(board, i => i.kind === 'attack' && i.defender === board.players.bob!.leader),
    ).state;
    expect(next.cards[next.players.bob!.leader]!.damage).toBe(3);
    expect(boardAndDiscard(next)).toEqual(
      Object.values(next.cards).filter(c => isInPlay(c) || c.zone === 'discard'),
    );
    expect(inPlayCards(next).some(c => c.cardId === 'shield')).toBe(false);
  }
});

test('a failed read leaves no derived values on the position or another game', () => {
  const { state } = scenario(position());
  const before = encodeState(state);
  const copy = decodeState(before);
  expect(() =>
    withQueries(state, () => {
      inPlayCards(state);
      expect(currentQueries(copy)).toBeUndefined();
      throw new Error('interrupted read');
    }),
  ).toThrow('interrupted read');
  expect(currentQueries(state)).toBeUndefined();
  expect(encodeState(state)).toBe(before);
  expect(state).toEqual(copy);
});
