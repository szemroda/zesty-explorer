import { useState, type FocusEvent, type PointerEvent } from 'react';

/** For a tooltip with the full name only while the `FileName` inside the element is cut. */
export function useCutFileName() {
  const [cut, setCut] = useState(false);
  const measure = (event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const part = event.currentTarget.querySelector('[data-cut-part]');
    setCut(part !== null && part.scrollWidth > part.clientWidth);
  };
  return { cut, measure };
}
