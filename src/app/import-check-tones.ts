import type { FindingTone } from '../import-check';

/** The color of a finding's or problem's dot. */
export const toneDot: Readonly<Record<FindingTone, string>> = {
  rejected: 'bg-destructive',
  'at-risk': 'bg-amber-400',
  quiet: 'bg-muted-foreground/50',
};
