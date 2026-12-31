import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { ScrollDock } from '../scroll-dock';

function isOnScreen(element: Element | null): boolean {
  if (!element || element === document.body) return false;
  // A closing list returns focus to its button, which stays on screen.
  if (element.closest('[data-slot="select-content"]')) return true;
  const { top, bottom } = element.getBoundingClientRect();
  return top >= 0 && bottom <= window.innerHeight;
}

/** Scrolls back to a table whose first rows are above the `line` its header sticks at. */
function scrollToStart(table: HTMLTableElement, line: number) {
  const above = table.getBoundingClientRect().top - line;
  if (above < 0) window.scrollBy({ top: above, behavior: 'instant' });
}

/** Whether an expanded row sticks over the table's header. */
function isHeaderCovered(table: HTMLTableElement, head: HTMLTableSectionElement): boolean {
  const { top, bottom } = head.getBoundingClientRect();
  return [...table.querySelectorAll(':scope > tbody > .sticky-to-window')].some((row) => {
    const rect = row.getBoundingClientRect();
    return rect.top < bottom && rect.bottom > top;
  });
}

/**
 * Scrolls a cell the keyboard reached clear of the pinned columns, of the window's sticky footer,
 * and of the table's header stuck at `line`. Moving to the header from another row
 * (`changedRow`) leads to the start of the table.
 */
function revealCell(
  scroller: HTMLElement,
  cell: HTMLTableCellElement,
  line: number,
  changedRow: boolean,
) {
  const table = cell.closest('table');
  const head = table?.tHead;
  const rect = cell.getBoundingClientRect();
  if (table && head?.contains(cell)) {
    if (changedRow || isHeaderCovered(table, head)) scrollToStart(table, line);
  } else {
    // An expanded row sticks over the header, so it needs no room below it.
    const top = cell.closest('.sticky-to-window')
      ? line
      : line + (head?.getBoundingClientRect().height ?? 0);
    const covered = Number.parseFloat(document.documentElement.style.scrollPaddingBottom) || 0;
    const below = Math.max(0, rect.bottom - (window.innerHeight - covered));
    window.scrollBy({ top: rect.top < top ? rect.top - top : below, behavior: 'instant' });
  }
  if (getComputedStyle(cell).position === 'sticky') return;
  const frame = scroller.getBoundingClientRect();
  const left = frame.left + (Number.parseFloat(scroller.style.scrollPaddingInlineStart) || 0);
  const alignsLeft = rect.left < left || rect.width > frame.right - left;
  const beyond = Math.max(0, rect.right - frame.right);
  scroller.scrollBy({ left: alignsLeft ? rect.left - left : beyond, behavior: 'instant' });
}

/**
 * Keeps the reader oriented when a table's rows change under them. Each function is called before
 * the change it is about and acts once React has rendered it, before the browser paints; `reveal`
 * acts at once.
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

  /**
   * Other rows replace these: shows them from the first, below the stuck header. A change made in
   * a column's header menu keeps focus on that header; `fromHeader` is its index.
   */
  const startAtTop = useCallback((fromHeader?: number) => {
    afterRender.current = (table, line) => {
      scrollToStart(table, line);
      // The header menu is closing; its button stays put, ready to change the sort or filter.
      const header = fromHeader === undefined ? undefined : table.tHead?.rows[0]?.cells[fromHeader];
      const button = header?.querySelector('button');
      if (button) button.focus({ preventScroll: true });
      else if (!isOnScreen(document.activeElement)) table.focus({ preventScroll: true });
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

  const reveal = (cell: HTMLTableCellElement, changedRow: boolean) => {
    const element = scroller.current;
    if (element) revealCell(element, cell, dock.headerLine(element), changedRow);
  };

  return { startAtTop, keepRow, reveal };
}
