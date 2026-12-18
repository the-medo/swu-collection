import { expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import { SwuAspect, SwuSet } from '../../../types/enums.ts';
import { runImport } from '../raw-data-parser.ts';
import type { CardDataWithVariants } from '../types.ts';
import { createOfficialRequest } from './fetchWithRetry.ts';
import { listCards, resolveSets, type Listing } from './officialApi.ts';
import { id, listing, printing, sets } from './officialApi.fixture.ts';
import { mapOfficialCard, plainText } from './mapOfficialCard.ts';
import { mergeCardData } from './mergeCardData.ts';
import { processPrintings } from './processPrintings.ts';
import { downloadAndTransformVariantImages } from './downloadAndTransformVariantImages.ts';

function group(
  docs: Listing[] = [],
  page = 1,
  totalPages = docs.length ? 1 : 0,
  totalDocs = docs.length,
) {
  return { docs, page, totalPages, totalDocs };
}

test('resolves playable codes, legacy numbers, promos and new sets with a single filters request', async () => {
  let calls = 0;
  const ids = await resolveSets(['ASH', '108', '83', 'g26', sets.ic27.id], async url => {
    calls++;
    expect(url).toEndWith('/filters?locale=en');
    return Response.json({ sets: Object.values(sets).map(s => ({ id: s.id, label: s.name })) });
  });
  expect(calls).toBe(1);
  expect(ids).toEqual([sets.ash.id, sets.p26.id, sets.g26.id, sets.ic27.id]);
});

test('continues past exhausted groups and groups all printings by logical ID', async () => {
  const first = listing(printing(1));
  const second = listing(printing(2));
  const leader = listing(printing(3));
  leader.card.id = id(223);
  const cards = await listCards([sets.ic27.id], async url => {
    const params = new URL(url).searchParams;
    expect(params.get('filters[printingType]')).toBe('all');
    expect(params.get('filters[sets][0]')).toBe(sets.ic27.id);
    const n = Number(params.get('page'));
    return Response.json({
      leaders: group(n === 1 ? [leader] : [], n, 1, 1),
      bases: group([], n),
      other: group([n === 1 ? first : second], n, 2, 2),
    });
  });
  expect(cards.size).toBe(2);
  expect(cards.get(first.card.id)?.map(p => p.id)).toEqual([first.id, second.id]);
});

test('rejects repeated, incomplete and empty sets before staging', async () => {
  const row = listing(printing(1));
  for (const other of [group([row, row]), group([row], 1, 1, 2), group()]) {
    const get = async () => Response.json({ leaders: group(), bases: group(), other });
    await expect(listCards([sets.ic27.id], get)).rejects.toThrow();
  }
});

test('maps leader faces, rulings and rich text without losing symbols or line breaks', () => {
  const p = printing(1);
  p.card.types = [{ name: 'Leader' }];
  p.orientation = 'horizontal';
  p.reverse = { orientation: 'vertical', cardImage: { url: 'https://cdn.example.org/back.png' } };
  p.card.cost = null;
  p.card.auxiliaryText_html = '<strong>Epic Action:</strong> Deploy.';
  p.card.reverse = {
    cost: 7,
    types: [{ name: 'Leader Unit' }],
    abilityText_html: '<p>On Attack: Draw.</p>',
  };
  expect(mapOfficialCard(listing(p), p, 'test', [], SwuSet.IC27)).toMatchObject({
    cost: 7,
    type: 'Leader',
    front: { horizontal: true },
    back: { horizontal: false, type: 'Leader Unit' },
    rules: 'A ruling.',
    text: 'When Played: Draw a card.',
    epicAction: 'Epic Action: Deploy.',
    deployBox: 'On Attack: Draw.',
  });
  expect(
    plainText(
      '<p>Action [<i data-icon="cost_1">cost_1</i>,<i data-icon="exhaust"></i>]: A &amp; B.</p><p>Costs<i data-icon="cost_2"></i>less.</p>',
    ),
  ).toBe('Action [1 resource, Exhaust]: A & B.\nCosts 2 resources less.');
});

test('reads the printed unique symbol even when the new markup labels it Cunning', () => {
  const p = printing(231, { set: sets.hmw });
  p.card.abilityText_html = '<p>If it is a<i data-icon="cunning">cunning</i>unit, exhaust it.</p>';
  p.card.abilityTextOriginalHtml =
    '<p>If it is a <img src="/icon_unique_white_a08b37532f.png" alt="icon_cunning.png"> unit, exhaust it.</p>';
  expect(mapOfficialCard(listing(p), p, 'test', [], SwuSet.HMW).text).toBe(
    'If it is a <uq> unit, exhaust it.',
  );
  expect(
    plainText(
      '<p><i data-icon="cunning"></i> and <i data-icon="cunning"></i></p>',
      '<p><img src="/icon_cunning.png"> and <img src="/icon_unique_white.png"></p>',
    ),
  ).toBe('Cunning and <uq>');
  expect(plainText('<p>Defeat a non-<i data-icon="unique"></i>unit.</p>')).toBe(
    'Defeat a non-<uq> unit.',
  );
});

test('keeps duplicate aspects, upgrade modifiers and prior rulings when upstream data is incomplete', () => {
  const p = printing(1);
  p.card.types = [{ name: 'Upgrade' }];
  p.card.cardNotes!.hasNextPage = true;
  const row = listing(p);
  const previous = mergeCardData({
    ...mapOfficialCard(row, p, 'test', [], SwuSet.IC27),
    variants: [],
    rules: 'Original',
    aspects: [SwuAspect.CUNNING, SwuAspect.CUNNING],
    upgradePower: 2,
    upgradeHp: 1,
  });
  expect(mapOfficialCard(row, p, 'test', [], SwuSet.IC27, previous)).toMatchObject({
    aspects: previous.aspects,
    upgradeHp: 1,
    upgradePower: 2,
    rules: 'Original',
    power: null,
    hp: null,
    back: null,
  });
});

test('preserves a known aspect when the official data omits it, as on HMW 226', () => {
  const p = printing(226, { set: sets.hmw });
  const row = listing(p);
  const previous = mergeCardData({
    ...mapOfficialCard(row, p, 'test', [], SwuSet.HMW),
    variants: [],
  });
  p.card.aspects = [];
  expect(mapOfficialCard(row, p, 'test', [], SwuSet.HMW, previous).aspects).toEqual([
    SwuAspect.CUNNING,
  ]);
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect(mapOfficialCard(row, p, 'test', [], SwuSet.HMW).aspects).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('missing or repeated aspects'));
    p.card.aspects = [{ name: SwuAspect.VILLAINY }];
    previous.aspects.push(SwuAspect.VILLAINY);
    expect(mapOfficialCard(row, p, 'test', [], SwuSet.HMW, previous).aspects).toEqual([
      SwuAspect.VILLAINY,
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('test omits Cunning'));
  } finally {
    warn.mockRestore();
  }
});

