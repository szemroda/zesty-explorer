import { useEffect, useState, type RefObject } from 'react';

export interface OffscreenLine {
  readonly line: number;
  readonly above: boolean;
  /** Leads back to the first highlighted line, after the last one. */
  readonly wraps: boolean;
}

/**
 * A highlighted line (`data-line`, `data-highlighted`) that `scroller` doesn't show, if any.
 *
 * - `closest`: the one nearest to what shows, unless some highlighted line does.
 * - `next`: the next one below, then the first one.
 */
export function useOffscreenLine(
  scroller: RefObject<HTMLElement | null>,
  highlighted: ReadonlySet<number> | undefined,
  which: 'closest' | 'next',
): OffscreenLine | undefined {
  const [offscreen, setOffscreen] = useState<OffscreenLine>();

  useEffect(() => {
    const container = scroller.current;
    if (!container || !highlighted?.size) return;
    const rows = [...container.querySelectorAll<HTMLElement>('[data-highlighted]')];
    const update = () => {
      const top = container.scrollTop;
      const bottom = top + container.clientHeight;
      const above = rows.filter((row) => row.offsetTop + row.offsetHeight <= top);
      const below = rows.filter((row) => row.offsetTop >= bottom);
      let row: HTMLElement | undefined;
      if (which === 'next') row = below[0] ?? above[0];
      else if (above.length + below.length === rows.length) {
        row = nearest(above.at(-1), below[0], top, bottom);
      }
      const next = row && {
        line: Number(row.dataset['line']),
        above: above.includes(row),
        wraps: which === 'next' && above.includes(row),
      };
      setOffscreen((current) =>
        current?.line === next?.line &&
        current?.above === next?.above &&
        current?.wraps === next?.wraps
          ? current
          : next,
      );
    };
    const resize = new ResizeObserver(update);
    resize.observe(container);
    container.addEventListener('scroll', update, { passive: true });
    return () => {
      resize.disconnect();
      container.removeEventListener('scroll', update);
      setOffscreen(undefined);
    };
  }, [scroller, highlighted, which]);

  return offscreen;
}

function nearest(
  above: HTMLElement | undefined,
  below: HTMLElement | undefined,
  top: number,
  bottom: number,
): HTMLElement | undefined {
  if (!above || !below) return above ?? below;
  return top - (above.offsetTop + above.offsetHeight) < below.offsetTop - bottom ? above : below;
}
