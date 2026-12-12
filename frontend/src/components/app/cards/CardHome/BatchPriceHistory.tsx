import { useEffect, useMemo, useRef, useState } from 'react';
import { Info, Maximize2, Minimize2, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils.ts';
import { CartesianGrid, Dot, Line, LineChart, XAxis, YAxis } from 'recharts';
import { useGetBatchPriceHistory } from '@/api/card-prices';
import { Button } from '@/components/ui/button.tsx';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart.tsx';
import {
  priceHistoryChart as chart,
  priceHistoryAxisDate as dateLabel,
  priceHistoryTooltipDate,
  priceHistoryLineProps,
} from '@/components/app/card-prices/priceHistoryChart.ts';
import { PriceHistoryTooltipValue } from '@/components/app/card-prices/PriceHistoryTooltipValue.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import {
  CardPriceSourceType,
  priceFormatterBasedOnSourceType,
} from '../../../../../../types/CardPrices.ts';
import type { CardPriceBatch } from '../../../../../../shared/lib/cardGroupBatches.ts';
import { getBatchMembershipHash } from '../../../../../../shared/lib/setBatchMembership.ts';
import {
  buildSetBatchPriceSeries,
  buildSetBatchPriceAxis,
  formatSetBatchPriceAxisTick,
  type SetBatchPriceChartPoint,
} from './setBatchPriceSeries.ts';

