import { useEffect, useEffectEvent, type RefObject } from 'react';

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

/** Whether the user can reach the element: not on a hidden tab, nor behind a dialog or menu. */
export function isReachable(element: HTMLElement | null): boolean {
  if (!element || element.closest('[hidden], [inert], [aria-hidden=true]')) return false;
  return !document.querySelector(':is([role=dialog], [role=alertdialog], [role=menu])[data-open]');
}

/** Calls `onPress` when the user presses `/` outside a text field while `control` is in reach. */
export function useSlashKey(
  control: RefObject<HTMLElement | null>,
  enabled: boolean,
  onPress: () => void,
) {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.defaultPrevented || isTyping(event.target) || !isReachable(control.current)) return;
    event.preventDefault();
    onPress();
  });
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
