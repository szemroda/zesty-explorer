import type { MouseEvent, RefObject } from 'react';

/**
 * Handles a press on a picker's list: focus goes to the search field, not the pressed option, so
 * the arrow keys, Enter and typing work right after a click.
 */
export function keepSearchFocused(input: RefObject<HTMLInputElement | null>) {
  return (event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    input.current?.focus({ preventScroll: true });
  };
}
