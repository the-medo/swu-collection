import {
  workspaceStyles,
  workspaceTheme,
} from '@/components/app/global/WorkspacePage/workspaceStyles.ts';

/** The play lobby shares the site's workspace theme; the game table has its own presentation. */
export const crossfireHomeStyles = {
  page: `${workspaceTheme} cf-home-content [&_p]:leading-[1.5]!`,
  panel: `${workspaceStyles.panel} cf-home-card p-4 sm:p-5`,
  heading: `${workspaceStyles.heading} text-[length:1.0625rem]!`,
  eyebrow:
    'text-[10px] font-semibold uppercase tracking-[0.14em] text-[color:var(--workspace-accent)]',
  icon: 'grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--workspace-soft)] text-[color:var(--workspace-accent)]',
  matchLength: 'cf-match-length grid grid-cols-2 gap-1 rounded-xl bg-background/70 border p-1',
  matchOption: [
    'cf-match-option relative flex min-w-0 cursor-pointer items-center justify-center rounded-lg border border-transparent py-2 text-xs font-semibold text-muted-foreground sm:text-sm',
    'has-[[data-state=checked]]:border-primary/30 has-[[data-state=checked]]:bg-primary/15 has-[[data-state=checked]]:text-primary',
    'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:disabled]:cursor-not-allowed',
  ].join(' '),
  settingRow:
    'cf-setting-row flex min-h-10 cursor-pointer items-center justify-between gap-3 py-2 text-xs has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 [&_[role=checkbox]]:shrink-0',
  launchActions:
    'cf-launch-actions flex flex-col gap-2 [&_.cf-deck-attention]:h-auto [&_.cf-deck-attention]:min-h-10 [&_.cf-deck-attention]:whitespace-normal [&_.cf-deck-attention]:border [&_.cf-deck-attention]:border-amber-500/50 [&_.cf-deck-attention]:bg-amber-500/10 [&_.cf-deck-attention]:text-amber-800 dark:[&_.cf-deck-attention]:text-amber-200',
  teammate:
    'cf-home-teammate flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl border border-transparent p-2 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/5 aria-pressed:border-primary aria-pressed:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
  empty:
    'flex flex-col items-start gap-2 rounded-xl border border-dashed border-[color:var(--workspace-border)] bg-[var(--workspace-soft)]/40 p-4 text-xs text-muted-foreground',
  activity: 'cf-home-activity-grid grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]',
  tabs: 'cf-activity-tabs mb-4 grid h-auto w-full grid-cols-2 gap-1 rounded-lg bg-[var(--workspace-soft)] p-1 [&>button]:gap-2 [&>button]:px-2 [&>button]:py-2 [&>button]:text-xs [&>button[data-state=active]]:bg-card [&>button[data-state=active]]:text-primary',
} as const;
