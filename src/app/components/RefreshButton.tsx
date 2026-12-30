import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from './ui/button';

const doneDuration = 1_500;

/**
 * The header's Refresh button: it spins while `refreshing`, then shows a check for a moment. Pass
 * `failed` when the outcome is known; it marks a failed last refresh, and without it no check shows.
 */
export function RefreshButton({
  refreshing,
  failed,
  onRefresh,
}: {
  readonly refreshing: boolean;
  readonly failed?: boolean;
  readonly onRefresh: () => void;
}) {
  const [wasRefreshing, setWasRefreshing] = useState(refreshing);
  const [done, setDone] = useState(false);
  if (refreshing !== wasRefreshing) {
    setWasRefreshing(refreshing);
    setDone(!refreshing && failed === false);
  }
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), doneDuration);
    return () => window.clearTimeout(timer);
  }, [done]);
  const status = failed
    ? 'The last refresh failed. Activate Refresh to retry.'
    : done
      ? 'Refreshed'
      : '';

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="relative"
        onClick={onRefresh}
        disabled={refreshing}
        focusableWhenDisabled
        aria-describedby={failed ? 'refresh-status' : undefined}
        {...(failed ? { 'data-refresh-failed': '' } : {})}
      >
        {done ? (
          <Check className="text-primary" size={14} aria-hidden="true" />
        ) : (
          <RefreshCw
            className={refreshing ? 'motion-safe:animate-spin' : undefined}
            size={14}
            aria-hidden="true"
          />
        )}
        Refresh
        {failed ? (
          <span
            className="bg-destructive absolute -top-1 -right-1 size-2 rounded-full"
            aria-hidden="true"
          />
        ) : null}
      </Button>
      <span id="refresh-status" className="sr-only" role="status">
        {status}
      </span>
    </>
  );
}
