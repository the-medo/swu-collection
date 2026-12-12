import type { ChartConfig } from '@/components/ui/chart.tsx';

export const priceHistoryChart = {
  cardmarket: { label: 'Cardmarket (EUR)', color: 'hsl(var(--chart-1))' },
  tcgplayer: { label: 'TCGplayer (USD)', color: 'hsl(var(--chart-2))' },
} satisfies ChartConfig;

export const priceHistoryAxisDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export const priceHistoryTooltipDate = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export const priceHistoryLineProps = {
  type: 'linear',
  strokeWidth: 2,
  dot: { r: 3 },
  activeDot: { r: 5 },
  connectNulls: false,
  isAnimationActive: false,
} as const;
