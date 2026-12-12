import type {
  BatchPriceSource,
  SetBatchPriceHistory,
  SetBatchPricePoint,
} from '../../../../../../types/SetBatchPrices.ts';

export interface SetBatchPriceChartPoint {
  time: number;
  values: Partial<Record<string, number | null>>;
  observations: Partial<Record<BatchPriceSource, SetBatchPricePoint>>;
}

export function buildSetBatchPriceSeries(...histories: (SetBatchPriceHistory | undefined)[]) {
  const available = histories.filter(history => history !== undefined);
  const points: SetBatchPriceChartPoint[] = [];
  const segments: { key: string; source: BatchPriceSource }[] = [];
  if (!available.length) return { points, segments };
  const timestamp = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const start = Math.min(...available.map(history => timestamp(history.startDay)));
  const end = Math.max(...available.map(history => timestamp(history.endDay)));
  for (let time = start; time <= end; time += 86400000) {
    points.push({ time, values: {}, observations: {} });
  }
  for (const history of available) {
    const byDay = new Map(history.points.map(point => [timestamp(point.priceDay), point]));
    let previousHash: string | undefined;
    let segment = -1;
    for (const point of points) {
      const observation = byDay.get(point.time);
      if (!observation) continue;
      if (observation.membershipHash !== previousHash) {
        segment++;
        segments.push({ key: `${history.sourceType}-${segment}`, source: history.sourceType });
        previousHash = observation.membershipHash;
      }
      // Separate paths break only this marketplace's line when its membership changes.
      // Missing daily values remain absent, so neither series bridges an unavailable day.
      point.values[`${history.sourceType}-${segment}`] =
        observation.subtotal === null ? null : Number(observation.subtotal);
      point.observations[history.sourceType] = observation;
    }
  }
  return { points, segments };
}

export function buildSetBatchPriceAxis(points: SetBatchPriceChartPoint[]) {
  const maximum = Math.max(
    0,
    ...points.flatMap(point => Object.values(point.values).map(value => value ?? 0)),
  );
  const padded = maximum > 0 ? maximum * 1.1 : 1;
  const magnitude = 10 ** Math.floor(Math.log10(padded / 4));
  const normalized = padded / 4 / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  const intervals = Math.ceil(padded / step);
  return {
    domain: [0, intervals * step] as [number, number],
    ticks: Array.from({ length: intervals + 1 }, (_, index) => index * step),
  };
}

export function formatSetBatchPriceAxisTick(
  value: number,
  source: BatchPriceSource,
  maximum: number,
) {
  const formatted = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: maximum < 1 ? 3 : 2,
  }).format(value);
  return source === 'tcgplayer' ? `$${formatted}` : `${formatted} €`;
}
