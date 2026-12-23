import { useState } from 'react';
import { Cloud, Database, ListChecks, RefreshCw, Video } from 'lucide-react';
import { useCompanionRecordings, type RecordingPeriod } from '@/api/admin/useCompanionRecordings';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/components/app/pages/settings/uploads/formatBytes';

const periods = [
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['all', 'All time'],
] as const;
const count = (value: number | null) => value?.toLocaleString() ?? '—';
function bytes(value: number | null) {
  if (value === null) return '—';
  if (value < 1e9) return formatBytes(value);
  const size = value >= 1e12 ? value / 1e12 : value / 1e9;
  return (
    size.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (value >= 1e12 ? ' TB' : ' GB')
  );
}
const samples = (value: number) => count(value) + (value === 1 ? ' recording' : ' recordings');

export function CompanionRecordingHealth() {
  const [period, setPeriod] = useState<RecordingPeriod>('30d');
  const report = useCompanionRecordings(period);
  const { data } = report;
  const total = data ? data.local_bytes + data.archived_bytes : 0;
  const unknown = data ? data.local_unmeasured + data.archived_unmeasured : 0;
  return (
    <section aria-label="Recording health" className="space-y-4 border-t pt-5 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h5 className="flex items-center gap-2">
            <Video className="size-4 text-primary" />
            Recording health
          </h5>
          <p className="text-xs text-muted-foreground mt-1">
            By game start in UTC
            {report.dataUpdatedAt > 0 &&
              ' · Updated ' + new Date(report.dataUpdatedAt).toLocaleTimeString()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-muted p-1" role="group" aria-label="Recording period">
            {periods.map(([id, label]) => (
              <Button
                key={id}
                size="xs"
                variant="ghost"
                aria-pressed={period === id}
                className={cn(period === id && 'bg-background shadow-sm hover:bg-background')}
                onClick={() => setPeriod(id)}
              >
                {label}
              </Button>
            ))}
          </div>
          <Button
            size="iconMedium"
            variant="outline"
            aria-label="Refresh recording health"
            title="Refresh recording health"
            disabled={report.isFetching}
            onClick={() => void report.refetch()}
          >
            <RefreshCw className={cn(report.isFetching && 'motion-safe:animate-spin')} />
          </Button>
        </div>
      </div>
      {report.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading recording health…
        </p>
      )}
      {report.isError && (
        <p role="alert" className="text-sm text-destructive">
          Couldn’t refresh recording health. {data && 'Showing the last successful report.'}
        </p>
      )}
      {data && (
        <>
          {data.recordings === 0 ? (
            <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
              No saved recordings for this period.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {[
                [
                  'Retained recordings',
                  count(data.recordings),
                  count(data.partial) + ' partial · ' + count(data.partial_percent) + '%',
                ],
                ['Avg. positions', count(data.avg_positions), samples(data.position_samples)],
                [
                  'Avg. stored size',
                  bytes(data.avg_stored_bytes),
                  'P95 ' + bytes(data.p95_stored_bytes) + ' · ' + samples(data.storage_samples),
                ],
                [
                  'Upload compression',
                  data.upload_compression_ratio === null
                    ? '—'
                    : count(data.upload_compression_ratio) + '×',
                  samples(data.measured),
                ],
              ].map(([label, value, detail]) => (
                <div key={label} className="rounded-lg border p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-xl font-semibold">{value}</dd>
                  <dd className="mt-1 text-xs text-muted-foreground">{detail}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border p-4">
              <h6 className="font-semibold">Replay storage · all time</h6>
              <div className="mt-1 text-xs text-muted-foreground">
                {bytes(total)} measured across all retained payloads
                {unknown > 0 && ' · ' + count(unknown) + ' missing size'}
              </div>
              <div
                aria-hidden="true"
                className="mt-4 mb-3 flex h-2 overflow-hidden rounded-full bg-muted"
              >
                {total > 0 && (
                  <>
                    <div
                      className="bg-primary"
                      style={{ width: (data.local_bytes / total) * 100 + '%' }}
                    />
                    <div className="flex-1 bg-sky-500" />
                  </>
                )}
              </div>
              <dl className="space-y-2 text-sm">
                {(
                  [
                    [
                      Database,
                      'PostgreSQL',
                      data.local_count,
                      data.local_bytes,
                      data.local_unmeasured,
                      'text-primary',
                    ],
                    [
                      Cloud,
                      'Private R2',
                      data.archived,
                      data.archived_bytes,
                      data.archived_unmeasured,
                      'text-sky-500',
                    ],
                  ] as const
                ).map(([Icon, name, rowCount, size, missing, color]) => (
                  <div key={name} className="flex flex-wrap items-center gap-2">
                    <dt className="flex items-center gap-2">
                      <Icon className={cn('size-4', color)} />
                      {name}
                    </dt>
                    <dd className="text-muted-foreground">{count(rowCount)}</dd>
                    <dd className="ml-auto font-semibold">
                      {missing === rowCount && missing > 0 ? '—' : bytes(size)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-lg border p-4">
              <h6 className="flex items-center gap-2 font-semibold">
                <ListChecks className="size-4 text-primary" />
                Worker queues · all time
              </h6>
              <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
                {(
                  [
                    ['Statistics to rebuild', data.pending_rebuilds],
                    ['Objects to delete', data.pending_deletes],
                    ['Recording retries', data.recording_retries],
                    ['Deletion retries', data.delete_retries],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name}>
                    <dt className="text-xs text-muted-foreground">{name}</dt>
                    <dd
                      className={cn(
                        'font-semibold',
                        value > 0 &&
                          name.includes('retries') &&
                          'text-amber-600 dark:text-amber-400',
                      )}
                    >
                      {count(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Only saved games are counted. Sizes exclude database overhead and backups. Retries may
            overlap pending jobs.
          </p>
        </>
      )}
    </section>
  );
}
