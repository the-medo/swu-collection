import * as React from 'react';
import { cn } from '@/lib/utils.ts';
import { cva, type VariantProps } from 'class-variance-authority';

export const setIconVariants = cva('', {
  variants: {
    size: {
      original: 'w-[150px] min-w-[150px]',
      full: 'w-full',
    },
  },
  defaultVariants: {
    size: 'original',
  },
});

export type SetIconVariantProps = VariantProps<typeof setIconVariants>;

type SetIconProps = {
  set: string;
} & SetIconVariantProps;

export function SetIconImage({
  set,
  ...props
}: { set: string } & Pick<React.ImgHTMLAttributes<HTMLImageElement>, 'alt' | 'className'>) {
  const [failedSet, setFailedSet] = React.useState<string>();
  if (failedSet === set) {
    return (
      <span
        className={cn(
          'flex items-center justify-center bg-black text-xs font-semibold text-white',
          props.className,
        )}
      >
        {set.toUpperCase()}
      </span>
    );
  }
  return (
    <img
      {...props}
      src={`https://images.swubase.com/logos/${set.toLowerCase()}.png`}
      onError={() => setFailedSet(set)}
    />
  );
}

const SetIcon: React.FC<SetIconProps> = ({ set, ...variants }) => {
  return (
    <div className={cn(setIconVariants({ ...variants }), 'bg-black rounded-lg p-2')}>
      <SetIconImage set={set} alt={set} />
    </div>
  );
};

export default SetIcon;
