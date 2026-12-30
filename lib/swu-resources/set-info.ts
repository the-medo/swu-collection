import { SwuSet } from '../../types/enums.ts';

export type RotationBlock = {
  id: number;
  year: number;
  name: string;
  hexColor: string;
  setMap: Partial<Record<SwuSet, true>>;
};

export type SetInfo = {
  code: string;
  name: string;
  cardCount: number;
  sortValue: number;
  expansionId?: number;
  hexColor: string;
  rotationBlockId?: number;
  releaseDate: string;
};

export const rotationBlocks: Record<number | string, RotationBlock> = {
  1: {
    id: 1,
    year: 2024,
    name: 'Block 1 (SOR, SHD, TWI, TS26)',
    hexColor: '#e10600',
    setMap: {
      [SwuSet.SOR]: true,
      [SwuSet.SHD]: true,
      [SwuSet.TWI]: true,
      [SwuSet.TS26]: true, // Twin Suns 2026 - eternal only
    },
  },
  2: {
    id: 2,
    year: 2025,
    name: 'Block 2 (JTL, LOF, SEC + IBH)',
    hexColor: '#f2a900',
    setMap: {
      [SwuSet.JTL]: true,
      [SwuSet.LOF]: true,
      [SwuSet.IBH]: true,
      [SwuSet.SEC]: true,
    },
  },
  3: {
    id: 3,
    year: 2026,
    name: 'Block 3 (LAW, ASH, HMW, IC27)',
    hexColor: '#4782c6',
    setMap: {
      [SwuSet.LAW]: true,
      [SwuSet.ASH]: true,
      [SwuSet.HMW]: true,
      [SwuSet.IC27]: true,
    },
  },
  4: {
    id: 4,
    year: 2027,
    name: 'Block 4 (SKY)',
    hexColor: '#484b50',
    setMap: {
      [SwuSet.SKY]: true,
    },
  },
};

export const setInfo: Record<SwuSet, SetInfo> = {
  [SwuSet.SOR]: {
    code: SwuSet.SOR,
    name: 'Spark of Rebellion',
    cardCount: 252,
    sortValue: 1,
    expansionId: 2,
    hexColor: '#e10600',
    rotationBlockId: 1,
    releaseDate: '2024-03-08',
  },
  [SwuSet.SHD]: {
    code: SwuSet.SHD,
    name: 'Shadows of the Galaxy',
    cardCount: 262,
    sortValue: 2,
    expansionId: 8,
    hexColor: '#3b3fb6',
    rotationBlockId: 1,
    releaseDate: '2024-07-12',
  },
  [SwuSet.TWI]: {
    code: SwuSet.TWI,
    name: 'Twilight of the Republic',
    cardCount: 257,
    sortValue: 3,
    expansionId: 18,
    hexColor: '#7c2529',
    rotationBlockId: 1,
    releaseDate: '2024-11-08',
  },
  [SwuSet.JTL]: {
    code: SwuSet.JTL,
    name: 'Jump to Lightspeed',
    cardCount: 262,
    sortValue: 4,
    expansionId: 23,
    hexColor: '#f2a900',
    rotationBlockId: 2,
    releaseDate: '2025-03-14',
  },
  [SwuSet.LOF]: {
    code: SwuSet.LOF,
    name: 'Legends of the Force',
    cardCount: 264,
    sortValue: 5,
    expansionId: 53,
    hexColor: '#00a3e0',
    rotationBlockId: 2,
    releaseDate: '2025-07-11',
  },
  [SwuSet.IBH]: {
    code: SwuSet.IBH,
    name: 'Intro Battle: Hoth',
    cardCount: 104,
    sortValue: 6,
    expansionId: 68,
    hexColor: '#d1eee3',
    rotationBlockId: 2,
    releaseDate: '2025-11-07',
  },
  [SwuSet.SEC]: {
    code: SwuSet.SEC,
    name: 'Secrets of Power',
    cardCount: 264,
    sortValue: 7,
    expansionId: 73,
    hexColor: '#68177f',
    rotationBlockId: 2,
    releaseDate: '2025-11-07',
  },
  [SwuSet.LAW]: {
    code: SwuSet.LAW,
    name: 'A Lawless Time',
    cardCount: 264,
    sortValue: 8,
    expansionId: 93,
    hexColor: '#df7826',
    rotationBlockId: 3,
    releaseDate: '2026-03-13',
  },
  [SwuSet.TS26]: {
    code: SwuSet.TS26,
    name: 'Twin Suns 2026',
    cardCount: 84,
    sortValue: 9,
    expansionId: 103,
    hexColor: '#89684e',
    rotationBlockId: 1, // eternal only
    releaseDate: '2026-05-04',
  },
  [SwuSet.ASH]: {
    code: SwuSet.ASH,
    name: 'Ashes of Empire',
    cardCount: 264,
    sortValue: 10,
    expansionId: 108,
    hexColor: '#425563',
    rotationBlockId: 3,
    releaseDate: '2026-07-11',
  },
  [SwuSet.HMW]: {
    code: SwuSet.HMW,
    name: 'Homeworlds',
    cardCount: 272,
    sortValue: 11,
    expansionId: 128,
    hexColor: '#3f7d5b',
    rotationBlockId: 3,
    releaseDate: '2026-10-02',
  },
  [SwuSet.IC27]: {
    code: SwuSet.IC27,
    name: 'Icons 2027 Edition',
    cardCount: 194,
    sortValue: 12,
    expansionId: 143,
    hexColor: '#b99b61',
    rotationBlockId: 3,
    releaseDate: '2026-11-20',
  },
  [SwuSet.SKY]: {
    code: SwuSet.SKY,
    name: 'Legacy of Skywalker',
    cardCount: 267,
    sortValue: 13,
    hexColor: '#484b50',
    rotationBlockId: 4,
    releaseDate: '2027-02-12',
  },
} as const;

export const setArray: SetInfo[] = Object.values(setInfo);
export const weeklyPromoSets: Partial<Record<SwuSet, readonly string[]>> = {
  [SwuSet.SOR]: ['sor'],
  [SwuSet.SHD]: ['shd'],
  [SwuSet.TWI]: ['twi'],
  [SwuSet.JTL]: ['jtlw', 'jtlp'],
  [SwuSet.LOF]: ['lofw', 'lofp'],
  [SwuSet.SEC]: ['secw', 'secp'],
  [SwuSet.LAW]: ['lawp'],
  [SwuSet.ASH]: ['ashp'],
  [SwuSet.HMW]: ['hmwp'],
};

export const setArraySorted: SwuSet[] = Object.values(setInfo)
  .sort((a, b) => b.sortValue - a.sortValue)
  .map(s => s.code as SwuSet);

export const rotationBlockArray: RotationBlock[] = Object.values(rotationBlocks);
