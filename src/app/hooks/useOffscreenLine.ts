import { useEffect, useState, type RefObject } from 'react';

export interface OffscreenLine {
  readonly line: number;
  readonly above: boolean;
}

/**
 * The highlighted line (`data-line`, `data-highlighted`) closest to what `scroller` shows, or
 * undefined while one is in view or nothing is highlighted.
 */
export function useOffscreenLine(
  scroller: RefObject<HTMLElement | null>,
  highlighted: ReadonlySet<number> | undefined,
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
      const row =
        above.length + below.length === rows.length
          ? nearest(above.at(-1), below[0], top, bottom)
          : undefined;
      const next = row && {
        line: Number(row.dataset['line']),
        above: above.includes(row),
      };
      setOffscreen((current) =>
        current?.line === next?.line && current?.above === next?.above ? current : next,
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
  }, [scroller, highlighted]);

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
