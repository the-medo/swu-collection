import type { ButtonProps } from '@/components/ui/button';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
export function Action({
  label,
  active,
  children,
  className,
  ...props
}: ButtonProps & { label: string; active?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="iconMedium"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        'shrink-0 rounded-lg',
        active &&
          'bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground',
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );
}
