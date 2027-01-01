import { useEffect, useEffectEvent, useState } from 'react';

// How often a value that keeps changing shows, in milliseconds.
const batchInterval = 500;

/**
 * Returns `value`, but while more of it is still `arriving`, only as of every half a second, for
 * values that take long to render. A value for another `source` always shows at once.
 */
export function useInBatches<T>(
  value: T,
  { arriving, source }: { readonly arriving: boolean; readonly source: unknown },
): T {
  const [shown, setShown] = useState({ value, arriving, source });
  const current = { value, arriving, source };
  const settled = !arriving && shown.value !== value;
  if (settled || shown.arriving !== arriving || shown.source !== source) setShown(current);
  const showBatch = useEffectEvent(() => {
    if (shown.value !== value) setShown(current);
  });
  useEffect(() => {
    if (!arriving) return;
    const timer = window.setInterval(() => showBatch(), batchInterval);
    return () => window.clearInterval(timer);
  }, [arriving]);
  return shown.value;
}
