import { describe, expect, test } from 'bun:test';
import cardsJson from '../server/db/json/card-list.json';
import type { CardList } from '../lib/swu-resources/types.ts';
import { rotationBlocks, setArraySorted, setInfo } from '../lib/swu-resources/set-info.ts';
import { createPreviewCardPayloadTemplate } from '../server/lib/cards/previewCardPayload.ts';
import { filterCards } from '../frontend/src/components/app/cards/AdvancedCardSearch/searchService.ts';
import { cardFilterByFormatId, setRestrictionByFormat } from './Format.ts';
import { SwuSet } from './enums.ts';

const cards = cardsJson as unknown as CardList;
const newLeader = 'darth-vader--no-one-to-stop-us';
const legalBaseReprint = 'city-in-the-clouds';
const returningReprint = 'academy-training';
const candidates = [newLeader, legalBaseReprint, returningReprint];

describe('Legacy of Skywalker preview', () => {
  test('SKY opens the 2027 rotation block', () => {
    expect(setArraySorted[0]).toBe(SwuSet.SKY);
    expect(setInfo[SwuSet.SKY]).toMatchObject({
      name: 'Legacy of Skywalker',
      cardCount: 267,
      rotationBlockId: 4,
      releaseDate: '2027-02-12',
    });
    expect(rotationBlocks[4].year).toBe(2027);
    expect(rotationBlocks[4].setMap[SwuSet.SKY]).toBe(true);
  });

  test('only preview Premier rotates out Block 2', () => {
    expect(setRestrictionByFormat[1]).toEqual({
      ...rotationBlocks[2].setMap,
      ...rotationBlocks[3].setMap,
    });
    expect(setRestrictionByFormat[7]).toEqual({
      ...rotationBlocks[3].setMap,
      ...rotationBlocks[4].setMap,
    });
  });

  test.each([
    { format: 1, expected: ['protect-the-pod', legalBaseReprint] },
    { format: 6, expected: ['protect-the-pod', legalBaseReprint] },
    { format: 7, expected: [legalBaseReprint, 'sky-preview'] },
    { format: 8, expected: ['protect-the-pod', legalBaseReprint, 'sky-preview'] },
  ])('format $format agrees across selectors and deck search', async ({ format, expected }) => {
    const preview = { ...createPreviewCardPayloadTemplate(), cardId: 'sky-preview' };
    const catalog = { ...cards, [preview.cardId]: preview };
    const ids = ['protect-the-pod', legalBaseReprint, preview.cardId];
    const filter = cardFilterByFormatId[format]!;
    expect(ids.filter(id => filter.filterCallback(catalog[id]!))).toEqual(expected);
    const sets = Object.keys(setRestrictionByFormat[format]) as SwuSet[];
    expect(await filterCards(catalog, ids, { sets })).toEqual(expected);
  });
});

describe('IC27 released formats', () => {
  test.each([
    { format: 1, expected: candidates },
    { format: 6, expected: candidates },
    { format: 7, expected: candidates },
    { format: 8, expected: candidates },
  ])(
    'format $format offers the intended cards in selectors and deck search',
    async ({ format, expected }) => {
      const filter = cardFilterByFormatId[format]!;
      expect(candidates.filter(id => filter.filterCallback(cards[id]!))).toEqual(expected);

      const sets = Object.keys(setRestrictionByFormat[format]) as SwuSet[];
      expect(await filterCards(cards, candidates, { sets })).toEqual(expected);
      expect(filter.setMap).toEqual(setRestrictionByFormat[format]);
    },
  );

  test('IC27 reprints retain or regain Premier legality through their newest core set', () => {
    for (const id of [legalBaseReprint, 'mos-eisley', 'death-trooper', returningReprint]) {
      expect(cards[id]!.set).toBe(SwuSet.IC27);
      expect(cardFilterByFormatId[1]!.filterCallback(cards[id]!)).toBe(true);
    }
  });
});
