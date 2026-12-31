import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/** The key that does the same as the control it sits in. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'rounded border border-border px-1 font-mono text-[10px] text-muted-foreground',
        className,
      )}
      aria-hidden="true"
      {...props}
    />
  );
}
