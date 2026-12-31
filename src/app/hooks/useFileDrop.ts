import { useEffect, useEffectEvent, useState, type RefObject } from 'react';

/**
 * Takes files dropped anywhere in the window while `area` is on screen, so the browser never opens
 * them instead. Returns whether files are being dragged over the window.
 */
export function useFileDrop(
  area: RefObject<HTMLElement | null>,
  onFiles: (files: readonly File[]) => void,
): boolean {
  const [dragging, setDragging] = useState(false);
  const drop = useEffectEvent(onFiles);
  useEffect(() => {
    function onDrag(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files') || !area.current?.checkVisibility()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(event.type === 'dragover');
      if (event.type === 'drop') drop([...event.dataTransfer.files]);
    }
    // Leaving the window has no element to enter.
    function onLeave(event: DragEvent) {
      if (!event.relatedTarget) setDragging(false);
    }
    window.addEventListener('dragover', onDrag);
    window.addEventListener('drop', onDrag);
    window.addEventListener('dragleave', onLeave);
    return () => {
      window.removeEventListener('dragover', onDrag);
      window.removeEventListener('drop', onDrag);
      window.removeEventListener('dragleave', onLeave);
    };
  }, [area]);
  return dragging;
}