export default function BatchPriceHistory({
  batch,
  expanded,
  onExpandedChange,
}: {
  batch: CardPriceBatch;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const historyRef = useRef<HTMLElement>(null);
  const [expandedHeight, setExpandedHeight] = useState(288);
  const cardmarket = useGetBatchPriceHistory(batch, CardPriceSourceType.CARDMARKET);
  const tcgplayer = useGetBatchPriceHistory(batch, CardPriceSourceType.TCGPLAYER);
  const histories = [
    { source: CardPriceSourceType.CARDMARKET, name: 'Cardmarket', query: cardmarket },
    { source: CardPriceSourceType.TCGPLAYER, name: 'TCGplayer', query: tcgplayer },
  ] as const;
  const series = useMemo(
    () => buildSetBatchPriceSeries(cardmarket.data, tcgplayer.data),
    [cardmarket.data, tcgplayer.data],
  );
  const [membership, setMembership] = useState<{ batch: CardPriceBatch; hash: string }>();
  useEffect(() => {
    let cancelled = false;
    void getBatchMembershipHash(batch)
      .then(hash => {
        if (!cancelled) setMembership({ batch, hash });
      })
      .catch(() => {
        /* History remains usable when browser hashing is unavailable. */
      });
    return () => {
      cancelled = true;
    };
  }, [batch]);
  const shown = histories.filter(({ source }) =>
    series.points.some(point => point.observations[source]?.subtotal != null),
  );
  const visibleSources = new Set(shown.map(({ source }) => source));
  const axes = buildSetBatchPriceAxis(series.points);
  const changedSources = histories
    .filter(({ query }) => {
      const latest = query.data?.points[query.data.points.length - 1];
      return membership?.batch === batch && latest && membership.hash !== latest.membershipHash;
    })
    .map(({ name }) => name);
  const axisDescription = shown
    .map(
      ({ source, name }) =>
        `${name} in ${source === 'cardmarket' ? 'EUR (left axis)' : 'USD (right axis)'}`,
    )
    .join('; ');

  return (
    <section
      ref={historyRef}
      className="flex h-full min-w-0 flex-col gap-3 rounded-xl border bg-card p-3 [&_p]:leading-normal!"
      aria-label="Batch price history"
    >
      <div className="flex shrink-0 items-start justify-between gap-2">
        <div>
          <h2 className="m-0! border-0! p-0! text-sm! font-semibold">Batch price history</h2>
          <p className="text-xs text-muted-foreground">Daily subtotals · last 3 months</p>
        </div>
        <div className="flex shrink-0 items-center">
          {histories.some(({ query }) => query.data?.points.length) && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="iconMedium"
                  aria-label={
                    changedSources.length
                      ? `About these prices — ${changedSources.join(' and ')} batch changed`
                      : 'About these prices'
                  }
                  title={
                    changedSources.length
                      ? `Cards changed since the ${changedSources.join(' and ')} prices were recorded`
                      : 'About these prices'
                  }
                >
                  {changedSources.length ? (
                    <TriangleAlert className="text-amber-700 dark:text-amber-300" />
                  ) : (
                    <Info />
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                aria-label="About these prices"
                className="max-w-[calc(100vw-2rem)] space-y-2 text-xs [&_p]:leading-normal!"
              >
                <p className="font-semibold">About these prices</p>
                {histories.map(({ source, name, query }) => {
                  const latest = query.data?.points[query.data.points.length - 1];
                  return latest ? (
                    <p key={source}>
                      {name} last recorded:{' '}
                      <time dateTime={latest.priceDay} className="whitespace-nowrap">
                        {latest.priceDay}
                      </time>
                    </p>
                  ) : null;
                })}
                <p>
                  One of each card, before shipping. {axisDescription && `${axisDescription}. `}
                  Amounts use each marketplace’s currency without conversion. Gaps indicate
                  unavailable prices or a change in the cards included. Partial subtotals include
                  only cards with an available price.
                </p>
                {changedSources.length > 0 && (
                  <p>
                    The cards in this batch have changed since the {changedSources.join(' and ')}{' '}
                    prices were recorded. History reflects the cards included on each recorded day.
                  </p>
                )}
              </PopoverContent>
            </Popover>
          )}
          <Button
            type="button"
            variant="ghost"
            size="iconMedium"
            className="shrink-0"
            aria-label={expanded ? 'Collapse price chart' : 'Expand price chart'}
            title={expanded ? 'Show compact price chart' : 'Enlarge price chart'}
            onClick={() => {
              if (!expanded)
                setExpandedHeight(
                  Math.max(
                    288,
                    Math.ceil(
                      historyRef.current
                        ?.querySelector('[data-price-history-plot]')
                        ?.getBoundingClientRect().height ?? 0,
                    ),
                  ),
                );
              onExpandedChange(!expanded);
            }}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-3">
        {histories.map(({ source, name, query }) => {
          const latest = query.data?.points[query.data.points.length - 1];
          return (
            <section
              key={source}
              className="min-w-0 space-y-1"
              aria-label={`${name} price summary`}
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 shrink-0 rounded-[2px]',
                      !visibleSources.has(source) && 'invisible',
                    )}
                    style={{ backgroundColor: chart[source].color }}
                  />
                  {name}
                </span>
                {latest && (
                  <span
                    className={cn(
                      'text-sm font-semibold',
                      latest.subtotal !== null && 'whitespace-nowrap',
                    )}
                    title={`Last recorded: ${latest.priceDay}`}
                  >
                    {latest.subtotal === null
                      ? 'No available subtotal'
                      : priceFormatterBasedOnSourceType(latest.subtotal, source)}
                  </span>
                )}
              </div>
              {query.isPending ? (
                <p role="status" className="text-xs text-muted-foreground">
                  Loading {name} prices…
                </p>
              ) : latest ? (
                latest.pricedCount < latest.memberCount && (
                  <p
                    role="status"
                    className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-300"
                  >
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                    <span>
                      Only {latest.pricedCount}/{latest.memberCount} cards priced
                    </span>
                  </p>
                )
              ) : !query.isError ? (
                <p className="text-xs text-muted-foreground">
                  No price history in the last 3 months.
                </p>
              ) : null}
              {query.isError && (
                <div role="alert" className="flex flex-wrap items-baseline gap-x-1 text-xs">
                  <span className="text-muted-foreground" title={query.error.message}>
                    {query.data ? 'Refresh failed.' : 'Prices unavailable.'}
                  </span>
                  <Button
                    size="xs"
                    variant="link"
                    className="h-auto p-0 text-xs"
                    aria-label={`Retry ${name}`}
                    disabled={query.isFetching}
                    onClick={() => void query.refetch()}
                  >
                    Retry
                  </Button>
                </div>
              )}
            </section>
          );
        })}
      </div>
      {shown.length > 0 ? (
        <ChartContainer
          data-price-history-plot
          config={chart}
          style={expanded ? { height: expandedHeight } : undefined}
          className={cn(
            'w-full shrink-0 aspect-auto',
            expanded ? 'min-h-72' : 'h-40 min-h-24 sm:h-auto sm:flex-1',
          )}
          role="img"
          aria-label={`${batch.name} daily prices: ${axisDescription}`}
        >
          <LineChart
            accessibilityLayer
            data={series.points}
            margin={{
              left: visibleSources.has(CardPriceSourceType.CARDMARKET) ? 0 : 68,
              right: visibleSources.has(CardPriceSourceType.TCGPLAYER) ? 0 : 68,
              top: 8,
            }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={value => dateLabel.format(new Date(Number(value)))}
              minTickGap={28}
              tickLine={false}
              axisLine={false}
            />
            {shown.map(({ source }) => (
              <YAxis
                key={source}
                yAxisId={source}
                orientation={source === 'cardmarket' ? 'left' : 'right'}
                width={68}
                domain={axes.domain}
                ticks={axes.ticks}
                interval={0}
                allowDataOverflow
                tickFormatter={value =>
                  formatSetBatchPriceAxisTick(Number(value), source, axes.domain[1])
                }
                tickLine={false}
                axisLine={false}
              />
            ))}
            <ChartTooltip
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => {
                    const point = payload[0]?.payload as SetBatchPriceChartPoint | undefined;
                    return point ? priceHistoryTooltipDate.format(new Date(point.time)) : '';
                  }}
                  formatter={(value, name, item) => {
                    const source =
                      name === 'cardmarket'
                        ? CardPriceSourceType.CARDMARKET
                        : CardPriceSourceType.TCGPLAYER;
                    const point = (item.payload as SetBatchPriceChartPoint).observations[source];
                    return (
                      <PriceHistoryTooltipValue value={Number(value)} source={source}>
                        {point && (
                          <p className="text-muted-foreground">
                            {point.pricedCount}/{point.memberCount} cards priced
                            {point.pricedCount < point.memberCount ? ' · partial subtotal' : ''}
                          </p>
                        )}
                      </PriceHistoryTooltipValue>
                    );
                  }}
                />
              }
            />
            {series.segments
              .filter(segment => visibleSources.has(segment.source))
              .map(({ key, source }) => (
                <Line
                  key={key}
                  yAxisId={source}
                  name={source}
                  dataKey={`values.${key}`}
                  {...priceHistoryLineProps}
                  stroke={`var(--color-${source})`}
                  dot={({ cx, cy, index }) => {
                    // Daily dots overlap in compact charts and can hide missing days.
                    // Keep markers only for observations that have no connecting line.
                    const isolated =
                      index !== undefined &&
                      series.points[index]?.values[key] != null &&
                      series.points[index - 1]?.values[key] == null &&
                      series.points[index + 1]?.values[key] == null;
                    return isolated ? (
                      <Dot
                        key={index}
                        className="recharts-line-dot"
                        cx={cx}
                        cy={cy}
                        r={3}
                        fill="hsl(var(--background))"
                        stroke={`var(--color-${source})`}
                        strokeWidth={2}
                      />
                    ) : (
                      <g key={index} />
                    );
                  }}
                />
              ))}
          </LineChart>
        </ChartContainer>
      ) : histories.some(({ query }) => query.isPending) ? (
        <Skeleton
          data-price-history-plot
          style={expanded ? { height: expandedHeight } : undefined}
          className={cn(
            'w-full shrink-0',
            expanded ? 'min-h-72' : 'h-40 min-h-24 sm:h-auto sm:flex-1',
          )}
        />
      ) : null}
    </section>
  );
}
