import { useEffect, useState, type ClipboardEvent } from 'react';
import { noValue } from '../content-item-presentation';

const confirmation = 600;
const tint = 'color-mix(in oklab, var(--color-primary) 25%, var(--color-panel))';

/** The whole value a table cell shows, however much of it is cut off; undefined for a blank one. */
function valueShown(cell: HTMLTableCellElement): string | undefined {
  const plain = cell.querySelector<HTMLElement>('[data-cell-text=""]');
  const text =
    plain?.textContent ??
    cell.querySelector('[data-rich-text]')?.textContent?.replace(/\s+/g, ' ').trim();
  return text === noValue ? undefined : text;
}

/**
 * Makes the copy shortcut take the value of a table's focused cell when no text is selected. The
 * cell lights up for a moment, and `copied` says so to screen readers.
 */
export function useCellCopy() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), confirmation);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const onCopy = (event: ClipboardEvent<HTMLTableElement>) => {
    const cell = event.target instanceof Element ? event.target.closest('td') : null;
    // A related table inside this one answers for its own cells.
    if (!cell || cell.closest('table') !== event.currentTarget) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const text = valueShown(cell);
    if (!text) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    cell.animate(
      [
        { backgroundColor: tint, offset: 0 },
        { backgroundColor: tint, offset: 0.6 },
      ],
      confirmation,
    );
    setCopied(true);
  };
  return { copied, onCopy };
}
