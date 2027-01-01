import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { useRender } from '@base-ui/react/use-render';
import { useEffect, useRef, useState } from 'react';

const openDelay = 300;
// Long enough to cross the gap between the trigger and its tooltip.
const closeDelay = 100;
// After one tooltip closes, the next one opens at once for this long.
const groupTimeout = 400;

/**
 * Shows `text`, if any, in the shared tooltip on hover and keyboard focus. Needs a mounted
 * <SharedTooltip />. Any element with `data-tooltip` works the same, which is cheaper still where
 * thousands of elements have one.
 */
function TooltipTrigger({
  text,
  render,
  ...props
}: useRender.ComponentProps<'button'> & {
  readonly text: string | undefined;
}) {
  return useRender({
    defaultTagName: 'button',
    render,
    props: { ...props, 'data-tooltip': text ?? '' },
  });
}

interface ShownTooltip {
  readonly trigger: HTMLElement;
  /** Empty while the trigger has nothing to show, which can change while it is hovered. */
  readonly text: string;
}

function tooltipOf(trigger: HTMLElement | undefined): ShownTooltip | undefined {
  if (!trigger?.isConnected || trigger.closest('[hidden]')) return undefined;
  return { trigger, text: trigger.dataset['tooltip'] ?? '' };
}

function sameText(left: ShownTooltip | undefined, right: ShownTooltip | undefined): boolean {
  return left?.text === right?.text;
}

function triggerAt(target: EventTarget | null): HTMLElement | undefined {
  return target instanceof Element
    ? (target.closest<HTMLElement>('[data-tooltip]') ?? undefined)
    : undefined;
}

/**
 * The single tooltip popup; mount it once near the app root. It listens on the document, so a
 * trigger costs no more than its attribute.
 */
function SharedTooltip() {
  const [shown, setShown] = useState<ShownTooltip>();
  const popup = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let hovered: Element | null | undefined;
    let closedAt = Number.NEGATIVE_INFINITY;
    let timer: number | undefined;
    // What had focus when the window lost it. Coming back to it is not moving focus there.
    let focusedInBackground: EventTarget | null = null;
    const show = (trigger: HTMLElement | undefined) => {
      window.clearTimeout(timer);
      if (popup.current) closedAt = performance.now();
      setShown(tooltipOf(trigger));
    };
    const showAfter = (delay: number, trigger: HTMLElement | undefined) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(trigger), delay);
    };
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      if (event.target instanceof Node && popup.current?.contains(event.target)) {
        hovered = popup.current;
        window.clearTimeout(timer);
        return;
      }
      const trigger = triggerAt(event.target);
      if (trigger === hovered) return;
      hovered = trigger;
      if (!trigger) {
        showAfter(closeDelay, undefined);
        return;
      }
      const grouped = popup.current !== null || performance.now() - closedAt < groupTimeout;
      showAfter(grouped ? 0 : openDelay, trigger);
    };
    // Leaving the window enters no other element.
    const onPointerLeave = () => {
      hovered = undefined;
      showAfter(closeDelay, undefined);
    };
    // Using a trigger, also by keyboard, hides its tooltip until the pointer or focus comes back.
    const onUse = ({ target }: Event) => {
      // A press inside the tooltip selects its text.
      if (target instanceof Node && popup.current?.contains(target)) return;
      show(undefined);
    };
    const onFocusIn = ({ target }: FocusEvent) => {
      const returned = target === focusedInBackground;
      focusedInBackground = null;
      const trigger = triggerAt(target);
      if (returned || !trigger || trigger !== target) return;
      if (trigger.matches(':focus-visible')) show(trigger);
    };
    const onFocusOut = ({ target }: FocusEvent) => {
      if (target === document.activeElement) focusedInBackground = target;
      else if (triggerAt(target) === target) show(undefined);
    };
    // Capturing, so an element that stops an event still has a tooltip.
    document.addEventListener('pointerover', onPointerOver, true);
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('pointerdown', onUse, true);
    document.addEventListener('click', onUse, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', onPointerOver, true);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('pointerdown', onUse, true);
      document.removeEventListener('click', onUse, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
    };
  }, []);

  const trigger = shown?.trigger;
  // Escape hides the tooltip of what has focus, and only that, not also a dialog around it.
  useEffect(() => {
    if (!trigger) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !popup.current || trigger !== document.activeElement) return;
      event.preventDefault();
      event.stopPropagation();
      setShown(undefined);
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [trigger]);

  // A tooltip follows its trigger's text, and leaves with its trigger.
  useEffect(() => {
    if (!trigger) return;
    const follow = () => {
      const next = tooltipOf(trigger);
      setShown((current) => (sameText(current, next) ? current : next));
    };
    // The trigger may have changed as it got focus, before it was observed.
    follow();
    const observer = new MutationObserver(follow);
    observer.observe(trigger, { attributeFilter: ['data-tooltip'] });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ['hidden'],
    });
    return () => observer.disconnect();
  }, [trigger]);

  if (!shown?.text) return null;
  return (
    <TooltipPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) setShown(undefined);
      }}
    >
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner anchor={shown.trigger} className="isolate z-50" sideOffset={6}>
          <TooltipPrimitive.Popup
            ref={popup}
            data-slot="tooltip-content"
            className="max-w-72 rounded-md wrap-break-word bg-foreground px-2 py-1 text-xs text-background shadow-md"
          >
            {shown.text}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { SharedTooltip, TooltipTrigger };
