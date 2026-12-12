import type { ReactNode } from 'react';
import {
  CardPriceSourceType,
  priceFormatterBasedOnSourceType,
} from '../../../../../types/CardPrices.ts';
import { priceHistoryChart } from './priceHistoryChart.ts';

export function PriceHistoryTooltipValue({
  value,
  source,
  children,
}: {
  value: number;
  source: CardPriceSourceType.CARDMARKET | CardPriceSourceType.TCGPLAYER;
  children?: ReactNode;
}) {
  return (
    <div className="w-full space-y-1">
      <div className="flex w-full justify-between gap-4">
        <span className="text-muted-foreground">{priceHistoryChart[source].label}</span>
        <span className="font-mono tabular-nums">
          {priceFormatterBasedOnSourceType(value, source)}
        </span>
      </div>
      {children}
    </div>
  );
}
