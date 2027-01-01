import { expect, test } from 'bun:test';
import { reservationValue } from '../bot/search.ts';
import { trainingPlan } from '../bot/training/arena.ts';

test('virtual mean keeps observed Q while fresh pending leaves lose for either mover', () => {
  for (const sign of [-1, 1]) {
    expect(reservationValue({ n: 0, pending: 0, sum: 0 }, sign, 0.4, true)).toBe(0.4);
    expect(reservationValue({ n: 0, pending: 2, sum: 0 }, sign, 0.4, true)).toBe(-sign);
    const visited = { n: 2, pending: 1, sum: 0.5 };
    expect(reservationValue(visited, sign, 0, true)).toBe(0.25);
    expect(reservationValue(visited, sign, 0, false)).toBe((0.5 - sign) / 3);
    expect(visited).toEqual({ n: 2, pending: 1, sum: 0.5 });
  }
});

test('matching objectives support different selected epochs but reject unfinished exports', () => {
  const meta = {
    epochs: 8,
    steps: 80,
    step: 40,
    selectedEpoch: 2,
    selectedStep: 20,
    validation: { 'val-seen-leaders': 'a', 'val-unseen-cards': 'b' },
    blend: 0.3,
    complete: true,
  };
  expect(trainingPlan(meta)).toEqual(
    trainingPlan({ ...meta, step: 50, selectedStep: 30, selectedEpoch: 3 }),
  );
  expect(trainingPlan(meta)).not.toEqual(trainingPlan({ ...meta, blend: 0.5 }));
  expect(() => trainingPlan({ ...meta, complete: false })).toThrow();
  expect(() => trainingPlan({ ...meta, selectedStep: 60 })).toThrow();
  expect(() => trainingPlan({ steps: 8, step: 5 })).toThrow();
  expect(trainingPlan({ steps: 8, step: 8 })).toEqual({ steps: 8 });
});
