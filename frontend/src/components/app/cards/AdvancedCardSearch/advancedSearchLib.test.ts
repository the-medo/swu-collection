import { describe, expect, test } from 'bun:test';
import { SwuSet } from '../../../../../../types/enums.ts';
import { premierSetMap } from '../../../../../../types/Format.ts';
import {
  areAllFutureSetsSelected,
  getCardSearchShortcutSetCodes,
  isPremierOnlySetSelection,
  premierSetCodes,
  toggleFutureSetSelection,
  togglePremierOnlySetSelection,
} from './advancedSearchLib.ts';

describe('Premier-only card search shortcut', () => {
  test('replaces any other selection with the Premier-legal sets', () => {
    expect(togglePremierOnlySetSelection([SwuSet.TS26])).toEqual(premierSetCodes);
  });

  test('recognizes the Premier selection regardless of order and toggles it off', () => {
    const reversedPremierSets = [...premierSetCodes].reverse();

    expect(isPremierOnlySetSelection(reversedPremierSets)).toBe(true);
    expect(togglePremierOnlySetSelection(reversedPremierSets)).toEqual([]);
  });

  test('does not treat Premier plus an extra set as Premier-only', () => {
    const selection = [...premierSetCodes, SwuSet.TS26];

    expect(isPremierOnlySetSelection(selection)).toBe(false);
    expect(togglePremierOnlySetSelection(selection)).toEqual(premierSetCodes);
  });

  test('includes Homeworlds once configured for Premier, even before its release date', () => {
    const shortcuts = getCardSearchShortcutSetCodes('2026-09-26');

    expect(premierSetMap[SwuSet.HMW]).toBe(true);
    expect(shortcuts.premierSetCodes).toContain(SwuSet.HMW);
    expect(shortcuts.futureSetCodes).not.toContain(SwuSet.HMW);
  });

  test('offers an unreleased set as a preview until it joins Premier', () => {
    const priorPremierSets = premierSetCodes.filter(set => set !== SwuSet.HMW);
    const { futureSetCodes } = getCardSearchShortcutSetCodes('2026-09-26', priorPremierSets);

    expect(futureSetCodes).toContain(SwuSet.HMW);
    expect(toggleFutureSetSelection([SwuSet.LAW], futureSetCodes)).toEqual([
      SwuSet.LAW,
      ...futureSetCodes,
    ]);
    expect(toggleFutureSetSelection([SwuSet.LAW, ...futureSetCodes], futureSetCodes)).toEqual([
      SwuSet.LAW,
    ]);
    expect(
      getCardSearchShortcutSetCodes('2026-10-02', priorPremierSets).futureSetCodes,
    ).not.toContain(SwuSet.HMW);
  });

  test('Preview toggles only SKY while Premier keeps the released sets', () => {
    const shortcuts = getCardSearchShortcutSetCodes('2026-12-30');

    expect(shortcuts.premierSetCodes).toContain(SwuSet.IC27);
    expect(shortcuts.premierSetCodes).toContain(SwuSet.HMW);
    expect(shortcuts.premierSetCodes).toContain(SwuSet.LOF);
    expect(shortcuts.premierSetCodes).not.toContain(SwuSet.SKY);
    expect(shortcuts.futureSetCodes).toEqual([SwuSet.SKY]);
    expect(areAllFutureSetsSelected(shortcuts.premierSetCodes)).toBe(false);
    const withPreview = toggleFutureSetSelection(shortcuts.premierSetCodes);
    expect(withPreview).toEqual([...shortcuts.premierSetCodes, SwuSet.SKY]);
    expect(areAllFutureSetsSelected(withPreview)).toBe(true);
    expect(toggleFutureSetSelection(withPreview)).toEqual(shortcuts.premierSetCodes);
  });

  test('does not offer released IC27 as a preview when omitted from a custom Premier selection', () => {
    expect(
      getCardSearchShortcutSetCodes(
        '2026-11-20',
        premierSetCodes.filter(set => set !== SwuSet.IC27),
      ).futureSetCodes,
    ).not.toContain(SwuSet.IC27);
  });
});
