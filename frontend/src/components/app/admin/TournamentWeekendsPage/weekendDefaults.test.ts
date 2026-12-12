import { expect, test } from 'bun:test';
import { weekendName, weekendSaturday } from './weekendDefaults.ts';

test('Friday through Sunday select the same local Saturday, Monday advances', () => {
  for (const day of [11, 12, 13]) {
    expect(weekendSaturday(new Date(2026, 11, day, 23, 55))).toBe('2026-12-12');
  }
  expect(weekendSaturday(new Date(2026, 11, 14))).toBe('2026-12-19');
  expect(weekendName('2026-12-12')).toBe('Weekend 12th-13th December');
});

test('the name includes both months at boundaries and handles ordinals', () => {
  expect(weekendName('2022-12-31')).toBe('Weekend 31st December-1st January');
  expect(weekendName('2026-02-28')).toBe('Weekend 28th February-1st March');
  expect(weekendName('2026-11-21')).toBe('Weekend 21st-22nd November');
  expect(weekendName('2026-11-22')).toBe('');
  expect(weekendName(undefined)).toBe('');
});