test('rotates a sideways horizontal front clockwise without rotating its vertical back', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-orientation-'));
  try {
    const leader = printing(273, {
      set: sets.hmw,
      orientation: 'horizontal',
      reverse: { orientation: 'vertical', cardImage: { url: 'https://cdn.example.org/back.png' } },
    });
    const [variant] = processPrintings([leader], 'test').variants;
    const png = await sharp({ create: { width: 20, height: 15, channels: 3, background: 'red' } })
      .extend({ bottom: 15, background: 'blue' })
      .png()
      .toBuffer();
    await downloadAndTransformVariantImages(
      variant,
      output,
      async () => new Response(new Uint8Array(png)),
    );
    const front = sharp(join(output, 'images/webp', variant.image.front));
    expect(await front.metadata()).toMatchObject({ width: 30, height: 20 });
    const pixels = await front.raw().toBuffer();
    expect(pixels[2]).toBeGreaterThan(200); // The bottom blue stripe is now on the left.
    expect(variant.front?.horizontal).toBe(true);
    expect(variant.back?.horizontal).toBe(false);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('stages and replays a promo with no numeric ID, a reprint and both images through one queue', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-import-'));
  try {
    const promo = printing(1, { legacyId: null, legacyUid: null, isDefault: false, set: sets.g26 });
    const main = printing(2, {
      reverse: {
        orientation: 'horizontal',
        cardImage: { url: 'https://cdn.example.org/back.png' },
      },
    });
    promo.card.printings = [{ id: main.id }, { id: promo.id }, { id: main.id }];
    const png = await sharp({ create: { width: 8, height: 5, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const urls: string[] = [];
    const waits: number[] = [];
    const request = createOfficialRequest({
      wait: async ms => {
        waits.push(ms);
      },
      fetchImplementation: async url => {
        urls.push(url);
        if (url.includes('/cards?'))
          return Response.json({
            leaders: group(),
            bases: group(),
            other: group([listing(promo)]),
          });
        if (url.includes(promo.id)) return Response.json(promo);
        if (url.includes(main.id)) return Response.json(main);
        if (url.startsWith('https://cdn.example.org/')) return new Response(new Uint8Array(png));
        throw new Error('Unexpected request ' + url);
      },
    });
    const params = { expansions: sets.g26.id, limit: '1' };
    await runImport(params, {}, output, request);
    expect(urls.length).toBe(6);
    expect(waits).toEqual(Array(5).fill(2000));
    const staged: CardDataWithVariants = await Bun.file(
      join(output, 'cards/test-unit.json'),
    ).json();
    expect(staged.cardUid).toEqual(['0694894752', '694894752']);
    expect(staged.variants.map(v => v.swuId)).toEqual([promo.id, 2]);
    expect(staged.variants[1].back?.horizontal).toBe(true);
    expect(staged.variants[0].image.back).toBeNull();
    expect(staged.set).toBe(SwuSet.IC27);
    for (const v of staged.variants) {
      expect((await sharp(join(output, 'images/webp', v.image.front)).metadata()).format).toBe(
        'webp',
      );
    }
    const merged = mergeCardData(staged);
    expect(mergeCardData(staged, merged)).toEqual(merged);
    await runImport(params, { 'test-unit': merged }, output, request);
    expect(urls.length).toBe(7); // Only list again for a completed card.

    const log = join(output, 'logs/failed-cards.json');
    await mkdir(join(output, 'logs'), { recursive: true });
    await writeFile(log, JSON.stringify([{ cardId: 'test-unit' }, { cardId: 'earlier-failure' }]));
    promo.cardImage.url = 'https://cdn.example.org/corrected.png';
    await runImport(params, { 'test-unit': merged }, output, request);
    expect(urls.slice(7).map(url => new URL(url).pathname.split('/').pop())).toEqual([
      'cards',
      promo.id,
      main.id,
      'corrected.png',
    ]);
    expect(await Bun.file(log).json()).toEqual([{ cardId: 'earlier-failure' }]);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('reports malformed card details and skips image downloads', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-failure-'));
  try {
    const p = printing(1);
    const get = async (url: string) =>
      url.includes('/cards?')
        ? Response.json({ leaders: group(), bases: group(), other: group([listing(p)]) })
        : Response.json({ ...p, id: id(2) });
    await expect(runImport({ expansions: sets.ic27.id }, {}, output, get)).rejects.toThrow(
      '1 card(s) failed',
    );
    const failures = await Bun.file(join(output, 'logs/failed-cards.json')).json();
    expect(failures[0].error).toContain('Mismatched detail');
    expect(await Bun.file(join(output, 'cards/test-unit.json')).exists()).toBe(false);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('does not contact upstream if the requested import scope is invalid', async () => {
  const request = async () => {
    throw new Error('unexpected network request');
  };
  await expect(runImport({}, {}, '.', request)).rejects.toThrow('expansions');
  await expect(runImport({ expansions: 'ash', limit: '0' }, {}, '.', request)).rejects.toThrow(
    '--limit',
  );
});

test('rejects a leader without its reverse image', () => {
  const p = printing(1);
  p.card.types = [{ name: 'Leader' }];
  expect(() => mapOfficialCard(listing(p), p, 'test', [], SwuSet.IC27)).toThrow('Missing reverse');
});

test('keeps saved card IDs across title changes and refuses conflicting UID and printing owners', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-identity-'));
  try {
    const p = printing(1);
    const previous = mergeCardData({
      ...mapOfficialCard(listing(p), p, 'saved-id', ['694894752'], SwuSet.IC27),
      variants: [],
    });
    p.card.cardUID = '0694894752';
    p.card.title = 'Updated title';
    const png = await sharp({ create: { width: 5, height: 8, channels: 3, background: 'blue' } })
      .png()
      .toBuffer();
    const get = async (url: string) => {
      if (url.includes('/cards?'))
        return Response.json({ leaders: group(), bases: group(), other: group([listing(p)]) });
      if (url.includes('/card-printing/')) return Response.json(p);
      return new Response(new Uint8Array(png));
    };
    const params = { expansions: sets.ic27.id };
    await runImport(params, { 'saved-id': previous }, output, get);
    const staged = await Bun.file(join(output, 'cards/saved-id.json')).json();
    expect(staged.cardId).toBe('saved-id');
    expect(staged.title).toBe('Updated title');
    const other = { ...previous, cardId: 'different', cardUid: ['1234567890'] };
    p.legacyUid = '1234567890';
    await expect(
      runImport(params, { 'saved-id': mergeCardData(staged), different: other }, output, get),
    ).rejects.toThrow('1 card(s) failed');
    const log = await Bun.file(join(output, 'logs/failed-cards.json')).json();
    expect(log[0].error).toContain('Ambiguous card identity');
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('a matching title alone cannot replace a card with unrelated UIDs', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-namesake-'));
  try {
    const p = printing(1);
    const previous = mergeCardData({
      ...mapOfficialCard(listing(p), p, 'test-unit', ['1234567890'], SwuSet.IC27),
      variants: [],
    });
    const get = async (url: string) =>
      url.includes('/cards?')
        ? Response.json({ leaders: group(), bases: group(), other: group([listing(p)]) })
        : Response.json(p);
    await expect(
      runImport({ expansions: sets.ic27.id }, { 'test-unit': previous }, output, get),
    ).rejects.toThrow('1 card(s) failed');
    const log = await Bun.file(join(output, 'logs/failed-cards.json')).json();
    expect(log[0].error).toContain('Only the name matches');
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('a long CDN pause records the interrupted card and stops before the next card', async () => {
  const output = await mkdtemp(join(tmpdir(), 'swu-paused-'));
  try {
    const first = printing(1);
    const second = listing(printing(2));
    second.card.id = id(333);
    second.card.title = 'Later Card';
    const calls: string[] = [];
    const request = createOfficialRequest({
      wait: async () => {},
      fetchImplementation: async url => {
        calls.push(url);
        if (url.includes('/cards?'))
          return Response.json({
            leaders: group(),
            bases: group(),
            other: group([listing(first), second]),
          });
        if (url.includes('/card-printing/')) return Response.json(first);
        return new Response(null, { status: 429, headers: { 'Retry-After': '600' } });
      },
    });
    await expect(runImport({ expansions: sets.ic27.id }, {}, output, request)).rejects.toThrow(
      '1 card(s) failed',
    );
    expect(calls).toHaveLength(3);
    const failures = await Bun.file(join(output, 'logs/failed-cards.json')).json();
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toContain('Retry-After: 600');
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
