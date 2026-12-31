import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { useEffect, useRef, useState } from 'react';
import { tintedTexts } from '../hooks/useTextHighlight';
import { cn } from '../lib/utils';
import { FoundText } from './FoundText';
import { PopoverContent } from './ui/popover';

const openDelay = 400;
// Long enough to cross the gap between the cell and its preview.
const closeDelay = 150;

interface Preview {
  /** The `data-cell-text` element whose text is cut off. */
  readonly cell: HTMLElement;
  readonly text: string;
  /** The searched words the table tints in the cell. */
  readonly words: readonly string[];
  /** Hovering opened it, so leaving closes it; a clicked one stays until dismissed. */
  readonly hovered: boolean;
}

function previewOf(cell: HTMLElement, hovered: boolean): Preview {
  return { cell, text: cell.textContent, words: tintedTexts(cell), hovered };
}

/** Marks a cut off text, which styles it as something to open, and returns it. */
function clippedText(target: EventTarget | null): HTMLElement | undefined {
  const cell = target instanceof Element ? target.closest<HTMLElement>('[data-cell-text]') : null;
  if (!cell) return undefined;
  const clipped = cell.scrollWidth > cell.clientWidth;
  cell.toggleAttribute('data-clipped', clipped);
  return clipped ? cell : undefined;
}

/**
 * Previews the whole text of any cut off `data-cell-text` element on hover, or on click when it is
 * not in a button. Mount it once near the app root: it listens on the document, so table cells stay
 * plain text.
 */
export function ClippedTextPreview() {
  const [preview, setPreview] = useState<Preview>();
  const popup = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);

  useEffect(() => {
    const later = (delay: number, change: () => void) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(change, delay);
    };
    let pointer = '';
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      // Scrolling moves cells under a resting pointer, which is not hovering them.
      const moved = pointer !== `${event.screenX},${event.screenY}`;
      pointer = `${event.screenX},${event.screenY}`;
      if (event.target instanceof Node && popup.current?.contains(event.target)) {
        window.clearTimeout(timer.current);
        return;
      }
      const cell = moved ? clippedText(event.target) : undefined;
      later(cell ? openDelay : closeDelay, () => {
        const hovered = cell?.isConnected ? previewOf(cell, true) : undefined;
        // A preview the user opened stays until they dismiss it.
        setPreview((current) => (current?.hovered === false ? current : hovered));
      });
    };
    const onClick = (event: MouseEvent) => {
      const cell = clippedText(event.target);
      if (!cell || window.getSelection()?.isCollapsed === false) return;
      window.clearTimeout(timer.current);
      // An item's name opens its details instead.
      const opens = cell.closest('button') === null;
      setPreview(opens ? previewOf(cell, false) : undefined);
      // Hovering may have opened it already, without focus.
      if (opens) popup.current?.focus();
    };
    // A focused table cell shows whether Enter opens its text.
    const onFocusIn = ({ target }: FocusEvent) => {
      if (target instanceof HTMLTableCellElement) clippedText(target.firstElementChild);
    };
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('click', onClick);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('click', onClick);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  if (!preview) return null;
  const { cell, text, words, hovered } = preview;
  return (
    <PopoverPrimitive.Root
      open
      onOpenChange={(_, { event }) => {
        // Pressing the text itself is about to open it.
        if (event.target instanceof Node && cell.contains(event.target)) return;
        setPreview(undefined);
      }}
    >
      <PopoverContent
        ref={popup}
        anchor={cell}
        align="start"
        collisionAvoidance={{ side: 'flip', align: 'shift' }}
        aria-label="Cell preview"
        // Hovering leaves focus alone. A preview the user opened takes it, to scroll with keys.
        initialFocus={hovered ? false : popup}
        finalFocus={hovered ? false : () => cell.closest('td')}
        tabIndex={-1}
        className={cn(
          'max-h-[min(320px,var(--available-height))] max-w-[min(480px,calc(100vw-2rem))] overflow-auto px-3 py-2.5 leading-relaxed wrap-anywhere whitespace-pre-wrap select-text',
          'json' in cell.dataset ? 'font-mono text-xs' : 'text-sm',
        )}
      >
        <FoundText words={words}>{text}</FoundText>
      </PopoverContent>
    </PopoverPrimitive.Root>
  );
}
