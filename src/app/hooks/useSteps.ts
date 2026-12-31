import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export interface Steps {
  /** How many to render now. */
  readonly count: number;
  /** Renders all of them now, for a key or a press that may need one that is still missing. */
  readonly complete: () => void;
}

/**
 * Renders a long list in steps: the first ones at once, then some more in each frame, so the page
 * answers in between. It starts again for another `list`. Unlike with `useDeferredValue`, each step
 * stays once rendered; React starts a deferred render again at every update, and while requests
 * come in, that can hold it back for seconds.
 */
export function useSteps(
  list: unknown,
  { total, first, step }: { readonly total: number; readonly first: number; readonly step: number },
): Steps {
  const [progress, setProgress] = useState({ list, count: first });
  if (progress.list !== list) setProgress({ list, count: first });
  const { count } = progress;
  const done = count >= total;
  useEffect(() => {
    if (done) return;
    let timer = 0;
    // The timer fires once this frame is on screen.
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setProgress({ list, count: count + step }));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [count, done, list, step]);
  return {
    count,
    complete: () => {
      if (!done) flushSync(() => setProgress({ list, count: Number.POSITIVE_INFINITY }));
    },
  };
}
