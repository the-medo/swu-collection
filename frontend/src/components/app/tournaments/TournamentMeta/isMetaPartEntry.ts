import type { MetaPart } from './MetaPartSelector';

export function isMetaPartEntry(
  placement: number | null,
  part: MetaPart,
  dayTwoCount?: number | null,
) {
  if (part === 'all') return true;
  if (placement === null) return false;
  switch (part) {
    case 'day2':
      return dayTwoCount != null && placement <= dayTwoCount;
    case 'champions':
      return placement === 1;
    case 'top8':
      return placement <= 8;
    case 'top64':
      return placement <= 64;
  }
}
