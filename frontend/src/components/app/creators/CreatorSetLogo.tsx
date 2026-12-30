import { cn } from '@/lib/utils.ts';
import SetIcon from '@/components/app/global/icons/SetIcon.tsx';

export function CreatorSetLogo({ code, className }: { code: string; className?: string }) {
  return (
    <span className={cn('w-20 shrink-0', className)} aria-hidden="true">
      <SetIcon set={code} size="full" />
    </span>
  );
}
