import { useEffect } from 'react';

// How long to work before the page can answer again, in milliseconds.
const sliceLength = 8;

/** Runs `work` in short slices while `active`, so what it prepares is ready when it is needed. */
export function useBackgroundWork(active: boolean, start: () => Iterator<unknown>): void {
  useEffect(() => {
    if (!active) return;
    const work = start();
    let timer = 0;
    const slice = () => {
      const end = performance.now() + sliceLength;
      while (performance.now() < end) if (work.next().done) return;
      timer = window.setTimeout(slice);
    };
    timer = window.setTimeout(slice);
    return () => window.clearTimeout(timer);
  }, [active, start]);
}
