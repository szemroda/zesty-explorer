import { useEffect, useState, type RefObject } from 'react';

export interface OffscreenLine {
  readonly line: number;
  readonly above: boolean;
}

/**
 * The highlighted line (`data-line`, `data-highlighted`) closest to what `scroller` shows, or
 * undefined while one is in view or nothing is highlighted.
 */
export function useClosestOffscreenLine(
  scroller: RefObject<HTMLElement | null>,
  highlighted: ReadonlySet<number> | undefined,
): OffscreenLine | undefined {
  const [closest, setClosest] = useState<OffscreenLine>();

  useEffect(() => {
    const container = scroller.current;
    if (!container || !highlighted?.size) return;
    const rows = [...container.querySelectorAll<HTMLElement>('[data-highlighted]')];
    const update = () => {
      const top = container.scrollTop;
      const bottom = top + container.clientHeight;
      let next: OffscreenLine | undefined;
      let distance = Infinity;
      for (const row of rows) {
        const above = top - (row.offsetTop + row.offsetHeight);
        const below = row.offsetTop - bottom;
        const away = Math.max(above, below);
        if (away < 0) {
          next = undefined;
          break;
        }
        if (away >= distance) continue;
        distance = away;
        next = { line: Number(row.dataset['line']), above: above > below };
      }
      setClosest((current) =>
        current?.line === next?.line && current?.above === next?.above ? current : next,
      );
    };
    const resize = new ResizeObserver(update);
    resize.observe(container);
    container.addEventListener('scroll', update, { passive: true });
    return () => {
      resize.disconnect();
      container.removeEventListener('scroll', update);
      setClosest(undefined);
    };
  }, [scroller, highlighted]);

  return closest;
}
