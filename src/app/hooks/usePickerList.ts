import { useEffect, type RefObject } from 'react';

export interface PickerList {
  /** Scrolls to an active option that is not fully visible. False when it already was. */
  readonly revealActive: () => boolean;
  /** How many options PageUp and PageDown move by. */
  readonly pageSize: () => number;
}

function activeOption(scroller: RefObject<HTMLElement | null>) {
  return scroller.current?.querySelector('[role=option][aria-selected=true]');
}

/**
 * Keeps the active option of a picker in sight in the `scroller` around its options: a move scrolls just enough to show it, and new
 * `contents`, such as a loaded or filtered list, open with it in the middle.
 */
export function usePickerList(
  scroller: RefObject<HTMLElement | null>,
  activeId: string | undefined,
  contents: string,
): PickerList {
  // jsdom has no scrollIntoView.
  useEffect(() => {
    activeOption(scroller)?.scrollIntoView?.({ block: 'nearest' });
  }, [scroller, activeId]);
  useEffect(() => {
    activeOption(scroller)?.scrollIntoView?.({ block: 'center' });
  }, [scroller, contents]);

  return {
    revealActive: () => {
      const option = activeOption(scroller);
      if (!option || !scroller.current) return false;
      const shown = scroller.current.getBoundingClientRect();
      const { top, bottom } = option.getBoundingClientRect();
      // A pixel of slack covers fractional positions.
      if (top >= shown.top - 1 && bottom <= shown.bottom + 1) return false;
      option.scrollIntoView({ block: 'center' });
      return true;
    },
    pageSize: () => {
      const height = activeOption(scroller)?.getBoundingClientRect().height;
      if (!height || !scroller.current) return 1;
      return Math.max(Math.floor(scroller.current.clientHeight / height) - 1, 1);
    },
  };
}
