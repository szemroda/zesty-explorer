import {
  useEffect,
  useRef,
  type RefObject,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

/** Marks the rows the arrow keys move through; an expanded row's related tables are not one. */
export const gridRowAttribute = { 'data-grid-row': '' } as const;

const pageRows = 10;
const controlSelector = 'button, a[href], [tabindex]';

interface Stop {
  readonly row: HTMLTableRowElement;
  readonly cell: HTMLTableCellElement;
  /** Focused itself: a control in the cell, or the cell when it only shows text. */
  readonly element: HTMLElement;
}

function rowsOf(table: HTMLTableElement): HTMLTableRowElement[] {
  return [...table.rows].filter((row) => row.dataset.gridRow !== undefined);
}

/**
 * What the arrow keys stop at in a cell: each of its controls, or the cell itself. The header over
 * the row actions has nothing to show or do, so they pass it.
 */
function stopsIn(cell: HTMLTableCellElement): HTMLElement[] {
  const controls = [...cell.querySelectorAll<HTMLElement>(controlSelector)];
  return controls.length > 0 || cell.tagName === 'TH' ? controls : [cell];
}

/** The stop holding `target`, unless it belongs to a nested table or an expanded row. */
function stopAt(table: HTMLTableElement, target: EventTarget | null): Stop | undefined {
  if (!(target instanceof Element) || target.closest('table') !== table) return undefined;
  const cell = target.closest<HTMLTableCellElement>('td, th');
  const row = cell?.closest('tr');
  if (!cell || row?.dataset.gridRow === undefined) return undefined;
  const element = stopsIn(cell).find((stop) => stop.contains(target));
  return { row, cell, element: element ?? cell };
}

function firstStop(table: HTMLTableElement): Stop | undefined {
  return stopAt(table, table.tHead?.querySelector('button') ?? null);
}

/** Makes `stop` the table's only tab stop. */
function setCurrent(current: RefObject<Stop | undefined>, stop: Stop) {
  if (current.current && current.current.element !== stop.element) {
    current.current.element.tabIndex = -1;
  }
  stop.element.tabIndex = 0;
  current.current = stop;
}

/** Moves `index` for the keys that stay in the row, or returns undefined for others. */
function alongRow(event: KeyboardEvent, index: number, last: number): number | undefined {
  if (event.key === 'ArrowLeft') return Math.max(0, index - 1);
  if (event.key === 'ArrowRight') return Math.min(last, index + 1);
  if (event.key === 'Home') return 0;
  if (event.key === 'End') return last;
  return undefined;
}

/** Moves `index` for the keys that change rows, or returns undefined for others. */
function acrossRows(event: KeyboardEvent, index: number, last: number): number | undefined {
  if (event.key === 'ArrowUp') return Math.max(0, index - 1);
  if (event.key === 'ArrowDown') return Math.min(last, index + 1);
  if (event.key === 'PageUp') return Math.max(0, index - pageRows);
  if (event.key === 'PageDown') return Math.min(last, index + pageRows);
  return undefined;
}

/**
 * Makes a table one tab stop that arrow keys move within, over cells and the controls in them.
 * Controls render with `tabIndex={-1}`; the current stop is the one that Tab returns to. `reveal`
 * scrolls a cell the keyboard reached, maybe from another row, clear of whatever sticks over the
 * table.
 */
export function useGridNavigation(
  scroller: RefObject<HTMLElement | null>,
  reveal: (cell: HTMLTableCellElement, changedRow: boolean) => void,
) {
  const current = useRef<Stop>(undefined);
  // The place in the cell that Up and Down return to after passing a cell with fewer controls.
  const control = useRef(0);
  const hasFocus = useRef(false);

  // Sorting, paging, filters, and loading statuses can take the current stop away, or add a control
  // to the cell that was one.
  useEffect(() => {
    const table = scroller.current?.firstElementChild;
    if (!(table instanceof HTMLTableElement)) return;
    const keepStop = () => {
      const last = current.current;
      const stops = last?.cell.isConnected ? stopsIn(last.cell) : [];
      if (last && stops.includes(last.element)) return;
      const next = stopAt(table, stops[0] ?? null) ?? firstStop(table);
      if (!next) return;
      setCurrent(current, next);
      const { activeElement } = document;
      // The browser drops focus to the page when the element that had it goes.
      if (hasFocus.current && (activeElement === last?.cell || activeElement === document.body)) {
        next.element.focus({ preventScroll: true });
      }
    };
    keepStop();
    const changes = new MutationObserver(keepStop);
    changes.observe(table, { childList: true, subtree: true });
    return () => changes.disconnect();
  }, [scroller]);

  const focusStop = (table: HTMLTableElement, element: HTMLElement | undefined) => {
    const stop = element && stopAt(table, element);
    if (!stop) return;
    const changedRow = current.current?.row !== stop.row;
    setCurrent(current, stop);
    stop.element.focus({ preventScroll: true });
    reveal(stop.cell, changedRow);
  };

  return {
    onFocus: (event: FocusEvent<HTMLTableElement>) => {
      const stop = stopAt(event.currentTarget, event.target);
      if (!stop) return;
      hasFocus.current = true;
      if (current.current?.element !== stop.element) {
        control.current = stopsIn(stop.cell).indexOf(stop.element);
        setCurrent(current, stop);
      }
      if (stop.element.matches(':focus-visible')) reveal(stop.cell, false);
    },
    onBlur: ({ target }: FocusEvent<HTMLTableElement>) => {
      if (target.isConnected) hasFocus.current = false;
    },
    // Clicking plain text focuses the table; the arrow keys then start from the clicked cell.
    onMouseDown: (event: MouseEvent<HTMLTableElement>) => {
      const stop = stopAt(event.currentTarget, event.target);
      if (!stop) return;
      control.current = stopsIn(stop.cell).indexOf(stop.element);
      setCurrent(current, stop);
    },
    onKeyDown: (event: KeyboardEvent<HTMLTableElement>) => {
      const table = event.currentTarget;
      const stop = event.target === table ? current.current : stopAt(table, event.target);
      if (!stop || event.altKey || event.metaKey || event.shiftKey) return;

      if (event.key === 'Escape') {
        // From a related table back to the button that opened it.
        const opener = table.closest('tr')?.previousElementSibling;
        opener?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        if (event.target !== stop.cell) return;
        event.preventDefault();
        stop.cell.querySelector<HTMLElement>('[data-cell-text]')?.click();
        return;
      }

      const rows = rowsOf(table);
      if (event.ctrlKey) {
        if (event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const row = event.key === 'Home' ? rows[0] : rows.at(-1);
        const stops = row ? [...row.cells].flatMap(stopsIn) : [];
        control.current = 0;
        focusStop(table, event.key === 'Home' ? stops[0] : stops.at(-1));
        return;
      }

      const along = [...stop.row.cells].flatMap(stopsIn);
      const nextAlong = alongRow(event, along.indexOf(stop.element), along.length - 1);
      if (nextAlong !== undefined) {
        event.preventDefault();
        const element = along[nextAlong];
        const cell = element?.closest<HTMLTableCellElement>('td, th');
        control.current = element && cell ? stopsIn(cell).indexOf(element) : 0;
        focusStop(table, element);
        return;
      }

      const nextRow = acrossRows(event, rows.indexOf(stop.row), rows.length - 1);
      if (nextRow === undefined) return;
      event.preventDefault();
      const cells = [...(rows[nextRow]?.cells ?? [])];
      const cell = cells[stop.cell.cellIndex];
      const stops = cell ? stopsIn(cell) : [];
      focusStop(
        table,
        stops[Math.min(control.current, stops.length - 1)] ?? cells.flatMap(stopsIn)[0],
      );
    },
  };
}
