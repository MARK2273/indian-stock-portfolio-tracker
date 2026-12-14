import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
  {
    variants: {
      variant: {
        neutral: 'border-border bg-surface-2 text-ink',
        accent: 'border-[#e39f14] bg-accent text-accent-ink',
        profit: 'border-profit/30 bg-profit-bg text-profit',
        loss: 'border-loss/30 bg-loss-bg text-loss',
        warning: 'border-warning/30 bg-warning-bg text-warning',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
