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
      const next = nearestLine(rows, container);
      setOffscreen((current) => (sameLine(current, next) ? current : next));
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

/** The window coordinates `scroller` shows lines between, without its horizontal scrollbar. */
export function visibleSpan(scroller: HTMLElement): {
  readonly top: number;
  readonly bottom: number;
} {
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  return { top, bottom: top + scroller.clientHeight };
}

function sameLine(left: OffscreenLine | undefined, right: OffscreenLine | undefined): boolean {
  return left?.line === right?.line && left?.above === right?.above;
}

/** The row closest to what `container` shows, or undefined when it shows one of them. */
function nearestLine(
  rows: readonly HTMLElement[],
  container: HTMLElement,
): OffscreenLine | undefined {
  // Not `offsetTop`, which counts from the row's block of lines.
  const { top, bottom } = visibleSpan(container);
  let nearest:
    { readonly row: HTMLElement; readonly distance: number; readonly above: boolean } | undefined;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    const above = rect.bottom <= top;
    if (!above && rect.top < bottom) return undefined;
    const distance = above ? top - rect.bottom : rect.top - bottom;
    if (!nearest || distance < nearest.distance) nearest = { row, distance, above };
  }
  return nearest && { line: Number(nearest.row.dataset['line']), above: nearest.above };
}
