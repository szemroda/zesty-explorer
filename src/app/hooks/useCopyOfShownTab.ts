import { useEffect } from 'react';

/**
 * Keeps hidden tabs out of what a copy of the whole page puts on the clipboard. They keep their
 * layout (see `data-keep-layout` in the styles), which has the browser copy their elements, empty.
 */
export function useCopyOfShownTab() {
  useEffect(() => {
    const onCopy = () => {
      const selection = getSelection();
      const tabs = document.querySelectorAll<HTMLElement>('[hidden][data-keep-layout]');
      for (const tab of tabs) {
        if (!selection?.containsNode(tab, true)) continue;
        tab.style.setProperty('display', 'none', 'important');
        requestAnimationFrame(() => tab.style.removeProperty('display'));
      }
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, []);
}
