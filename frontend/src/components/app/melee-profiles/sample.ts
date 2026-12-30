import { PREMIER_FORMAT_ID } from '../../../../../types/Format';
import { SwuSet } from '../../../../../types/enums';
import type { Result } from './results';

// Fictional profile and local development fixture. No Melee IDs or backfill data.
export const sampleClaim = {
  userId: 'melee-profile-preview-rook',
  displayName: 'Rook Pilot',
  shareNames: true,
};

export const profile = { name: 'Rook', handle: 'RookPilot', location: 'Prague, CZ' };

const leaders = {
  sabine: {
    name: 'Sabine Wren',
    image: 'sabine-wren--galvanized-revolutionary-264-spark-of-rebellion',
    x: 67,
    y: 30,
    color: '#f67a65',
  },
  han: {
    name: 'Han Solo',
    image: 'han-solo--audacious-smuggler-267-spark-of-rebellion',
    x: 63,
    y: 31,
    color: '#f0b84c',
  },
  luke: {
    name: 'Luke Skywalker',
    image: 'luke-skywalker--faithful-friend-73-2025-promo',
    x: 53,
    y: 31,
    color: '#72afff',
  },
  quinlan: {
    name: 'Quinlan Vos',
    image: 'quinlan-vos--sticking-the-landing-275-twilight-of-the-republic',
    x: 44,
    y: 31,
    color: '#ae8afa',
  },
  anakin: {
    name: 'Anakin Skywalker',
    image: 'anakin-skywalker--what-it-takes-to-win-269-twilight-of-the-republic',
    x: 40,
    y: 30,
    color: '#54c4ac',
  },
};

const bases = {
  ecl: { name: 'Energy Conversion Lab', image: 'energy-conversion-lab-22-spark-of-rebellion' },
  echo: { name: 'Echo Base', image: 'echo-base-24-spark-of-rebellion' },
  tarkin: { name: 'Tarkintown', image: 'tarkintown-25-spark-of-rebellion' },
  dagobah: { name: 'Dagobah Swamp', image: 'dagobah-swamp-21-spark-of-rebellion' },
  jedha: { name: 'Jedha City', image: 'jedha-city-28-spark-of-rebellion' },
};

type Leader = keyof typeof leaders;
type SampleEntry = {
  formatId: number;
  set?: SwuSet;
  deck: { leader: Leader; base: keyof typeof bases } | null;
};

function premier(leader: Leader, base: keyof typeof bases): SampleEntry {
  return { formatId: PREMIER_FORMAT_ID, deck: { leader, base } };
}

function result(
  date: string,
  event: string,
  countryCode: string,
  players: number,
  place: number,
  wins: number,
  losses: number,
  draws: number,
  entry: SampleEntry,
  label = profile.name,
): Result {
  const { deck, formatId, set } = entry;
  const leader = deck && leaders[deck.leader];
  const base = deck && bases[deck.base];
  return {
    id: date,
    date,
    event,
    countryCode,
    players,
    place,
    completed: true,
    record: [wins, losses, draws].join('-'),
    formatId,
    set,
    label,
    deck:
      deck && leader && base
        ? {
            name: leader.name,
            leaders: [
              {
                ...leader,
                id: deck.leader,
                front: leader.image + '-front.webp',
                back: leader.image + '-back.webp',
              },
            ],
            base: { id: deck.base, name: base.name, front: base.image + '-front.webp' },
          }
        : null,
  };
}

export const history = [
  result(
    '2025-12-13',
    'Prague Planetary Qualifier',
    'CZ',
    128,
    1,
    9,
    1,
    0,
    premier('sabine', 'ecl'),
  ),
  result('2025-11-29', 'Vienna Sector Qualifier', 'AT', 384, 14, 7, 2, 0, {
    formatId: PREMIER_FORMAT_ID,
    deck: null,
  }),
  result('2025-11-08', 'Brno Prerelease', 'CZ', 32, 3, 5, 2, 0, {
    formatId: 3,
    set: SwuSet.SEC,
    deck: null,
  }),
  result(
    '2025-10-25',
    'Berlin Galactic Championship',
    'DE',
    642,
    87,
    6,
    3,
    0,
    premier('quinlan', 'tarkin'),
  ),
  result(
    '2025-10-04',
    'Dresden Planetary Qualifier',
    'DE',
    96,
    5,
    5,
    2,
    1,
    premier('sabine', 'ecl'),
  ),
  result('2025-09-20', 'Prague Open', 'CZ', 76, 18, 4, 3, 0, {
    formatId: 4,
    set: SwuSet.LOF,
    deck: null,
  }),
  result('2025-09-06', 'Linz Open', 'AT', 24, 1, 7, 0, 0, {
    formatId: 4,
    set: SwuSet.LOF,
    deck: null,
  }),
  result(
    '2025-08-16',
    'Krakow Planetary Qualifier',
    'PL',
    121,
    22,
    4,
    2,
    1,
    premier('luke', 'echo'),
    'RookCZ',
  ),
  result(
    '2025-07-26',
    'Munich Sector Qualifier',
    'DE',
    312,
    44,
    6,
    3,
    0,
    premier('sabine', 'ecl'),
    'RookCZ',
  ),
  result(
    '2025-06-14',
    'Pilsen Open',
    'CZ',
    28,
    7,
    3,
    2,
    1,
    { formatId: 4, set: SwuSet.SOR, deck: { leader: 'sabine', base: 'ecl' } },
    'RookCZ',
  ),
  result('2025-05-03', 'Warsaw Open', 'PL', 96, 2, 8, 2, 0, premier('sabine', 'echo'), 'RookCZ'),
  result(
    '2025-03-22',
    'Vienna Planetary Qualifier',
    'AT',
    114,
    54,
    3,
    4,
    0,
    premier('anakin', 'dagobah'),
    'RookCZ',
  ),
  result(
    '2025-02-08',
    'Prague Winter Open',
    'CZ',
    64,
    11,
    4,
    2,
    0,
    premier('han', 'tarkin'),
    'RookCZ',
  ),
  result(
    '2024-12-07',
    'Bratislava Planetary Qualifier',
    'SK',
    85,
    4,
    6,
    2,
    0,
    premier('quinlan', 'tarkin'),
    'RedSix',
  ),
  result('2024-11-16', 'Brno Open', 'CZ', 56, 19, 3, 3, 0, premier('sabine', 'ecl'), 'RedSix'),
  result(
    '2024-10-12',
    'Prague Store Showdown',
    'CZ',
    32,
    2,
    6,
    2,
    0,
    { formatId: PREMIER_FORMAT_ID, deck: null },
    'RedSix',
  ),
  result('2024-09-21', 'Pilsen Open', 'CZ', 48, 10, 4, 2, 0, premier('han', 'jedha'), 'RedSix'),
  result(
    '2024-07-13',
    'Prague Store Showdown',
    'CZ',
    26,
    15,
    2,
    3,
    0,
    premier('sabine', 'echo'),
    'RedSix',
  ),
];

export const labels = [...new Set(history.map(r => r.label!))];
