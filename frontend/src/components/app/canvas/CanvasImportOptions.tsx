import { cn } from '@/lib/utils';
import type { CanvasSource, ImportGrouping } from '../../../../../shared/canvas/import.ts';
import type { ImportSettings } from './importSettings';

export function CanvasImportOptions({
  kind,
  value,
  change,
  disabled,
}: {
  kind: CanvasSource['kind'];
  value: ImportSettings;
  change: (next: ImportSettings) => void;
  disabled: boolean;
}) {
  const select =
    'h-10 w-full min-w-0 rounded-xl border bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div
      className={cn(
        'grid grid-cols-2 items-end gap-3 text-xs font-medium text-muted-foreground',
        kind === 'deck' && 'sm:grid-cols-3',
      )}
    >
      <label className="grid min-w-0 gap-1.5">
        {kind === 'pool' ? 'Group by' : 'Group main deck by'}
        <select
          className={select}
          disabled={disabled}
          value={value.group}
          onChange={event => change({ ...value, group: event.target.value as ImportGrouping })}
        >
          <option value="none">None</option>
          <option value="type">Type</option>
          <option value="cost">Cost</option>
          <option value="aspect">Aspect</option>
          <option value="rarity">Rarity</option>
        </select>
      </label>
      <label className="grid min-w-0 gap-1.5">
        Sort by
        <select
          className={select}
          disabled={disabled}
          value={value.sort}
          onChange={event =>
            change({ ...value, sort: event.target.value as ImportSettings['sort'] })
          }
        >
          <option value="cost">Cost</option>
          <option value="name">Name</option>
          <option value="type">Type</option>
          <option value="aspect">Aspect</option>
          {kind === 'deck' ? (
            <option value="amount">Most copies</option>
          ) : (
            <option value="number">Pool number</option>
          )}
        </select>
      </label>
      {kind === 'deck' && (
        <label className="col-span-2 grid min-w-0 gap-1.5 sm:col-span-1">
          Copies
          <select
            className={select}
            disabled={disabled}
            value={value.copies}
            onChange={event =>
              change({ ...value, copies: event.target.value as ImportSettings['copies'] })
            }
          >
            <option value="counts">Show counts</option>
            <option value="hidden">Hide counts</option>
            <option value="separate">Separate cards</option>
          </select>
        </label>
      )}
    </div>
  );
}
