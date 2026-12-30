import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { ScrollDock } from '../scroll-dock';

function isOnScreen(element: Element | null): boolean {
  if (!element || element === document.body) return false;
  const { top, bottom } = element.getBoundingClientRect();
  return top >= 0 && bottom <= window.innerHeight;
}

/**
 * Keeps the reader oriented when a table's rows change under them. Each function is called before
 * the change it is about and acts once React has rendered it, before the browser paints.
 */
export function useReadingPlace(scroller: RefObject<HTMLElement | null>, dock: ScrollDock) {
  const afterRender = useRef<(table: HTMLTableElement, line: number) => void>(undefined);
  useLayoutEffect(() => {
    const act = afterRender.current;
    const element = scroller.current;
    const table = element?.firstElementChild;
    if (!act || !element || !(table instanceof HTMLTableElement)) return;
    afterRender.current = undefined;
    act(table, dock.headerLine(element));
    dock.settle();
  });

  /** Other rows replace these: shows them from the first, below the stuck header. */
  const startAtTop = useCallback(() => {
    afterRender.current = (table, line) => {
      const above = table.getBoundingClientRect().top - line;
      if (above < 0) window.scrollBy({ top: above, behavior: 'instant' });
      if (!isOnScreen(document.activeElement)) table.focus({ preventScroll: true });
    };
  }, []);

  /** The row collapses: leaves it where it is on screen, or right below the header it covered. */
  const keepRow = useCallback((row: HTMLElement) => {
    const before = row.getBoundingClientRect().top;
    afterRender.current = (table, line) => {
      const headerBottom = line + (table.tHead?.getBoundingClientRect().height ?? 0);
      const moved = row.getBoundingClientRect().top - Math.max(before, headerBottom);
      window.scrollBy({ top: moved, behavior: 'instant' });
    };
  }, []);

  return { startAtTop, keepRow };
}
